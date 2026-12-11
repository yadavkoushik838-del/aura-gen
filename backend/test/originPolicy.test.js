
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  evaluateAdminRequestOrigin,
  isOriginAllowed,
} from "../src/security/originPolicy.js";

const productionConfig = {
  nodeEnv: "production",
  configuredOrigins: ["https://auragen.example.com"],
};

const developmentConfig = {
  nodeEnv: "development",
  configuredOrigins: [],
};

test("allows an explicitly configured production origin", () => {
  assert.equal(
    isOriginAllowed("https://auragen.example.com", productionConfig),
    true
  );
});

test("rejects an unconfigured external production origin", () => {
  assert.equal(
    isOriginAllowed("https://attacker.example.com", productionConfig),
    false
  );
});

test("rejects unconfigured localhost in production", () => {
  assert.equal(
    isOriginAllowed("http://localhost:3000", productionConfig),
    false
  );
});

test("rejects a production origin with a different port", () => {
  assert.equal(
    isOriginAllowed("https://auragen.example.com:8443", productionConfig),
    false
  );
});

test("allows requests without an Origin header", () => {
  assert.equal(isOriginAllowed(undefined, productionConfig), true);
});

test("allows localhost on arbitrary ports in development", () => {
  assert.equal(
    isOriginAllowed("http://localhost:3005", developmentConfig),
    true
  );
});

test("allows 127.0.0.1 on arbitrary ports in development", () => {
  assert.equal(
    isOriginAllowed("http://127.0.0.1:4000", developmentConfig),
    true
  );
});

test("rejects external origins in development", () => {
  assert.equal(
    isOriginAllowed("https://attacker.example.com", developmentConfig),
    false
  );
});

test("allows explicitly configured external origins in development", () => {
  assert.equal(
    isOriginAllowed("https://trusted.example.com", {
      nodeEnv: "development",
      configuredOrigins: ["https://trusted.example.com"],
    }),
    true
  );
});

test("rejects wildcard and opaque null origin values explicitly", () => {
  assert.equal(isOriginAllowed("*", developmentConfig), false);
  assert.equal(isOriginAllowed("null", developmentConfig), false);
  assert.equal(isOriginAllowed("*", productionConfig), false);
  assert.equal(isOriginAllowed("null", productionConfig), false);
});

function createMockRequest({
  method = "GET",
  headers = {},
  protocol = "http",
  remoteAddress = "127.0.0.1",
  trustProxyFn = () => false,
} = {}) {
  const normalizedHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    normalizedHeaders[k.toLowerCase()] = v;
  }

  return {
    method,
    protocol,
    headers: normalizedHeaders,
    socket: { remoteAddress },
    app: {
      get(key) {
        return key === "trust proxy fn" ? trustProxyFn : undefined;
      },
    },
    get(name) {
      return normalizedHeaders[name.toLowerCase()];
    },
  };
}

test("evaluateAdminRequestOrigin allows same-origin GET without Origin via Fetch Metadata or matching Referer", () => {
  const isAllowed = (origin) => isOriginAllowed(origin, productionConfig);

  const viaFetchMeta = evaluateAdminRequestOrigin(
    createMockRequest({
      method: "GET",
      protocol: "https",
      headers: {
        Host: "auragen.example.com",
        "Sec-Fetch-Site": "same-origin",
      },
    }),
    { isAllowedOrigin: isAllowed }
  );
  assert.equal(viaFetchMeta.allowed, true);
  assert.equal(viaFetchMeta.mode, "same-origin-fetch-metadata");

  const viaForwardedHost = evaluateAdminRequestOrigin(
    createMockRequest({
      method: "GET",
      protocol: "https",
      trustProxyFn: () => true,
      headers: {
        Host: "backend:4000",
        "X-Forwarded-Host": "auragen.example.com",
        "Sec-Fetch-Site": "same-origin",
      },
    }),
    { isAllowedOrigin: isAllowed }
  );
  assert.equal(viaForwardedHost.allowed, true);

  const viaUntrustedForwardedHost = evaluateAdminRequestOrigin(
    createMockRequest({
      method: "GET",
      protocol: "https",
      trustProxyFn: () => false,
      headers: {
        Host: "backend:4000",
        "X-Forwarded-Host": "auragen.example.com",
        "Sec-Fetch-Site": "same-origin",
      },
    }),
    { isAllowedOrigin: isAllowed }
  );
  assert.equal(viaUntrustedForwardedHost.allowed, false);

  const viaReferer = evaluateAdminRequestOrigin(
    createMockRequest({
      method: "GET",
      protocol: "https",
      headers: {
        Host: "auragen.example.com",
        Referer: "https://auragen.example.com/admin",
      },
    }),
    { isAllowedOrigin: isAllowed }
  );
  assert.equal(viaReferer.allowed, true);
  assert.equal(viaReferer.mode, "same-origin-referer");
});

test("evaluateAdminRequestOrigin rejects missing Origin on GET without trusted same-origin metadata and rejects all state-changing requests without Origin", () => {
  const isAllowed = (origin) => isOriginAllowed(origin, productionConfig);

  assert.equal(
    evaluateAdminRequestOrigin(
      createMockRequest({
        method: "GET",
        protocol: "https",
        headers: { Host: "auragen.example.com" },
      }),
      { isAllowedOrigin: isAllowed }
    ).allowed,
    false
  );

  for (const fetchSite of ["cross-site", "same-site", "none", ""]) {
    assert.equal(
      evaluateAdminRequestOrigin(
        createMockRequest({
          method: "GET",
          protocol: "https",
          headers: {
            Host: "auragen.example.com",
            "Sec-Fetch-Site": fetchSite,
          },
        }),
        { isAllowedOrigin: isAllowed }
      ).allowed,
      false,
      `GET with Sec-Fetch-Site=${fetchSite} must be rejected`
    );
  }

  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const result = evaluateAdminRequestOrigin(
      createMockRequest({
        method,
        protocol: "https",
        headers: {
          Host: "auragen.example.com",
          "Sec-Fetch-Site": "same-origin",
          Referer: "https://auragen.example.com/admin",
        },
      }),
      { isAllowedOrigin: isAllowed }
    );
    assert.equal(result.allowed, false, `${method} without Origin must fail`);
    assert.equal(result.reason, "missing_origin");
  }

  for (const badOrigin of ["*", "null", "", "https://attacker.example.com"]) {
    const result = evaluateAdminRequestOrigin(
      createMockRequest({
        method: "POST",
        headers: { Origin: badOrigin },
      }),
      { isAllowedOrigin: isAllowed }
    );
    assert.equal(result.allowed, false, `Origin=${badOrigin} must fail`);
  }
});
