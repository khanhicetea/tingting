import {
  buildClearSessionCookie,
  buildSessionCookie,
  createSessionToken,
  verifyAdminAuth,
  verifyAdminPassword,
  verifyWebhookAuth,
} from './auth.js';
import { parseRawText, parseWithBank, validateBankConfig } from './parser.js';
import { buildAiParserPrompt } from './prompt.js';
import { generatePaymentQr, generateQrDataUrl, VIETQR_BANKS } from './qr.js';
import {
  computeDateRange,
  extractJsonFromText,
  generateAlphanumCode,
  normalizeRawText,
  nowIso,
  sanitizeHeaders,
  sha256Hex,
  slugifyBankCode,
} from './utils.js';

export const TINGTING_VERSION = '1.0.3';

export function jsonResponse(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

async function readBody(request, maxBytes) {
  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    const parsedLen = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      throw Object.assign(new Error('Request body too large'), { status: 413 });
    }
  }

  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw Object.assign(new Error('Request body too large'), { status: 413 });
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(combined);
}

function extractRawPayload(bodyText, contentType = '') {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('application/json')) {
    const parsed = JSON.parse(bodyText);
    if (typeof parsed === 'string') return normalizeRawText(parsed);
    if (parsed && typeof parsed === 'object') {
      for (const key of ['raw', 'text', 'message', 'body', 'content']) {
        if (typeof parsed[key] === 'string' && parsed[key].trim()) {
          return normalizeRawText(parsed[key]);
        }
      }
      return normalizeRawText(JSON.stringify(parsed));
    }
    return '';
  }

  if (ct.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(bodyText);
    for (const key of ['raw', 'text', 'message', 'body', 'content']) {
      const v = params.get(key);
      if (v && v.trim()) return normalizeRawText(v);
    }
    return normalizeRawText(bodyText);
  }

  return normalizeRawText(bodyText);
}

function getClientIp(request, fallbackIp = null) {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return fallbackIp || null;
}

function resolvePublicBaseUrl(request, url, explicitBaseUrl = '') {
  const raw = String(explicitBaseUrl || '').trim();
  if (raw) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw Object.assign(new Error('Base URL không hợp lệ (cần dạng https://domain.com).'), {
        status: 400,
      });
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw Object.assign(new Error('Base URL chỉ hỗ trợ http:// hoặc https://.'), {
        status: 400,
      });
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  }

  const forwardedProto = String(request.headers.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = forwardedProto === 'https' || url.protocol === 'https:' ? 'https' : 'http';
  const forwardedHost = String(request.headers.get('x-forwarded-host') || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || request.headers.get('host') || url.host || 'localhost';
  return `${proto}://${host}`;
}

function validateIcloudShortcutUrl(rawUrl) {
  const cleaned = String(rawUrl ?? '').trim();
  if (!cleaned) return '';
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw Object.assign(new Error('iCloud Shortcut Link phải là URL https:// hợp lệ.'), {
      status: 400,
    });
  }
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error('iCloud Shortcut Link phải bắt đầu bằng https://.'), {
      status: 400,
    });
  }
  return parsed.toString();
}

async function evaluateAndPersistEvent(db, event) {
  const existingTx = await db.getTransactionByRawHash(event.raw_hash);
  if (existingTx) {
    const updated = await db.updateHookEvent(event.id, {
      status: 'duplicate',
      matched_bank_code: existingTx.bank_code,
      transaction_id: existingTx.id,
      error_message: null,
    });
    return {
      httpStatus: 200,
      status: 'duplicate',
      duplicate: true,
      event: updated,
      transaction: existingTx,
    };
  }

  const banks = await db.listBanks({ onlyEnabled: true });
  const settings = await db.getSettings();
  const parsedResult = parseRawText(event.raw_text, banks, settings, event.received_at);

  if (!parsedResult.matched) {
    const updated = await db.updateHookEvent(event.id, {
      status: 'unmatched',
      matched_bank_code: null,
      transaction_id: null,
      parsed: null,
      error_message: null,
    });
    return {
      httpStatus: 202,
      status: 'unmatched',
      event: updated,
    };
  }

  if (!parsedResult.ok) {
    const updated = await db.updateHookEvent(event.id, {
      status: 'error',
      matched_bank_code: parsedResult.bank?.bank_code ?? null,
      transaction_id: null,
      parsed: null,
      error_message: parsedResult.error || 'Parse failed',
    });
    return {
      httpStatus: 200,
      status: 'error',
      event: updated,
      error: parsedResult.error,
    };
  }

  try {
    const tx = await db.createTransaction({
      ...parsedResult.transaction,
      raw_hash: event.raw_hash,
      hook_event_id: event.id,
    });
    const updated = await db.updateHookEvent(event.id, {
      status: 'parsed',
      matched_bank_code: tx.bank_code,
      transaction_id: tx.id,
      parsed: parsedResult.transaction,
      error_message: null,
    });
    return {
      httpStatus: 201,
      status: 'parsed',
      event: updated,
      transaction: tx,
    };
  } catch (err) {
    // Handle unique constraint race on raw_hash
    if (String(err.message || '').toLowerCase().includes('unique')) {
      const dupTx = await db.getTransactionByRawHash(event.raw_hash);
      const updated = await db.updateHookEvent(event.id, {
        status: 'duplicate',
        matched_bank_code: dupTx?.bank_code ?? null,
        transaction_id: dupTx?.id ?? null,
        error_message: null,
      });
      return {
        httpStatus: 200,
        status: 'duplicate',
        duplicate: true,
        event: updated,
        transaction: dupTx,
      };
    }
    throw err;
  }
}

function escapeRegexLiteral(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesAwaitingCode(tx, expectedCode) {
  const target = String(expectedCode || '').trim().toUpperCase();
  if (!target) return false;

  if (tx.code && String(tx.code).trim().toUpperCase() === target) {
    return true;
  }

  const content = String(tx.content || '').toUpperCase();
  if (!content) return false;

  const boundaryRe = new RegExp(`(?<![A-Z0-9])${escapeRegexLiteral(target)}(?![A-Z0-9])`);
  if (boundaryRe.test(content)) return true;

  if (target.length >= 8 && content.includes(target)) {
    return true;
  }

  return false;
}

async function dispatchAwaitingWebhook(db, awaiting, tx, event) {
  if (!awaiting.webhook_url) return awaiting;

  const method = String(awaiting.webhook_method || 'POST').toUpperCase();
  const customHeaders =
    awaiting.webhook_headers && typeof awaiting.webhook_headers === 'object'
      ? { ...awaiting.webhook_headers }
      : {};

  const payload = {
    event: 'awaiting_transaction.matched',
    awaiting_transaction_id: awaiting.id,
    code: awaiting.code,
    expected_amount: awaiting.expected_amount,
    currency: awaiting.currency,
    bank_code: tx.bank_code,
    matched_at: awaiting.matched_at,
    hook_event_id: event?.id ?? null,
    transaction: tx,
  };

  let targetUrl = awaiting.webhook_url;
  const fetchOptions = {
    method,
    headers: customHeaders,
    signal: AbortSignal.timeout(10_000),
  };

  if (method === 'GET') {
    const u = new URL(targetUrl);
    u.searchParams.set('event', 'awaiting_transaction.matched');
    u.searchParams.set('code', awaiting.code);
    u.searchParams.set('expected_amount', String(awaiting.expected_amount));
    u.searchParams.set('bank_code', tx.bank_code);
    u.searchParams.set('transaction_id', String(tx.id));
    if (awaiting.matched_at) u.searchParams.set('matched_at', awaiting.matched_at);
    targetUrl = u.toString();
  } else {
    const hasContentType = Object.keys(customHeaders).some(
      (k) => k.toLowerCase() === 'content-type',
    );
    if (!hasContentType) {
      fetchOptions.headers['Content-Type'] = 'application/json; charset=utf-8';
    }
    fetchOptions.body = JSON.stringify(payload);
  }

  const sentAt = nowIso();
  try {
    const res = await fetch(targetUrl, fetchOptions);
    const bodyText = await res.text().catch(() => '');
    return await db.recordAwaitingWebhookResult(awaiting.id, {
      webhook_status: res.status,
      webhook_response: bodyText.slice(0, 2000),
      webhook_error: res.ok ? null : `HTTP ${res.status}`,
      webhook_sent_at: sentAt,
    });
  } catch (err) {
    return await db.recordAwaitingWebhookResult(awaiting.id, {
      webhook_status: null,
      webhook_response: null,
      webhook_error: String(err?.message || err || 'Webhook request failed').slice(0, 1000),
      webhook_sent_at: sentAt,
    });
  }
}

async function matchAndNotifyAwaitingTransactions(db, tx, event) {
  if (!tx || tx.direction !== 'in') return null;

  const activeList = await db.listActiveAwaitingTransactions(nowIso());
  if (activeList.length === 0) return null;

  for (const awaiting of activeList) {
    if (awaiting.bank_code && awaiting.bank_code !== tx.bank_code) {
      continue;
    }
    if (Math.abs(Number(tx.amount) - Number(awaiting.expected_amount)) >= 0.0001) {
      continue;
    }
    if (!matchesAwaitingCode(tx, awaiting.code)) {
      continue;
    }

    const matched = await db.markAwaitingTransactionMatched(awaiting.id, {
      transaction_id: tx.id,
      hook_event_id: event?.id ?? null,
      matched_at: nowIso(),
    });
    if (!matched) continue;

    return await dispatchAwaitingWebhook(db, matched, tx, event);
  }

  return null;
}

async function resolveQrBankForAwaiting(db, bankCode) {
  if (bankCode) {
    return await db.getBankByCode(bankCode);
  }
  const enabledBanks = await db.listBanks({ onlyEnabled: true });
  return (
    enabledBanks.find((b) => b.account_number && b.bank_bin) ||
    enabledBanks.find((b) => b.account_number) ||
    null
  );
}

async function buildAwaitingQrResponseFields(db, awaiting) {
  const qrBank = await resolveQrBankForAwaiting(db, awaiting.bank_code);
  const qr = generatePaymentQr({
    bank: qrBank,
    amount: awaiting.expected_amount,
    code: awaiting.code,
  });
  return {
    qr_code: qr.qr_code,
    qr_payload: qr.qr_payload,
    is_vietqr: qr.is_vietqr,
    bank_account: qrBank
      ? {
          bank_code: qrBank.bank_code,
          bank_name: qrBank.bank_name,
          bank_bin: qr.bank_bin,
          account_number: qrBank.account_number ?? null,
          account_holder: qrBank.account_holder ?? null,
        }
      : null,
  };
}

/**
 * Runtime-agnostic Fetch API request handler for TingTing.
 * Works identically on Node.js (>= 22.5) and Cloudflare Workers + D1.
 */
export function createFetchApp({
  db,
  config,
  runtime = 'node',
  serveStatic = null,
  isFallbackShortcutAvailable = () => true,
}) {
  async function ingestRawWebhook({ bodyText, contentType, request, remoteIp }) {
    let rawText = '';
    try {
      rawText = extractRawPayload(bodyText, contentType);
    } catch (err) {
      return {
        httpStatus: 400,
        body: { ok: false, error: `Invalid request body: ${err.message}` },
      };
    }

    if (!rawText) {
      return {
        httpStatus: 400,
        body: { ok: false, error: 'Empty raw payload' },
      };
    }

    const rawHash = sha256Hex(rawText);
    const receivedAt = nowIso();

    // Check bank-level ignore_unmatched_events before storing hook_event
    const existingTx = await db.getTransactionByRawHash(rawHash);
    if (!existingTx) {
      const enabledBanks = await db.listBanks({ onlyEnabled: true });
      const settings = await db.getSettings();
      const preCheck = parseRawText(rawText, enabledBanks, settings, receivedAt);
      if (
        preCheck.matched &&
        !preCheck.ok &&
        preCheck.unmatchedExtract &&
        preCheck.bank?.ignore_unmatched_events
      ) {
        return {
          httpStatus: 200,
          body: {
            ok: true,
            status: 'ignored',
            ignored: true,
            duplicate: false,
            bank_code: preCheck.bank.bank_code,
            event_id: null,
            raw_hash: rawHash,
            transaction_id: null,
            transaction: null,
            error: null,
          },
        };
      }
    }

    const event = await db.createHookEvent({
      raw_text: rawText,
      raw_hash: rawHash,
      source_ip: getClientIp(request, remoteIp),
      headers: sanitizeHeaders(request.headers),
      status: 'unmatched',
      received_at: receivedAt,
    });

    const outcome = await evaluateAndPersistEvent(db, event);
    let matchedAwaiting = null;
    if (outcome.status === 'parsed' && outcome.transaction) {
      matchedAwaiting = await matchAndNotifyAwaitingTransactions(
        db,
        outcome.transaction,
        outcome.event,
      );
    }

    return {
      httpStatus: outcome.httpStatus,
      body: {
        ok: true,
        status: outcome.status,
        duplicate: Boolean(outcome.duplicate),
        event_id: outcome.event.id,
        raw_hash: rawHash,
        transaction_id: outcome.transaction?.id ?? null,
        transaction: outcome.transaction ?? null,
        matched_awaiting_id: matchedAwaiting?.id ?? null,
        error: outcome.error ?? null,
      },
    };
  }

  return async function handleRequest(request, { remoteIp = null } = {}) {
    const method = request.method || 'GET';
    const url = new URL(request.url);
    const pathname = url.pathname;

    try {
      // ---- Public routes ----
      if (method === 'GET' && pathname === '/') {
        return jsonResponse(200, {
          ok: true,
          service: 'tingting',
          runtime,
          web: '/web',
        });
      }

      if (method === 'GET' && pathname === '/health') {
        return jsonResponse(200, {
          ok: true,
          runtime,
          version: TINGTING_VERSION,
          webhook_auth_configured: Boolean(config.apiKey),
          admin_auth_configured: Boolean(config.adminPassword),
        });
      }

      // Admin WebUI static assets (delegated to runtime static handler)
      if (method === 'GET' && (pathname === '/web' || pathname.startsWith('/web/'))) {
        if (serveStatic) {
          const staticRes = await serveStatic(request, url);
          if (staticRes) return staticRes;
        }
        return jsonResponse(404, { ok: false, error: 'Static asset not found' });
      }

      // Admin Auth Login / Logout (public)
      if (method === 'POST' && pathname === '/api/auth/login') {
        const bodyText = await readBody(request, config.maxBodyBytes);
        const payload = JSON.parse(bodyText || '{}');
        const check = verifyAdminPassword(payload.password, config);
        if (!check.ok) {
          return jsonResponse(check.status, { ok: false, error: check.error });
        }
        const token = createSessionToken(config);
        const cookie = buildSessionCookie(token, request, url, config);
        return jsonResponse(200, { ok: true }, { 'Set-Cookie': cookie });
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        const cookie = buildClearSessionCookie(request, url);
        return jsonResponse(200, { ok: true }, { 'Set-Cookie': cookie });
      }

      // ---- Webhook routes (protected by API_KEY) ----
      if (pathname.startsWith('/webhook/')) {
        const auth = verifyWebhookAuth(request, url, config);
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, error: auth.error });
        }
      }

      // ---- Admin API routes (protected by ADMIN_PASSWORD session/header) ----
      if (pathname.startsWith('/api/')) {
        const auth = verifyAdminAuth(request, config);
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, error: auth.error });
        }
      }

      // ---- Webhook Ingestion ----
      if (method === 'POST' && pathname === '/webhook/raw') {
        const bodyText = await readBody(request, config.maxBodyBytes);
        const result = await ingestRawWebhook({
          bodyText,
          contentType: request.headers.get('content-type') || '',
          request,
          remoteIp,
        });
        return jsonResponse(result.httpStatus, result.body);
      }

      // ---- Admin Simulate Webhook (from WebUI without exposing API_KEY) ----
      if (method === 'POST' && pathname === '/api/events/simulate') {
        const bodyText = await readBody(request, config.maxBodyBytes);
        const result = await ingestRawWebhook({
          bodyText,
          contentType: request.headers.get('content-type') || '',
          request,
          remoteIp,
        });
        return jsonResponse(result.httpStatus, result.body);
      }

      // ---- Auth check ----
      if (method === 'GET' && pathname === '/api/auth/check') {
        return jsonResponse(200, { ok: true });
      }

      // ---- Settings ----
      if (method === 'GET' && pathname === '/api/settings') {
        return jsonResponse(200, { ok: true, settings: await db.getSettings() });
      }

      if (method === 'PUT' && pathname === '/api/settings') {
        const bodyText = await readBody(request, config.maxBodyBytes);
        const payload = JSON.parse(bodyText || '{}');
        if (payload.ios_shortcut_icloud_url !== undefined) {
          payload.ios_shortcut_icloud_url = validateIcloudShortcutUrl(
            payload.ios_shortcut_icloud_url,
          );
        }
        const settings = await db.updateSettings(payload);
        return jsonResponse(200, { ok: true, settings });
      }

      // ---- iOS Shortcut Quick Setup (Admin Auth) ----
      if (method === 'GET' && pathname === '/api/ios-shortcut/info') {
        const settings = await db.getSettings();
        const baseUrl = resolvePublicBaseUrl(request, url, url.searchParams.get('base_url') || '');
        const shortcutName = settings.ios_shortcut_name || 'TingTing-Forward';
        const fallbackAvailable = Boolean(await isFallbackShortcutAvailable());
        const setupPageUrl = `${baseUrl}/web#ios-shortcut`;
        let setupQrCode = null;
        try {
          setupQrCode = generateQrDataUrl(setupPageUrl, { scale: 5, margin: 3 });
        } catch {
          setupQrCode = null;
        }
        return jsonResponse(200, {
          ok: true,
          shortcut_name: shortcutName,
          icloud_url: settings.ios_shortcut_icloud_url || '',
          fallback_download_url: '/web/assets/TingTing-Forward.shortcut',
          fallback_available: fallbackAvailable,
          api_key_configured: Boolean(config.apiKey),
          recommended_base_url: baseUrl,
          webhook_url: `${baseUrl}/webhook/raw`,
          setup_page_url: setupPageUrl,
          setup_qr_code: setupQrCode,
        });
      }

      if (method === 'POST' && pathname === '/api/ios-shortcut/autoconfig') {
        if (!config.apiKey) {
          return jsonResponse(400, {
            ok: false,
            error: 'API_KEY chưa được cấu hình trên server. Hãy thiết lập biến môi trường API_KEY trước.',
          });
        }
        const bodyText = await readBody(request, config.maxBodyBytes);
        const payload = JSON.parse(bodyText || '{}');
        const settings = await db.getSettings();
        const baseUrl = resolvePublicBaseUrl(request, url, payload.base_url || '');
        const shortcutName =
          String(payload.shortcut_name || settings.ios_shortcut_name || 'TingTing-Forward').trim() ||
          'TingTing-Forward';
        const webhookUrl = `${baseUrl}/webhook/raw`;
        const setupPayload = {
          tingting_setup: true,
          url: webhookUrl,
          api_key: config.apiKey,
        };
        const autoconfigUrl = `shortcuts://run-shortcut?name=${encodeURIComponent(shortcutName)}&input=text&text=${encodeURIComponent(JSON.stringify(setupPayload))}`;
        const testSample =
          String(payload.test_sample || '').trim() ||
          'TingTing iOS Shortcut Test - Kết nối thành công từ iPhone!';
        const testRunUrl = `shortcuts://run-shortcut?name=${encodeURIComponent(shortcutName)}&input=text&text=${encodeURIComponent(testSample)}`;

        return jsonResponse(200, {
          ok: true,
          shortcut_name: shortcutName,
          webhook_url: webhookUrl,
          autoconfig_url: autoconfigUrl,
          test_run_url: testRunUrl,
        });
      }

      // ---- Transactions ----
      if (method === 'GET' && pathname === '/api/transactions') {
        const settings = await db.getSettings();
        const tz = url.searchParams.get('tz') || settings.default_timezone;
        const preset = url.searchParams.get('preset');
        const fromParam = url.searchParams.get('from');
        const toParam = url.searchParams.get('to');

        const range =
          preset || fromParam || toParam
            ? computeDateRange({ preset, from: fromParam, to: toParam, tz })
            : { from: null, to: null };

        const data = await db.listTransactions({
          from: range.from,
          to: range.to,
          bank_code: url.searchParams.get('bank_code'),
          direction: url.searchParams.get('direction'),
          q: url.searchParams.get('q'),
          code: url.searchParams.get('code'),
          page: url.searchParams.get('page'),
          limit: url.searchParams.get('limit'),
        });

        return jsonResponse(200, { ok: true, ...data });
      }

      const txIdMatch = /^\/api\/transactions\/(\d+)$/.exec(pathname);
      if (txIdMatch) {
        const txId = Number(txIdMatch[1]);
        if (method === 'GET') {
          const tx = await db.getTransactionById(txId);
          if (!tx) return jsonResponse(404, { ok: false, error: 'Transaction not found' });
          const hookEvent = tx.hook_event_id ? await db.getHookEventById(tx.hook_event_id) : null;
          return jsonResponse(200, { ok: true, transaction: tx, hook_event: hookEvent });
        }
        if (method === 'DELETE') {
          const deleted = await db.deleteTransaction(txId);
          if (!deleted) return jsonResponse(404, { ok: false, error: 'Transaction not found' });
          return jsonResponse(200, { ok: true, deleted: true });
        }
      }

      // ---- Statistics ----
      if (method === 'GET' && pathname === '/api/stats') {
        const settings = await db.getSettings();
        const tz = url.searchParams.get('tz') || settings.default_timezone;
        const range = computeDateRange({
          preset: url.searchParams.get('preset') || 'this_month',
          from: url.searchParams.get('from'),
          to: url.searchParams.get('to'),
          tz,
        });

        const stats = await db.getStats({
          from: range.from,
          to: range.to,
          bank_code: url.searchParams.get('bank_code'),
          offsetMinutes: range.offsetMinutes,
          granularity: range.granularity,
        });

        return jsonResponse(200, {
          ok: true,
          range: {
            preset: range.preset,
            from: range.from,
            to: range.to,
            tz: range.tz,
            granularity: range.granularity,
          },
          ...stats,
        });
      }

      // ---- Hook Events ----
      if (method === 'GET' && pathname === '/api/events') {
        const data = await db.listHookEvents({
          status: url.searchParams.get('status'),
          q: url.searchParams.get('q'),
          page: url.searchParams.get('page'),
          limit: url.searchParams.get('limit'),
        });
        return jsonResponse(200, { ok: true, ...data });
      }

      if (method === 'POST' && pathname === '/api/events/reparse-unmatched') {
        const events = await db.listReparseableEvents();
        const stats = { processed: events.length, parsed: 0, duplicate: 0, unmatched: 0, error: 0 };
        for (const event of events) {
          const outcome = await evaluateAndPersistEvent(db, event);
          if (outcome.status === 'parsed' && outcome.transaction) {
            await matchAndNotifyAwaitingTransactions(db, outcome.transaction, outcome.event);
          }
          stats[outcome.status] = (stats[outcome.status] || 0) + 1;
        }
        return jsonResponse(200, { ok: true, ...stats });
      }

      const eventPromptMatch = /^\/api\/events\/(\d+)\/prompt$/.exec(pathname);
      if (method === 'GET' && eventPromptMatch) {
        const event = await db.getHookEventById(Number(eventPromptMatch[1]));
        if (!event) return jsonResponse(404, { ok: false, error: 'Hook event not found' });
        const existingBanks = await db.listBanks();
        const prompt = buildAiParserPrompt(event.raw_text, existingBanks);
        return jsonResponse(200, {
          ok: true,
          event_id: event.id,
          raw_text: event.raw_text,
          prompt,
        });
      }

      const eventReparseMatch = /^\/api\/events\/(\d+)\/reparse$/.exec(pathname);
      if (method === 'POST' && eventReparseMatch) {
        const event = await db.getHookEventById(Number(eventReparseMatch[1]));
        if (!event) return jsonResponse(404, { ok: false, error: 'Hook event not found' });
        const outcome = await evaluateAndPersistEvent(db, event);
        if (outcome.status === 'parsed' && outcome.transaction) {
          await matchAndNotifyAwaitingTransactions(db, outcome.transaction, outcome.event);
        }
        return jsonResponse(200, {
          ok: true,
          status: outcome.status,
          duplicate: Boolean(outcome.duplicate),
          event: outcome.event,
          transaction: outcome.transaction ?? null,
          error: outcome.error ?? null,
        });
      }

      const eventIdMatch = /^\/api\/events\/(\d+)$/.exec(pathname);
      if (eventIdMatch) {
        const eventId = Number(eventIdMatch[1]);
        if (method === 'GET') {
          const event = await db.getHookEventById(eventId);
          if (!event) return jsonResponse(404, { ok: false, error: 'Hook event not found' });
          return jsonResponse(200, { ok: true, event });
        }
        if (method === 'DELETE') {
          const deleted = await db.deleteHookEvent(eventId);
          if (!deleted) return jsonResponse(404, { ok: false, error: 'Hook event not found' });
          return jsonResponse(200, { ok: true, deleted: true });
        }
      }

      // ---- VietQR Official Bank Catalog ----
      if (method === 'GET' && pathname === '/api/vietqr-banks') {
        return jsonResponse(200, {
          ok: true,
          items: VIETQR_BANKS.map(({ bin, code, shortName, name }) => ({
            bin,
            code,
            shortName,
            name,
          })),
        });
      }

      // ---- Banks ----
      if (method === 'GET' && pathname === '/api/banks') {
        return jsonResponse(200, { ok: true, items: await db.listBanks({ includeCounts: true }) });
      }

      if (method === 'POST' && pathname === '/api/banks') {
        const bodyText = await readBody(request, config.maxBodyBytes);
        const parsed = extractJsonFromText(bodyText);
        const validated = validateBankConfig(parsed);
        const existing = await db.getBankByCode(validated.bank_code);
        if (existing) {
          return jsonResponse(409, {
            ok: false,
            error: `Bank with bank_code "${validated.bank_code}" already exists. Use PUT or /api/banks/import to update.`,
          });
        }
        const created = await db.createBank(validated);
        return jsonResponse(201, { ok: true, bank: created });
      }

      if (method === 'POST' && pathname === '/api/banks/import') {
        const bodyText = await readBody(request, config.maxBodyBytes);
        let rawPayload;
        try {
          rawPayload = extractJsonFromText(bodyText);
          if (rawPayload && typeof rawPayload === 'object' && typeof rawPayload.json === 'string') {
            rawPayload = extractJsonFromText(rawPayload.json);
          }
        } catch (err) {
          return jsonResponse(400, { ok: false, error: `Invalid JSON: ${err.message}` });
        }

        const list = Array.isArray(rawPayload) ? rawPayload : [rawPayload];
        if (list.length === 0) {
          return jsonResponse(400, { ok: false, error: 'No bank configurations provided' });
        }

        const results = [];
        for (const item of list) {
          const validated = validateBankConfig(item);
          results.push(await db.upsertBankByCode(validated));
        }
        return jsonResponse(200, {
          ok: true,
          count: results.length,
          results,
        });
      }

      if (method === 'POST' && pathname === '/api/banks/test') {
        const bodyText = await readBody(request, config.maxBodyBytes);
        const body = JSON.parse(bodyText || '{}');
        let rawConfig = body.config;
        if (typeof rawConfig === 'string') {
          rawConfig = extractJsonFromText(rawConfig);
        }
        const validated = validateBankConfig(rawConfig);
        const sampleText = normalizeRawText(body.raw_text || validated.sample_raw || '');
        if (!sampleText) {
          return jsonResponse(400, {
            ok: false,
            error: 'Provide raw_text or sample_raw inside config to test regex',
          });
        }
        const settings = await db.getSettings();
        const result = parseWithBank(sampleText, validated, settings, nowIso());
        return jsonResponse(200, {
          ok: true,
          raw_text: sampleText,
          raw_hash: sha256Hex(sampleText),
          ...result,
        });
      }

      const bankCleanMatch = /^\/api\/banks\/(\d+)\/clean$/.exec(pathname);
      if (method === 'POST' && bankCleanMatch) {
        const bankId = Number(bankCleanMatch[1]);
        const bank = await db.getBankById(bankId);
        if (!bank) return jsonResponse(404, { ok: false, error: 'Bank not found' });
        const bodyText = await readBody(request, config.maxBodyBytes);
        const payload = JSON.parse(bodyText || '{}');
        const scope = String(payload.scope || '').trim().toLowerCase();
        if (!['transactions', 'events', 'both'].includes(scope)) {
          return jsonResponse(400, {
            ok: false,
            error: 'Invalid scope: must be "transactions", "events", or "both"',
          });
        }
        const cleaned = await db.cleanBankData(bank.bank_code, scope);
        return jsonResponse(200, {
          ok: true,
          bank_code: bank.bank_code,
          bank_name: bank.bank_name,
          scope,
          ...cleaned,
        });
      }

      const bankIdMatch = /^\/api\/banks\/(\d+)$/.exec(pathname);
      if (bankIdMatch) {
        const bankId = Number(bankIdMatch[1]);
        if (method === 'GET') {
          const bank = await db.getBankById(bankId);
          if (!bank) return jsonResponse(404, { ok: false, error: 'Bank not found' });
          return jsonResponse(200, { ok: true, bank });
        }
        if (method === 'PUT') {
          const existing = await db.getBankById(bankId);
          if (!existing) return jsonResponse(404, { ok: false, error: 'Bank not found' });
          const bodyText = await readBody(request, config.maxBodyBytes);
          const payload = extractJsonFromText(bodyText);
          const merged = {
            bank_name: payload.bank_name ?? existing.bank_name,
            bank_code: payload.bank_code ?? existing.bank_code,
            bank_bin: payload.bank_bin !== undefined ? payload.bank_bin : existing.bank_bin,
            account_number:
              payload.account_number !== undefined
                ? payload.account_number
                : existing.account_number,
            account_holder:
              payload.account_holder !== undefined
                ? payload.account_holder
                : existing.account_holder,
            priority: payload.priority ?? existing.priority,
            enabled: payload.enabled !== undefined ? payload.enabled : existing.enabled,
            ignore_unmatched_events:
              payload.ignore_unmatched_events !== undefined
                ? payload.ignore_unmatched_events
                : existing.ignore_unmatched_events,
            sample_raw: payload.sample_raw !== undefined ? payload.sample_raw : existing.sample_raw,
            regex_settings: payload.regex_settings ?? existing.regex_settings,
          };
          const validated = validateBankConfig(merged);
          const updated = await db.updateBank(bankId, validated);
          return jsonResponse(200, { ok: true, bank: updated });
        }
        if (method === 'DELETE') {
          const deleted = await db.deleteBank(bankId);
          if (!deleted) return jsonResponse(404, { ok: false, error: 'Bank not found' });
          return jsonResponse(200, { ok: true, deleted: true });
        }
      }

      // ---- Awaiting Transactions ----
      if (method === 'GET' && pathname === '/api/awaiting-transactions') {
        const data = await db.listAwaitingTransactions({
          status: url.searchParams.get('status'),
          bank_code: url.searchParams.get('bank_code'),
          q: url.searchParams.get('q'),
          page: url.searchParams.get('page'),
          limit: url.searchParams.get('limit'),
        });
        return jsonResponse(200, { ok: true, ...data });
      }

      if (method === 'POST' && pathname === '/api/awaiting-transactions') {
        const bodyText = await readBody(request, config.maxBodyBytes);
        const payload = JSON.parse(bodyText || '{}');

        const expectedAmount = Number(payload.expected_amount);
        if (!Number.isFinite(expectedAmount) || expectedAmount <= 0) {
          return jsonResponse(400, {
            ok: false,
            error: 'expected_amount is required and must be a positive number',
          });
        }

        // Validate or generate code (Alphanum{12})
        let code =
          payload.code !== undefined && payload.code !== null ? String(payload.code).trim() : '';
        if (code) {
          if (!/^[A-Za-z0-9_-]{3,64}$/.test(code)) {
            return jsonResponse(400, {
              ok: false,
              error: 'Invalid code: must be 3-64 alphanumeric characters (A-Z, 0-9, _, -)',
            });
          }
          if (await db.getAwaitingTransactionByCode(code)) {
            return jsonResponse(409, {
              ok: false,
              error: `Awaiting transaction with code "${code}" already exists`,
            });
          }
        } else {
          for (let attempt = 0; attempt < 5; attempt++) {
            const candidate = generateAlphanumCode(12);
            if (!(await db.getAwaitingTransactionByCode(candidate))) {
              code = candidate;
              break;
            }
          }
          if (!code) {
            return jsonResponse(500, { ok: false, error: 'Failed to generate unique code' });
          }
        }

        // Optional bank_code
        let bankCode = null;
        if (
          payload.bank_code !== undefined &&
          payload.bank_code !== null &&
          String(payload.bank_code).trim()
        ) {
          bankCode = slugifyBankCode(payload.bank_code);
          const targetBank = await db.getBankByCode(bankCode);
          if (!targetBank) {
            return jsonResponse(400, {
              ok: false,
              error: `Invalid bank_code: bank "${bankCode}" not found`,
            });
          }
        }

        // Active time window (default 1 hour = 3600s)
        let expiresAt;
        if (payload.expires_at) {
          const d = new Date(payload.expires_at);
          if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) {
            return jsonResponse(400, {
              ok: false,
              error: 'Invalid expires_at: must be a valid future ISO timestamp',
            });
          }
          expiresAt = d.toISOString();
        } else {
          let ttlSeconds = 3600;
          if (
            payload.ttl_seconds !== undefined &&
            payload.ttl_seconds !== null &&
            payload.ttl_seconds !== ''
          ) {
            ttlSeconds = Number(payload.ttl_seconds);
          } else if (
            payload.expires_in_minutes !== undefined &&
            payload.expires_in_minutes !== null &&
            payload.expires_in_minutes !== ''
          ) {
            ttlSeconds = Number(payload.expires_in_minutes) * 60;
          }
          if (!Number.isFinite(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 2_592_000) {
            return jsonResponse(400, {
              ok: false,
              error: 'Invalid ttl_seconds: must be between 1 and 2592000 seconds (30 days)',
            });
          }
          expiresAt = new Date(Date.now() + Math.round(ttlSeconds * 1000)).toISOString();
        }

        // Optional outgoing webhook config
        let webhookUrl = null;
        if (
          payload.webhook_url !== undefined &&
          payload.webhook_url !== null &&
          String(payload.webhook_url).trim()
        ) {
          webhookUrl = String(payload.webhook_url).trim();
          try {
            const parsedUrl = new URL(webhookUrl);
            if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
              throw new Error('protocol');
            }
          } catch {
            return jsonResponse(400, {
              ok: false,
              error: 'Invalid webhook_url: must be a valid http:// or https:// URL',
            });
          }
        }

        const webhookMethod = String(payload.webhook_method || 'POST').trim().toUpperCase();
        if (!['POST', 'PUT', 'PATCH', 'GET'].includes(webhookMethod)) {
          return jsonResponse(400, {
            ok: false,
            error: 'Invalid webhook_method: must be POST, PUT, PATCH, or GET',
          });
        }

        let webhookHeaders = null;
        if (
          payload.webhook_headers !== undefined &&
          payload.webhook_headers !== null &&
          payload.webhook_headers !== ''
        ) {
          let hdrObj = payload.webhook_headers;
          if (typeof hdrObj === 'string') {
            try {
              hdrObj = JSON.parse(hdrObj);
            } catch {
              return jsonResponse(400, {
                ok: false,
                error: 'Invalid webhook_headers: must be a JSON object',
              });
            }
          }
          if (!hdrObj || typeof hdrObj !== 'object' || Array.isArray(hdrObj)) {
            return jsonResponse(400, {
              ok: false,
              error: 'Invalid webhook_headers: must be a JSON object',
            });
          }
          webhookHeaders = {};
          for (const [k, v] of Object.entries(hdrObj)) {
            if (String(k).trim()) {
              webhookHeaders[String(k).trim()] = String(v ?? '');
            }
          }
        }

        const settings = await db.getSettings();
        const currency =
          String(payload.currency || settings.default_currency || 'VND').trim().toUpperCase() ||
          'VND';

        const created = await db.createAwaitingTransaction({
          code,
          expected_amount: expectedAmount,
          currency,
          bank_code: bankCode,
          expires_at: expiresAt,
          webhook_url: webhookUrl,
          webhook_method: webhookMethod,
          webhook_headers: webhookHeaders,
        });

        const qrFields = await buildAwaitingQrResponseFields(db, created);

        return jsonResponse(201, {
          ok: true,
          code: created.code,
          expected_amount: created.expected_amount,
          currency: created.currency,
          bank_code: created.bank_code,
          expires_at: created.expires_at,
          ...qrFields,
          awaiting_transaction: created,
        });
      }

      const awaitingCodeMatch = /^\/api\/awaiting-transactions\/code\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && awaitingCodeMatch) {
        const item = await db.getAwaitingTransactionByCode(decodeURIComponent(awaitingCodeMatch[1]));
        if (!item) return jsonResponse(404, { ok: false, error: 'Awaiting transaction not found' });
        const qrFields = await buildAwaitingQrResponseFields(db, item);
        return jsonResponse(200, {
          ok: true,
          code: item.code,
          expected_amount: item.expected_amount,
          ...qrFields,
          awaiting_transaction: item,
        });
      }

      const awaitingCancelMatch = /^\/api\/awaiting-transactions\/(\d+)\/cancel$/.exec(pathname);
      if (method === 'POST' && awaitingCancelMatch) {
        const id = Number(awaitingCancelMatch[1]);
        const existing = await db.getAwaitingTransactionById(id);
        if (!existing) {
          return jsonResponse(404, { ok: false, error: 'Awaiting transaction not found' });
        }
        if (existing.status !== 'pending') {
          return jsonResponse(409, {
            ok: false,
            error: `Cannot cancel awaiting transaction with status "${existing.status}"`,
          });
        }
        const updated = await db.cancelAwaitingTransaction(id);
        return jsonResponse(200, { ok: true, awaiting_transaction: updated });
      }

      const awaitingIdMatch = /^\/api\/awaiting-transactions\/(\d+)$/.exec(pathname);
      if (awaitingIdMatch) {
        const id = Number(awaitingIdMatch[1]);
        if (method === 'GET') {
          const item = await db.getAwaitingTransactionById(id);
          if (!item) {
            return jsonResponse(404, { ok: false, error: 'Awaiting transaction not found' });
          }
          const qrFields = await buildAwaitingQrResponseFields(db, item);
          return jsonResponse(200, {
            ok: true,
            code: item.code,
            expected_amount: item.expected_amount,
            ...qrFields,
            awaiting_transaction: item,
          });
        }
        if (method === 'DELETE') {
          const deleted = await db.deleteAwaitingTransaction(id);
          if (!deleted) {
            return jsonResponse(404, { ok: false, error: 'Awaiting transaction not found' });
          }
          return jsonResponse(200, { ok: true, deleted: true });
        }
      }

      return jsonResponse(404, { ok: false, error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      const status =
        err.status ||
        (err instanceof SyntaxError
          ? 400
          : err.message?.includes('required') || err.message?.includes('Invalid')
            ? 400
            : 500);
      return jsonResponse(status, {
        ok: false,
        error: err.message || 'Internal server error',
      });
    }
  };
}
