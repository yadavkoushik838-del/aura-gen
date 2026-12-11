import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import { createTelemetrySocketHandler } from "../src/telemetrySocket.js";

function createMockSocket(id = "sock-1") {
  const socket = new EventEmitter();
  socket.id = id;
  socket.connected = true;
  socket.emitted = [];

  const originalEmit = socket.emit.bind(socket);
  socket.emit = (eventName, payload) => {
    if (eventName !== "newListener" && eventName !== "removeListener") {
      socket.emitted.push({ eventName, payload });
    }
    return originalEmit(eventName, payload);
  };

  socket.triggerClientEvent = async (eventName, payload) => {
    const listeners = socket.rawListeners(eventName);
    for (const listener of listeners) {
      await listener(payload);
    }
  };

  return socket;
}

function createFakeUIConfig(overrides = {}) {
  return {
    version: 1,
    mode: "wizard",
    title: "Guided Application",
    explanation: "Step-by-step guidance.",
    steps: [
      { id: "personal", title: "Personal", fields: [] },
      { id: "employment", title: "Employment", fields: [] },
      { id: "review", title: "Review", fields: [] },
    ],
    generatedBy: "ollama",
    ...overrides,
  };
}

test("wizard activeMode blocks automatic AI generation and adaptation persistence while preserving load-score updates", async () => {
  const aiCalls = [];
  const persistedSessions = [];
  const persistedAdaptations = [];

  const handler = createTelemetrySocketHandler({
    logger: { info() {}, warn() {}, error() {} },
    logAudit() {},
    generateAdaptiveUI: async (metrics, context) => {
      aiCalls.push({ metrics, context });
      return createFakeUIConfig();
    },
    persistSession: async (payload) => {
      persistedSessions.push(payload);
      return { ok: true, persisted: true };
    },
    recordAdaptation: async (payload) => {
      persistedAdaptations.push(payload);
      return { ok: true, persisted: true };
    },
    endSession: async () => ({ ok: true }),
  });

  const socket = createMockSocket();
  handler(socket);

  await socket.triggerClientEvent("ui-context", {
    activeMode: "wizard",
    currentStep: "personal",
    completedFieldCount: 1,
    validationErrorCount: 0,
  });

  await socket.triggerClientEvent("telemetry", {
    hesitations: 5,
    rageClicks: 3,
    validationErrors: 2,
  });

  const loadScoreEvents = socket.emitted.filter(
    (entry) => entry.eventName === "load-score"
  );
  const adaptEvents = socket.emitted.filter(
    (entry) => entry.eventName === "adapt-ui"
  );

  assert.equal(aiCalls.length, 0);
  assert.equal(persistedAdaptations.length, 0);
  assert.equal(adaptEvents.length, 0);
  assert.ok(loadScoreEvents.length >= 1);
  assert.ok(loadScoreEvents.at(-1).payload.score >= 60);
  assert.ok(persistedSessions.length >= 1);
  assert.equal(persistedSessions.at(-1).adaptationCount, 0);
});

test("manual adaptation still runs and persists in wizard mode", async () => {
  const aiCalls = [];
  const persistedAdaptations = [];

  const handler = createTelemetrySocketHandler({
    logger: { info() {}, warn() {}, error() {} },
    logAudit() {},
    generateAdaptiveUI: async (metrics, context) => {
      aiCalls.push({ metrics, context });
      return createFakeUIConfig({ title: "Manual Refresh" });
    },
    persistSession: async () => ({ ok: true, persisted: true }),
    recordAdaptation: async (payload) => {
      persistedAdaptations.push(payload);
      return { ok: true, persisted: true };
    },
    endSession: async () => ({ ok: true }),
  });

  const socket = createMockSocket();
  handler(socket);

  await socket.triggerClientEvent("ui-context", {
    activeMode: "wizard",
    currentStep: "employment",
    completedFieldCount: 2,
  });

  await socket.triggerClientEvent("request-adaptation", {
    completedFieldCount: 2,
  });

  const adaptEvents = socket.emitted.filter(
    (entry) => entry.eventName === "adapt-ui"
  );

  assert.equal(aiCalls.length, 1);
  assert.equal(aiCalls[0].context.uiContext.activeMode, "wizard");
  assert.equal(persistedAdaptations.length, 1);
  assert.equal(persistedAdaptations[0].adaptationType, "manual");
  assert.equal(adaptEvents.length, 1);
  assert.equal(adaptEvents[0].payload.adaptationType, "manual");
});

test("switching from wizard back to standard restores automatic adaptation after threshold", async () => {
  const aiCalls = [];
  const persistedAdaptations = [];

  const handler = createTelemetrySocketHandler({
    logger: { info() {}, warn() {}, error() {} },
    logAudit() {},
    generateAdaptiveUI: async () => {
      aiCalls.push(Date.now());
      return createFakeUIConfig();
    },
    persistSession: async () => ({ ok: true }),
    recordAdaptation: async (payload) => {
      persistedAdaptations.push(payload);
      return { ok: true };
    },
    endSession: async () => ({ ok: true }),
  });

  const socket = createMockSocket();
  handler(socket);

  // Start in wizard mode with high friction -> automatic adaptation must be blocked.
  await socket.triggerClientEvent("ui-context", { activeMode: "wizard" });
  await socket.triggerClientEvent("telemetry", {
    rageClicks: 3,
    hesitations: 4,
  });
  assert.equal(aiCalls.length, 0);
  assert.equal(persistedAdaptations.length, 0);

  // Switch back to standard mode and emit another friction signal -> automatic adaptation triggers.
  await socket.triggerClientEvent("ui-context", { activeMode: "standard" });
  await socket.triggerClientEvent("telemetry", { hesitations: 1 });

  assert.equal(aiCalls.length, 1);
  assert.equal(persistedAdaptations.length, 1);
  assert.equal(persistedAdaptations[0].adaptationType, "automatic");
});

test("mid-flight automatic generation is cancelled and discarded if mode changes to wizard", async () => {
  let resolveGeneration;
  let abortedDuringFlight = false;
  const persistedAdaptations = [];

  const handler = createTelemetrySocketHandler({
    logger: { info() {}, warn() {}, error() {} },
    logAudit() {},
    generateAdaptiveUI: (_metrics, _context, options) =>
      new Promise((resolve) => {
        options?.signal?.addEventListener("abort", () => {
          abortedDuringFlight = true;
        });
        resolveGeneration = resolve;
      }),
    persistSession: async () => ({ ok: true }),
    recordAdaptation: async (payload) => {
      persistedAdaptations.push(payload);
      return { ok: true };
    },
    endSession: async () => ({ ok: true }),
  });

  const socket = createMockSocket();
  handler(socket);

  const telemetryPromise = socket.triggerClientEvent("telemetry", {
    rageClicks: 4,
    validationErrors: 3,
  });

  await Promise.resolve();

  await socket.triggerClientEvent("ui-context", {
    activeMode: "wizard",
    currentStep: "personal",
  });

  resolveGeneration(createFakeUIConfig());
  await telemetryPromise;

  const adaptEvents = socket.emitted.filter(
    (entry) => entry.eventName === "adapt-ui"
  );

  assert.equal(abortedDuringFlight, true);
  assert.equal(adaptEvents.length, 0);
  assert.equal(persistedAdaptations.length, 0);
});

test("invalid activeMode in ui-context normalizes safely to standard mode", async () => {
  let seenContext = null;

  const handler = createTelemetrySocketHandler({
    logger: { info() {}, warn() {}, error() {} },
    logAudit() {},
    generateAdaptiveUI: async (_metrics, context) => {
      seenContext = context.uiContext;
      return createFakeUIConfig({ generatedBy: "simulated" });
    },
    persistSession: async () => ({ ok: true }),
    recordAdaptation: async () => ({ ok: true }),
    endSession: async () => ({ ok: true }),
  });

  const socket = createMockSocket();
  handler(socket);

  await socket.triggerClientEvent("ui-context", {
    activeMode: "invalid-mode",
    secretField: "should-strip",
  });

  await socket.triggerClientEvent("telemetry", {
    rageClicks: 4,
    validationErrors: 3,
  });

  assert.ok(seenContext);
  assert.equal(seenContext.activeMode, "standard");
  assert.equal("secretField" in seenContext, false);
});

test("socket disconnect cancels in-flight manual and automatic generations without emitting or persisting stale data", async () => {
  for (const mode of ["automatic", "manual"]) {
    let resolvePending;
    let signalAborted = false;
    const persistedAdaptations = [];
    const auditEvents = [];

    const handler = createTelemetrySocketHandler({
      logger: { info() {}, warn() {}, error() {} },
      logAudit: (_logger, event) => auditEvents.push(event),
      generateAdaptiveUI: (_metrics, _context, options) =>
        new Promise((resolve) => {
          options?.signal?.addEventListener("abort", () => {
            signalAborted = true;
          });
          resolvePending = resolve;
        }),
      persistSession: async () => ({ ok: true }),
      recordAdaptation: async (payload) => {
        persistedAdaptations.push(payload);
        return { ok: true };
      },
      endSession: async () => ({ ok: true }),
    });

    const socket = createMockSocket(`sock-disconnect-${mode}`);
    handler(socket);

    const pendingPromise =
      mode === "automatic"
        ? socket.triggerClientEvent("telemetry", { rageClicks: 4, validationErrors: 3 })
        : socket.triggerClientEvent("request-adaptation", { completedFieldCount: 1 });

    await Promise.resolve();
    assert.equal(signalAborted, false);

    socket.connected = false;
    await socket.triggerClientEvent("disconnect", "client namespace disconnect");

    assert.equal(signalAborted, true);

    // Late resolution must not emit or persist stale results.
    resolvePending(createFakeUIConfig({ title: "Stale Late Response" }));
    await pendingPromise;

    const adaptEvents = socket.emitted.filter((e) => e.eventName === "adapt-ui");
    assert.equal(adaptEvents.length, 0);
    assert.equal(persistedAdaptations.length, 0);
    assert.equal(auditEvents.includes("ADAPTATION_FAILED"), false);
  }
});

test("reset-session cancels in-flight generation, drops stale completion, and permits a fresh generation", async () => {
  const calls = [];
  const persistedAdaptations = [];

  const handler = createTelemetrySocketHandler({
    logger: { info() {}, warn() {}, error() {} },
    logAudit() {},
    generateAdaptiveUI: (_metrics, _context, options) =>
      new Promise((resolve, reject) => {
        const callIndex = calls.length;
        const record = { aborted: false, resolve, reject };
        calls.push(record);
        options?.signal?.addEventListener("abort", () => {
          record.aborted = true;
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
        if (callIndex === 1) {
          resolve(createFakeUIConfig({ title: "Fresh Generation" }));
        }
      }),
    persistSession: async () => ({ ok: true }),
    recordAdaptation: async (payload) => {
      persistedAdaptations.push(payload);
      return { ok: true };
    },
    endSession: async () => ({ ok: true }),
  });

  const socket = createMockSocket("sock-reset");
  handler(socket);

  const firstPromise = socket.triggerClientEvent("request-adaptation", {
    completedFieldCount: 1,
  });
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].aborted, false);

  await socket.triggerClientEvent("reset-session");
  assert.equal(calls[0].aborted, true);

  // Immediately triggering a new generation in the reset session must succeed.
  await socket.triggerClientEvent("request-adaptation", {
    completedFieldCount: 0,
  });
  await firstPromise;

  const adaptEvents = socket.emitted.filter((e) => e.eventName === "adapt-ui");
  assert.equal(calls.length, 2);
  assert.equal(adaptEvents.length, 1);
  assert.equal(adaptEvents[0].payload.uiConfig.title, "Fresh Generation");
  assert.equal(persistedAdaptations.length, 1);
});

test("newer manual generation supersedes pending automatic generation on the same socket without affecting other sockets", async () => {
  const signals = [];
  const persistedAdaptations = [];

  const handler = createTelemetrySocketHandler({
    logger: { info() {}, warn() {}, error() {} },
    logAudit() {},
    generateAdaptiveUI: (_metrics, context, options) =>
      new Promise((resolve) => {
        const entry = {
          aborted: false,
          key: `${context.uiContext.activeMode}:${signals.length}`,
          resolve: (overrides = {}) =>
            resolve(createFakeUIConfig({ title: entry.key, ...overrides })),
        };
        options?.signal?.addEventListener("abort", () => {
          entry.aborted = true;
          entry.resolve({ aborted: true });
        });
        signals.push(entry);
      }),
    persistSession: async () => ({ ok: true }),
    recordAdaptation: async (payload) => {
      persistedAdaptations.push(payload);
      return { ok: true };
    },
    endSession: async () => ({ ok: true }),
  });

  const socketA = createMockSocket("sock-A");
  const socketB = createMockSocket("sock-B");
  handler(socketA);
  handler(socketB);

  // Start automatic generation on both socket A and socket B.
  const autoA = socketA.triggerClientEvent("telemetry", {
    rageClicks: 4,
    validationErrors: 3,
  });
  const autoB = socketB.triggerClientEvent("telemetry", {
    rageClicks: 4,
    validationErrors: 3,
  });
  await Promise.resolve();

  assert.equal(signals.length, 2);

  // Socket A starts a newer manual generation (superseding A's auto request).
  const manualA = socketA.triggerClientEvent("request-adaptation", {
    completedFieldCount: 2,
  });
  await Promise.resolve();

  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
  assert.equal(signals.length, 3);
  assert.equal(signals[2].aborted, false);

  // Socket B remains unaffected if socket A later resets.
  await socketA.triggerClientEvent("reset-session");
  assert.equal(signals[2].aborted, true);
  assert.equal(signals[1].aborted, false);

  // Resolve socket B cleanly and ensure only B's adaptation emitted & persisted.
  signals[1].resolve();
  await Promise.all([autoA, autoB, manualA]);

  const aAdaptEvents = socketA.emitted.filter((e) => e.eventName === "adapt-ui");
  const bAdaptEvents = socketB.emitted.filter((e) => e.eventName === "adapt-ui");
  assert.equal(aAdaptEvents.length, 0);
  assert.equal(bAdaptEvents.length, 1);
  assert.equal(persistedAdaptations.length, 1);
});

test("abort errors are handled separately from genuine AI failures", async () => {
  const auditEvents = [];
  const persistedAdaptations = [];

  const handler = createTelemetrySocketHandler({
    logger: { info() {}, warn() {}, error() {} },
    logAudit: (_logger, event) => auditEvents.push(event),
    generateAdaptiveUI: async (_metrics, _context, _options) => {
      throw new Error("Simulated non-abort provider failure");
    },
    persistSession: async () => ({ ok: true }),
    recordAdaptation: async (payload) => {
      persistedAdaptations.push(payload);
      return { ok: true };
    },
    endSession: async () => ({ ok: true }),
  });

  const socket = createMockSocket("sock-genuine-failure");
  handler(socket);

  await socket.triggerClientEvent("telemetry", {
    rageClicks: 4,
    validationErrors: 3,
  });

  assert.equal(auditEvents.includes("ADAPTATION_FAILED"), true);
  assert.equal(persistedAdaptations.length, 1);
  assert.equal(persistedAdaptations[0].status, "failed");
});

