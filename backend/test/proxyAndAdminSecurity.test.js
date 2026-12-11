import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import express from "express";

import { createAdminRouter } from "../src/adminRoutes.js";
import { hashAdminPassword } from "../src/adminAuth.js";
import { parseTrustProxy } from "../src/config/environment.js";
import { isOriginAllowed } from "../src/security/originPolicy.js";

async function getAvailablePort() {
  const srv = net.createServer();
  await new Promise((resolve, reject) => {
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", resolve);
  });
  const { port } = srv.address();
  await new Promise((resolve, reject) => {
    srv.close((err) => (err ? reject(err) : resolve()));
  });
  return port;
}

async function startBackendWithEnv(envOverrides) {
  const port = await getAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn("node", ["src/server.js"], {
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      ...envOverrides,
    },
    stdio: "ignore",
  });

  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Test backend exited prematurely (${child.exitCode}).`);
    }

    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) {
        return { child, baseUrl, port };
      }
    } catch {
      // Waiting for startup.
    }

    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  child.kill();
  throw new Error("Test backend failed to become ready in time.");
}

function stopChild(child) {
  if (child && child.exitCode === null) {
    child.kill();
  }
}

function httpRequest(urlString, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Non-JSON payload.
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text,
            json,
          });
        });
      }
    );

    req.on("error", reject);

    if (body !== undefined) {
      req.write(body);
    }

    req.end();
  });
}

test("direct deployment with TRUST_PROXY=false ignores spoofed X-Forwarded-For headers", async () => {
  const { child, baseUrl } = await startBackendWithEnv({
    TRUST_PROXY: "false",
  });

  try {
    let lastStatus = 0;

    for (let i = 0; i < 31; i += 1) {
      const res = await fetch(`${baseUrl}/api/applications`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": `203.0.113.${i + 1}`,
        },
        body: "{}",
      });
      lastStatus = res.status;
    }

    assert.equal(lastStatus, 429);

    // State-changing and bare requests without Origin are still rejected.
    const noOriginGet = await fetch(`${baseUrl}/api/admin/me`);
    assert.equal(noOriginGet.status, 403);

    const bareStateChangingMethods = ["POST", "PUT", "PATCH", "DELETE"];
    for (const method of bareStateChangingMethods) {
      const res = await fetch(`${baseUrl}/api/admin/applications`, {
        method,
        headers: {
          "Sec-Fetch-Site": "same-origin",
        },
      });
      assert.equal(res.status, 403, `${method} without Origin must return 403`);
    }
  } finally {
    stopChild(child);
  }
});

test("TRUST_PROXY=1 uses trusted proxy client IP and resists spoofed outer hops", async () => {
  const { child, baseUrl } = await startBackendWithEnv({
    TRUST_PROXY: "1",
  });

  try {
    // Exhaust quota for client A via trusted proxy.
    let clientAStatus = 0;
    for (let i = 0; i < 31; i += 1) {
      const res = await fetch(`${baseUrl}/api/applications`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "198.51.100.10",
        },
        body: "{}",
      });
      clientAStatus = res.status;
    }
    assert.equal(clientAStatus, 429);

    // Client B behind the same proxy retains an independent rate-limit bucket.
    const clientBRes = await fetch(`${baseUrl}/api/applications`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "198.51.100.20",
      },
      body: "{}",
    });
    assert.equal(clientBRes.status, 400);

    // Varying the spoofed leftmost IP cannot bypass client C's rightmost hop bucket.
    let clientCStatus = 0;
    for (let i = 0; i < 31; i += 1) {
      const res = await fetch(`${baseUrl}/api/applications`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": `203.0.113.${i + 1}, 198.51.100.50`,
        },
        body: "{}",
      });
      clientCStatus = res.status;
    }
    assert.equal(clientCStatus, 429);
  } finally {
    stopChild(child);
  }
});

test("untrusted socket peer cannot inject X-Forwarded-For when TRUST_PROXY restricts CIDR", async () => {
  const { child, baseUrl } = await startBackendWithEnv({
    TRUST_PROXY: "10.0.0.0/8",
  });

  try {
    // Requests arrive from 127.0.0.1, which is outside 10.0.0.0/8.
    let lastStatus = 0;
    for (let i = 0; i < 31; i += 1) {
      const res = await fetch(`${baseUrl}/api/applications`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": `198.51.100.${i + 1}`,
        },
        body: "{}",
      });
      lastStatus = res.status;
    }
    assert.equal(lastStatus, 429);
  } finally {
    stopChild(child);
  }
});

test("production TLS proxy supports same-origin GET without Origin while preserving CSRF and auth", async () => {
  const password = "Proxy-Admin-Password-2026";
  const passwordHash = await hashAdminPassword(password);
  const sessions = new Map();

  const trustProxy = parseTrustProxy("1");
  assert.equal(trustProxy.valid, true);

  const prodOrigins = ["https://auragen.example.com"];
  const isAllowedOrigin = (origin) =>
    isOriginAllowed(origin, {
      nodeEnv: "production",
      configuredOrigins: prodOrigins,
    });

  const app = express();
  app.set("trust proxy", trustProxy.value);
  app.use(express.json());

  app.use(
    "/api/admin",
    createAdminRouter({
      isAllowedOrigin,
      logger: { info() {}, warn() {}, error() {} },
      adminConfig: {
        nodeEnv: "production",
        adminUsername: "admin",
        adminPasswordHash: passwordHash,
      },
      createSession: async (username) => {
        const token = "C".repeat(43);
        const expiresAt = new Date(Date.now() + 60_000);
        sessions.set(token, { username, expiresAt });
        return { token, expiresAt };
      },
      findSession: async (token) => sessions.get(token) || null,
      revokeSession: async (token) => sessions.delete(token),
      getApplications: () => ({
        find() {
          const cursor = {
            sort() { return cursor; },
            skip() { return cursor; },
            limit() { return cursor; },
            project() { return cursor; },
            async toArray() { return []; },
          };
          return cursor;
        },
        async countDocuments() {
          return 0;
        },
      }),
      fetchAnalytics: async () => ({
        overview: { totalApplications: 0, totalTelemetrySessions: 0 },
        adaptations: { automatic: 0, manual: 0, successful: 0, failed: 0, providers: [] },
        severityBreakdown: [],
        trends: { sessions: [], applications: [] },
        recentActivity: [],
      }),
    })
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Same-origin browser GET without Origin header -> reaches auth check (401).
    const unauthSameOrigin = await httpRequest(`${baseUrl}/api/admin/me`, {
      headers: {
        Host: "auragen.example.com",
        "X-Forwarded-Proto": "https",
        "Sec-Fetch-Site": "same-origin",
      },
    });
    assert.equal(unauthSameOrigin.status, 401);

    // Missing Origin + missing Fetch Metadata + missing Referer -> rejected 403.
    const bareGet = await httpRequest(`${baseUrl}/api/admin/me`, {
      headers: {
        Host: "auragen.example.com",
        "X-Forwarded-Proto": "https",
      },
    });
    assert.equal(bareGet.status, 403);

    // Cross-site GET without Origin -> rejected 403.
    const crossSiteGet = await httpRequest(`${baseUrl}/api/admin/me`, {
      headers: {
        Host: "auragen.example.com",
        "X-Forwarded-Proto": "https",
        "Sec-Fetch-Site": "cross-site",
      },
    });
    assert.equal(crossSiteGet.status, 403);

    // State-changing POST without Origin -> rejected 403 even with Sec-Fetch-Site: same-origin.
    const postNoOrigin = await httpRequest(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: {
        Host: "auragen.example.com",
        "X-Forwarded-Proto": "https",
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ username: "admin", password }),
    });
    assert.equal(postNoOrigin.status, 403);

    // Login with explicit allowed Origin -> 200 and Secure session cookie.
    const loginRes = await httpRequest(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: {
        Host: "auragen.example.com",
        "X-Forwarded-Proto": "https",
        Origin: "https://auragen.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ username: "admin", password }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers["set-cookie"]?.[0] || "";
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Secure/i);
    const cookiePair = setCookie.split(";")[0];

    // Authenticated same-origin GETs without Origin succeed across /me, /applications, /analytics.
    const meFetchMeta = await httpRequest(`${baseUrl}/api/admin/me`, {
      headers: {
        Host: "auragen.example.com",
        "X-Forwarded-Proto": "https",
        "Sec-Fetch-Site": "same-origin",
        Cookie: cookiePair,
      },
    });
    assert.equal(meFetchMeta.status, 200);

    const analyticsRefererOnly = await httpRequest(
      `${baseUrl}/api/admin/analytics`,
      {
        headers: {
          Host: "auragen.example.com",
          "X-Forwarded-Proto": "https",
          Referer: "https://auragen.example.com/admin",
          Cookie: cookiePair,
        },
      }
    );
    assert.equal(analyticsRefererOnly.status, 200);
    assert.equal(analyticsRefererOnly.json?.status, "success");

    const appsFetchMeta = await httpRequest(
      `${baseUrl}/api/admin/applications`,
      {
        headers: {
          Host: "auragen.example.com",
          "X-Forwarded-Proto": "https",
          "Sec-Fetch-Site": "same-origin",
          Cookie: cookiePair,
        },
      }
    );
    assert.equal(appsFetchMeta.status, 200);

    // Authenticated cross-origin GET is rejected with 403.
    const crossOriginAnalytics = await httpRequest(
      `${baseUrl}/api/admin/analytics`,
      {
        headers: {
          Host: "auragen.example.com",
          "X-Forwarded-Proto": "https",
          Origin: "https://evil.example",
          Cookie: cookiePair,
        },
      }
    );
    assert.equal(crossOriginAnalytics.status, 403);

    // Authenticated state-changing POST without Origin is still rejected with 403.
    const logoutNoOrigin = await httpRequest(`${baseUrl}/api/admin/logout`, {
      method: "POST",
      headers: {
        Host: "auragen.example.com",
        "X-Forwarded-Proto": "https",
        "Sec-Fetch-Site": "same-origin",
        Cookie: cookiePair,
      },
    });
    assert.equal(logoutNoOrigin.status, 403);

    // Authenticated logout with explicit Origin revokes the session.
    const logoutOk = await httpRequest(`${baseUrl}/api/admin/logout`, {
      method: "POST",
      headers: {
        Host: "auragen.example.com",
        "X-Forwarded-Proto": "https",
        Origin: "https://auragen.example.com",
        Cookie: cookiePair,
      },
    });
    assert.equal(logoutOk.status, 200);

    const postLogoutMe = await httpRequest(`${baseUrl}/api/admin/me`, {
      headers: {
        Host: "auragen.example.com",
        "X-Forwarded-Proto": "https",
        "Sec-Fetch-Site": "same-origin",
        Cookie: cookiePair,
      },
    });
    assert.equal(postLogoutMe.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
