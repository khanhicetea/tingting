# TingTing — Product & Technical Specification

> Personal bank transaction ingestion, AI-assisted regex parsing, and analytics system designed as a multi-runtime monorepo (`./node`, `./php`, `./cloudflare`) sharing one canonical SQLite / Cloudflare D1 schema and HTTP contract.

---

## 1. Goals & Scope

TingTing lets an individual forward raw bank SMS / email / app notifications to a personal webhook, automatically parse them into structured transactions across multiple banks, deduplicate them reliably, and explore balances and cash-flow statistics in a lightweight WebUI.

### Core Workflows
1. **Receive raw bank notifications** via `POST /webhook/raw` secured by an API key.
2. **Audit every webhook delivery** in `hook_events` (`parsed`, `unmatched`, `duplicate`, `error`).
3. **AI-assisted parser onboarding**:
   - In WebUI -> **Hook Events**, user clicks **Copy AI Prompt** on any raw event.
   - User pastes the prompt into any LLM (ChatGPT, Gemini, Claude, etc.).
   - LLM responds with a standardized Bank Parser JSON config.
   - User pastes that JSON into **Settings -> Import Bank Regex**, optionally dry-run tests it against the sample raw text, saves it, and optionally re-parses previously `unmatched` events.
4. **Analyze & manage transactions** in a lightweight self-hosted **DaisyUI WebUI** (zero external CDN requests) with time-range presets, bank breakdowns, search/filters, and amount integer normalization.

---

## 2. Monorepo Structure

```text
tingting/
├── SPEC.md             # Canonical product & technical specification (this file)
├── AGENTS.md           # Agent guide, invariants, and cross-port rules
├── README.md           # Monorepo overview & quickstart
├── db/
│   └── schema.sql      # Canonical SQLite / Cloudflare D1 DDL
├── node/               # Node.js (>=22.5) port using built-in node:sqlite
├── php/                # PHP (>=8.2) port using PDO SQLite
└── cloudflare/         # Cloudflare Workers + D1 port
```

All ports (`./node`, `./php`, `./cloudflare`) MUST implement the exact same:
- Database schema (`db/schema.sql`)
- Authentication rules
- Bank parser JSON format & parsing behavior
- HTTP API contract
- DaisyUI WebUI behavior

---

## 3. Authentication & Security

TingTing strictly separates **Webhook Ingestion** credentials from **Admin WebUI / API** credentials so a leaked SMS/notification forwarder key cannot access or modify admin data.

### Configuration
- `API_KEY`: Shared secret dedicated to `POST /webhook/raw`.
- `ADMIN_PASSWORD`: Password dedicated to logging into the Admin WebUI (`/web`) and calling `/api/*`.
- `SESSION_SECRET` *(optional)*: Extra secret salt for signing session cookies (if omitted, derived via HMAC from `ADMIN_PASSWORD`).
- `SESSION_TTL_SECONDS` *(optional, default `604800` = 7 days)*: Admin session lifetime.
- Fail-closed behavior: if `API_KEY` is empty, `/webhook/*` returns `503`. If `ADMIN_PASSWORD` is empty, `/api/*` returns `503` (unless `ALLOW_UNAUTHENTICATED=true` is explicitly set for local development).

### Webhook Credentials (`/webhook/*`)
Every `/webhook/*` endpoint MUST accept `API_KEY` from any of these three locations (checked in order):
1. Header: `X-Api-Key: <API_KEY>`
2. Header: `Authorization: Bearer <API_KEY>`
3. Query parameter: `?api_key=<API_KEY>`

### Admin WebUI & API Credentials (`/web`, `/api/*`)
- Admin WebUI is served at **`/web`** (`/web`, `/web/`, `/web/app.js`, `/web/vendor/daisyui.min.css`, `/web/vendor/tailwindcss.min.js`).
- `POST /api/auth/login` verifies `{ "password": "..." }` in constant time against `ADMIN_PASSWORD` and sets a stateless signed `HttpOnly` cookie (`tingting_session`, `SameSite=Lax`, `Path=/`, `Secure` over HTTPS).
  - Token format: `<base64url(JSON({ exp }))>.<base64url(HMAC-SHA256(payload, signingKey))>` — stateless and identical across Node, PHP, and Cloudflare Workers without requiring a DB sessions table.
- `POST /api/auth/logout` clears `tingting_session`.
- All other `/api/*` endpoints require either:
  1. Valid signed `tingting_session` cookie, OR
  2. `X-Admin-Password: <ADMIN_PASSWORD>` / `Authorization: Bearer <ADMIN_PASSWORD>` header (for trusted admin scripts).
- A webhook `API_KEY` MUST NOT grant access to `/api/*`.

### Verification Requirements
- Use constant-time comparison (e.g. comparing SHA-256 digests with `timingSafeEqual` / `hash_equals`) to prevent timing attacks.
- Reject invalid/missing credentials with `401 Unauthorized` (`{ "ok": false, "error": "Unauthorized" }`).
- Public endpoints: `GET /health`, `GET /`, `GET /web` (plus `/web/app.js` and `/web/vendor/*`), `POST /api/auth/login`, `POST /api/auth/logout`.
- All untrusted text (raw bank messages, content, sender names, bank txids) MUST be escaped or rendered via `textContent` in the WebUI to prevent XSS.

---

## 4. Database Schema (SQLite / Cloudflare D1)

Canonical DDL lives in [db/schema.sql](./db/schema.sql).

### 4.1 `banks`
Stores per-bank parser configurations imported from AI or edited manually, plus optional receiving account details used for VietQR generation.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Internal ID |
| `bank_code` | `TEXT` | `NOT NULL UNIQUE` | Unique lowercase slug (e.g. `vietinbank`, `vcb`, `tcb`) |
| `bank_name` | `TEXT` | `NOT NULL` | Display name (e.g. `VietinBank`) |
| `bank_bin` | `TEXT` | nullable | Optional 6-digit NAPAS Bank BIN for VietQR (auto-resolved if omitted) |
| `account_number` | `TEXT` | nullable | Receiving bank account number (STK) for VietQR |
| `account_holder` | `TEXT` | nullable | Account holder name (Tên chủ TK, uppercase ASCII recommended) |
| `regex_settings` | `TEXT` | `NOT NULL` | JSON object conforming to Section 5 |
| `sample_raw` | `TEXT` | nullable | Sample raw message used for testing |
| `priority` | `INTEGER` | `NOT NULL DEFAULT 100` | Higher priority is evaluated first |
| `enabled` | `INTEGER` | `NOT NULL DEFAULT 1` | `1` = active, `0` = disabled |
| `ignore_unmatched_events` | `INTEGER` | `NOT NULL DEFAULT 0` | `1` = silently ignore webhooks matching `match_pattern` that fail `extract_pattern` (e.g. OTP/promos); `0` = log them as `error` |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |
| `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |

### 4.2 `hook_events`
Stores every incoming webhook call for observability, AI prompt generation, and re-parsing.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Event ID |
| `raw_text` | `TEXT` | `NOT NULL` | Normalized raw notification text (`\r\n` -> `\n`, trimmed) |
| `raw_hash` | `TEXT` | `NOT NULL` | Hex SHA-256 of `raw_text` (not unique on `hook_events`) |
| `source_ip` | `TEXT` | nullable | Caller IP if available |
| `headers_json` | `TEXT` | nullable | Sanitized subset of request headers (redacting secrets) |
| `status` | `TEXT` | `NOT NULL DEFAULT 'unmatched'` | `parsed` \| `unmatched` \| `duplicate` \| `error` |
| `matched_bank_code` | `TEXT` | nullable | Matched bank's `bank_code` |
| `transaction_id` | `INTEGER` | nullable | Linked `transactions.id` (for `parsed` or `duplicate`) |
| `parsed_json` | `TEXT` | nullable | JSON snapshot of parsed fields |
| `error_message` | `TEXT` | nullable | Error details when `status = 'error'` |
| `received_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |

### 4.3 `transactions`
Stores deduplicated, structured personal bank transactions.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Transaction ID |
| `bank_code` | `TEXT` | `NOT NULL` | Bank slug |
| `bank_name` | `TEXT` | `NOT NULL` | Bank display name |
| `tx_time` | `TEXT` | `NOT NULL` | Normalized ISO-8601 UTC timestamp (`YYYY-MM-DDTHH:mm:ss.sssZ`) |
| `tx_time_raw` | `TEXT` | nullable | Original extracted date/time text |
| `raw_hash` | `TEXT` | `NOT NULL UNIQUE` | Hex SHA-256 of normalized `raw_text` (enforces deduplication) |
| `amount` | `REAL` | `NOT NULL` | Positive magnitude (`>= 0`); integer when normalized |
| `currency` | `TEXT` | `NOT NULL DEFAULT 'VND'` | ISO currency code |
| `direction` | `TEXT` | `NOT NULL CHECK(direction IN ('in','out'))` | `in` (credit/money in) or `out` (debit/money out) |
| `content` | `TEXT` | nullable | Transaction description (`Nội dung`) |
| `code` | `TEXT` | nullable | Special code extracted from `content` via regex |
| `balance` | `REAL` | nullable | Current balance after transaction (null if masked e.g. `....`) |
| `bank_txid` | `TEXT` | nullable | Bank reference / transaction ID |
| `bank_sender` | `TEXT` | nullable | Sender / counterparty name or account |
| `account_number` | `TEXT` | nullable | User's bank account number if present |
| `hook_event_id` | `INTEGER` | nullable | Originating `hook_events.id` |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |
| `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |

### 4.4 `app_settings`
Key-value global settings table.

| Key | Default | Description |
|---|---|---|
| `normalize_amount_integer` | `"true"` | Default amount integer normalization when not overridden by a bank |
| `default_timezone` | `"+07:00"` | Default timezone offset for date parsing & statistics bucketing |
| `default_currency` | `"VND"` | Fallback currency if not captured by regex |
| `ios_shortcut_icloud_url` | `""` | Optional official iCloud Share Link (`https://www.icloud.com/shortcuts/...`) for 1-tap iPhone shortcut installation |
| `ios_shortcut_name` | `"TingTing-Forward"` | Shortcut name invoked by the `shortcuts://run-shortcut` auto-configuration URL scheme (matches `TingTing-Forward.shortcut` filename when imported on iOS) |

### 4.5 `awaiting_transactions`
Stores pre-created expected incoming transfer orders with an active time window, VietQR generation, and automatic outgoing webhook notification upon matching an incoming transaction.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Awaiting transaction ID |
| `code` | `TEXT` | `NOT NULL UNIQUE` | Unique transfer code `X` (caller-provided or auto-generated `Alphanum{12}`) |
| `expected_amount` | `REAL` | `NOT NULL` | Expected incoming transfer amount (`> 0`) |
| `currency` | `TEXT` | `NOT NULL DEFAULT 'VND'` | Currency code |
| `bank_code` | `TEXT` | nullable | Optional bank slug restriction; `NULL` matches any enabled bank |
| `status` | `TEXT` | `NOT NULL DEFAULT 'pending'` | `pending` \| `matched` \| `expired` \| `cancelled` |
| `expires_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC expiration timestamp (default: `created_at + 1 hour`) |
| `webhook_url` | `TEXT` | nullable | Outgoing callback URL triggered when matched |
| `webhook_method` | `TEXT` | `NOT NULL DEFAULT 'POST'` | HTTP method (`POST`, `PUT`, `PATCH`, `GET`) |
| `webhook_headers` | `TEXT` | nullable | JSON object of custom headers sent with the outgoing webhook |
| `matched_transaction_id` | `INTEGER` | nullable | Matched `transactions.id` |
| `matched_hook_event_id` | `INTEGER` | nullable | Matched `hook_events.id` |
| `matched_at` | `TEXT` | nullable | ISO-8601 UTC timestamp when matched |
| `webhook_status` | `INTEGER` | nullable | HTTP status code returned by `webhook_url` |
| `webhook_response` | `TEXT` | nullable | Truncated response body from `webhook_url` |
| `webhook_error` | `TEXT` | nullable | Error message if outgoing webhook failed |
| `webhook_sent_at` | `TEXT` | nullable | ISO-8601 UTC timestamp of outgoing webhook attempt |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |
| `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |

---

## 5. Bank Regex Parser Schema (AI Import Contract)

All regexes MUST be compatible with both JavaScript `RegExp` (ES2018+) and PHP PCRE (`imsu`), using standard named capture groups `(?<name>...)`.

### 5.1 JSON Format (Imported from AI)
```json
{
  "bank_name": "VietinBank",
  "bank_code": "vietinbank",
  "priority": 100,
  "enabled": true,
  "ignore_unmatched_events": false,
  "sample_raw": "Thời gian: 09/12/2026 07:47|Tài khoản: 100012345678|Giao dịch: -50,000 VND|Số dư hiện tại: .... VND|Nội dung: 990C00001234ABCD 0000ICBVC000DEMO QR - NGUYEN VAN A chuyen tien; tai iPay",
  "regex_settings": {
    "match_pattern": "Tài khoản:.*\\|Giao dịch:.*\\|Số dư hiện tại:",
    "flags": "isu",
    "extract_pattern": "Thời gian:\\s*(?<time>[^|]+?)\\|Tài khoản:\\s*(?<account>[^|]+?)\\|Giao dịch:\\s*(?<sign>[+-])?\\s*(?<amount>[\\d.,]+)\\s*(?<currency>[A-Z]{3})?\\|Số dư hiện tại:\\s*(?<balance>[^|]*?)\\|Nội dung:\\s*(?<content>.+)",
    "field_patterns": {
      "bank_txid": "^(?<value>[A-Z0-9]{10,24})\\b",
      "bank_sender": "QR\\s*-\\s*(?<value>[A-Z0-9 ]+?)\\s+(?:chuyen tien|CT|thanh toan)",
      "code": null
    },
    "field_sources": {
      "bank_txid": "content",
      "bank_sender": "content",
      "code": "content"
    },
    "time_format": "DD/MM/YYYY HH:mm",
    "timezone_offset": "+07:00",
    "direction_rules": {
      "in_values": ["+", "in", "credit", "cr", "nhan", "cong"],
      "out_values": ["-", "out", "debit", "dr", "tru", "chi"],
      "default": "out"
    },
    "amount_options": {
      "thousand_separator": "auto",
      "decimal_separator": "auto",
      "normalize_to_integer": true,
      "integer_mode": "round"
    }
  }
}
```

### 5.2 Supported Named Capture Groups in `extract_pattern`
- `amount` (required): numeric string, may include leading `+`/`-`, thousand/decimal separators.
- `sign` or `direction` (optional): `+`, `-`, `in`, `out`, `credit`, `debit`, etc. If omitted, leading sign inside `amount` is inspected; otherwise `direction_rules.default` is used.
- `time` (optional): transaction timestamp string. Parsed via `time_format` (or `auto`). Falls back to `received_at` if missing.
- `currency` (optional): 3-letter currency code. Falls back to `default_currency`.
- `content` (optional): transaction description / memo.
- `balance` (optional): remaining balance. Masked values (e.g., `.... VND`, `***`) parse as `null`.
- `account` or `account_number` (optional): account number.
- `code` (optional): special extracted code.
- `bank_txid` (optional): bank transaction reference ID.
- `bank_sender` (optional): sender/counterparty info.

### 5.3 Secondary Field Patterns (`field_patterns`)
- Any key in `field_patterns` (`code`, `bank_txid`, `bank_sender`, `content`, `account_number`, etc.) runs against `field_sources[key]` (`"content"` by default for `code`, `bank_txid`, `bank_sender`; `"raw"` otherwise).
- Extraction order for a secondary match: `groups.value` -> `groups[key]` -> `match[1]` -> `match[0]`.
- Empty strings are normalized to `null`.

### 5.4 Amount Parsing & Integer Normalization
1. Strip whitespace and non-numeric currency text; keep leading sign (`+`/`-`), digits, `.`, and `,`.
2. If `thousand_separator` / `decimal_separator` are `"auto"`:
   - If both `,` and `.` exist: the last occurring symbol is the decimal separator.
   - If only `,` exists: matches `^\d{1,3}(,\d{3})+$` -> thousand separator; otherwise decimal separator.
   - If only `.` exists: matches `^\d{1,3}(\.\d{3})+$` -> thousand separator; otherwise decimal separator.
3. Convert to positive float magnitude (`Math.abs`).
4. Determine integer normalization:
   - Use `regex_settings.amount_options.normalize_to_integer` if explicitly boolean, else fall back to global `app_settings.normalize_amount_integer`.
   - If enabled, apply `integer_mode`: `"round"` (default), `"trunc"`, `"floor"`, or `"ceil"`.
5. Apply the same number parser to `balance` (returning `null` if no digits are present).

### 5.5 Time Parsing
Supports explicit formats (`DD/MM/YYYY HH:mm`, `DD/MM/YYYY HH:mm:ss`, `DD-MM-YYYY HH:mm:ss`, `YYYY-MM-DD HH:mm:ss`, `HH:mm DD/MM/YYYY`, `HH:mm:ss DD/MM/YYYY`, `ISO`) and `auto` detection. Applies `timezone_offset` (default `+07:00`) when no timezone is embedded in the string and converts to ISO-8601 UTC (`...Z`).

---

## 6. HTTP API Contract

### 6.1 Health
- `GET /health` -> `200 OK` `{ "ok": true, "runtime": "node", "version": "1.0.0" }`

### 6.2 Webhook Ingestion
- `POST /webhook/raw` (Auth required)
  - Accepts `text/plain`, `application/json` (string or object with `raw`/`text`/`message`/`body`/`content`), or `application/x-www-form-urlencoded`.
  - Normalizes `\r\n` -> `\n` and trims outer whitespace. Rejects empty body with `400`.
  - Computes `raw_hash = sha256(raw_text)`.
  - If `transactions.raw_hash` already exists: inserts `hook_events` with `status = 'duplicate'`, returns `200 OK` `{ ok: true, status: "duplicate", duplicate: true, event_id, transaction_id, raw_hash }`.
  - Evaluates enabled banks ordered by `priority DESC, id ASC`:
    - First bank that parses cleanly (`ok = true`): inserts `transactions` and `hook_events` (`status = 'parsed'`), returns `201 Created` `{ ok: true, status: "parsed", event_id, transaction }`.
    - If no bank parsed cleanly, check the highest-priority bank whose `match_pattern` matched:
      - If that bank has `ignore_unmatched_events = true` and `extract_pattern` did not match: skip inserting `hook_events` and return `200 OK` `{ ok: true, status: "ignored", ignored: true, bank_code, raw_hash, event_id: null }`.
      - Otherwise: insert `hook_events` (`status = 'error'`), return `200 OK` `{ ok: true, status: "error", event_id, bank_code, error }`.
    - On no match at all: inserts `hook_events` (`status = 'unmatched'`), returns `202 Accepted` `{ ok: true, status: "unmatched", event_id, raw_hash }`.

### 6.3 Admin Auth
- `POST /api/auth/login` -> `{ "password": "..." }` -> verifies `ADMIN_PASSWORD`, sets `HttpOnly` signed cookie `tingting_session`, returns `{ "ok": true }`.
- `POST /api/auth/logout` -> clears `tingting_session`, returns `{ "ok": true }`.
- `GET /api/auth/check` (Admin auth required) -> `200 OK` `{ "ok": true }`

### 6.4 Transactions
- `GET /api/transactions`
  - Query: `preset`, `from`, `to`, `tz`, `bank_code`, `direction` (`in`|`out`), `q` (matches content, code, bank_txid, bank_sender, account_number), `code`, `page` (default `1`), `limit` (default `50`, max `200`).
  - Returns `{ ok: true, items, pagination: { page, limit, total, total_pages }, totals: { total_in, total_out, net, count } }`.
- `GET /api/transactions/:id` -> `{ ok: true, transaction, hook_event }`.
- `DELETE /api/transactions/:id` -> `{ ok: true, deleted: true }`.

### 6.5 Statistics
- `GET /api/stats`
  - Query: `preset` (`today`, `yesterday`, `7d`, `30d`, `this_month`, `last_month`, `this_year`, `all`, `custom`), `from`, `to`, `tz` (default `+07:00`), `bank_code`.
  - Returns:
    ```json
    {
      "ok": true,
      "range": { "preset": "this_month", "from": "...", "to": "...", "tz": "+07:00", "granularity": "day" },
      "summary": { "total_in": 0, "total_out": 0, "net": 0, "count_in": 0, "count_out": 0, "total_count": 0 },
      "by_bank": [{ "bank_code": "vietinbank", "bank_name": "VietinBank", "total_in": 0, "total_out": 50000, "net": -50000, "count": 1 }],
      "series": [{ "bucket": "2026-12-09", "total_in": 0, "total_out": 50000, "net": -50000, "count": 1 }]
    }
    ```

### 6.6 Hook Events & AI Prompt
- `GET /api/events` -> Query: `status`, `q`, `page`, `limit`.
- `GET /api/events/:id/prompt` -> Returns `{ ok: true, event_id, raw_text, prompt }`.
  - `prompt` is a ready-to-paste instruction for any AI containing the raw text, exact Bank Parser JSON schema, rules for cross-runtime regexes, masked balances, amount options, and sample output format. Crucially, the prompt instructs the AI to **ask the user for the bank name first** if the raw text does not clearly identify the bank—never output placeholder values like `"Unknown"` or `"Không xác định"` in JSON so non-technical users do not have to hand-edit JSON.
- `POST /api/events/:id/reparse` -> Re-evaluates a single hook event against current enabled banks.
- `POST /api/events/simulate` -> Admin-only test ingestion endpoint accepting raw text (`text/plain` or `{ "raw": "..." }`) and executing the exact same pipeline as `POST /webhook/raw` so WebUI can test webhooks without needing `API_KEY`.
- `POST /api/events/reparse-unmatched` -> Re-evaluates all `unmatched` and `error` hook events, returning counts `{ processed, parsed, duplicate, unmatched, error }`.
- `DELETE /api/events/:id` -> Deletes a hook event.

### 6.7 Banks & Settings
- `GET /api/banks` -> Lists all banks ordered by `priority DESC, id ASC` (including `tx_count`, `event_count`, `bank_bin`, `account_number`, and `account_holder`).
- `GET /api/vietqr-banks` -> Lists the official 78-entry VietQR (NAPAS) bank catalog (`bin`, `code`, `shortName`, `name`).
- `POST /api/banks` -> Creates a new bank.
- `PUT /api/banks/:id` -> Updates a bank (including `bank_bin`, `account_number`, `account_holder`, `enabled`, and `ignore_unmatched_events`).
- `POST /api/banks/:id/clean` -> Cleans stored data for a specific bank (keeps bank regex config intact). Body: `{ "scope": "transactions" | "events" | "both" }`. Returns `{ ok: true, bank_code, bank_name, scope, deleted_transactions, deleted_events }`.
- `DELETE /api/banks/:id` -> Deletes a bank.
- `POST /api/banks/import` -> Accepts a Bank JSON object, an array of Bank JSON objects, or `{ "json": "..." }` (tolerating markdown ```json fences). Validates regex syntax and upserts by `bank_code` (preserving existing `account_number` and `account_holder` if omitted).
- `POST /api/banks/test` -> Accepts `{ config, raw_text }` and returns dry-run match & parsed output without writing to DB.
- `GET /api/settings` -> Returns global settings.
- `PUT /api/settings` -> Updates global settings (including `ios_shortcut_icloud_url` and `ios_shortcut_name`).
- `GET /api/ios-shortcut/info` *(Admin Auth)* -> Returns iOS Shortcut quick-setup metadata (`shortcut_name`, `icloud_url`, `fallback_download_url`, `fallback_available`, `api_key_configured`, `recommended_base_url`, and a locally generated `setup_qr_code` PNG data URL pointing to `${base_url}/web#ios-shortcut`). Never returns `API_KEY`.
- `POST /api/ios-shortcut/autoconfig` *(Admin Auth, `Cache-Control: no-store`)* -> Accepts `{ base_url?, shortcut_name? }` and builds the on-demand Apple Shortcuts URL scheme (`shortcuts://run-shortcut?name=...&input=text&text=...`) embedding `{ tingting_setup: true, url: "${base_url}/webhook/raw", api_key: "<API_KEY>" }`, plus a `test_run_url` for one-tap verification from iPhone.
- `GET /web/assets/TingTing-Forward.shortcut` *(Public static asset)* -> Optional fallback Apple-signed `.shortcut` file served with `Content-Type: application/x-shortcut`.

### 6.8 Awaiting Transactions & Auto-Webhook Matching
- `POST /api/awaiting-transactions` *(Admin Auth)*
  - Pre-creates an awaiting incoming transfer order with an active time window (default `3600` seconds = 1 hour).
  - Request JSON:
    ```json
    {
      "code": "OPTIONAL_CODE",
      "expected_amount": 150000,
      "currency": "VND",
      "bank_code": "vietinbank",
      "ttl_seconds": 3600,
      "webhook_url": "https://example.com/payment-callback",
      "webhook_method": "POST",
      "webhook_headers": { "X-Callback-Secret": "secret" }
    }
    ```
    - `code`: optional; if omitted/empty, auto-generated 12-character uppercase alphanumeric string (`Alphanum{12}`).
    - `expected_amount`: required positive number (`> 0`).
    - `bank_code`: optional/nullable; restricts matching to that bank when set.
    - `ttl_seconds` (or `expires_in_minutes` or `expires_at`): optional active duration; defaults to `3600` seconds (1 hour).
    - `webhook_url`, `webhook_method` (default `POST`), `webhook_headers` (JSON object): optional outgoing callback configuration.
  - Response `201 Created`:
    ```json
    {
      "ok": true,
      "code": "A7B9K2M4P6Q8",
      "expected_amount": 150000,
      "currency": "VND",
      "bank_code": "vietinbank",
      "qr_code": "data:image/png;base64,...",
      "qr_payload": "000201010211...",
      "bank_account": { "bank_code": "vietinbank", "bank_name": "VietinBank", "bank_bin": "970415", "account_number": "100012345678", "account_holder": "NGUYEN VAN A" },
      "expires_at": "2026-12-12T15:31:25.000Z",
      "awaiting_transaction": { ... }
    }
    ```
- `GET /api/awaiting-transactions` *(Admin Auth)* — Lists awaiting transactions (auto-expiring overdue `pending` entries). Query: `status`, `bank_code`, `q`, `page`, `limit`.
- `GET /api/awaiting-transactions/:id` *(Admin Auth)* — Returns single awaiting transaction (with regenerated `qr_code` and `qr_payload`).
- `GET /api/awaiting-transactions/code/:code` *(Admin Auth)* — Looks up awaiting transaction by code `X`.
- `POST /api/awaiting-transactions/:id/cancel` *(Admin Auth)* — Cancels a `pending` awaiting transaction.
- `DELETE /api/awaiting-transactions/:id` *(Admin Auth)* — Deletes an awaiting transaction.
- **Automatic Matching on Incoming Webhook (`POST /webhook/raw` / `POST /api/events/simulate`)**:
  - When a new non-duplicate transaction is parsed with `direction === 'in'`, TingTing searches active (`status = 'pending'` and `expires_at >= now`) `awaiting_transactions` where:
    1. `code` matches `transaction.code` or appears in `transaction.content` (case-insensitive),
    2. `transaction.amount === expected_amount`, and
    3. `awaiting.bank_code` is `NULL` or equals `transaction.bank_code`.
  - On match: updates `status = 'matched'`, links `matched_transaction_id` & `matched_hook_event_id`, and dispatches the configured `(webhook_url, webhook_method, webhook_headers)` with JSON body containing the matched awaiting order and transaction details (recording `webhook_status`, `webhook_response`, `webhook_error`, `webhook_sent_at`).

---

## 7. WebUI Specification

- Served at **`/web`** (`GET /web`, `GET /web/`, `GET /web/app.js`, `GET /web/vendor/daisyui.min.css`, `GET /web/vendor/tailwindcss.min.js`).
- Delivered as lightweight static HTML + vanilla ES module JS with vendored local **DaisyUI** and **Tailwind CSS** served directly from `/web/vendor/*` (zero frontend build step, zero external CDN requests) with a custom professional fintech light/dark theme (slate + emerald-teal palette).
- Unauthenticated visitors see a dedicated Admin Password login screen (`POST /api/auth/login` using `HttpOnly` cookie, no credentials stored in `localStorage`).
- Responsive layout supporting Desktop and Mobile, with Light/Dark theme toggle.
- 6 primary views:
  1. **Thống kê (Stats)**: Time presets (`Hôm nay`, `Hôm qua`, `7 ngày`, `30 ngày`, `Tháng này`, `Tháng trước`, `Năm nay`, `Tất cả`, custom dates), KPI cards (Tiền vào / Tiền ra / Ròng / Số GD), interactive SVG bar chart, and per-bank summary table.
  2. **Giao dịch (Transactions)**: Filterable, searchable, paginated table with direction/code badges, detail modal (showing full raw notification), and delete confirmation modal.
  3. **Chờ CK (Awaiting Transactions)**: Filterable list of pre-created awaiting transfer orders (`pending` / `matched` / `expired` / `cancelled`), create order modal with auto-generated `Alphanum{12}` code & webhook callback config, and QR code preview modal (VietQR base64 PNG).
  4. **Hook Events**: Filterable log of incoming webhooks, one-click **Copy AI Prompt** button, **Xem Prompt** modal, **Re-parse** single or all unmatched events, and **Test Webhook** modal to send a raw message directly from UI.
  5. **Cài đặt (Settings)**:
     - **Cài nhanh iOS Shortcut (iOS 27+ App Notification)**: One-tap iCloud Link installation (with configurable `ios_shortcut_icloud_url` + signed `.shortcut` fallback), zero-typing Auto-Config button via `shortcuts://run-shortcut`, one-tap test run from iPhone, desktop-to-iPhone QR code (`/web#ios-shortcut`), and a compact iOS 27+ Notification Automation checklist.
     - Global options (`normalize_amount_integer`, timezone, currency) + Webhook `curl` examples.
     - **Import JSON từ AI** panel with live **Test Regex** preview before saving and one-click **Re-parse unmatched** after saving.
     - Bank list with receiving account configuration (**STK / Tên chủ TK** for VietQR), enable/disable toggle, `ignore_unmatched_events` toggle, edit JSON, clean data, and delete actions.
  6. **LLMs / API**: An `llms.txt`-style Markdown API guide with live Base URL customization, focused integration presets (Full API, Payment Verification & Awaiting Transfers, Webhook Forwarder), one-click **Copy `llms.txt`** and **Download `llms.txt`** actions so users can teach any coding agent how to integrate with TingTing via HTTP API.
