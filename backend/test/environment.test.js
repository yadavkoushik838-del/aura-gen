
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

import {
  parseTrustProxy,
  validateEnvironment,
} from "../src/config/environment.js";

function runWithEnvironment(overrides) {
  return spawnSync("node", ["src/server.js"], {
    env: {
      ...process.env,
      ...overrides,
    },
    encoding: "utf8",
    timeout: 5000,
  });
}

test("rejects an invalid server port", () => {
  const result = runWithEnvironment({
    PORT: "70000",
  });

  const output = `${result.stdout}\n${result.stderr}`;

  assert.equal(result.status, 1);
  assert.ok(
    output.includes(
      "PORT must be an integer between 1 and 65535."
    )
  );
});

test("rejects an unsupported AI provider", () => {
  const result = runWithEnvironment({
    PORT: "4000",
    AI_PROVIDER: "invalid-provider",
  });

  const output = `${result.stdout}\n${result.stderr}`;

  assert.equal(result.status, 1);
  assert.ok(
    output.includes(
      "AI_PROVIDER must be ollama or simulated."
    )
  );
});

test("rejects insecure HTTP origins in production", () => {
  const result = runWithEnvironment({
    NODE_ENV: "production",
    PORT: "4000",
    AI_PROVIDER: "simulated",
    CLIENT_ORIGIN: "http://localhost:3000",
  });

  const output = `${result.stdout}\n${result.stderr}`;

  assert.equal(result.status, 1);
  assert.ok(output.includes("CLIENT_ORIGIN"));
});

test("parseTrustProxy handles direct and valid proxy configurations", () => {
  assert.deepEqual(parseTrustProxy(undefined), { valid: true, value: false });
  assert.deepEqual(parseTrustProxy(""), { valid: true, value: false });
  assert.deepEqual(parseTrustProxy("false"), { valid: true, value: false });
  assert.deepEqual(parseTrustProxy("0"), { valid: true, value: false });
  assert.deepEqual(parseTrustProxy("1"), { valid: true, value: 1 });
  assert.deepEqual(parseTrustProxy("2"), { valid: true, value: 2 });
  assert.deepEqual(parseTrustProxy("Loopback"), { valid: true, value: "loopback" });
  assert.deepEqual(parseTrustProxy("127.0.0.1"), { valid: true, value: "127.0.0.1" });
  assert.deepEqual(parseTrustProxy("10.0.0.0/8"), { valid: true, value: "10.0.0.0/8" });
  assert.deepEqual(parseTrustProxy("loopback, 10.0.0.0/8, fc00::/7"), {
    valid: true,
    value: ["loopback", "10.0.0.0/8", "fc00::/7"],
  });

  const validated = validateEnvironment({
    NODE_ENV: "development",
    TRUST_PROXY: "1",
  });
  assert.equal(validated.trustProxy, 1);
});

test("parseTrustProxy rejects permissive, wildcard, and malformed values", () => {
  const invalidValues = [
    true,
    "true",
    "yes",
    "on",
    "*",
    "all",
    "-1",
    "11",
    "1.5",
    "0.0.0.0/0",
    "::/0",
    "10.0.0.0/33",
    "not-an-ip",
    "loopback,",
    "fe80::1%eth0",
  ];

  for (const value of invalidValues) {
    const parsed = parseTrustProxy(value);
    assert.equal(parsed.valid, false, `Expected ${String(value)} to be rejected`);
    assert.ok(parsed.error);
  }
});

test("server startup fails cleanly with invalid or permissive TRUST_PROXY", () => {
  for (const invalidProxy of ["true", "*", "0.0.0.0/0", "not-an-ip"]) {
    const result = runWithEnvironment({
      PORT: "4000",
      TRUST_PROXY: invalidProxy,
    });

    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 1, `Expected exit 1 for TRUST_PROXY=${invalidProxy}`);
    assert.ok(output.includes("TRUST_PROXY"), `Expected TRUST_PROXY error for ${invalidProxy}`);
  }
});
