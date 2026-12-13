# AuraGen — AI-Powered Adaptive User Experience and Cognitive Load Optimization Platform

AuraGen is a full-stack final-year B.Tech engineering project that monitors real-time user interaction signals, calculates an explainable interaction-friction score, adapts a financial application form into a guided multi-step wizard using local AI (`llama3.2:3b` via Ollama) with deterministic fallback, validates and previews AI-generated React JSX inside a restricted sandbox, and provides a secured Admin Dashboard backed by MongoDB.

> **Measurement Disclaimer:** AuraGen's friction score (`0–100`) is a transparent, rule-based interaction-friction heuristic computed from bounded behavioral signals. It is **not** a clinically validated or medically proven measurement of cognitive load, attention, frustration, or psychological state.

---

## Key Features

* **Real-Time Interaction Telemetry (`useTelemetry` + Socket.IO):** Captures hesitation pauses (`>4.5s`), pointer movement bursts (`>=120px`), repeated clicks (`<600ms`), rage clicks (`>=4` clicks in `1.8s`), and validation errors without collecting pointer coordinates or form values.
* **Explainable Friction Engine (`cognitiveEngine.js`):** Computes a weighted `0–100` friction score with capped per-metric contributions, severity tiers (`Low`, `Moderate`, `High`, `Critical`), evidence levels, and actionable UX recommendations.
* **Automatic & Manual UI Adaptation:** Automatically switches the standard financial form (`FinancialForm`) into a guided 3-step wizard (`AdaptiveWizard`) at `score >= 60` (with 8s cooldown and duplicate-trigger protection), or on manual user request (5s cooldown), preserving entered browser form state.
* **Local Ollama AI + Deterministic Fallback:** Generates simplified wizard copy (`aiAgent.js`) and streams React JSX components (`generatedCodeGenerator.js`) using Ollama (`llama3.2:3b`) with LRU caching (`aiGenerationCache.js`) and deterministic fallback (`simulatedAgent.js`).
* **AST Security Validator & Sandboxed JSX Preview:** Backend validates generated JSX with `@babel/parser` and `@babel/traverse` (`generatedCodeValidator.js`) before the frontend lazy-loads `@babel/standalone` and renders output inside `<iframe sandbox="allow-scripts">` with strict Content Security Policy headers.
* **MongoDB Persistence:** Stores submitted applications (`applications`), hashed admin sessions (`admin_sessions`), anonymized telemetry sessions (`telemetry_sessions`), and adaptation events (`adaptation_events`).
* **Protected Admin Console (`/admin`):** Cookie-authenticated (`scrypt` + SHA-256 session tokens + origin allowlisting) management console with paginated application records and MongoDB-aggregated interaction & adaptation analytics.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend** | Next.js `15.5.29` (App Router), React `19.3.1`, Framer Motion `14.14.0`, Socket.IO Client `4.8.1`, `@babel/standalone` `8.1.2` (lazy-loaded) |
| **Backend** | Node.js (ESM), Express `4.21.2`, Socket.IO `4.8.1`, `@babel/parser` & `@babel/traverse` `8.1.2`, Helmet `8.3.0`, `express-rate-limit` `8.7.2`, Pino `10.4.0` |
| **Database** | MongoDB (`mongodb` native driver `7.8.0`) |
| **Local AI** | Ollama (`/api/generate`, default model `llama3.2:3b`) + deterministic simulated fallback |
| **Testing** | Backend: `node --test` (`177` tests) · Frontend: `node --test` + Vitest `5.1.2` + React Testing Library `16.3.3` + `jsdom` (`26` tests) |
| **Containers** | Dockerfiles (`node:22-alpine`) + `docker-compose.yml` |

---

## System Architecture

```text
Browser (Next.js 15 / React 19)
 ├── / (app/page.jsx)
 │    ├── FinancialForm.jsx (Standard 2-step form + inline validation)
 │    ├── AdaptiveWizard.jsx (Guided 3-step wizard + preserved form state)
 │    ├── useTelemetry.js (Local coordinate tracking -> sanitized event counts)
 │    └── GeneratedCodePreview.jsx (Lazy-loaded @babel/standalone + sandboxed iframe)
 └── /admin (app/admin/page.jsx)
      └── Admin Console (Paginated applications + aggregated interaction analytics)
          │
          ▼  HTTP REST + Socket.IO (Origin Policy + Helmet + Rate Limiters)
Node.js / Express Backend (backend/src/server.js)
 ├── Cognitive Engine (cognitiveEngine.js)
 ├── AI Adaptation & Caching (aiAgent.js, simulatedAgent.js, aiGenerationCache.js)
 ├── JSX Streamer & AST Validator (generatedCodeGenerator.js, generatedCodeValidator.js)
 ├── Telemetry Persistence (telemetryPersistence.js)
 ├── Admin Auth, Sessions & Analytics (adminAuth.js, adminSessions.js, adminRoutes.js, adminAnalytics.js)
 └── MongoDB Driver (database.js -> applications, admin_sessions, telemetry_sessions, adaptation_events)
```

---

## Prerequisites

* **Node.js** `20.9+` (`v22.22.2` verified) and **npm**
* **MongoDB** (MongoDB Atlas or local MongoDB instance)
* **Ollama** (optional for live local LLM inference; safe fallback works offline)
* **Docker Desktop / Docker Engine** (optional, for containerized deployment)

---

## Local Development Setup

### 1. Start Ollama (Optional for Local LLM)
```powershell
ollama pull llama3.2:3b
ollama serve
```
*(If Ollama runs as a Windows background service, `ollama list` confirms the model is available. To run without Ollama, set `AI_PROVIDER=simulated` in `backend/.env`.)*

### 2. Configure and Start the Backend
```powershell
cd backend
Copy-Item .env.example .env
npm install
# Generate an admin scrypt password hash and set ADMIN_USERNAME, ADMIN_PASSWORD_HASH, and MONGODB_URI in backend/.env
node generate-admin-hash.mjs
npm run dev
```
Backend defaults to `http://localhost:4000`.

### 3. Configure and Start the Frontend
Open a second terminal:
```powershell
cd frontend
Copy-Item .env.local.example .env.local
npm install
npm run dev
```
Open `http://localhost:3000` for the adaptive workspace and `http://localhost:3000/admin` for the Admin Console.

---

## API & Socket.IO Reference

### HTTP Endpoints
* `GET /health` — Service, environment, and AI provider/model status.
* `GET /ready` — Dependency readiness check (`database` ping + `ai` `/api/tags` check; `200` or `503`).
* `POST /api/applications` — Validates the 4 application fields (`fullName`, `email`, `employment`, `annualIncome`) and stores the record in MongoDB (`30` req / 15 min).
* `POST /api/generated-code/validate` — Performs Babel AST security validation on JSX source (`20` req / 15 min).
* `POST /api/generated-code/stream` — Streams Ollama-generated JSX tokens as NDJSON with abort support (`5` req / 15 min).
* `POST /api/admin/login` — Authenticates admin credentials (`scrypt`), creates a MongoDB session, and sets an `HttpOnly` cookie (`5` req / 15 min, requires trusted `Origin`).
* `GET /api/admin/me` — Returns current authenticated admin session details.
* `POST /api/admin/logout` — Revokes the session in MongoDB and clears the session cookie.
* `GET /api/admin/applications?page=1&limit=20` — Returns paginated submitted applications (authenticated admins only).
* `GET /api/admin/analytics` — Returns aggregated, anonymized application, telemetry session, and adaptation analytics (authenticated admins only).

### Socket.IO Events
* **Client → Server:** `ui-context`, `telemetry` (capped at 120 events/min/socket), `request-adaptation` (5s cooldown), `reset-session`.
* **Server → Client:** `connection-status`, `load-score`, `adapt-ui`.

---

## Environment Variables

### Backend (`backend/.env`)
| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `4000` | HTTP and Socket.IO port |
| `CLIENT_ORIGIN` | `http://localhost:3000` | Comma-separated allowed origins (HTTPS required when `NODE_ENV=production`) |
| `MONGODB_URI` | *(required in prod)* | MongoDB connection URI (`mongodb://` or `mongodb+srv://`) |
| `ADMIN_USERNAME` | *(required in prod)* | Admin login username (min 3 chars) |
| `ADMIN_PASSWORD_HASH` | *(required in prod)* | `scrypt$<salt>$<hash>` generated via `node generate-admin-hash.mjs` |
| `AI_PROVIDER` | `ollama` | `ollama` or `simulated` |
| `OLLAMA_URL` | `http://127.0.0.1:11434/api/generate` | Ollama generate endpoint |
| `OLLAMA_MODEL` | `llama3.2:3b` | Ollama model tag |
| `AI_TIMEOUT_MS` | `30000` | Wizard adaptation timeout (`1000–120000` ms) |
| `GENERATED_CODE_TIMEOUT_MS` | `90000` | JSX streaming timeout in ms |
| `LOG_LEVEL` | `info` | Pino log level (`fatal`..`silent`) |
| `DNS_SERVERS` | *(optional)* | Comma-separated DNS IPs for MongoDB Atlas SRV lookup |

### Frontend (`frontend/.env.local`)
| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | Backend REST API base URL |
| `NEXT_PUBLIC_SOCKET_URL` | `http://localhost:4000` | Backend Socket.IO server URL |

---

## Testing & Production Builds

```powershell
# Backend unit & integration tests (177 passing tests)
cd backend
npm test

# Frontend validation + component/hook tests (26 passing tests)
cd ..\frontend
npm test

# Frontend production build
npm run build
```

---

## Docker Deployment

`docker-compose.yml` configures both `backend` (with `/health` check) and `frontend` (passing `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SOCKET_URL` as Docker build arguments).

* Store secrets (`MONGODB_URI`, `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`) in `backend/.env` (never commit `.env` files).
* Because `backend/src/config/environment.js` enforces HTTPS `CLIENT_ORIGIN` when `NODE_ENV=production`, either place a TLS reverse proxy in front of the containers and set `CLIENT_ORIGIN=https://your-domain`, or set `NODE_ENV=development` and `CLIENT_ORIGIN=http://localhost:3000` for local HTTP testing:

```powershell
docker compose --env-file ./backend/.env up --build
```

---

## Current Project Verification Status

* **Backend tests:** `177/177` passed (`node --test`).
* **Frontend tests:** `26/26` passed (`node --test` validation tests and Vitest / React Testing Library).
* **Next.js production build:** Successful (`npm run build`).
* **Docker image builds:** Successful in GitHub Actions (backend and multi-stage frontend images).
* **GitHub Actions CI:** Successful (backend tests, frontend tests/build, and Docker validation).
* **Live integration & architecture scope:** Full-stack verification against live MongoDB Atlas and local Ollama (`llama3.2:3b`) confirmed `/ready` (`200`), anonymized `telemetry_sessions` and `adaptation_events` persistence, admin authentication and `GET /api/admin/analytics` aggregations, live AI wizard/JSX adaptation, and sandboxed preview validation. The main adaptive workflow renders `AdaptiveWizard` from AI-generated JSON copy, while `GeneratedCodePreview` is an independent developer sandbox demonstrating live Ollama JSX streaming, AST validation, and iframe isolation.

### Future Scope

These optional improvements are not implemented in the current version and remain future work:

* **Production deployment:** Hosting behind a production TLS reverse proxy with configured `TRUST_PROXY` and HTTPS `CLIENT_ORIGIN` settings.
* **Playwright E2E automation:** Automated end-to-end browser test coverage across adaptive workflows, form submission, and admin analytics.
* **Empirical usability studies:** Controlled user evaluations measuring real-world task efficiency and usability beyond heuristic interaction-friction scores.
