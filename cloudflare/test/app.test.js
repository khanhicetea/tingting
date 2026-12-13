import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { unstable_startWorker } from 'wrangler';
import { buildVietQrPayload, resolveBankBin } from '../src/shared/qr.js';
import { sha256Hex } from '../src/shared/utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CF_ROOT = path.resolve(__dirname, '..');

const WEBHOOK_API_KEY = 'webhook-super-secret-key';
const ADMIN_PASSWORD = 'admin-vault-password-2026';

const VIETINBANK_RAW =
  'Thời gian: 09/12/2026 07:47|Tài khoản: 100012345678|Giao dịch: -50,000 VND|Số dư hiện tại: .... VND|Nội dung: 990C00001234ABCD 0000ICBVC000DEMO QR - NGUYEN VAN A chuyen tien; tai iPay';

const VIETINBANK_JSON = {
  bank_name: 'VietinBank',
  bank_code: 'vietinbank',
  priority: 100,
  enabled: true,
  sample_raw: VIETINBANK_RAW,
  regex_settings: {
    match_pattern: 'Tài khoản:.*\\|Giao dịch:.*\\|Số dư hiện tại:',
    flags: 'isu',
    extract_pattern:
      'Thời gian:\\s*(?<time>[^|]+?)\\|Tài khoản:\\s*(?<account>[^|]+?)\\|Giao dịch:\\s*(?<sign>[+-])?\\s*(?<amount>[\\d.,]+)\\s*(?<currency>[A-Z]{3})?\\|Số dư hiện tại:\\s*(?<balance>[^|]*?)\\|Nội dung:\\s*(?<content>.+)',
    field_patterns: {
      bank_txid: '^(?<value>[A-Z0-9]{10,24})\\b',
      bank_sender: 'QR\\s*-\\s*(?<value>[A-Z0-9 ]+?)\\s+(?:chuyen tien|CT|thanh toan)',
      code: '(?<value>(?:DH|ORD|INV|BK)[A-Z0-9]{4,20})',
    },
    field_sources: {
      bank_txid: 'content',
      bank_sender: 'content',
      code: 'content',
    },
    time_format: 'DD/MM/YYYY HH:mm',
    timezone_offset: '+07:00',
    direction_rules: {
      in_values: ['+', 'in', 'credit', 'cr', 'nhan', 'cong'],
      out_values: ['-', 'out', 'debit', 'dr', 'tru', 'chi'],
      default: 'out',
    },
    amount_options: {
      thousand_separator: 'auto',
      decimal_separator: 'auto',
      normalize_to_integer: true,
      integer_mode: 'round',
    },
  },
};

describe('TingTing Cloudflare Workers + D1 Port E2E', () => {
  let worker;
  let persistDir;
  let baseUrl;
  let adminCookie = '';

  before(async () => {
    persistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tingting-cf-d1-'));

    // Apply D1 migrations cleanly into isolated local persist directory
    const wranglerBin = path.join(CF_ROOT, 'node_modules', '.bin', 'wrangler');
    execFileSync(
      wranglerBin,
      ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persistDir],
      {
        cwd: CF_ROOT,
        stdio: 'pipe',
        env: { ...process.env, CI: '1', WRANGLER_HIDE_BANNER: 'true' },
      },
    );

    worker = await unstable_startWorker({
      config: path.join(CF_ROOT, 'wrangler.jsonc'),
      dev: {
        persist: persistDir,
        logLevel: 'error',
        inspector: false,
        liveReload: false,
        server: {
          hostname: '127.0.0.1',
          port: 0,
        },
      },
      bindings: {
        API_KEY: { type: 'plain_text', value: WEBHOOK_API_KEY },
        ADMIN_PASSWORD: { type: 'plain_text', value: ADMIN_PASSWORD },
        SESSION_SECRET: { type: 'plain_text', value: 'test-session-secret' },
      },
    });

    await worker.ready;
    const workerUrl = await worker.url;
    baseUrl = workerUrl.toString().replace(/\/$/, '');
  });

  after(async () => {
    if (worker) {
      await worker.dispose();
    }
    if (persistDir) {
      fs.rmSync(persistDir, { recursive: true, force: true });
    }
  });

  it('serves /health, root JSON, and Admin WebUI at /web without auth', async () => {
    const rootJson = await fetch(`${baseUrl}/`).then((r) => r.json());
    assert.equal(rootJson.ok, true);
    assert.equal(rootJson.service, 'tingting');
    assert.equal(rootJson.runtime, 'cloudflare');
    assert.equal(rootJson.web, '/web');

    const health = await fetch(`${baseUrl}/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.runtime, 'cloudflare');
    assert.equal(health.webhook_auth_configured, true);
    assert.equal(health.admin_auth_configured, true);

    const htmlRes = await fetch(`${baseUrl}/web`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /tingting-light/);
    assert.match(html, /tab-llms/);
    assert.match(html, /llms-doc-code/);
    assert.match(html, /\/web\/app\.js/);
    assert.match(html, /\/web\/vendor\/daisyui\.min\.css/);
    assert.match(html, /\/web\/vendor\/tailwindcss\.min\.js/);
    assert.doesNotMatch(html, /cdn\.jsdelivr\.net|cdn\.tailwindcss\.com|fonts\.googleapis\.com/);

    const jsRes = await fetch(`${baseUrl}/web/app.js`);
    assert.equal(jsRes.status, 200);

    const daisyRes = await fetch(`${baseUrl}/web/vendor/daisyui.min.css`);
    assert.equal(daisyRes.status, 200);
    assert.match(daisyRes.headers.get('content-type') || '', /text\/css/);
    assert.match(daisyRes.headers.get('cache-control') || '', /immutable/);
    assert.ok((await daisyRes.text()).length > 10000);

    const twRes = await fetch(`${baseUrl}/web/vendor/tailwindcss.min.js`);
    assert.equal(twRes.status, 200);
    assert.match(twRes.headers.get('content-type') || '', /javascript/);
    assert.ok((await twRes.text()).length > 10000);
  });

  it('strictly separates Webhook API_KEY from Admin WebUI ADMIN_PASSWORD + HttpOnly cookie session', async () => {
    // Unauthenticated /api/auth/check -> 401
    assert.equal((await fetch(`${baseUrl}/api/auth/check`)).status, 401);

    // Webhook API_KEY MUST NOT unlock /api/*
    assert.equal(
      (await fetch(`${baseUrl}/api/auth/check`, { headers: { 'X-Api-Key': WEBHOOK_API_KEY } })).status,
      401,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/check`, {
          headers: { Authorization: `Bearer ${WEBHOOK_API_KEY}` },
        })
      ).status,
      401,
    );

    // Wrong admin password -> 401
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    assert.equal(badLogin.status, 401);

    // Correct admin password -> 200 + HttpOnly signed cookie
    const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASSWORD }),
    });
    assert.equal(goodLogin.status, 200);
    const setCookie = goodLogin.headers.get('set-cookie') || '';
    assert.match(setCookie, /tingting_session=[^;]+/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);

    adminCookie = setCookie.split(';')[0];

    // Cookie unlocks /api/auth/check
    const checkWithCookie = await fetch(`${baseUrl}/api/auth/check`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(checkWithCookie.status, 200);

    // Tampered cookie -> 401
    const tampered = await fetch(`${baseUrl}/api/auth/check`, {
      headers: { Cookie: `${adminCookie}tampered` },
    });
    assert.equal(tampered.status, 401);

    // Webhook rejects ADMIN_PASSWORD
    const whBad = await fetch(`${baseUrl}/webhook/raw`, {
      method: 'POST',
      headers: { 'X-Api-Key': ADMIN_PASSWORD },
      body: 'test',
    });
    assert.equal(whBad.status, 401);

    // Logout clears cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get('set-cookie') || '', /Max-Age=0/i);
  });

  it('full AI onboarding flow: unmatched webhook -> copy AI prompt -> test & import JSON -> reparse -> deduplicate', async () => {
    // 1. Send raw webhook via ?api_key= before VietinBank is configured
    const wh1Res = await fetch(
      `${baseUrl}/webhook/raw?api_key=${encodeURIComponent(WEBHOOK_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: VIETINBANK_RAW,
      },
    );
    assert.equal(wh1Res.status, 202);
    const wh1 = await wh1Res.json();
    assert.equal(wh1.status, 'unmatched');
    assert.equal(wh1.raw_hash, sha256Hex(VIETINBANK_RAW));

    // 2. Get AI prompt for this hook event using Admin session cookie
    const promptRes = await fetch(`${baseUrl}/api/events/${wh1.event_id}/prompt`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    assert.equal(promptRes.ok, true);
    assert.ok(promptRes.prompt.includes(VIETINBANK_RAW));
    assert.ok(promptRes.prompt.includes('regex_settings'));
    assert.ok(promptRes.prompt.includes('HỎI LẠI TÔI NGAY'));
    assert.ok(promptRes.prompt.includes('Không xác định'));

    // 3. Dry-run test AI JSON before importing
    const testRes = await fetch(`${baseUrl}/api/banks/test`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: VIETINBANK_JSON, raw_text: VIETINBANK_RAW }),
    }).then((r) => r.json());
    assert.equal(testRes.matched, true);
    assert.equal(testRes.ok, true);
    assert.equal(testRes.transaction.amount, 50000);
    assert.equal(testRes.transaction.direction, 'out');
    assert.equal(testRes.transaction.balance, null);
    assert.equal(testRes.transaction.bank_txid, '990C00001234ABCD');
    assert.equal(testRes.transaction.bank_sender, 'NGUYEN VAN A');
    assert.equal(testRes.transaction.account_number, '100012345678');
    assert.equal(testRes.transaction.tx_time, '2026-12-09T00:47:00.000Z');

    // 4. Import AI JSON wrapped in markdown code fences
    const fencedAiResponse = '```json\n' + JSON.stringify(VIETINBANK_JSON, null, 2) + '\n```';
    const importRes = await fetch(`${baseUrl}/api/banks/import`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ json: fencedAiResponse }),
    }).then((r) => r.json());
    assert.equal(importRes.ok, true);
    assert.equal(importRes.count, 1);

    // 5. Re-parse unmatched events
    const reparseRes = await fetch(`${baseUrl}/api/events/reparse-unmatched`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    assert.equal(reparseRes.processed, 1);
    assert.equal(reparseRes.parsed, 1);

    // 6. Send duplicate raw text via Bearer API_KEY -> deduplicated
    const dupRes = await fetch(`${baseUrl}/webhook/raw`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${WEBHOOK_API_KEY}`,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      body: `${VIETINBANK_RAW}\n`,
    });
    assert.equal(dupRes.status, 200);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.status, 'duplicate');
    assert.equal(dupBody.duplicate, true);

    // Verify transactions list still has exactly 1 row
    const txList = await fetch(`${baseUrl}/api/transactions`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    assert.equal(txList.pagination.total, 1);
    assert.equal(txList.items[0].amount, 50000);
    assert.equal(txList.items[0].balance, null);
  });

  it('supports multiple banks, admin simulate endpoint, code extraction, and decimal vs integer normalization', async () => {
    const bank2 = {
      bank_name: 'Mercury USD',
      bank_code: 'mercury',
      priority: 90,
      enabled: true,
      regex_settings: {
        match_pattern: '^MERCURY\\|',
        flags: 'isu',
        extract_pattern:
          '^MERCURY\\|(?<time>[^|]+)\\|(?<sign>[+-])(?<amount>[\\d.,]+)\\s*(?<currency>[A-Z]{3})\\|BAL:(?<balance>[\\d.,]+)\\|REF:(?<bank_txid>[^|]+)\\|FROM:(?<bank_sender>[^|]+)\\|NOTE:(?<content>.+)$',
        field_patterns: {
          code: '(?<value>INV[0-9]{4,10})',
        },
        field_sources: {
          code: 'content',
        },
        time_format: 'YYYY-MM-DD HH:mm:ss',
        timezone_offset: '+07:00',
        amount_options: {
          thousand_separator: ',',
          decimal_separator: '.',
          normalize_to_integer: false,
        },
      },
    };

    const imp = await fetch(`${baseUrl}/api/banks/import`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(bank2),
    });
    assert.equal(imp.status, 200);

    // Send a JSON payload webhook for Bank 2 using X-Api-Key
    const wh = await fetch(`${baseUrl}/webhook/raw`, {
      method: 'POST',
      headers: { 'X-Api-Key': WEBHOOK_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        raw: 'MERCURY|2026-12-10 14:30:00|+1,250.75 USD|BAL:9,500.50|REF:MRC99881|FROM:ACME CORP|NOTE:Payment for INV202609 thank you',
      }),
    });
    assert.equal(wh.status, 201);
    const body = await wh.json();
    assert.equal(body.status, 'parsed');
    assert.equal(body.transaction.amount, 1250.75);
    assert.equal(body.transaction.code, 'INV202609');

    // Admin simulate endpoint (/api/events/simulate) for WebUI testing without API_KEY
    const sim = await fetch(`${baseUrl}/api/events/simulate`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'text/plain' },
      body: 'Thời gian: 10/12/2026 10:15|Tài khoản: 100012345678|Giao dịch: +150,000.60 VND|Số dư hiện tại: 2,500,000 VND|Nội dung: 990A123456789012 QR - NGUYEN VAN A chuyen tien DH99881',
    });
    assert.equal(sim.status, 201);
    const bodyIn = await sim.json();
    assert.equal(bodyIn.transaction.direction, 'in');
    assert.equal(bodyIn.transaction.amount, 150001);
    assert.equal(bodyIn.transaction.code, 'DH99881');

    // Check /api/stats
    const stats = await fetch(`${baseUrl}/api/stats?preset=all`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    assert.equal(stats.summary.total_count, 3);
    assert.equal(stats.by_bank.length, 2);
  });

  it('supports per-bank ignore_unmatched_events (default false) and per-bank clean (transactions/events/both)', async () => {
    const banksBefore = await fetch(`${baseUrl}/api/banks`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    const mercury = banksBefore.items.find((b) => b.bank_code === 'mercury');
    const vietinbank = banksBefore.items.find((b) => b.bank_code === 'vietinbank');
    assert.ok(mercury && vietinbank);
    assert.equal(mercury.ignore_unmatched_events, false);
    assert.equal(mercury.tx_count, 1);
    assert.equal(mercury.event_count, 1);

    // With ignore_unmatched_events = false, non-transaction matching MERCURY| is logged as error
    const otp1 = await fetch(`${baseUrl}/webhook/raw`, {
      method: 'POST',
      headers: { 'X-Api-Key': WEBHOOK_API_KEY, 'Content-Type': 'text/plain' },
      body: 'MERCURY|OTP code is 492811 do not share',
    }).then((r) => r.json());
    assert.equal(otp1.status, 'error');
    assert.ok(otp1.event_id);

    // Enable ignore_unmatched_events = true for mercury
    const upd = await fetch(`${baseUrl}/api/banks/${mercury.id}`, {
      method: 'PUT',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ignore_unmatched_events: true }),
    }).then((r) => r.json());
    assert.equal(upd.bank.ignore_unmatched_events, true);

    const eventsBeforeIgnore = await fetch(`${baseUrl}/api/events`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());

    // Now unmatched MERCURY| notification is silently ignored without creating a hook_event
    const otp2Res = await fetch(`${baseUrl}/webhook/raw`, {
      method: 'POST',
      headers: { 'X-Api-Key': WEBHOOK_API_KEY, 'Content-Type': 'text/plain' },
      body: 'MERCURY|Security login alert from Safari',
    });
    assert.equal(otp2Res.status, 200);
    const otp2 = await otp2Res.json();
    assert.equal(otp2.status, 'ignored');
    assert.equal(otp2.ignored, true);
    assert.equal(otp2.event_id, null);

    const eventsAfterIgnore = await fetch(`${baseUrl}/api/events`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    assert.equal(eventsAfterIgnore.pagination.total, eventsBeforeIgnore.pagination.total);

    // Invalid clean scope -> 400
    const badClean = await fetch(`${baseUrl}/api/banks/${mercury.id}/clean`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'invalid' }),
    });
    assert.equal(badClean.status, 400);

    // Clean only transactions of mercury
    const cleanTx = await fetch(`${baseUrl}/api/banks/${mercury.id}/clean`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'transactions' }),
    }).then((r) => r.json());
    assert.equal(cleanTx.ok, true);
    assert.equal(cleanTx.deleted_transactions, 1);
    assert.equal(cleanTx.deleted_events, 0);

    // Clean only events of mercury (should delete 2: 1 parsed + 1 error)
    const cleanEv = await fetch(`${baseUrl}/api/banks/${mercury.id}/clean`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'events' }),
    }).then((r) => r.json());
    assert.equal(cleanEv.ok, true);
    assert.equal(cleanEv.deleted_transactions, 0);
    assert.equal(cleanEv.deleted_events, 2);

    // VietinBank data must remain untouched until we clean it with scope='both'
    const banksMid = await fetch(`${baseUrl}/api/banks`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    const vtbMid = banksMid.items.find((b) => b.bank_code === 'vietinbank');
    assert.equal(vtbMid.tx_count, 2);
    assert.ok(vtbMid.event_count >= 2);

    const cleanBoth = await fetch(`${baseUrl}/api/banks/${vietinbank.id}/clean`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'both' }),
    }).then((r) => r.json());
    assert.equal(cleanBoth.ok, true);
    assert.equal(cleanBoth.deleted_transactions, 2);
    assert.ok(cleanBoth.deleted_events >= 2);

    // Both bank configs still exist after cleaning data
    const banksEnd = await fetch(`${baseUrl}/api/banks`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    assert.equal(banksEnd.items.length, 2);
    assert.equal(banksEnd.items.every((b) => b.tx_count === 0 && b.event_count === 0), true);
  });

  it('supports bank account config (STK / account_holder), VietQR PNG generation, awaiting_transactions, and auto-webhook dispatch', async () => {
    // 1. Exact VietQR payload check against reference vector & official VietQR BINs
    const exactVietQr = buildVietQrPayload({
      bankBin: '970415',
      accountNumber: '123456789',
      amount: 1234567,
      description: 'NOIDUNG',
    });
    assert.equal(
      exactVietQr,
      '00020101021138530010A0000007270123000697041501091234567890208QRIBFTTA5303704540712345675802VN62110807NOIDUNG630478B1',
    );
    assert.equal(resolveBankBin('timo'), '963388');
    assert.equal(resolveBankBin('momo'), '971025');
    assert.equal(resolveBankBin('bvbank'), '970454');

    const vqBanks = await fetch(`${baseUrl}/api/vietqr-banks`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    assert.equal(vqBanks.ok, true);
    assert.equal(vqBanks.items.length, 78);

    // 2. Configure STK / account_holder on VietinBank via PUT /api/banks/:id
    const banksList = await fetch(`${baseUrl}/api/banks`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    const vietinbank = banksList.items.find((b) => b.bank_code === 'vietinbank');
    assert.ok(vietinbank);

    const updBank = await fetch(`${baseUrl}/api/banks/${vietinbank.id}`, {
      method: 'PUT',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        account_number: '123456789',
        account_holder: 'NGUYEN VAN A',
      }),
    }).then((r) => r.json());
    assert.equal(updBank.ok, true);
    assert.equal(updBank.bank.account_number, '123456789');
    assert.equal(updBank.bank.account_holder, 'NGUYEN VAN A');
    assert.equal(updBank.bank.bank_bin, '970415');

    // Re-importing regex JSON without account fields preserves account_number & account_holder
    const reimport = await fetch(`${baseUrl}/api/banks/import`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(VIETINBANK_JSON),
    }).then((r) => r.json());
    assert.equal(reimport.results[0].bank.account_number, '123456789');
    assert.equal(reimport.results[0].bank.account_holder, 'NGUYEN VAN A');

    // 3. Spin up a local callback server to capture outgoing webhooks
    const receivedCallbacks = [];
    const callbackServer = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        receivedCallbacks.push({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: body ? JSON.parse(body) : null,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ received: true }));
      });
    });
    await new Promise((resolve) => callbackServer.listen(0, '127.0.0.1', resolve));
    const cbUrl = `http://127.0.0.1:${callbackServer.address().port}/payment-hook`;

    try {
      // 4. Create awaiting transaction WITHOUT code -> auto-generates Alphanum{12}, default 1h TTL, VietQR PNG base64
      const createRes1 = await fetch(`${baseUrl}/api/awaiting-transactions`, {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_amount: 250000,
          bank_code: 'vietinbank',
          webhook_url: cbUrl,
          webhook_method: 'POST',
          webhook_headers: { 'X-Callback-Token': 'secret-cb-123' },
        }),
      });
      assert.equal(createRes1.status, 201);
      const aw1 = await createRes1.json();
      assert.equal(aw1.ok, true);
      assert.match(aw1.code, /^[A-Z0-9]{12}$/);
      assert.equal(aw1.expected_amount, 250000);
      assert.equal(aw1.bank_code, 'vietinbank');
      assert.equal(aw1.is_vietqr, true);
      assert.ok(aw1.qr_code.startsWith('data:image/png;base64,'));
      const pngBytes = Buffer.from(aw1.qr_code.split(',')[1], 'base64');
      assert.ok(
        pngBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      );
      assert.equal(aw1.bank_account.account_number, '123456789');
      assert.equal(aw1.bank_account.account_holder, 'NGUYEN VAN A');

      // Check default TTL is ~1 hour
      const ttlMs = new Date(aw1.expires_at).getTime() - Date.now();
      assert.ok(ttlMs > 3500_000 && ttlMs <= 3605_000);

      // 5. Wrong amount does NOT trigger callback
      const wrongAmt = await fetch(`${baseUrl}/webhook/raw`, {
        method: 'POST',
        headers: { 'X-Api-Key': WEBHOOK_API_KEY, 'Content-Type': 'text/plain' },
        body: `Thời gian: 12/12/2026 10:00|Tài khoản: 123456789|Giao dịch: +200,000 VND|Số dư hiện tại: 5,000,000 VND|Nội dung: 990B123456789012 QR - LE VAN B chuyen tien ${aw1.code}`,
      }).then((r) => r.json());
      assert.equal(wrongAmt.status, 'parsed');
      assert.equal(wrongAmt.matched_awaiting_id, null);
      assert.equal(receivedCallbacks.length, 0);

      // 6. Matching incoming transaction triggers webhook with custom headers & method
      const rightTx = await fetch(`${baseUrl}/webhook/raw`, {
        method: 'POST',
        headers: { 'X-Api-Key': WEBHOOK_API_KEY, 'Content-Type': 'text/plain' },
        body: `Thời gian: 12/12/2026 10:05|Tài khoản: 123456789|Giao dịch: +250,000 VND|Số dư hiện tại: 5,250,000 VND|Nội dung: 990B123456789013 QR - LE VAN B thanh toan ${aw1.code.toLowerCase()}`,
      }).then((r) => r.json());
      assert.equal(rightTx.status, 'parsed');
      assert.equal(rightTx.matched_awaiting_id, aw1.awaiting_transaction.id);
      assert.equal(receivedCallbacks.length, 1);
      assert.equal(receivedCallbacks[0].method, 'POST');
      assert.equal(receivedCallbacks[0].headers['x-callback-token'], 'secret-cb-123');
      assert.equal(receivedCallbacks[0].body.event, 'awaiting_transaction.matched');
      assert.equal(receivedCallbacks[0].body.code, aw1.code);
      assert.equal(receivedCallbacks[0].body.expected_amount, 250000);
      assert.equal(receivedCallbacks[0].body.transaction.id, rightTx.transaction_id);

      // Verify awaiting transaction status updated to matched + webhook_status 200
      const aw1After = await fetch(`${baseUrl}/api/awaiting-transactions/code/${aw1.code}`, {
        headers: { Cookie: adminCookie },
      }).then((r) => r.json());
      assert.equal(aw1After.awaiting_transaction.status, 'matched');
      assert.equal(aw1After.awaiting_transaction.webhook_status, 200);
      assert.equal(aw1After.awaiting_transaction.matched_transaction_id, rightTx.transaction_id);

      // 7. Create awaiting transaction WITH custom code & nullable bank_code, then cancel & delete
      const createRes2 = await fetch(`${baseUrl}/api/awaiting-transactions`, {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 'NOIDUNG',
          expected_amount: 1234567,
          bank_code: null,
          webhook_url: cbUrl,
          webhook_method: 'PUT',
        }),
      });
      assert.equal(createRes2.status, 201);
      const aw2 = await createRes2.json();
      assert.equal(aw2.code, 'NOIDUNG');
      assert.equal(aw2.bank_code, null);
      assert.equal(aw2.qr_payload, exactVietQr);

      const cancelRes = await fetch(
        `${baseUrl}/api/awaiting-transactions/${aw2.awaiting_transaction.id}/cancel`,
        { method: 'POST', headers: { Cookie: adminCookie } },
      ).then((r) => r.json());
      assert.equal(cancelRes.awaiting_transaction.status, 'cancelled');

      const delRes = await fetch(
        `${baseUrl}/api/awaiting-transactions/${aw2.awaiting_transaction.id}`,
        { method: 'DELETE', headers: { Cookie: adminCookie } },
      ).then((r) => r.json());
      assert.equal(delRes.deleted, true);

      // 8. Check WebUI serves updated awaiting tab, bank account dialog, and LLMs docs
      const html = await fetch(`${baseUrl}/web`).then((r) => r.text());
      assert.match(html, /tab-awaiting/);
      assert.match(html, /dialog-bank-account/);
      assert.match(html, /dialog-awaiting-qr/);
      const js = await fetch(`${baseUrl}/web/app.js`).then((r) => r.text());
      assert.match(js, /\/api\/awaiting-transactions/);
      assert.match(js, /awaiting_transaction\.matched/);
    } finally {
      await new Promise((resolve) => callbackServer.close(resolve));
    }
  });

  it('supports iOS Shortcut quick setup: signed asset, iCloud link settings, QR info (no API_KEY leak), and Auto-Config URL scheme', async () => {
    // 1. Auth isolation: unauthenticated and webhook API_KEY cannot access /api/ios-shortcut/*
    assert.equal((await fetch(`${baseUrl}/api/ios-shortcut/info`)).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/ios-shortcut/autoconfig`, {
          method: 'POST',
          headers: { 'X-Api-Key': WEBHOOK_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        })
      ).status,
      401,
    );

    // 2. Fallback signed .shortcut asset is served with application/x-shortcut
    const assetRes = await fetch(`${baseUrl}/web/assets/TingTing-Forward.shortcut`);
    assert.equal(assetRes.status, 200);
    assert.match(assetRes.headers.get('content-type') || '', /application\/x-shortcut/);
    const assetBuf = Buffer.from(await assetRes.arrayBuffer());
    assert.ok(assetBuf.length > 5000);

    // 3. GET /api/ios-shortcut/info returns QR & metadata without leaking API_KEY
    const infoRes = await fetch(
      `${baseUrl}/api/ios-shortcut/info?base_url=${encodeURIComponent('https://tingting.example.com')}`,
      { headers: { Cookie: adminCookie } },
    );
    assert.equal(infoRes.status, 200);
    const infoText = await infoRes.text();
    assert.ok(!infoText.includes(WEBHOOK_API_KEY));
    const info = JSON.parse(infoText);
    assert.equal(info.ok, true);
    assert.equal(info.shortcut_name, 'TingTing Forward');
    assert.equal(info.fallback_available, true);
    assert.equal(info.api_key_configured, true);
    assert.equal(info.webhook_url, 'https://tingting.example.com/webhook/raw');
    assert.equal(info.setup_page_url, 'https://tingting.example.com/web#ios-shortcut');
    assert.ok(info.setup_qr_code.startsWith('data:image/png;base64,'));

    // 4. PUT /api/settings validates iCloud link (rejects non-https) and persists valid https URL
    const badSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ios_shortcut_icloud_url: 'javascript:alert(1)' }),
    });
    assert.equal(badSettings.status, 400);

    const icloudLink = 'https://www.icloud.com/shortcuts/abcdef1234567890abcdef1234567890';
    const goodSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ios_shortcut_icloud_url: icloudLink,
        ios_shortcut_name: 'TingTing Forward',
      }),
    }).then((r) => r.json());
    assert.equal(goodSettings.ok, true);
    assert.equal(goodSettings.settings.ios_shortcut_icloud_url, icloudLink);

    // 5. POST /api/ios-shortcut/autoconfig builds shortcuts://run-shortcut URL with setup JSON
    const autoRes = await fetch(`${baseUrl}/api/ios-shortcut/autoconfig`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ base_url: 'https://tingting.example.com/' }),
    });
    assert.equal(autoRes.status, 200);
    assert.match(autoRes.headers.get('cache-control') || '', /no-store/i);
    const autoData = await autoRes.json();
    assert.equal(autoData.ok, true);
    assert.equal(autoData.webhook_url, 'https://tingting.example.com/webhook/raw');
    assert.ok(
      autoData.autoconfig_url.startsWith(
        'shortcuts://run-shortcut?name=TingTing%20Forward&input=text&text=',
      ),
    );
    assert.ok(
      autoData.test_run_url.startsWith(
        'shortcuts://run-shortcut?name=TingTing%20Forward&input=text&text=',
      ),
    );

    const parsedAuto = new URL(autoData.autoconfig_url);
    const setupJson = JSON.parse(parsedAuto.searchParams.get('text'));
    assert.equal(setupJson.tingting_setup, true);
    assert.equal(setupJson.url, 'https://tingting.example.com/webhook/raw');
    assert.equal(setupJson.api_key, WEBHOOK_API_KEY);

    // 6. WebUI includes iOS Shortcut Quick Setup card and wiring
    const html = await fetch(`${baseUrl}/web`).then((r) => r.text());
    assert.match(html, /ios-shortcut-card/);
    assert.match(html, /btn-ios-install-primary/);
    assert.match(html, /btn-ios-autoconfig/);
    const js = await fetch(`${baseUrl}/web/app.js`).then((r) => r.text());
    assert.match(js, /\/api\/ios-shortcut\/autoconfig/);
  });
});
