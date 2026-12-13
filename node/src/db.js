import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { formatUtcToBucket, nowIso } from '../../shared/utils.js';
import { resolveBankBin } from '../../shared/qr.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, '../../db/schema.sql');

function hydrateBank(row) {
  if (!row) return null;
  let parsedSettings = {};
  try {
    parsedSettings = JSON.parse(row.regex_settings);
  } catch {
    parsedSettings = {};
  }
  return {
    id: row.id,
    bank_code: row.bank_code,
    bank_name: row.bank_name,
    bank_bin: resolveBankBin(row.bank_code, row.bank_name, row.bank_bin),
    account_number: row.account_number ?? null,
    account_holder: row.account_holder ?? null,
    regex_settings: parsedSettings,
    sample_raw: row.sample_raw ?? null,
    priority: row.priority,
    enabled: Boolean(row.enabled),
    ignore_unmatched_events: Boolean(row.ignore_unmatched_events),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function hydrateAwaitingTransaction(row) {
  if (!row) return null;
  let webhookHeaders = null;
  try {
    webhookHeaders = row.webhook_headers ? JSON.parse(row.webhook_headers) : null;
  } catch {
    webhookHeaders = null;
  }
  return {
    id: row.id,
    code: row.code,
    expected_amount: Number(row.expected_amount),
    currency: row.currency || 'VND',
    bank_code: row.bank_code ?? null,
    status: row.status,
    expires_at: row.expires_at,
    webhook_url: row.webhook_url ?? null,
    webhook_method: row.webhook_method || 'POST',
    webhook_headers: webhookHeaders,
    matched_transaction_id: row.matched_transaction_id ?? null,
    matched_hook_event_id: row.matched_hook_event_id ?? null,
    matched_at: row.matched_at ?? null,
    webhook_status: row.webhook_status ?? null,
    webhook_response: row.webhook_response ?? null,
    webhook_error: row.webhook_error ?? null,
    webhook_sent_at: row.webhook_sent_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function hydrateHookEvent(row) {
  if (!row) return null;
  let headers = null;
  let parsed = null;
  try {
    headers = row.headers_json ? JSON.parse(row.headers_json) : null;
  } catch {
    headers = null;
  }
  try {
    parsed = row.parsed_json ? JSON.parse(row.parsed_json) : null;
  } catch {
    parsed = null;
  }
  return {
    id: row.id,
    raw_text: row.raw_text,
    raw_hash: row.raw_hash,
    source_ip: row.source_ip ?? null,
    headers,
    status: row.status,
    matched_bank_code: row.matched_bank_code ?? null,
    transaction_id: row.transaction_id ?? null,
    parsed,
    error_message: row.error_message ?? null,
    received_at: row.received_at,
  };
}

export class TingTingDB {
  constructor(dbPath, defaults = {}) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.dbPath = dbPath;
    this.sqlite = new DatabaseSync(dbPath);

    if (dbPath !== ':memory:') {
      this.sqlite.exec('PRAGMA journal_mode = WAL;');
      this.sqlite.exec('PRAGMA busy_timeout = 5000;');
    }
    this.sqlite.exec('PRAGMA foreign_keys = ON;');

    const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
    this.sqlite.exec(schemaSql);
    this.ensureMigrations();

    this.seedDefaults({
      normalize_amount_integer: 'true',
      default_timezone: defaults.defaultTimezone || '+07:00',
      default_currency: defaults.defaultCurrency || 'VND',
      ios_shortcut_icloud_url: defaults.iosShortcutIcloudUrl || '',
      ios_shortcut_name: defaults.iosShortcutName || 'TingTing Forward',
    });
  }

  ensureMigrations() {
    const bankCols = this.sqlite.prepare('PRAGMA table_info(banks)').all();
    const colNames = new Set(bankCols.map((c) => c.name));
    if (!colNames.has('ignore_unmatched_events')) {
      this.sqlite.exec(
        'ALTER TABLE banks ADD COLUMN ignore_unmatched_events INTEGER NOT NULL DEFAULT 0;',
      );
    }
    if (!colNames.has('account_number')) {
      this.sqlite.exec('ALTER TABLE banks ADD COLUMN account_number TEXT;');
    }
    if (!colNames.has('account_holder')) {
      this.sqlite.exec('ALTER TABLE banks ADD COLUMN account_holder TEXT;');
    }
    if (!colNames.has('bank_bin')) {
      this.sqlite.exec('ALTER TABLE banks ADD COLUMN bank_bin TEXT;');
    }
  }

  close() {
    this.sqlite.close();
  }

  seedDefaults(entries) {
    const stmt = this.sqlite.prepare(
      'INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)',
    );
    const now = nowIso();
    for (const [key, value] of Object.entries(entries)) {
      stmt.run(key, String(value), now);
    }
  }

  // ---- Settings ----
  getSettings() {
    const rows = this.sqlite.prepare('SELECT key, value FROM app_settings').all();
    const map = {};
    for (const r of rows) {
      map[r.key] = r.value;
    }
    return {
      normalize_amount_integer: map.normalize_amount_integer !== 'false',
      default_timezone: map.default_timezone || '+07:00',
      default_currency: map.default_currency || 'VND',
      ios_shortcut_icloud_url: map.ios_shortcut_icloud_url || '',
      ios_shortcut_name: map.ios_shortcut_name || 'TingTing Forward',
    };
  }

  updateSettings(patch = {}) {
    const allowed = new Set([
      'normalize_amount_integer',
      'default_timezone',
      'default_currency',
      'ios_shortcut_icloud_url',
      'ios_shortcut_name',
    ]);
    const stmt = this.sqlite.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
    const now = nowIso();
    for (const [key, val] of Object.entries(patch)) {
      if (!allowed.has(key) || val === undefined) continue;
      let serialized;
      if (key === 'normalize_amount_integer') {
        serialized = val ? 'true' : 'false';
      } else if (key === 'ios_shortcut_name') {
        serialized = String(val || '').trim() || 'TingTing Forward';
      } else {
        serialized = String(val ?? '').trim();
      }
      stmt.run(key, serialized, now);
    }
    return this.getSettings();
  }

  // ---- Banks ----
  listBanks({ onlyEnabled = false, includeCounts = false } = {}) {
    const sql = onlyEnabled
      ? 'SELECT * FROM banks WHERE enabled = 1 ORDER BY priority DESC, id ASC'
      : 'SELECT * FROM banks ORDER BY priority DESC, id ASC';
    const banks = this.sqlite.prepare(sql).all().map(hydrateBank);

    if (!includeCounts || banks.length === 0) {
      return banks;
    }

    const txCounts = new Map(
      this.sqlite
        .prepare('SELECT bank_code, COUNT(*) AS cnt FROM transactions GROUP BY bank_code')
        .all()
        .map((r) => [r.bank_code, Number(r.cnt || 0)]),
    );
    const evCounts = new Map(
      this.sqlite
        .prepare(
          'SELECT matched_bank_code, COUNT(*) AS cnt FROM hook_events WHERE matched_bank_code IS NOT NULL GROUP BY matched_bank_code',
        )
        .all()
        .map((r) => [r.matched_bank_code, Number(r.cnt || 0)]),
    );

    return banks.map((b) => ({
      ...b,
      tx_count: txCounts.get(b.bank_code) || 0,
      event_count: evCounts.get(b.bank_code) || 0,
    }));
  }

  getBankById(id) {
    const row = this.sqlite.prepare('SELECT * FROM banks WHERE id = ?').get(Number(id));
    return hydrateBank(row);
  }

  getBankByCode(code) {
    const row = this.sqlite.prepare('SELECT * FROM banks WHERE bank_code = ?').get(String(code));
    return hydrateBank(row);
  }

  createBank(bank) {
    const now = nowIso();
    const result = this.sqlite
      .prepare(
        `INSERT INTO banks (
          bank_code, bank_name, bank_bin, account_number, account_holder, regex_settings, sample_raw,
          priority, enabled, ignore_unmatched_events, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        bank.bank_code,
        bank.bank_name,
        bank.bank_bin ?? null,
        bank.account_number ?? null,
        bank.account_holder ?? null,
        JSON.stringify(bank.regex_settings),
        bank.sample_raw ?? null,
        bank.priority ?? 100,
        bank.enabled ? 1 : 0,
        bank.ignore_unmatched_events ? 1 : 0,
        now,
        now,
      );
    return this.getBankById(result.lastInsertRowid);
  }

  updateBank(id, bank) {
    const now = nowIso();
    this.sqlite
      .prepare(
        `UPDATE banks
         SET bank_code = ?, bank_name = ?, bank_bin = ?, account_number = ?, account_holder = ?,
             regex_settings = ?, sample_raw = ?, priority = ?, enabled = ?,
             ignore_unmatched_events = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        bank.bank_code,
        bank.bank_name,
        bank.bank_bin ?? null,
        bank.account_number ?? null,
        bank.account_holder ?? null,
        JSON.stringify(bank.regex_settings),
        bank.sample_raw ?? null,
        bank.priority ?? 100,
        bank.enabled ? 1 : 0,
        bank.ignore_unmatched_events ? 1 : 0,
        now,
        Number(id),
      );
    return this.getBankById(id);
  }

  upsertBankByCode(bank) {
    const existing = this.getBankByCode(bank.bank_code);
    if (existing) {
      return {
        action: 'updated',
        bank: this.updateBank(existing.id, {
          ...bank,
          bank_bin: bank.bank_bin ?? existing.bank_bin,
          account_number: bank.account_number ?? existing.account_number,
          account_holder: bank.account_holder ?? existing.account_holder,
          sample_raw: bank.sample_raw ?? existing.sample_raw,
        }),
      };
    }
    return {
      action: 'created',
      bank: this.createBank(bank),
    };
  }

  cleanBankData(bankCode, scope = 'both') {
    const cleanTx = scope === 'transactions' || scope === 'both';
    const cleanEvents = scope === 'events' || scope === 'both';
    let deletedTransactions = 0;
    let deletedEvents = 0;

    this.sqlite.exec('BEGIN');
    try {
      if (cleanTx) {
        const txRes = this.sqlite
          .prepare('DELETE FROM transactions WHERE bank_code = ?')
          .run(String(bankCode));
        deletedTransactions = Number(txRes.changes || 0);
        if (!cleanEvents) {
          this.sqlite
            .prepare('UPDATE hook_events SET transaction_id = NULL WHERE matched_bank_code = ?')
            .run(String(bankCode));
        }
      }
      if (cleanEvents) {
        const evRes = this.sqlite
          .prepare('DELETE FROM hook_events WHERE matched_bank_code = ?')
          .run(String(bankCode));
        deletedEvents = Number(evRes.changes || 0);
        if (!cleanTx) {
          this.sqlite
            .prepare('UPDATE transactions SET hook_event_id = NULL WHERE bank_code = ?')
            .run(String(bankCode));
        }
      }
      this.sqlite.exec('COMMIT');
    } catch (err) {
      this.sqlite.exec('ROLLBACK');
      throw err;
    }

    return {
      deleted_transactions: deletedTransactions,
      deleted_events: deletedEvents,
    };
  }

  deleteBank(id) {
    const res = this.sqlite.prepare('DELETE FROM banks WHERE id = ?').run(Number(id));
    return res.changes > 0;
  }

  // ---- Hook Events ----
  createHookEvent(event) {
    const receivedAt = event.received_at || nowIso();
    const result = this.sqlite
      .prepare(
        `INSERT INTO hook_events (
          raw_text, raw_hash, source_ip, headers_json, status,
          matched_bank_code, transaction_id, parsed_json, error_message, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.raw_text,
        event.raw_hash,
        event.source_ip ?? null,
        event.headers ? JSON.stringify(event.headers) : null,
        event.status || 'unmatched',
        event.matched_bank_code ?? null,
        event.transaction_id ?? null,
        event.parsed ? JSON.stringify(event.parsed) : null,
        event.error_message ?? null,
        receivedAt,
      );
    return this.getHookEventById(result.lastInsertRowid);
  }

  updateHookEvent(id, patch) {
    const current = this.getHookEventById(id);
    if (!current) return null;
    this.sqlite
      .prepare(
        `UPDATE hook_events
         SET status = ?, matched_bank_code = ?, transaction_id = ?, parsed_json = ?, error_message = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? current.status,
        patch.matched_bank_code !== undefined ? patch.matched_bank_code : current.matched_bank_code,
        patch.transaction_id !== undefined ? patch.transaction_id : current.transaction_id,
        patch.parsed !== undefined
          ? patch.parsed
            ? JSON.stringify(patch.parsed)
            : null
          : current.parsed
            ? JSON.stringify(current.parsed)
            : null,
        patch.error_message !== undefined ? patch.error_message : current.error_message,
        Number(id),
      );
    return this.getHookEventById(id);
  }

  getHookEventById(id) {
    const row = this.sqlite.prepare('SELECT * FROM hook_events WHERE id = ?').get(Number(id));
    return hydrateHookEvent(row);
  }

  listHookEvents({ status, q, page = 1, limit = 50 } = {}) {
    const where = [];
    const params = [];

    if (status && ['parsed', 'unmatched', 'duplicate', 'error'].includes(status)) {
      where.push('status = ?');
      params.push(status);
    }
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      where.push('(raw_text LIKE ? OR matched_bank_code LIKE ? OR error_message LIKE ?)');
      params.push(like, like, like);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const safeLimit = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 50));
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const offset = (safePage - 1) * safeLimit;

    const countRow = this.sqlite
      .prepare(`SELECT COUNT(*) AS total FROM hook_events ${whereSql}`)
      .get(...params);
    const total = Number(countRow?.total || 0);

    const rows = this.sqlite
      .prepare(
        `SELECT * FROM hook_events ${whereSql} ORDER BY received_at DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, safeLimit, offset);

    // Status summary counts
    const statusRows = this.sqlite
      .prepare('SELECT status, COUNT(*) AS cnt FROM hook_events GROUP BY status')
      .all();
    const counts = { parsed: 0, unmatched: 0, duplicate: 0, error: 0, total: 0 };
    for (const r of statusRows) {
      counts[r.status] = Number(r.cnt);
      counts.total += Number(r.cnt);
    }

    return {
      items: rows.map(hydrateHookEvent),
      counts,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        total_pages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  listReparseableEvents() {
    const rows = this.sqlite
      .prepare(
        `SELECT * FROM hook_events WHERE status IN ('unmatched', 'error') ORDER BY received_at ASC, id ASC`,
      )
      .all();
    return rows.map(hydrateHookEvent);
  }

  deleteHookEvent(id) {
    const res = this.sqlite.prepare('DELETE FROM hook_events WHERE id = ?').run(Number(id));
    return res.changes > 0;
  }

  // ---- Transactions ----
  getTransactionById(id) {
    return this.sqlite.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(id)) || null;
  }

  getTransactionByRawHash(rawHash) {
    return (
      this.sqlite.prepare('SELECT * FROM transactions WHERE raw_hash = ?').get(String(rawHash)) ||
      null
    );
  }

  createTransaction(tx) {
    const now = nowIso();
    const result = this.sqlite
      .prepare(
        `INSERT INTO transactions (
          bank_code, bank_name, tx_time, tx_time_raw, raw_hash,
          amount, currency, direction, content, code, balance,
          bank_txid, bank_sender, account_number, hook_event_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        tx.bank_code,
        tx.bank_name,
        tx.tx_time,
        tx.tx_time_raw ?? null,
        tx.raw_hash,
        tx.amount,
        tx.currency || 'VND',
        tx.direction,
        tx.content ?? null,
        tx.code ?? null,
        tx.balance ?? null,
        tx.bank_txid ?? null,
        tx.bank_sender ?? null,
        tx.account_number ?? null,
        tx.hook_event_id ?? null,
        now,
        now,
      );
    return this.getTransactionById(result.lastInsertRowid);
  }

  listTransactions({ from, to, bank_code, direction, q, code, page = 1, limit = 50 } = {}) {
    const where = [];
    const params = [];

    if (from) {
      where.push('tx_time >= ?');
      params.push(from);
    }
    if (to) {
      where.push('tx_time <= ?');
      params.push(to);
    }
    if (bank_code && String(bank_code).trim()) {
      where.push('bank_code = ?');
      params.push(String(bank_code).trim());
    }
    if (direction && ['in', 'out'].includes(direction)) {
      where.push('direction = ?');
      params.push(direction);
    }
    if (code && String(code).trim()) {
      where.push('code = ?');
      params.push(String(code).trim());
    }
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      where.push(
        '(content LIKE ? OR code LIKE ? OR bank_txid LIKE ? OR bank_sender LIKE ? OR account_number LIKE ? OR bank_name LIKE ?)',
      );
      params.push(like, like, like, like, like, like);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const safeLimit = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 50));
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const offset = (safePage - 1) * safeLimit;

    const agg = this.sqlite
      .prepare(
        `SELECT
          COUNT(*) AS total,
          COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE 0 END), 0) AS total_in,
          COALESCE(SUM(CASE WHEN direction = 'out' THEN amount ELSE 0 END), 0) AS total_out
         FROM transactions ${whereSql}`,
      )
      .get(...params);

    const total = Number(agg?.total || 0);
    const totalIn = Number(agg?.total_in || 0);
    const totalOut = Number(agg?.total_out || 0);

    const items = this.sqlite
      .prepare(
        `SELECT * FROM transactions ${whereSql} ORDER BY tx_time DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, safeLimit, offset);

    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        total_pages: Math.max(1, Math.ceil(total / safeLimit)),
      },
      totals: {
        total_in: totalIn,
        total_out: totalOut,
        net: totalIn - totalOut,
        count: total,
      },
    };
  }

  deleteTransaction(id) {
    const res = this.sqlite.prepare('DELETE FROM transactions WHERE id = ?').run(Number(id));
    return res.changes > 0;
  }

  // ---- Statistics ----
  getStats({ from, to, bank_code, offsetMinutes = 420, granularity = 'day' } = {}) {
    const where = [];
    const params = [];

    if (from) {
      where.push('tx_time >= ?');
      params.push(from);
    }
    if (to) {
      where.push('tx_time <= ?');
      params.push(to);
    }
    if (bank_code && String(bank_code).trim()) {
      where.push('bank_code = ?');
      params.push(String(bank_code).trim());
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const summaryRow = this.sqlite
      .prepare(
        `SELECT
          COUNT(*) AS total_count,
          COALESCE(SUM(CASE WHEN direction = 'in' THEN 1 ELSE 0 END), 0) AS count_in,
          COALESCE(SUM(CASE WHEN direction = 'out' THEN 1 ELSE 0 END), 0) AS count_out,
          COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE 0 END), 0) AS total_in,
          COALESCE(SUM(CASE WHEN direction = 'out' THEN amount ELSE 0 END), 0) AS total_out
         FROM transactions ${whereSql}`,
      )
      .get(...params);

    const totalIn = Number(summaryRow?.total_in || 0);
    const totalOut = Number(summaryRow?.total_out || 0);

    const byBankRows = this.sqlite
      .prepare(
        `SELECT
          bank_code,
          MAX(bank_name) AS bank_name,
          COUNT(*) AS count,
          COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE 0 END), 0) AS total_in,
          COALESCE(SUM(CASE WHEN direction = 'out' THEN amount ELSE 0 END), 0) AS total_out
         FROM transactions ${whereSql}
         GROUP BY bank_code
         ORDER BY (total_in + total_out) DESC`,
      )
      .all(...params);

    const byBank = byBankRows.map((r) => {
      const bi = Number(r.total_in || 0);
      const bo = Number(r.total_out || 0);
      return {
        bank_code: r.bank_code,
        bank_name: r.bank_name,
        total_in: bi,
        total_out: bo,
        net: bi - bo,
        count: Number(r.count || 0),
      };
    });

    // Time-series bucketing in requested timezone
    const txRows = this.sqlite
      .prepare(`SELECT tx_time, amount, direction FROM transactions ${whereSql} ORDER BY tx_time ASC`)
      .all(...params);

    const bucketMap = new Map();
    for (const row of txRows) {
      const bucket = formatUtcToBucket(row.tx_time, offsetMinutes, granularity);
      if (!bucketMap.has(bucket)) {
        bucketMap.set(bucket, { bucket, total_in: 0, total_out: 0, net: 0, count: 0 });
      }
      const entry = bucketMap.get(bucket);
      const amt = Number(row.amount || 0);
      if (row.direction === 'in') {
        entry.total_in += amt;
        entry.net += amt;
      } else {
        entry.total_out += amt;
        entry.net -= amt;
      }
      entry.count += 1;
    }

    const series = [...bucketMap.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));

    return {
      summary: {
        total_in: totalIn,
        total_out: totalOut,
        net: totalIn - totalOut,
        count_in: Number(summaryRow?.count_in || 0),
        count_out: Number(summaryRow?.count_out || 0),
        total_count: Number(summaryRow?.total_count || 0),
      },
      by_bank: byBank,
      series,
    };
  }

  // ---- Awaiting Transactions ----
  expireOverdueAwaitingTransactions(now = nowIso()) {
    this.sqlite
      .prepare(
        `UPDATE awaiting_transactions
         SET status = 'expired', updated_at = ?
         WHERE status = 'pending' AND expires_at < ?`,
      )
      .run(now, now);
  }

  createAwaitingTransaction(item) {
    const now = nowIso();
    const result = this.sqlite
      .prepare(
        `INSERT INTO awaiting_transactions (
          code, expected_amount, currency, bank_code, status, expires_at,
          webhook_url, webhook_method, webhook_headers, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.code,
        Number(item.expected_amount),
        item.currency || 'VND',
        item.bank_code ?? null,
        item.expires_at,
        item.webhook_url ?? null,
        item.webhook_method || 'POST',
        item.webhook_headers ? JSON.stringify(item.webhook_headers) : null,
        now,
        now,
      );
    return this.getAwaitingTransactionById(result.lastInsertRowid);
  }

  getAwaitingTransactionById(id) {
    this.expireOverdueAwaitingTransactions();
    const row = this.sqlite
      .prepare('SELECT * FROM awaiting_transactions WHERE id = ?')
      .get(Number(id));
    return hydrateAwaitingTransaction(row);
  }

  getAwaitingTransactionByCode(code) {
    this.expireOverdueAwaitingTransactions();
    const row = this.sqlite
      .prepare('SELECT * FROM awaiting_transactions WHERE UPPER(code) = UPPER(?)')
      .get(String(code || '').trim());
    return hydrateAwaitingTransaction(row);
  }

  listActiveAwaitingTransactions(now = nowIso()) {
    this.expireOverdueAwaitingTransactions(now);
    const rows = this.sqlite
      .prepare(
        `SELECT * FROM awaiting_transactions
         WHERE status = 'pending' AND expires_at >= ?
         ORDER BY created_at ASC, id ASC`,
      )
      .all(now);
    return rows.map(hydrateAwaitingTransaction);
  }

  listAwaitingTransactions({ status, bank_code, q, page = 1, limit = 50 } = {}) {
    this.expireOverdueAwaitingTransactions();
    const where = [];
    const params = [];

    if (status && ['pending', 'matched', 'expired', 'cancelled'].includes(status)) {
      where.push('status = ?');
      params.push(status);
    }
    if (bank_code && String(bank_code).trim()) {
      where.push('bank_code = ?');
      params.push(String(bank_code).trim());
    }
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      where.push('(code LIKE ? OR bank_code LIKE ? OR webhook_url LIKE ?)');
      params.push(like, like, like);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const safeLimit = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 50));
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const offset = (safePage - 1) * safeLimit;

    const countRow = this.sqlite
      .prepare(`SELECT COUNT(*) AS total FROM awaiting_transactions ${whereSql}`)
      .get(...params);
    const total = Number(countRow?.total || 0);

    const rows = this.sqlite
      .prepare(
        `SELECT * FROM awaiting_transactions ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, safeLimit, offset);

    const statusRows = this.sqlite
      .prepare('SELECT status, COUNT(*) AS cnt FROM awaiting_transactions GROUP BY status')
      .all();
    const counts = { pending: 0, matched: 0, expired: 0, cancelled: 0, total: 0 };
    for (const r of statusRows) {
      counts[r.status] = Number(r.cnt);
      counts.total += Number(r.cnt);
    }

    return {
      items: rows.map(hydrateAwaitingTransaction),
      counts,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        total_pages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  markAwaitingTransactionMatched(id, { transaction_id, hook_event_id, matched_at }) {
    const now = matched_at || nowIso();
    const res = this.sqlite
      .prepare(
        `UPDATE awaiting_transactions
         SET status = 'matched',
             matched_transaction_id = ?,
             matched_hook_event_id = ?,
             matched_at = ?,
             updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(
        transaction_id ?? null,
        hook_event_id ?? null,
        now,
        now,
        Number(id),
      );
    if (res.changes === 0) return null;
    return this.getAwaitingTransactionById(id);
  }

  recordAwaitingWebhookResult(id, { webhook_status, webhook_response, webhook_error, webhook_sent_at }) {
    const now = webhook_sent_at || nowIso();
    this.sqlite
      .prepare(
        `UPDATE awaiting_transactions
         SET webhook_status = ?,
             webhook_response = ?,
             webhook_error = ?,
             webhook_sent_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        webhook_status ?? null,
        webhook_response ?? null,
        webhook_error ?? null,
        now,
        now,
        Number(id),
      );
    return this.getAwaitingTransactionById(id);
  }

  cancelAwaitingTransaction(id) {
    const now = nowIso();
    this.sqlite
      .prepare(
        `UPDATE awaiting_transactions
         SET status = 'cancelled', updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(now, Number(id));
    return this.getAwaitingTransactionById(id);
  }

  deleteAwaitingTransaction(id) {
    const res = this.sqlite
      .prepare('DELETE FROM awaiting_transactions WHERE id = ?')
      .run(Number(id));
    return res.changes > 0;
  }
}
