# TingTing — Cloudflare Workers + D1 Port

Full feature & API parity port of TingTing running serverlessly on **Cloudflare Workers + Cloudflare D1** (SQLite at the edge) + **Workers Static Assets**, following [../SPEC.md](../SPEC.md), [../AGENTS.md](../AGENTS.md), and [../db/schema.sql](../db/schema.sql).

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/khanhicetea/tingting/tree/main/cloudflare)

## 1-Click Deploy to Cloudflare

Click the **Deploy to Cloudflare** button above. Cloudflare will automatically:
1. Clone/fork the `./cloudflare` Worker project.
2. Provision a **Cloudflare D1** database (`DB`) and apply [`migrations/0001_init.sql`](./migrations/0001_init.sql).
3. Prompt you to set the required secrets (`API_KEY`, `ADMIN_PASSWORD`, and optional `SESSION_SECRET`).
4. Deploy the Worker + self-hosted DaisyUI WebUI (`/web`) with automatic HTTPS.

## Workers Git Builds (Existing Repo)

If you connect your existing repo directly in Cloudflare Dashboard (**Workers & Pages → Import a repository** with **Root directory** = `cloudflare`) without committing your personal `database_id` into `wrangler.jsonc`:

1. Add a **Build variable** `D1_DATABASE_ID` = your D1 database UUID (and optionally `D1_DATABASE_NAME` / `WORKER_NAME`).
2. Set the **Deploy command** to `npm run deploy`.

`scripts/deploy.mjs` will inject `D1_DATABASE_ID` at deploy time, apply D1 migrations, and run `wrangler deploy --keep-vars`.

## Manual CLI Deployment

```bash
cd cloudflare
npm install

# 1. Create a D1 database and paste its database_id into wrangler.jsonc
npx wrangler d1 create tingting-db

# 2. Apply schema migrations to remote D1
npm run db:migrations:apply

# 3. Configure required secrets
npx wrangler secret put API_KEY
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET # optional

# 4. Deploy Worker + static assets
npx wrangler deploy
```

## Local Development & Testing

```bash
cd cloudflare
npm install
cp .dev.vars.example .dev.vars
# Edit .dev.vars with your local API_KEY and ADMIN_PASSWORD

# Apply D1 migrations locally
npm run db:migrations:local

# Start local dev server (http://127.0.0.1:8787)
npm run dev
```

Run the full E2E test suite (runs against local `workerd` + D1 + Workers Static Assets):

```bash
npm test
```

## Syncing Shared Code, Assets & Schema

Canonical shared JS modules live in [`../shared`](../shared) (`app.js`, `auth.js`, `parser.js`, `prompt.js`, `qr.js`, `utils.js`). To keep `./cloudflare` 100% self-contained for the 1-click **Deploy to Cloudflare** button, mirror changes into `./cloudflare` whenever `shared/`, `db/schema.sql`, or `node/public/` is updated:

```bash
npm run sync
npm run sync:check # verify zero drift
```
