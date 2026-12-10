import { randomUUID } from "node:crypto";

import {
  isDatabaseConnected,
  getTelemetrySessionsCollection,
  getAdaptationEventsCollection,
} from "./database.js";

import { sanitizeUIContext } from "./security/uiContext.js";

const METRIC_KEYS = [
  "hesitations",
  "rageClicks",
  "validationErrors",
  "repeatedClicks",
  "pointerMovements",
];

const ALLOWED_SEVERITIES = new Set([
  "Low",
  "Moderate",
  "High",
  "Critical",
]);

const ALLOWED_EVIDENCE_LEVELS = new Set([
  "Limited",
  "Moderate",
  "Substantial",
]);

const ALLOWED_ADAPTATION_TYPES = new Set([
  "automatic",
  "manual",
]);

const ALLOWED_PROVIDERS = new Set([
  "ollama",
  "simulated",
  "simulated-fallback",
  "unknown",
]);

const ALLOWED_STATUSES = new Set([
  "generated",
  "failed",
]);

function sanitizeId(value) {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();

  if (!trimmed || trimmed.length > 128) {
    return null;
  }

  if (!/^[A-Za-z0-9_.:-]+$/.test(trimmed)) {
    return null;
  }

  return trimmed;
}

function clampInt(value, min, max, fallback = 0) {
  const num = Number(value);

  if (!Number.isFinite(num)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, Math.floor(num)));
}

function sanitizeMetrics(metrics = {}) {
  const safe = {};

  for (const key of METRIC_KEYS) {
    safe[key] = clampInt(metrics?.[key], 0, 100, 0);
  }

  return safe;
}

function sanitizeContextSummary(uiContext = {}) {
  const sanitized = sanitizeUIContext(uiContext);

  return {
    currentStep: sanitized.currentStep,
    completedFieldCount: sanitized.completedFieldCount,
    validationErrorCount: sanitized.validationErrorCount,
  };
}

function resolveDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }

  return new Date();
}

/**
 * Strips all unapproved or potentially sensitive fields from a
 * telemetry session payload before persistence.
 */
export function sanitizeTelemetrySessionPayload(payload = {}) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  const sessionId = sanitizeId(payload.sessionId);

  if (!sessionId) {
    return null;
  }

  const currentScore = clampInt(payload.currentScore, 0, 100, 0);
  const peakScore = Math.max(
    currentScore,
    clampInt(payload.peakScore, 0, 100, currentScore)
  );

  const severity = ALLOWED_SEVERITIES.has(payload.severity)
    ? payload.severity
    : "Low";

  const evidenceLevel = ALLOWED_EVIDENCE_LEVELS.has(payload.evidenceLevel)
    ? payload.evidenceLevel
    : "Limited";

  return {
    sessionId,
    currentScore,
    peakScore,
    severity,
    evidenceLevel,
    metrics: sanitizeMetrics(payload.metrics),
    uiContextSummary: sanitizeContextSummary(payload.uiContext),
    telemetryEventCount: clampInt(payload.telemetryEventCount, 0, 1_000_000, 0),
    adaptationCount: clampInt(payload.adaptationCount, 0, 100_000, 0),
    automaticAdaptationCount: clampInt(
      payload.automaticAdaptationCount,
      0,
      100_000,
      0
    ),
    manualAdaptationCount: clampInt(
      payload.manualAdaptationCount,
      0,
      100_000,
      0
    ),
    timestamp: resolveDate(payload.timestamp),
  };
}

/**
 * Strips all unapproved or potentially sensitive fields from an
 * adaptation event payload before persistence.
 */
export function sanitizeAdaptationEventPayload(payload = {}) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  const sessionId = sanitizeId(payload.sessionId);

  if (!sessionId) {
    return null;
  }

  const eventId = sanitizeId(payload.eventId) || randomUUID();

  const adaptationType = ALLOWED_ADAPTATION_TYPES.has(payload.adaptationType)
    ? payload.adaptationType
    : "manual";

  const rawProvider =
    typeof payload.provider === "string"
      ? payload.provider.trim().toLowerCase()
      : "unknown";

  const provider = ALLOWED_PROVIDERS.has(rawProvider)
    ? rawProvider
    : "unknown";

  const status = ALLOWED_STATUSES.has(payload.status)
    ? payload.status
    : "generated";

  const score = clampInt(payload.score, 0, 100, 0);

  const severity = ALLOWED_SEVERITIES.has(payload.severity)
    ? payload.severity
    : "Low";

  return {
    eventId,
    sessionId,
    adaptationType,
    provider,
    status,
    score,
    severity,
    metrics: sanitizeMetrics(payload.metrics),
    uiContextSummary: sanitizeContextSummary(payload.uiContext),
    createdAt: resolveDate(payload.createdAt),
  };
}

function getCollectionSafe(injectedCollection, defaultGetter) {
  if (injectedCollection) {
    return injectedCollection;
  }

  if (!isDatabaseConnected()) {
    return null;
  }

  return defaultGetter();
}

/**
 * Upserts an anonymized telemetry session snapshot in MongoDB.
 * Never throws on database errors so live socket telemetry stays resilient.
 */
export async function upsertTelemetrySession(
  payload,
  { collection, logger } = {}
) {
  const safe = sanitizeTelemetrySessionPayload(payload);

  if (!safe) {
    return { ok: false, persisted: false, reason: "invalid_payload" };
  }

  const sessions = getCollectionSafe(
    collection,
    getTelemetrySessionsCollection
  );

  if (!sessions) {
    return { ok: false, persisted: false, reason: "database_unavailable" };
  }

  try {
    await sessions.updateOne(
      { sessionId: safe.sessionId },
      {
        $set: {
          lastActivityAt: safe.timestamp,
          currentScore: safe.currentScore,
          severity: safe.severity,
          evidenceLevel: safe.evidenceLevel,
          metrics: safe.metrics,
          uiContextSummary: safe.uiContextSummary,
        },
        $max: {
          peakScore: safe.peakScore,
          telemetryEventCount: safe.telemetryEventCount,
          adaptationCount: safe.adaptationCount,
          automaticAdaptationCount: safe.automaticAdaptationCount,
          manualAdaptationCount: safe.manualAdaptationCount,
        },
        $setOnInsert: {
          sessionId: safe.sessionId,
          startedAt: safe.timestamp,
          endedAt: null,
        },
      },
      { upsert: true }
    );

    return { ok: true, persisted: true, sessionId: safe.sessionId };
  } catch (error) {
    logger?.warn(
      {
        errorCode: error?.code || "TELEMETRY_PERSISTENCE_ERROR",
        sessionId: safe.sessionId,
      },
      "Failed to persist telemetry session"
    );

    return { ok: false, persisted: false, reason: "database_error" };
  }
}

/**
 * Marks an existing telemetry session as ended on reset or disconnect.
 */
export async function markTelemetrySessionEnded(
  sessionId,
  { collection, logger, endedAt } = {}
) {
  const safeId = sanitizeId(sessionId);

  if (!safeId) {
    return { ok: false, persisted: false, reason: "invalid_session_id" };
  }

  const sessions = getCollectionSafe(
    collection,
    getTelemetrySessionsCollection
  );

  if (!sessions) {
    return { ok: false, persisted: false, reason: "database_unavailable" };
  }

  const endTime = resolveDate(endedAt);

  try {
    await sessions.updateOne(
      { sessionId: safeId },
      {
        $set: {
          endedAt: endTime,
          lastActivityAt: endTime,
        },
      }
    );

    return { ok: true, persisted: true, sessionId: safeId };
  } catch (error) {
    logger?.warn(
      {
        errorCode: error?.code || "TELEMETRY_SESSION_END_ERROR",
        sessionId: safeId,
      },
      "Failed to mark telemetry session ended"
    );

    return { ok: false, persisted: false, reason: "database_error" };
  }
}

/**
 * Records an anonymized adaptation event in MongoDB.
 * Duplicate eventId inserts (E11000) are safely ignored.
 */
export async function recordAdaptationEvent(
  payload,
  { collection, logger } = {}
) {
  const safe = sanitizeAdaptationEventPayload(payload);

  if (!safe) {
    return { ok: false, persisted: false, reason: "invalid_payload" };
  }

  const events = getCollectionSafe(
    collection,
    getAdaptationEventsCollection
  );

  if (!events) {
    return { ok: false, persisted: false, reason: "database_unavailable" };
  }

  try {
    const result = await events.insertOne(safe);

    if (!result?.acknowledged) {
      throw new Error("MongoDB did not acknowledge adaptation event insert.");
    }

    return {
      ok: true,
      persisted: true,
      duplicate: false,
      eventId: safe.eventId,
    };
  } catch (error) {
    if (error?.code === 11000) {
      return {
        ok: true,
        persisted: false,
        duplicate: true,
        eventId: safe.eventId,
      };
    }

    logger?.warn(
      {
        errorCode: error?.code || "ADAPTATION_PERSISTENCE_ERROR",
        sessionId: safe.sessionId,
      },
      "Failed to persist adaptation event"
    );

    return { ok: false, persisted: false, reason: "database_error" };
  }
}
