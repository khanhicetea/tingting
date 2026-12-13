# TingTing — Node.js Port (`./node`)

Reference implementation of [../SPEC.md](../SPEC.md) using Node.js (`>= 22.5`), built-in `node:sqlite`, zero external npm dependencies, and a lightweight self-hosted DaisyUI WebUI (zero external CDN requests).

## Setup & Run

```bash
cd node
cp .env.example .env
npm start
```

Server defaults to `http://127.0.0.1:3000`. Open `http://127.0.0.1:3000/web` in your browser and sign in with your `ADMIN_PASSWORD`.

## Run Tests

```bash
cd node
npm test
```

## Docker

Build from the repository root (so `db/schema.sql` is in the build context):

```bash
docker build -f node/Dockerfile -t tingting:latest .
```

Run with persistent SQLite storage mounted at `/data`:

```bash
docker run -d --name tingting \
  -p 3000:3000 \
  -v tingting-data:/data \
  -e API_KEY=change-me-webhook-key \
  -e ADMIN_PASSWORD=change-me-admin-password \
  -e DEFAULT_TIMEZONE=+07:00 \
  -e DEFAULT_CURRENCY=VND \
  tingting:latest
```

Or pull a release image from GitHub Container Registry (`ghcr.io`):

```bash
docker pull ghcr.io/khanhicetea/tingting:latest
```

To publish a new image automatically via GitHub Actions (`.github/workflows/docker-node.yml`), push a tag (e.g. `v1.0.0`) or create a GitHub Release:

```bash
git tag v1.0.0
git push origin v1.0.0
```

## Webhook Examples

```bash
# 1. X-Api-Key header
curl -X POST http://127.0.0.1:3000/webhook/raw \
  -H "X-Api-Key: dev-secret-change-me" \
  -H "Content-Type: text/plain; charset=utf-8" \
  --data-raw 'Thời gian: 09/12/2026 07:47|Tài khoản: 100012345678|Giao dịch: -50,000 VND|Số dư hiện tại: .... VND|Nội dung: 990C00001234ABCD 0000ICBVC000DEMO QR - NGUYEN VAN A chuyen tien; tai iPay'

# 2. Bearer token
curl -X POST http://127.0.0.1:3000/webhook/raw \
  -H "Authorization: Bearer dev-secret-change-me" \
  -H "Content-Type: application/json" \
  -d '{"raw": "..."}'

# 3. Query param
curl -X POST "http://127.0.0.1:3000/webhook/raw?api_key=dev-secret-change-me" \
  -H "Content-Type: text/plain; charset=utf-8" \
  --data-raw '...'
```

## Awaiting Transaction (VietQR + Auto-Webhook) Example

```bash
curl -X POST http://127.0.0.1:3000/api/awaiting-transactions \
  -H "X-Admin-Password: admin-secret-change-me" \
  -H "Content-Type: application/json" \
  -d '{
    "expected_amount": 150000,
    "bank_code": "vietinbank",
    "ttl_seconds": 3600,
    "webhook_url": "https://example.com/payment-callback",
    "webhook_method": "POST",
    "webhook_headers": { "X-Secret": "my-secret" }
  }'
```
