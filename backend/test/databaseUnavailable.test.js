import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { fileURLToPath } from "node:url";
import express from "express";

import { createAdminRouter } from "../src/adminRoutes.js";
import { hashAdminPassword } from "../src/adminAuth.js";

const backendDirectory = fileURLToPath(new URL("../", import.meta.url));

async function getAvailablePort() {
  const temporaryServer = net.createServer();
  await new Promise((resolve, reject) => {
    temporaryServer.once("error", reject);
    temporaryServer.listen(0, "127.0.0.1", resolve);
  });
  const port = temporaryServer.address().port;
  await new Promise((resolve, reject) => {
    temporaryServer.close((err) => (err ? reject(err) : resolve()));
  });
  return port;
}

let serverProcess;
let serverUrl;

before(async () => {
  const port = await getAvailablePort();
  serverUrl = `http://127.0.0.1:${port}`;

  serverProcess = spawn(process.execPath, ["src/server.js"], {
    cwd: backendDirectory,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      AI_PROVIDER: "simulated",
      LOG_LEVEL: "silent",
    },
    stdio: "ignore",
  });

  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${serverUrl}/health`);
      if (res.ok) return;
    } catch {
      // Server still starting.
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  throw new Error("Test server did not start in time.");
});

after(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill("SIGTERM");
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 4000);
      serverProcess.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
});

test("POST /api/applications returns 503 with safe error when MongoDB is unavailable", async () => {
  const invalidRes = await fetch(`${serverUrl}/api/applications`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fullName: "A" }),
  });
  assert.equal(invalidRes.status, 400);

  const validRes = await fetch(`${serverUrl}/api/applications`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fullName: "Demo Applicant",
      email: "demo@example.com",
      employment: "Employed",
      annualIncome: "600000",
    }),
  });

  const body = await validRes.json();

  assert.equal(validRes.status, 503);
  assert.equal(body.status, "error");
  assert.equal(body.code, "DATABASE_UNAVAILABLE");
  assert.match(body.message, /database service is currently unavailable/i);
  assert.equal(JSON.stringify(body).includes("mongodb"), false);
  assert.equal(JSON.stringify(body).includes("stack"), false);
});

test("admin routes return 503 safely when MongoDB is unavailable", async () => {
  const passwordHash = await hashAdminPassword("Test-Admin-Pass-2026");

  const dbUnavailableError = () => {
    const err = new Error("MongoDB database is not connected.");
    err.name = "MongoServerSelectionError";
    return err;
  };

  let failSessionLookup = false;
  const activeToken = "C".repeat(43);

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
      createSession: async () => {
        throw dbUnavailableError();
      },
      findSession: async (token) => {
        if (failSessionLookup) {
          throw dbUnavailableError();
        }
        return token === activeToken
          ? { username: "admin", expiresAt: new Date(Date.now() + 60_000) }
          : null;
      },
      getApplications: () => {
        throw dbUnavailableError();
      },
      fetchAnalytics: async () => {
        throw dbUnavailableError();
      },
    })
  );

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        username: "admin",
        password: "Test-Admin-Pass-2026",
      }),
    });
    const loginBody = await loginRes.json();
    assert.equal(loginRes.status, 503);
    assert.equal(loginBody.code, "DATABASE_UNAVAILABLE");

    const appsRes = await fetch(`${baseUrl}/api/admin/applications`, {
      headers: {
        Origin: "http://localhost:3000",
        Cookie: `auragen_admin_session=${activeToken}`,
      },
    });
    const appsBody = await appsRes.json();
    assert.equal(appsRes.status, 503);
    assert.equal(appsBody.code, "DATABASE_UNAVAILABLE");

    const analyticsRes = await fetch(`${baseUrl}/api/admin/analytics`, {
      headers: {
        Origin: "http://localhost:3000",
        Cookie: `auragen_admin_session=${activeToken}`,
      },
    });
    const analyticsBody = await analyticsRes.json();
    assert.equal(analyticsRes.status, 503);
    assert.equal(analyticsBody.code, "DATABASE_UNAVAILABLE");

    failSessionLookup = true;
    const meRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: {
        Origin: "http://localhost:3000",
        Cookie: `auragen_admin_session=${activeToken}`,
      },
    });
    const meBody = await meRes.json();
    assert.equal(meRes.status, 503);
    assert.equal(meBody.code, "DATABASE_UNAVAILABLE");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
