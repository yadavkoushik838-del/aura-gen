# AuraGen — Local Development Guide (Windows PowerShell)

This guide covers setting up, running, testing, and troubleshooting AuraGen locally on Windows using PowerShell.

---

## 1. Prerequisites

* **Node.js** `20.9+` (`v22.x` recommended; check with `node -v` and `npm -v`)
* **MongoDB Atlas** connection string (or local MongoDB server)
* **Ollama** (optional for local AI inference with `llama3.2:3b`)

---

## 2. Install Dependencies

From the project root (`C:\Users\Asus\OneDrive\Desktop\AuraGen-Enterprise-Dev`):

```powershell
# Backend dependencies
cd backend
npm install

# Frontend dependencies
cd ..\frontend
npm install
cd ..
```

---

## 3. Environment Configuration

Never commit `.env` files, passwords, or database URIs to Git.

### Backend (`backend\.env`)
```powershell
cd backend
Copy-Item .env.example .env
```
Generate a secure admin password hash (minimum 12 characters; automatically copied to clipboard):
```powershell
node generate-admin-hash.mjs
```
Edit `backend\.env` and configure:
* `PORT=4000`
* `CLIENT_ORIGIN=http://localhost:3000,http://localhost:3001`
* `MONGODB_URI=<your-mongodb-connection-string>`
* `ADMIN_USERNAME=admin`
* `ADMIN_PASSWORD_HASH=<paste-scrypt-hash-from-clipboard>`
* `AI_PROVIDER=ollama` *(or `simulated` to run without Ollama)*
* `OLLAMA_URL=http://127.0.0.1:11434/api/generate`
* `OLLAMA_MODEL=llama3.2:3b`

### Frontend (`frontend\.env.local`)
```powershell
cd ..\frontend
Copy-Item .env.local.example .env.local
```
Default values in `frontend\.env.local`:
```env
NEXT_PUBLIC_SOCKET_URL=http://localhost:4000
NEXT_PUBLIC_API_URL=http://localhost:4000
```

---

## 4. Configure Ollama (Optional)

If `AI_PROVIDER=ollama`:
```powershell
ollama pull llama3.2:3b
ollama list
```
If Ollama is not running as a Windows background service, start it in a separate terminal:
```powershell
ollama serve
```

---

## 5. Run Frontend and Backend Locally

### Terminal 1 — Backend
```powershell
cd backend
npm run dev
```
Verify backend health endpoints:
* `http://localhost:4000/health` — Returns `{ status: "ok", ... }`
* `http://localhost:4000/ready` — Checks MongoDB and Ollama readiness (`200` when both are reachable, `503` otherwise)

### Terminal 2 — Frontend
```powershell
cd frontend
npm run dev
```
Open:
* Main adaptive workspace: `http://localhost:3000`
* Admin Console: `http://localhost:3000/admin`

---

## 6. Run Tests & Production Builds

```powershell
# Run all 154 backend tests
cd backend
npm test

# Run all 25 frontend tests (validation unit tests + Vitest/RTL)
cd ..\frontend
npm test

# Run frontend production build
npm run build
```

*(Note: `backend\npm test` runs with `NODE_ENV=test` / simulated mocks and does not require live MongoDB Atlas or Ollama. `frontend\npm test` runs fully offline via Vitest and jsdom.)*

---

## 7. Common Troubleshooting

### MongoDB Atlas DNS SRV or TLS Handshake Errors (`ETIMEOUT` / `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR`)
1. Confirm your current public IP address is allowlisted in **MongoDB Atlas → Network Access**.
2. Check local DNS/TLS diagnostics included in `backend`:
   ```powershell
   cd backend
   node scripts\check-dns.mjs
   node scripts\check-mongodb-tls.mjs
   ```
3. If your local ISP DNS cannot resolve Atlas SRV records, uncomment `DNS_SERVERS=8.8.8.8,8.8.4.4` in `backend\.env`.
4. Note: In `NODE_ENV=development`, if MongoDB is unreachable at startup, `server.js` logs a warning and starts without database persistence so frontend telemetry demos can still run; in `NODE_ENV=production`, startup fails fast.

### Ollama Not Reachable or Timing Out
* Confirm `ollama list` shows `llama3.2:3b` and `http://127.0.0.1:11434/api/tags` responds.
* Increase `AI_TIMEOUT_MS` (default `30000` ms) or `GENERATED_CODE_TIMEOUT_MS` (default `90000` ms), or set `AI_PROVIDER=simulated` for deterministic instant responses.

### Admin Login Returns `403` or `503`
* `403 Request origin is not allowed`: Ensure you access the frontend from an origin listed in `CLIENT_ORIGIN` (`http://localhost:3000` or `http://localhost:3001`).
* `503 Administrator authentication is not configured`: Ensure both `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH` (generated via `generate-admin-hash.mjs`) are set in `backend\.env`.

### `npm install` Fails on `$postcss` Reference in Frontend
* `frontend\package.json` pins `"overrides": { "postcss": "^8.5.32" }` explicitly to avoid npm 10 `$postcss` resolution errors. Keep `"^8.5.32"` if adding dependencies.
