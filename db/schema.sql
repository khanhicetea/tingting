-- Canonical SQLite / Cloudflare D1 Schema for TingTing
-- Keep all statements strictly compatible with SQLite 3 and Cloudflare D1.

CREATE TABLE IF NOT EXISTS banks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bank_code TEXT NOT NULL UNIQUE,
  bank_name TEXT NOT NULL,
  bank_bin TEXT,
  account_number TEXT,
  account_holder TEXT,
  regex_settings TEXT NOT NULL,
  sample_raw TEXT,
  priority INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1,
  ignore_unmatched_events INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_banks_enabled_priority
  ON banks (enabled, priority DESC, id ASC);

CREATE TABLE IF NOT EXISTS hook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raw_text TEXT NOT NULL,
  raw_hash TEXT NOT NULL,
  source_ip TEXT,
  headers_json TEXT,
  status TEXT NOT NULL DEFAULT 'unmatched'
    CHECK (status IN ('parsed', 'unmatched', 'duplicate', 'error')),
  matched_bank_code TEXT,
  transaction_id INTEGER,
  parsed_json TEXT,
  error_message TEXT,
  received_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hook_events_received_at
  ON hook_events (received_at DESC);

CREATE INDEX IF NOT EXISTS idx_hook_events_status
  ON hook_events (status, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_hook_events_raw_hash
  ON hook_events (raw_hash);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bank_code TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  tx_time TEXT NOT NULL,
  tx_time_raw TEXT,
  raw_hash TEXT NOT NULL UNIQUE,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'VND',
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  content TEXT,
  code TEXT,
  balance REAL,
  bank_txid TEXT,
  bank_sender TEXT,
  account_number TEXT,
  hook_event_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transactions_tx_time
  ON transactions (tx_time DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_bank_time
  ON transactions (bank_code, tx_time DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_direction_time
  ON transactions (direction, tx_time DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_code
  ON transactions (code);

CREATE INDEX IF NOT EXISTS idx_transactions_bank_txid
  ON transactions (bank_txid);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS awaiting_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  expected_amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'VND',
  bank_code TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'matched', 'expired', 'cancelled')),
  expires_at TEXT NOT NULL,
  webhook_url TEXT,
  webhook_method TEXT NOT NULL DEFAULT 'POST',
  webhook_headers TEXT,
  matched_transaction_id INTEGER,
  matched_hook_event_id INTEGER,
  matched_at TEXT,
  webhook_status INTEGER,
  webhook_response TEXT,
  webhook_error TEXT,
  webhook_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_awaiting_status_expires
  ON awaiting_transactions (status, expires_at);

CREATE INDEX IF NOT EXISTS idx_awaiting_code
  ON awaiting_transactions (code);

CREATE INDEX IF NOT EXISTS idx_awaiting_created_at
  ON awaiting_transactions (created_at DESC);
