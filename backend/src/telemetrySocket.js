import { randomUUID } from "node:crypto";

import { logAuditEvent } from "./auditLogger.js";
import {
  analyzeInteractionFriction,
  emptyMetrics,
} from "./cognitiveEngine.js";
import { generateAdaptiveUIWithAI } from "./aiAgent.js";
import { sanitizeUIContext } from "./security/uiContext.js";
import {
  upsertTelemetrySession,
  markTelemetrySessionEnded,
  recordAdaptationEvent,
} from "./telemetryPersistence.js";

const TELEMETRY_WINDOW_MS = 60000;
const TELEMETRY_LIMIT_PER_WINDOW = 120;
const AUTOMATIC_ADAPTATION_SCORE_THRESHOLD = 60;
const AUTOMATIC_ADAPTATION_COOLDOWN_MS = 8000;
const MANUAL_ADAPTATION_COOLDOWN_MS = 5000;

function isAbortError(error) {
  return error?.name === "AbortError" || error?.code === "ABORT_ERR";
}

/**
 * Creates the Socket.IO connection handler managing sanitized UI context,
 * friction scoring, per-socket AI generation lifecycle/cancellation, and persistence.
 */
export function createTelemetrySocketHandler({
  logger,
  generateAdaptiveUI = generateAdaptiveUIWithAI,
  persistSession = upsertTelemetrySession,
  recordAdaptation = recordAdaptationEvent,
  endSession = markTelemetrySessionEnded,
  logAudit = logAuditEvent,
} = {}) {
  return function handleConnection(socket) {
    let metrics = emptyMetrics();

    // Context is isolated to this socket connection.
    // Only sanitized UI metadata is stored.
    let uiContext = sanitizeUIContext({});

    let lastAutomaticAdaptationAt = 0;
    let lastManualAdaptationAt = 0;
    let automaticAdaptationTriggered = false;

    // Per-socket in-flight generation registry: generationId -> { controller, adaptationType }
    const activeGenerations = new Map();
    let activeGenerationId = null;
    let nextGenerationId = 0;

    let sessionVersion = 0;

    let eventWindowStarted = Date.now();
    let eventCount = 0;

    let telemetrySessionId = randomUUID();
    let telemetryEventCount = 0;
    let peakScore = 0;
    let adaptationCount = 0;
    let automaticAdaptationCount = 0;
    let manualAdaptationCount = 0;
    let adaptationSequence = 0;
    let sessionPersisted = false;

    const abortActiveGenerations = ({ adaptationType = null } = {}) => {
      for (const [generationId, entry] of activeGenerations.entries()) {
        if (adaptationType && entry.adaptationType !== adaptationType) {
          continue;
        }

        if (activeGenerationId === generationId) {
          activeGenerationId = null;
        }

        if (!entry.controller.signal.aborted) {
          entry.controller.abort();
        }

        activeGenerations.delete(generationId);
      }
    };

    const persistSessionSnapshot = (analysis) => {
      sessionPersisted = true;

      void persistSession(
        {
          sessionId: telemetrySessionId,
          currentScore: analysis.score,
          peakScore,
          severity: analysis.severity,
          evidenceLevel: analysis.evidenceLevel,
          metrics,
          uiContext,
          telemetryEventCount,
          adaptationCount,
          automaticAdaptationCount,
          manualAdaptationCount,
        },
        { logger }
      );
    };

    const executeAdaptation = async ({
      adaptationType,
      metricsSnapshot,
      analysis,
      requestContext,
      requestTimestamp,
    }) => {
      const isAutomatic = adaptationType === "automatic";

      // Supersede any older in-flight generation for this socket cleanly.
      abortActiveGenerations();

      const generationId = ++nextGenerationId;
      const controller = new AbortController();
      const requestSessionVersion = sessionVersion;

      activeGenerationId = generationId;
      activeGenerations.set(generationId, {
        controller,
        adaptationType,
      });

      if (isAutomatic) {
        automaticAdaptationTriggered = true;
        lastAutomaticAdaptationAt = requestTimestamp;
      } else {
        lastManualAdaptationAt = requestTimestamp;
      }

      logAudit(logger, "ADAPTATION_REQUESTED", {
        socketId: socket.id,
        adaptationType,
        ...(isAutomatic ? { score: analysis.score } : {}),
      });

      if (isAutomatic) {
        logger?.info(
          { score: analysis.score, socketId: socket.id },
          "Automatic adaptation triggered"
        );
      }

      const isStaleOrCancelled = () =>
        controller.signal.aborted ||
        requestSessionVersion !== sessionVersion ||
        activeGenerationId !== generationId ||
        !socket.connected ||
        (isAutomatic && uiContext.activeMode === "wizard");

      try {
        const uiConfig = await generateAdaptiveUI(
          metricsSnapshot,
          { uiContext: requestContext },
          { signal: controller.signal }
        );

        if (isStaleOrCancelled() || uiConfig?.aborted === true) {
          if (
            isAutomatic &&
            requestSessionVersion === sessionVersion &&
            activeGenerationId === generationId
          ) {
            automaticAdaptationTriggered = false;
          }

          logger?.info(
            { socketId: socket.id, adaptationType, generationId },
            "Cancelled or stale AI adaptation discarded"
          );
          return;
        }

        if (!uiConfig || typeof uiConfig !== "object") {
          throw new Error("AI returned an invalid UI configuration.");
        }

        logAudit(logger, "ADAPTATION_GENERATED", {
          socketId: socket.id,
          adaptationType,
          provider: uiConfig.generatedBy || "unknown",
          score: analysis.score,
        });

        adaptationCount += 1;
        if (isAutomatic) {
          automaticAdaptationCount += 1;
        } else {
          manualAdaptationCount += 1;
        }
        adaptationSequence += 1;

        void recordAdaptation(
          {
            eventId: `${telemetrySessionId}:${adaptationSequence}`,
            sessionId: telemetrySessionId,
            adaptationType,
            provider: uiConfig.generatedBy || "unknown",
            status: "generated",
            score: analysis.score,
            severity: analysis.severity,
            metrics: metricsSnapshot,
            uiContext: requestContext,
          },
          { logger }
        );

        uiContext = sanitizeUIContext({
          ...uiContext,
          activeMode: "wizard",
        });

        persistSessionSnapshot(analysis);

        logger?.info(
          {
            provider: uiConfig.generatedBy || "Unknown provider",
            score: analysis.score,
            socketId: socket.id,
          },
          isAutomatic
            ? "Automatic adaptation generated"
            : "Manual adaptation generated"
        );

        socket.emit("adapt-ui", {
          uiConfig,
          score: analysis.score,
          reason:
            uiConfig.explanation ||
            (isAutomatic
              ? "Automatic adaptation triggered by high interaction friction."
              : "Manual adaptation requested by the user."),
          adaptationType,
        });
      } catch (error) {
        if (isStaleOrCancelled() || isAbortError(error)) {
          if (
            isAutomatic &&
            requestSessionVersion === sessionVersion &&
            activeGenerationId === generationId
          ) {
            automaticAdaptationTriggered = false;
          }

          logger?.info(
            { socketId: socket.id, adaptationType, generationId },
            "AI adaptation aborted cleanly"
          );
          return;
        }

        logAudit(logger, "ADAPTATION_FAILED", {
          socketId: socket.id,
          adaptationType,
        });

        adaptationSequence += 1;

        void recordAdaptation(
          {
            eventId: `${telemetrySessionId}:${adaptationSequence}`,
            sessionId: telemetrySessionId,
            adaptationType,
            provider: "unknown",
            status: "failed",
            score: analysis.score,
            severity: analysis.severity,
            metrics: metricsSnapshot,
            uiContext: requestContext,
          },
          { logger }
        );

        logger?.error(
          { socketId: socket.id },
          isAutomatic
            ? "Automatic adaptation failed"
            : "Manual adaptation failed"
        );

        if (isAutomatic) {
          automaticAdaptationTriggered = false;
        }
      } finally {
        activeGenerations.delete(generationId);
        if (activeGenerationId === generationId) {
          activeGenerationId = null;
        }
      }
    };

    logAudit(logger, "CLIENT_CONNECTED", {
      socketId: socket.id,
    });

    socket.emit("connection-status", {
      connected: true,
      message: "Connected to AuraGen backend",
    });

    // ========================================
    // PRIVACY-SAFE UI CONTEXT
    // ========================================

    socket.on("ui-context", (context = {}) => {
      if (
        !context ||
        typeof context !== "object" ||
        Array.isArray(context)
      ) {
        return;
      }

      const previousMode = uiContext.activeMode;

      // Remove unapproved fields and all actual form values.
      uiContext = sanitizeUIContext(context);

      if (uiContext.activeMode === "wizard") {
        abortActiveGenerations({ adaptationType: "automatic" });
      } else if (
        previousMode === "wizard" &&
        uiContext.activeMode === "standard"
      ) {
        // Returning to standard form allows future automatic adaptation if friction recurs.
        automaticAdaptationTriggered = false;
      }

      logger?.info(
        {
          socketId: socket.id,
          activeMode: uiContext.activeMode,
          currentStep: uiContext.currentStep,
          completedFieldCount: uiContext.completedFieldCount,
        },
        "UI context updated"
      );
    });

    // ========================================
    // TELEMETRY PROCESSING
    // ========================================

    socket.on("telemetry", async (event = {}) => {
      if (
        !event ||
        typeof event !== "object" ||
        Array.isArray(event)
      ) {
        return;
      }

      const nowForLimit = Date.now();

      if (nowForLimit - eventWindowStarted >= TELEMETRY_WINDOW_MS) {
        eventWindowStarted = nowForLimit;
        eventCount = 0;
      }

      eventCount += 1;

      if (eventCount > TELEMETRY_LIMIT_PER_WINDOW) {
        return;
      }

      // Update recognized interaction metrics.
      for (const key of Object.keys(metrics)) {
        const increment = Number(event[key] ?? 0);

        if (
          Number.isFinite(increment) &&
          increment > 0
        ) {
          metrics[key] = Math.min(
            metrics[key] + Math.min(Math.floor(increment), 5),
            100
          );
        }
      }

      const analysis = analyzeInteractionFriction(metrics);
      const { score } = analysis;

      telemetryEventCount += 1;
      peakScore = Math.max(peakScore, score);
      persistSessionSnapshot(analysis);

      socket.emit("load-score", analysis);

      if (score < AUTOMATIC_ADAPTATION_SCORE_THRESHOLD) {
        automaticAdaptationTriggered = false;
        return;
      }

      if (uiContext.activeMode === "wizard") {
        return;
      }

      // ========================================
      // AUTOMATIC ADAPTATION
      // ========================================

      const now = Date.now();

      const thresholdReached = score >= AUTOMATIC_ADAPTATION_SCORE_THRESHOLD;

      const cooldownComplete =
        now - lastAutomaticAdaptationAt >= AUTOMATIC_ADAPTATION_COOLDOWN_MS;

      const notAlreadyTriggered =
        !automaticAdaptationTriggered;

      const noActiveGeneration = activeGenerations.size === 0;

      if (
        thresholdReached &&
        cooldownComplete &&
        notAlreadyTriggered &&
        noActiveGeneration
      ) {
        await executeAdaptation({
          adaptationType: "automatic",
          metricsSnapshot: { ...metrics },
          analysis,
          requestContext: uiContext,
          requestTimestamp: now,
        });
      }
    });

    // ========================================
    // MANUAL ADAPTATION
    // ========================================

    socket.on(
      "request-adaptation",
      async (payload = {}) => {
        logger?.info(
          { socketId: socket.id },
          "Manual adaptation request received"
        );

        if (
          !payload ||
          typeof payload !== "object" ||
          Array.isArray(payload)
        ) {
          return;
        }

        const manualNow = Date.now();

        if (
          manualNow - lastManualAdaptationAt < MANUAL_ADAPTATION_COOLDOWN_MS
        ) {
          logger?.warn(
            { socketId: socket.id },
            "Manual adaptation ignored: cooldown active"
          );

          return;
        }

        // Analyze genuine interaction metrics.
        // Manual adaptation must not invent user interactions.
        const analysis = analyzeInteractionFriction(metrics);
        const { score } = analysis;

        peakScore = Math.max(peakScore, score);
        persistSessionSnapshot(analysis);

        socket.emit("load-score", analysis);

        await executeAdaptation({
          adaptationType: "manual",
          metricsSnapshot: { ...metrics },
          analysis,
          requestContext: uiContext,
          requestTimestamp: manualNow,
        });
      }
    );

    // ========================================
    // RESET SESSION
    // ========================================

    socket.on("reset-session", () => {
      abortActiveGenerations();

      if (sessionPersisted) {
        void endSession(telemetrySessionId, { logger });
      }

      metrics = emptyMetrics();

      // Clear previous UI context as well as telemetry.
      uiContext = sanitizeUIContext({});

      lastAutomaticAdaptationAt = 0;
      lastManualAdaptationAt = 0;

      automaticAdaptationTriggered = false;

      sessionVersion += 1;

      telemetrySessionId = randomUUID();
      telemetryEventCount = 0;
      peakScore = 0;
      adaptationCount = 0;
      automaticAdaptationCount = 0;
      manualAdaptationCount = 0;
      adaptationSequence = 0;
      sessionPersisted = false;

      const analysis = analyzeInteractionFriction(metrics);

      socket.emit("load-score", analysis);

      logger?.info(
        { socketId: socket.id },
        "Session metrics and UI context reset"
      );
    });

    // ========================================
    // CLIENT DISCONNECT
    // ========================================

    socket.on("disconnect", (reason) => {
      abortActiveGenerations();

      if (sessionPersisted) {
        void endSession(telemetrySessionId, { logger });
      }

      logAudit(logger, "CLIENT_DISCONNECTED", {
        socketId: socket.id,
      });

      logger?.info(
        {
          socketId: socket.id,
          reason,
        },
        "AuraGen client disconnected"
      );
    });
  };
}
