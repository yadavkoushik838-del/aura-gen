# AuraGen — Technical Architecture & Project Overview

## 1. Problem & Objective

Complex online forms frequently induce user hesitation, repeated clicks, and validation errors when instructions or layout density create avoidable interaction friction. AuraGen (**Adaptive Experience Intelligence**) demonstrates a full-stack architecture that:

1. Observes lightweight, privacy-safe interaction signals in the browser.
2. Computes an explainable `0–100` interaction-friction heuristic score.
3. Adapts a single-page financial application into a guided multi-step wizard when friction crosses a defined threshold (`>= 60`) or upon manual user request.
4. Demonstrates secure AI-generated React JSX streaming, AST validation, and isolated iframe rendering.
5. Persists submitted applications, admin sessions, anonymized telemetry sessions, and adaptation events in MongoDB for secure review on `/admin`.

> **Measurement Note:** The AuraGen friction score is a transparent, rule-based interaction-friction heuristic. It is **not** a clinically validated cognitive-load, medical, or psychological measurement.

---

## 2. Detailed System Architecture

### Frontend (`frontend/`, Next.js `15.5.29` + React `19.3.1`)
* **`app/page.jsx`:** Main workspace hosting live metric cards (`MetricCard.jsx`), session analytics, friction trend bar chart, session event timeline, `FinancialForm.jsx`, `AdaptiveWizard.jsx`, and `GeneratedCodePreview.jsx`. Preserves applicant form state across mode transitions with `framer-motion` (respecting `useReducedMotion`).
* **`lib/applicationValidation.js`:** Shared validation rules enforcing exact parity with backend `application.js` (`fullName` 2–100 chars, `email` <=254 chars, `employment` allowlist, `annualIncome` 1–12 whole digits).
* **`hooks/useTelemetry.js`:** Tracks pointer pauses (`>4500ms` with `5000ms` cooldown), movement bursts (`>=120px` in `1000ms` with `2000ms` cooldown), repeated clicks (`<600ms`), and rage clicks (`>=4` clicks in `1800ms`). Coordinates remain strictly in browser memory.
* **`components/GeneratedCodePreview.jsx`:** Streams NDJSON JSX tokens from `/api/generated-code/stream`, supports `AbortController` cancellation, validates source against `/api/generated-code/validate`, lazy-loads `@babel/standalone` on compile, and renders inside `<iframe sandbox="allow-scripts">` with strict CSP (`default-src 'none'; connect-src 'none'; form-action 'none';`) and a tag-allowlisted DOM renderer.
* **`app/admin/page.jsx`:** Protected administration console displaying aggregated analytics (`/api/admin/analytics`) and paginated submitted applications (`/api/admin/applications`).

### Backend (`backend/src/`, Node.js ESM + Express `4.21.2` + Socket.IO `4.8.1`)
* **`server.js`:** Configures `helmet`, `pino-http` with PII redaction, `cors` and Socket.IO origin validation (`security/originPolicy.js`), rate limiters, REST endpoints, Socket.IO handlers with `sessionVersion` race protection, and graceful `SIGTERM`/`SIGINT` shutdown.
* **`cognitiveEngine.js`:** Deterministic weighted friction scorer:
  * `hesitations`: weight `8`, cap `32`
  * `rageClicks`: weight `12`, cap `36`
  * `validationErrors`: weight `10`, cap `30`
  * `repeatedClicks`: weight `4`, cap `12`
  * `pointerMovements`: weight `2`, cap `10`
  * Total clamped to `0–100`; severity tiers: `Low`, `Moderate`, `High`, `Critical`.
* **`aiAgent.js` & `simulatedAgent.js`:** Builds privacy-safe JSON prompts (`buildAdaptivePrompt`) using only sanitized telemetry counters and `uiContext.js` metadata (`currentStep`, `completedFieldCount`, `validationErrorCount`, allowed field metadata). Validates model JSON via `safeConfig()` against canonical wizard steps and falls back safely to `simulatedAgent.js` if Ollama fails or times out.
* **`generatedCodeGenerator.js` & `aiGenerationCache.js`:** Streams React JSX from Ollama (`/api/generate`, `stream: true`) with `90s` timeout, `20,000`-character limit, AST validation via `validateGeneratedCode()`, and in-memory LRU caching (`60s` TTL, max `100` entries, Ollama results only).
* **`security/generatedCodeValidator.js`:** Parses JSX with `@babel/parser` (`errorRecovery: false`) and traverses AST with `@babel/traverse` to reject disallowed imports (only `react`), dynamic `import()`, `eval`/`Function`/timers, `this`, dangerous globals (`window`, `document`, `fetch`, etc.), prototype properties, `dangerouslySetInnerHTML`, `ref`, `on*` handlers, and JSX spread attributes.

---

## 3. MongoDB Persistence & Privacy Model

Managed by `database.js` and `telemetryPersistence.js` using the official `mongodb` driver (`7.8.0`):

1. **`applications`:** Stores validated applicant submissions (`applicationId`, `fullName`, `email`, `employment`, `annualIncome`, `submittedAt`, `status`). Indexed on `{ applicationId: 1 }` (unique) and `{ submittedAt: -1 }`.
2. **`admin_sessions`:** Stores SHA-256 `tokenHash` records for `auragen_admin_session` cookies (`8h` expiry). Indexed on `{ tokenHash: 1 }` (unique) and `{ expiresAt: 1 }` (`expireAfterSeconds: 0` TTL).
3. **`telemetry_sessions`:** Stores anonymized per-session snapshots (`sessionId` rotated UUID, `currentScore`, atomic `$max` `peakScore`, `severity`, `evidenceLevel`, bounded `metrics`, `uiContextSummary`, monotonic `$max` event/adaptation counters, `startedAt`, `lastActivityAt`, `endedAt`). Indexed on `{ sessionId: 1 }` (unique), `{ lastActivityAt: -1 }`, and `{ startedAt: -1 }`.
4. **`adaptation_events`:** Stores anonymized adaptation audit events (`eventId` `${sessionId}:${sequence}`, `sessionId`, `adaptationType`, `provider`, `status`, `score`, `severity`, `metrics`, `uiContextSummary`, `createdAt`). Indexed on `{ eventId: 1 }` (unique, duplicate `E11000` safely ignored), `{ sessionId: 1, createdAt: -1 }`, `{ createdAt: -1 }`, and `{ adaptationType: 1, provider: 1 }`.

**Privacy & Resilience Boundaries:**
* Telemetry persistence uses strict allowlists—applicant PII (`fullName`, `email`, `annualIncome`, `employment`) and pointer coordinates (`x`/`y`) are never stored in telemetry or returned by `GET /api/admin/analytics`.
* Database unavailability or write failures during telemetry/adaptation events log warnings and never interrupt Socket.IO telemetry or crash the backend.

---

## 4. Admin Authentication & Analytics (`adminAuth.js`, `adminSessions.js`, `adminRoutes.js`, `adminAnalytics.js`)

* **Password Hashing:** `scrypt` with 16-byte random salt and `timingSafeEqual` verification (minimum 12-character password).
* **Session Cookies:** 32-byte `base64url` random token stored hashed (SHA-256) in MongoDB; cookie flags `HttpOnly; Path=/api/admin; SameSite=Lax` (plus `Secure` in `NODE_ENV=production`).
* **CSRF / Origin Defense:** Every `/api/admin/*` route requires an `Origin` header matching `originPolicy.js`.
* **Aggregated Analytics (`GET /api/admin/analytics`):** Runs MongoDB aggregation pipelines (`$facet`, `$group`, `$dateToString`, `$sort`, `$limit`) across `applications`, `telemetry_sessions`, and `adaptation_events` without loading full collections into Node.js memory.

---

## 5. Testing & Known Verification Boundaries

* **Automated Test Coverage:**
  * Backend (`backend/test/`): 19 test files (`154` passing tests via `node --test`) covering cognitive scoring, application validation, telemetry rate limits, adaptation triggers/cooldowns, Babel AST validator security, streaming generator, origin policy, environment config, admin auth/sessions/routes/analytics, telemetry persistence, and database-unavailable `503` handling.
  * Frontend (`frontend/test/`): 6 test files (`6` validation unit tests + `19` Vitest + React Testing Library tests = `25` passing tests) covering `applicationValidation.js`, `FinancialForm`, `AdaptiveWizard`, `GeneratedCodePreview`, `useTelemetry`, and adaptive page transitions.
* **Verified Integration & Remaining Scope:**
  * All unit/integration tests (`154` backend, `25` frontend) and Next.js production builds (`npm run build`) pass locally.
  * Live local full-stack integration was verified end-to-end against MongoDB Atlas and Ollama (`llama3.2:3b`), covering `/ready` (`200`), application submission, anonymized `telemetry_sessions` and `adaptation_events` persistence, admin session lifecycle, `GET /api/admin/analytics` aggregations, live JSX streaming/AST validation, and sandboxed preview rendering.
  * Docker Compose container builds (`docker compose up --build`) remain unverified on this host where Docker is not installed; browser-level E2E automation (e.g., Playwright) remains a future enhancement.
