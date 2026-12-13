# TingTing

Personal bank transaction manager powered by raw webhook ingestion, AI-assisted multi-bank regex onboarding, SQLite/D1 storage, and a lightweight DaisyUI CDN WebUI.

## Structure

- [SPEC.md](./SPEC.md) — Product & Technical Specification
- [AGENTS.md](./AGENTS.md) — Engineering & Porting Guide
- [db/schema.sql](./db/schema.sql) — Canonical SQLite / Cloudflare D1 Schema
- [./node](./node) — **Node.js port** (ready to run, zero npm dependencies, Node >= 22.5)
- [./php](./php) — PHP port (planned)
- [./cloudflare](./cloudflare) — Cloudflare Workers + D1 port (planned)

## Quickstart (`./node`)

```bash
cd node
cp .env.example .env
npm start
```

Open `http://localhost:3000/web` in your browser and sign in with your `ADMIN_PASSWORD` (default in `.env.example` is `admin-secret-change-me`).

Send a test webhook:

```bash
curl -X POST http://localhost:3000/webhook/raw \
  -H "X-Api-Key: dev-secret-change-me" \
  -H "Content-Type: text/plain; charset=utf-8" \
  --data-raw 'Thời gian: 09/12/2026 07:47|Tài khoản: 100012345678|Giao dịch: -50,000 VND|Số dư hiện tại: .... VND|Nội dung: 990C00001234ABCD 0000ICBVC000DEMO QR - NGUYEN VAN A chuyen tien; tai iPay'
```

## Docker (`./node`)

Build from the repository root (required so `db/schema.sql` is included):

```bash
docker build -f node/Dockerfile -t tingting:latest .
docker run -d --name tingting \
  -p 3000:3000 \
  -v tingting-data:/data \
  -e API_KEY=change-me-webhook-key \
  -e ADMIN_PASSWORD=change-me-admin-password \
  tingting:latest
```

Pushing a version tag (e.g. `git tag v1.0.0 && git push origin v1.0.0`) automatically runs tests and publishes multi-arch (`linux/amd64`, `linux/arm64`) images to GitHub Container Registry (`ghcr.io/khanhicetea/tingting`) via [.github/workflows/docker-node.yml](./.github/workflows/docker-node.yml).
