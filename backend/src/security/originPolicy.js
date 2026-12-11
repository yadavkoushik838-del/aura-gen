function readHeader(req, name) {
  if (typeof req?.get === "function") {
    return req.get(name);
  }

  const headers = req?.headers || {};
  return headers[name.toLowerCase()];
}

export function parseUrlOrigin(rawUrl) {
  if (typeof rawUrl !== "string") {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }

    return parsed.origin;
  } catch {
    return null;
  }
}

export function getEffectiveRequestOrigin(req) {
  const protocol = req?.protocol === "https" ? "https" : "http";
  const trustProxyFn =
    typeof req?.app?.get === "function"
      ? req.app.get("trust proxy fn")
      : null;

  const remoteAddress =
    req?.socket?.remoteAddress || req?.connection?.remoteAddress;
  const socketTrusted =
    typeof trustProxyFn === "function" && remoteAddress
      ? Boolean(trustProxyFn(remoteAddress, 0))
      : false;

  const forwardedHost = socketTrusted
    ? readHeader(req, "x-forwarded-host")
    : undefined;

  const rawHost =
    typeof forwardedHost === "string" && forwardedHost.trim()
      ? forwardedHost.split(",")[0].trim()
      : readHeader(req, "host");

  if (typeof rawHost !== "string") {
    return null;
  }

  const host = rawHost.trim();
  if (!host || /[\s/@\\?#]/.test(host)) {
    return null;
  }

  return parseUrlOrigin(`${protocol}://${host}`);
}

export function isOriginAllowed(
  origin,
  { nodeEnv, configuredOrigins }
) {
  // Preserve existing behavior for requests without an Origin header.
  if (!origin) {
    return true;
  }

  // Explicitly reject wildcard or opaque null origin values.
  if (origin === "*" || origin === "null") {
    return false;
  }

  // Explicitly configured origins must match exactly.
  if (configuredOrigins.includes(origin)) {
    return true;
  }

  // Production rejects every origin not explicitly configured.
  if (nodeEnv === "production") {
    return false;
  }

  // Development and test environments allow local development ports.
  return (
    /^https?:\/\/localhost:\d+$/.test(origin) ||
    /^https?:\/\/127\.0\.0\.1:\d+$/.test(origin)
  );
}

const SAFE_READ_METHODS = new Set(["GET", "HEAD"]);

/**
 * Validates origin and same-origin browser signals for admin API requests.
 * State-changing requests always require an allowed Origin header.
 * Safe GET/HEAD requests without an Origin header are accepted only when
 * browser Fetch Metadata or same-origin Referer signals prove the effective
 * target origin is explicitly allowed.
 */
export function evaluateAdminRequestOrigin(req, { isAllowedOrigin }) {
  if (typeof isAllowedOrigin !== "function") {
    return { allowed: false, reason: "missing_origin_policy" };
  }

  const method = String(req?.method || "GET").toUpperCase();
  const isSafeRead = SAFE_READ_METHODS.has(method);

  const rawOrigin = readHeader(req, "origin");
  const rawReferer = readHeader(req, "referer");
  const rawFetchSite = readHeader(req, "sec-fetch-site");
  const secFetchSite =
    typeof rawFetchSite === "string"
      ? rawFetchSite.trim().toLowerCase()
      : null;

  if (rawOrigin !== undefined) {
    if (typeof rawOrigin !== "string") {
      return { allowed: false, reason: "invalid_origin" };
    }

    const trimmedOrigin = rawOrigin.trim();
    const normalizedOrigin = parseUrlOrigin(trimmedOrigin);

    if (
      !trimmedOrigin ||
      trimmedOrigin === "*" ||
      trimmedOrigin.toLowerCase() === "null" ||
      !normalizedOrigin ||
      trimmedOrigin !== normalizedOrigin ||
      !isAllowedOrigin(normalizedOrigin)
    ) {
      return { allowed: false, reason: "disallowed_origin" };
    }

    if (rawReferer !== undefined) {
      const refererOrigin = parseUrlOrigin(rawReferer);
      if (
        !refererOrigin ||
        refererOrigin !== normalizedOrigin ||
        !isAllowedOrigin(refererOrigin)
      ) {
        return { allowed: false, reason: "disallowed_referer" };
      }
    }

    return {
      allowed: true,
      origin: normalizedOrigin,
      mode: "explicit-origin",
    };
  }

  if (!isSafeRead) {
    return { allowed: false, reason: "missing_origin" };
  }

  const requestOrigin = getEffectiveRequestOrigin(req);

  if (!requestOrigin || !isAllowedOrigin(requestOrigin)) {
    return { allowed: false, reason: "disallowed_target_origin" };
  }

  if (secFetchSite !== null) {
    if (secFetchSite !== "same-origin") {
      return { allowed: false, reason: "disallowed_fetch_site" };
    }

    if (rawReferer !== undefined) {
      const refererOrigin = parseUrlOrigin(rawReferer);
      if (
        !refererOrigin ||
        refererOrigin !== requestOrigin ||
        !isAllowedOrigin(refererOrigin)
      ) {
        return { allowed: false, reason: "disallowed_referer" };
      }
    }

    return {
      allowed: true,
      origin: requestOrigin,
      mode: "same-origin-fetch-metadata",
    };
  }

  if (rawReferer !== undefined) {
    const refererOrigin = parseUrlOrigin(rawReferer);
    if (
      refererOrigin &&
      refererOrigin === requestOrigin &&
      isAllowedOrigin(refererOrigin)
    ) {
      return {
        allowed: true,
        origin: requestOrigin,
        mode: "same-origin-referer",
      };
    }

    return { allowed: false, reason: "disallowed_referer" };
  }

  return { allowed: false, reason: "missing_origin" };
}