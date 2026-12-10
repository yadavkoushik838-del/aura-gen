import test from "node:test";
import assert from "node:assert/strict";

import {
  sanitizeTelemetrySessionPayload,
  sanitizeAdaptationEventPayload,
  upsertTelemetrySession,
  markTelemetrySessionEnded,
  recordAdaptationEvent,
} from "../src/telemetryPersistence.js";

function createMockSessionsCollection() {
  const sessions = new Map();

  return {
    sessions,

    async updateOne(filter, update, options = {}) {
      const existing = sessions.get(filter.sessionId);

      if (!existing && !options.upsert) {
        return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
      }

      const base = existing
        ? { ...existing }
        : { ...(update.$setOnInsert || {}) };

      if (update.$set) {
        Object.assign(base, update.$set);
      }

      if (update.$max) {
        for (const [key, value] of Object.entries(update.$max)) {
          base[key] = Math.max(Number(base[key] ?? 0), Number(value));
        }
      }

      sessions.set(filter.sessionId, base);

      return {
        acknowledged: true,
        matchedCount: existing ? 1 : 0,
        upsertedCount: existing ? 0 : 1,
      };
    },
  };
}

function createMockEventsCollection() {
  const events = new Map();

  return {
    events,

    async insertOne(doc) {
      if (events.has(doc.eventId)) {
        const duplicateError = new Error("E11000 duplicate key error");
        duplicateError.code = 11000;
        throw duplicateError;
      }

      events.set(doc.eventId, doc);

      return { acknowledged: true, insertedId: doc.eventId };
    },
  };
}

test("sanitizeTelemetrySessionPayload strips PII and bounds values", () => {
  const sanitized = sanitizeTelemetrySessionPayload({
    sessionId: "sess-123_abc",
    currentScore: 145,
    peakScore: 80,
    severity: "Critical",
    evidenceLevel: "Substantial",
    metrics: {
      hesitations: 5,
      rageClicks: 200,
      validationErrors: -3,
      repeatedClicks: 2,
      pointerMovements: 1,
      pointerX: 420,
      pointerY: 180,
    },
    uiContext: {
      currentStep: "employment",
      completedFieldCount: 3,
      validationErrorCount: 1,
      fullName: "Alice Applicant",
      email: "alice@example.com",
      annualIncome: 950000,
    },
    fullName: "Alice Applicant",
    email: "alice@example.com",
    annualIncome: 950000,
    telemetryEventCount: 12,
    adaptationCount: 2,
    automaticAdaptationCount: 1,
    manualAdaptationCount: 1,
  });

  assert.equal(sanitized.sessionId, "sess-123_abc");
  assert.equal(sanitized.currentScore, 100);
  assert.equal(sanitized.peakScore, 100);
  assert.equal(sanitized.metrics.rageClicks, 100);
  assert.equal(sanitized.metrics.validationErrors, 0);
  assert.equal("pointerX" in sanitized.metrics, false);
  assert.equal("fullName" in sanitized, false);
  assert.equal("email" in sanitized, false);
  assert.equal("annualIncome" in sanitized, false);
  assert.deepEqual(sanitized.uiContextSummary, {
    currentStep: "employment",
    completedFieldCount: 3,
    validationErrorCount: 1,
  });
});

test("sanitizeTelemetrySessionPayload rejects invalid session IDs and payloads", () => {
  assert.equal(sanitizeTelemetrySessionPayload(null), null);
  assert.equal(sanitizeTelemetrySessionPayload([]), null);
  assert.equal(sanitizeTelemetrySessionPayload({ sessionId: "" }), null);
  assert.equal(
    sanitizeTelemetrySessionPayload({ sessionId: "bad session id!" }),
    null
  );
  assert.equal(
    sanitizeTelemetrySessionPayload({ sessionId: "a".repeat(129) }),
    null
  );
});

test("sanitizeAdaptationEventPayload strips PII and validates enums", () => {
  const sanitized = sanitizeAdaptationEventPayload({
    eventId: "sess-1:1",
    sessionId: "sess-1",
    adaptationType: "automatic",
    provider: "OLLAMA",
    status: "generated",
    score: 72,
    severity: "High",
    metrics: { hesitations: 4, rageClicks: 3 },
    uiContext: {
      currentStep: "personal",
      completedFieldCount: 1,
      fullName: "Bob Secret",
    },
    annualIncome: 500000,
  });

  assert.equal(sanitized.eventId, "sess-1:1");
  assert.equal(sanitized.adaptationType, "automatic");
  assert.equal(sanitized.provider, "ollama");
  assert.equal(sanitized.status, "generated");
  assert.equal(sanitized.score, 72);
  assert.equal("annualIncome" in sanitized, false);
  assert.equal("fullName" in sanitized.uiContextSummary, false);
});

test("upsertTelemetrySession creates and updates session with max peakScore", async () => {
  const collection = createMockSessionsCollection();

  const first = await upsertTelemetrySession(
    {
      sessionId: "session-1",
      currentScore: 40,
      peakScore: 40,
      severity: "Moderate",
      evidenceLevel: "Moderate",
      metrics: { hesitations: 5 },
      telemetryEventCount: 3,
    },
    { collection }
  );

  assert.equal(first.ok, true);
  assert.equal(first.persisted, true);

  const second = await upsertTelemetrySession(
    {
      sessionId: "session-1",
      currentScore: 20,
      peakScore: 20,
      severity: "Low",
      evidenceLevel: "Moderate",
      metrics: { hesitations: 2 },
      telemetryEventCount: 4,
      adaptationCount: 1,
      automaticAdaptationCount: 1,
    },
    { collection }
  );

  assert.equal(second.ok, true);

  const stored = collection.sessions.get("session-1");
  assert.equal(stored.currentScore, 20);
  assert.equal(stored.peakScore, 40);
  assert.equal(stored.adaptationCount, 1);
  assert.equal(stored.endedAt, null);
});

test("markTelemetrySessionEnded sets endedAt and skips invalid IDs", async () => {
  const collection = createMockSessionsCollection();

  const invalid = await markTelemetrySessionEnded("bad id!", { collection });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, "invalid_session_id");

  await upsertTelemetrySession(
    { sessionId: "session-end-1", currentScore: 10 },
    { collection }
  );

  const endTime = new Date("2026-12-10T12:00:00.000Z");
  const ended = await markTelemetrySessionEnded("session-end-1", {
    collection,
    endedAt: endTime,
  });

  assert.equal(ended.ok, true);
  assert.deepEqual(
    collection.sessions.get("session-end-1").endedAt,
    endTime
  );
});

test("recordAdaptationEvent persists events and prevents duplicates", async () => {
  const collection = createMockEventsCollection();

  const first = await recordAdaptationEvent(
    {
      eventId: "session-1:1",
      sessionId: "session-1",
      adaptationType: "automatic",
      provider: "ollama",
      status: "generated",
      score: 68,
      severity: "High",
    },
    { collection }
  );

  assert.equal(first.ok, true);
  assert.equal(first.persisted, true);
  assert.equal(first.duplicate, false);

  const duplicate = await recordAdaptationEvent(
    {
      eventId: "session-1:1",
      sessionId: "session-1",
      adaptationType: "automatic",
      provider: "ollama",
      status: "generated",
      score: 68,
      severity: "High",
    },
    { collection }
  );

  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.persisted, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(collection.events.size, 1);
});

test("persistence handles database unavailability and failures safely", async () => {
  const unavailableSession = await upsertTelemetrySession({
    sessionId: "session-no-db",
    currentScore: 12,
  });

  assert.equal(unavailableSession.ok, false);
  assert.equal(unavailableSession.reason, "database_unavailable");

  const failingSessions = {
    async updateOne() {
      throw new Error("Simulated MongoDB write failure");
    },
  };

  const failingEvents = {
    async insertOne() {
      throw new Error("Simulated MongoDB insert failure");
    },
  };

  const sessionFailure = await upsertTelemetrySession(
    { sessionId: "session-err", currentScore: 50 },
    { collection: failingSessions }
  );

  assert.equal(sessionFailure.ok, false);
  assert.equal(sessionFailure.reason, "database_error");

  const eventFailure = await recordAdaptationEvent(
    { sessionId: "session-err", adaptationType: "manual" },
    { collection: failingEvents }
  );

  assert.equal(eventFailure.ok, false);
  assert.equal(eventFailure.reason, "database_error");
});
