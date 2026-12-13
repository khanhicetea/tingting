import crypto from 'node:crypto';

export function normalizeRawText(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

export function sha256Hex(input) {
  const hash = crypto.createHash('sha256');
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    return hash.update(input).digest('hex');
  }
  return hash.update(String(input), 'utf8').digest('hex');
}

const ALPHANUM_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function generateAlphanumCode(length = 12) {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ALPHANUM_CHARS[bytes[i] % ALPHANUM_CHARS.length];
  }
  return out;
}

export function nowIso() {
  return new Date().toISOString();
}

export function slugifyBankCode(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function sanitizeHeaders(headers) {
  const blocked = new Set(['x-api-key', 'x-admin-password', 'authorization', 'cookie', 'set-cookie']);
  const allowed = new Set([
    'content-type',
    'user-agent',
    'x-forwarded-for',
    'x-real-ip',
    'cf-connecting-ip',
    'host',
  ]);
  const out = {};
  if (!headers) return out;

  const entries = typeof headers.entries === 'function' ? headers.entries() : Object.entries(headers);
  for (const [k, v] of entries) {
    const lk = String(k).toLowerCase();
    if (blocked.has(lk)) {
      out[lk] = '[REDACTED]';
    } else if (allowed.has(lk)) {
      out[lk] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
    }
  }
  return out;
}

export function parseTimezoneOffsetMinutes(tz = '+07:00') {
  const s = String(tz || '+07:00').trim().toUpperCase();
  if (s === 'Z' || s === 'UTC') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(s);
  if (!match) return 420; // default +07:00
  const sign = match[1] === '-' ? -1 : 1;
  const hours = Number.parseInt(match[2], 10);
  const mins = Number.parseInt(match[3], 10);
  return sign * (hours * 60 + mins);
}

export function formatOffset(minutes) {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

function localDateParts(date, offsetMinutes) {
  const shifted = new Date(date.getTime() + offsetMinutes * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function localStartOfDayUtcIso(year, month, day, offsetMinutes) {
  const utcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0) - offsetMinutes * 60_000;
  return new Date(utcMs).toISOString();
}

function localEndOfDayUtcIso(year, month, day, offsetMinutes) {
  const utcMs = Date.UTC(year, month - 1, day, 23, 59, 59, 999) - offsetMinutes * 60_000;
  return new Date(utcMs).toISOString();
}

function parseBoundaryParam(value, isEnd, offsetMinutes) {
  if (!value) return null;
  const str = String(value).trim();
  if (!str) return null;
  // Date-only format YYYY-MM-DD interpreted in target timezone
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (dateOnly) {
    const y = Number.parseInt(dateOnly[1], 10);
    const m = Number.parseInt(dateOnly[2], 10);
    const d = Number.parseInt(dateOnly[3], 10);
    return isEnd
      ? localEndOfDayUtcIso(y, m, d, offsetMinutes)
      : localStartOfDayUtcIso(y, m, d, offsetMinutes);
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }
  return null;
}

export function computeDateRange({ preset, from, to, tz = '+07:00', now = new Date() } = {}) {
  const offsetMinutes = parseTimezoneOffsetMinutes(tz);
  const normalizedTz = formatOffset(offsetMinutes);
  const { year, month, day } = localDateParts(now, offsetMinutes);

  const normalizedPreset = String(preset || (from || to ? 'custom' : 'all')).toLowerCase();

  let fromIso = null;
  let toIso = null;

  if (normalizedPreset === 'today') {
    fromIso = localStartOfDayUtcIso(year, month, day, offsetMinutes);
    toIso = localEndOfDayUtcIso(year, month, day, offsetMinutes);
  } else if (normalizedPreset === 'yesterday') {
    const prev = new Date(Date.UTC(year, month - 1, day - 1));
    fromIso = localStartOfDayUtcIso(
      prev.getUTCFullYear(),
      prev.getUTCMonth() + 1,
      prev.getUTCDate(),
      offsetMinutes,
    );
    toIso = localEndOfDayUtcIso(
      prev.getUTCFullYear(),
      prev.getUTCMonth() + 1,
      prev.getUTCDate(),
      offsetMinutes,
    );
  } else if (normalizedPreset === '7d') {
    const start = new Date(Date.UTC(year, month - 1, day - 6));
    fromIso = localStartOfDayUtcIso(
      start.getUTCFullYear(),
      start.getUTCMonth() + 1,
      start.getUTCDate(),
      offsetMinutes,
    );
    toIso = localEndOfDayUtcIso(year, month, day, offsetMinutes);
  } else if (normalizedPreset === '30d') {
    const start = new Date(Date.UTC(year, month - 1, day - 29));
    fromIso = localStartOfDayUtcIso(
      start.getUTCFullYear(),
      start.getUTCMonth() + 1,
      start.getUTCDate(),
      offsetMinutes,
    );
    toIso = localEndOfDayUtcIso(year, month, day, offsetMinutes);
  } else if (normalizedPreset === 'this_month') {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    fromIso = localStartOfDayUtcIso(year, month, 1, offsetMinutes);
    toIso = localEndOfDayUtcIso(year, month, lastDay, offsetMinutes);
  } else if (normalizedPreset === 'last_month') {
    const firstPrev = new Date(Date.UTC(year, month - 2, 1));
    const py = firstPrev.getUTCFullYear();
    const pm = firstPrev.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    fromIso = localStartOfDayUtcIso(py, pm, 1, offsetMinutes);
    toIso = localEndOfDayUtcIso(py, pm, lastDay, offsetMinutes);
  } else if (normalizedPreset === 'this_year') {
    fromIso = localStartOfDayUtcIso(year, 1, 1, offsetMinutes);
    toIso = localEndOfDayUtcIso(year, 12, 31, offsetMinutes);
  } else if (normalizedPreset === 'custom') {
    fromIso = parseBoundaryParam(from, false, offsetMinutes);
    toIso = parseBoundaryParam(to, true, offsetMinutes);
  }

  let granularity = 'day';
  if (normalizedPreset === 'this_year' || normalizedPreset === 'all') {
    granularity = 'month';
  } else if (fromIso && toIso) {
    const diffDays = (new Date(toIso).getTime() - new Date(fromIso).getTime()) / 86_400_000;
    if (diffDays > 95) granularity = 'month';
  }

  return {
    preset: normalizedPreset,
    from: fromIso,
    to: toIso,
    tz: normalizedTz,
    offsetMinutes,
    granularity,
  };
}

export function formatUtcToBucket(isoString, offsetMinutes, granularity = 'day') {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'unknown';
  const shifted = new Date(date.getTime() + offsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  if (granularity === 'month') return `${y}-${m}`;
  return `${y}-${m}-${d}`;
}

export function extractJsonFromText(input) {
  if (typeof input !== 'string') return input;
  let cleaned = input.trim();

  // Strip fenced markdown blocks like ```json ... ```
  const fenceMatch = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(cleaned);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  } else {
    const embeddedFence = /```(?:json)?\s*\n([\s\S]*?)\n```/i.exec(cleaned);
    if (embeddedFence) {
      cleaned = embeddedFence[1].trim();
    }
  }

  return JSON.parse(cleaned);
}
