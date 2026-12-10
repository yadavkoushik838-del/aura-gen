import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";

import { getAdminAnalytics } from "../src/adminAnalytics.js";
import { createAdminRouter } from "../src/adminRoutes.js";
import { hashAdminPassword } from "../src/adminAuth.js";

function createMockCollection({ count = 0, aggregateResult = [] } = {}) {
  return {
    async countDocuments() {
      return count;
    },

    aggregate() {
      return {
        async toArray() {
          return aggregateResult;
        },
      };
    },
  };
}

test("getAdminAnalytics aggregates metrics and excludes applicant PII", async () => {
  const applications = createMockCollection({
    count: 5,
    aggregateResult: [{ date: "2026-12-10", count: 5 }],
  });

  const telemetrySessions = createMockCollection({
    aggregateResult: [
      {
        summary: [
          {
            totalSessions: 4,
            averageFrictionScore: 42.5,
            averagePeakFrictionScore: 67.25,
            peakFrictionScore: 88,
            totalTelemetryEvents: 29,
          },
        ],
        severityBreakdown: [
          { severity: "Moderate", count: 2 },
          { severity: "High", count: 2 },
        ],
        dailyTrend: [
          {
            date: "2026-12-10",
            sessions: 4,
            averageScore: 42.5,
            peakScore: 88,
          },
        ],
      },
    ],
  });

  const adaptationEvents = createMockCollection({
    aggregateResult: [
      {
        summary: [
          {
            totalAdaptations: 3,
            automaticAdaptations: 2,
            manualAdaptations: 1,
            successfulAdaptations: 2,
            failedAdaptations: 1,
          },
        ],
        providerBreakdown: [
          { provider: "ollama", count: 2 },
          { provider: "simulated-fallback", count: 1 },
        ],
        recentActivity: [
          {
            eventId: "sess-1:1",
            adaptationType: "automatic",
            provider: "ollama",
            status: "generated",
            score: 74,
            severity: "High",
            createdAt: new Date("2026-12-10T10:00:00.000Z"),
          },
        ],
      },
    ],
  });

  const analytics = await getAdminAnalytics({
    getApplications: () => applications,
    getTelemetrySessions: () => telemetrySessions,
    getAdaptationEvents: () => adaptationEvents,
  });

  assert.equal(analytics.overview.totalApplications, 5);
  assert.equal(analytics.overview.totalTelemetrySessions, 4);
  assert.equal(analytics.overview.totalTelemetryEvents, 29);
  assert.equal(analytics.overview.totalAdaptationEvents, 3);
  assert.equal(analytics.overview.averageFrictionScore, 42.5);
  assert.equal(analytics.overview.peakFrictionScore, 88);

  assert.equal(analytics.adaptations.automatic, 2);
  assert.equal(analytics.adaptations.manual, 1);
  assert.equal(analytics.adaptations.successful, 2);
  assert.equal(analytics.adaptations.failed, 1);
  assert.equal(analytics.adaptations.providers.length, 2);

  const serialized = JSON.stringify(analytics);
  assert.equal(serialized.includes("fullName"), false);
  assert.equal(serialized.includes("annualIncome"), false);
  assert.equal(serialized.includes("email"), false);
});

test("getAdminAnalytics handles empty datasets safely", async () => {
  const analytics = await getAdminAnalytics({
    getApplications: () => createMockCollection({ count: 0, aggregateResult: [] }),
    getTelemetrySessions: () => createMockCollection({ aggregateResult: [] }),
    getAdaptationEvents: () => createMockCollection({ aggregateResult: [] }),
  });

  assert.deepEqual(analytics.overview, {
    totalApplications: 0,
    totalTelemetrySessions: 0,
    totalTelemetryEvents: 0,
    totalAdaptationEvents: 0,
    averageFrictionScore: 0,
    averagePeakFrictionScore: 0,
    peakFrictionScore: 0,
  });
  assert.equal(analytics.adaptations.automatic, 0);
  assert.equal(analytics.adaptations.manual, 0);
  assert.deepEqual(analytics.recentActivity, []);
});

test("GET /api/admin/analytics enforces auth, origin, and handles DB failures", async () => {
  const passwordHash = await hashAdminPassword("Admin-Analytics-Test-2026");
  const sessions = new Map();
  let shouldFailDb = false;

  const app = express();
  app.use(express.json());
  app.use(
    "/api/admin",
    createAdminRouter({
      isAllowedOrigin: (origin) => origin === "http://localhost:3000",
      logger: { info() {}, warn() {}, error() {} },
      adminConfig: {
        nodeEnv: "test",
        adminUsername: "admin",
        adminPasswordHash: passwordHash,
      },
      createSession: async (username) => {
        const token = "B".repeat(43);
        const expiresAt = new Date(Date.now() + 60_000);
        sessions.set(token, { username, expiresAt });
        return { token, expiresAt };
      },
      findSession: async (token) => sessions.get(token) || null,
      revokeSession: async (token) => sessions.delete(token),
      fetchAnalytics: async () => {
        if (shouldFailDb) {
          throw new Error("Simulated MongoDB outage");
        }

        return {
          overview: { totalApplications: 2, totalTelemetrySessions: 1 },
          adaptations: { automatic: 1, manual: 0, successful: 1, failed: 0, providers: [] },
          severityBreakdown: [],
          trends: { sessions: [], applications: [] },
          recentActivity: [],
        };
      },
    })
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Missing/untrusted origin -> 403
    const badOriginRes = await fetch(`${baseUrl}/api/admin/analytics`, {
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(badOriginRes.status, 403);

    // Unauthenticated -> 401
    const unauthRes = await fetch(`${baseUrl}/api/admin/analytics`, {
      headers: { Origin: "http://localhost:3000" },
    });
    assert.equal(unauthRes.status, 401);

    // Login
    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        username: "admin",
        password: "Admin-Analytics-Test-2026",
      }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get("set-cookie").split(";")[0];

    // Authenticated analytics -> 200
    const okRes = await fetch(`${baseUrl}/api/admin/analytics`, {
      headers: {
        Origin: "http://localhost:3000",
        Cookie: cookie,
      },
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.status, "success");
    assert.equal(okBody.analytics.overview.totalApplications, 2);

    // Database failure -> 503 safe error
    shouldFailDb = true;
    const failRes = await fetch(`${baseUrl}/api/admin/analytics`, {
      headers: {
        Origin: "http://localhost:3000",
        Cookie: cookie,
      },
    });
    assert.equal(failRes.status, 503);
    const failBody = await failRes.json();
    assert.equal(failBody.status, "error");
    assert.equal(failBody.message, "Analytics are temporarily unavailable.");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
