# AGENTS.md — Engineering & Porting Guide for TingTing

This repository is a multi-runtime monorepo for **TingTing** (personal bank transaction manager). Always treat [SPEC.md](./SPEC.md) and [db/schema.sql](./db/schema.sql) as the single source of truth.

---

## 1. Repository Layout

- `SPEC.md` — Canonical product & technical specification. Update this FIRST when changing API contracts, parser schema, or DB columns.
- `AGENTS.md` — This guide.
- `db/schema.sql` — Canonical SQLite / Cloudflare D1 schema. Every runtime port MUST run against this exact schema.
- `node/` — Reference implementation in Node.js (ESM, Node >= 22.5, built-in `node:sqlite`, zero external npm dependencies required).
- `php/` — Port in PHP (>= 8.2, PDO SQLite). Must maintain full feature & API parity with `node/`.
- `cloudflare/` — Port in Cloudflare Workers + D1. Must maintain full feature & API parity with `node/`.

---

## 2. Core Invariants (Must Hold Across All Ports)

1. **Webhook Idempotency & Deduplication**
   - Always normalize raw input text (`\r\n` -> `\n`, then `.trim()`).
   - Compute `raw_hash = lowercase hex SHA-256(normalized_raw_text)`.
   - `transactions.raw_hash` MUST remain `UNIQUE`.
   - Duplicate webhook deliveries MUST be logged in `hook_events` with `status = 'duplicate'` and return HTTP `200` (not `500` or `409`) so SMS/notification forwarders do not retry infinitely.
2. **Separated Authentication (Webhook vs Admin WebUI)**
   - `/webhook/raw` uses `API_KEY` via `X-Api-Key` header, `Authorization: Bearer <key>`, or `?api_key=<key>` query param.
   - Admin WebUI lives at `/web` and authenticates `/api/*` via `ADMIN_PASSWORD` + stateless HMAC-SHA256 signed `HttpOnly` cookie (`tingting_session`) (or `X-Admin-Password` / `Bearer <ADMIN_PASSWORD>` header for scripts).
   - Webhook `API_KEY` MUST NOT unlock `/api/*`.
   - Always compare secrets and HMAC signatures in constant time.
   - Redact `x-api-key`, `x-admin-password`, `authorization`, and `cookie` headers before storing `hook_events.headers_json`.
3. **Cross-Runtime Regex Compatibility**
   - Bank parser regexes MUST work identically in JavaScript (`RegExp`) and PHP (`preg_match`).
   - Use standard named capture groups `(?<name>...)` and flags within `[imsu]`.
   - Never require runtime-specific regex extensions.
4. **Amount & Balance Parsing**
   - Store `transactions.amount` as a **positive** number (`>= 0`) and represent sign via `direction` (`'in'` | `'out'`).
   - Support `normalize_to_integer` at both bank level (`regex_settings.amount_options.normalize_to_integer`) and global level (`app_settings.normalize_amount_integer`), with bank-level boolean taking precedence when explicitly specified.
   - Masked balances (e.g., `.... VND`, `***`) MUST parse to `null`, never `0` and never throw an error.
5. **SQLite / Cloudflare D1 Compatibility**
   - Avoid SQLite features unsupported by Cloudflare D1 (e.g., custom C extensions, filesystem PRAGMAs inside `db/schema.sql`). Keep runtime-specific PRAGMAs (like `PRAGMA journal_mode = WAL;`) in the Node/PHP DB bootstrap, NOT in `db/schema.sql`.
   - Store timestamps as ISO-8601 UTC strings (`YYYY-MM-DDTHH:mm:ss.sssZ`) so lexical ordering equals chronological ordering in SQLite.
6. **Lightweight WebUI & Security**
   - Keep WebUI zero-build and 100% self-hosted (plain HTML + vanilla ES module JS + vendored local DaisyUI/Tailwind under `/web/vendor/*`, zero external CDN requests).
   - Never inject untrusted webhook/transaction fields into raw `innerHTML`; always escape HTML or set `.textContent`.
   - Use native `<dialog>` elements with `overscroll-behavior: contain` and `closedby="any"` (plus pointer-bounds fallback when `closedBy` is unsupported).

---

## 3. Working on `./node` (Reference Implementation)

- Runtime: Node.js `>= 22.5` (uses built-in `node:sqlite`, `node:http`, `node:crypto`, `node:test`).
- Start dev server:
  ```bash
  cd node
  cp .env.example .env
  npm start
  ```
- Run tests:
  ```bash
  cd node
  npm test
  ```
- When updating the WebUI in `node/public/`, keep API calls strictly aligned with `SPEC.md` so the exact same `index.html` and `app.js` can be reused in `./php` and `./cloudflare`.

---

## 4. Porting Checklist (for `./php` and `./cloudflare`)

Before marking a port complete, verify:
- [ ] Executes `db/schema.sql` cleanly on fresh SQLite / D1.
- [ ] Passes webhook auth tests for `X-Api-Key`, `Bearer`, `?api_key=` and rejects wrong/missing keys (`401`).
- [ ] Passes admin auth tests (`POST /api/auth/login` sets `HttpOnly` cookie, `POST /api/auth/logout` clears it, webhook `API_KEY` is rejected on `/api/*`), and serves WebUI at `/web`.
- [ ] Parses the reference VietinBank sample message identically to `./node`:
  ```text
  Thời gian: 09/12/2026 07:47|Tài khoản: 100012345678|Giao dịch: -50,000 VND|Số dư hiện tại: .... VND|Nội dung: 990C00001234ABCD 0000ICBVC000DEMO QR - NGUYEN VAN A chuyen tien; tai iPay
  ```
  Expected fields: `direction = "out"`, `amount = 50000`, `currency = "VND"`, `balance = null`, `account_number = "100012345678"`, `tx_time = "2026-12-09T00:47:00.000Z"`, `bank_txid = "990C00001234ABCD"`, `bank_sender = "NGUYEN VAN A"`.
- [ ] Handles duplicate `POST /webhook/raw` by logging `status = "duplicate"` and keeping only 1 row in `transactions`.
- [ ] Supports `GET /api/events/:id/prompt` (instructing AI to ask for bank name if unclear), `POST /api/banks/import` (including fenced markdown JSON), `POST /api/banks/test`, `ignore_unmatched_events` per bank, `POST /api/banks/:id/clean`, and `POST /api/events/reparse-unmatched`.
- [ ] Serves the DaisyUI WebUI and passes all API interactions.
