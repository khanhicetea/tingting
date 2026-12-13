import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(__dirname, '..');

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export function loadConfig(overrides = {}) {
  loadDotEnv(path.join(PACKAGE_ROOT, '.env'));

  const env = { ...process.env, ...overrides };
  const rawDbPath = env.DB_PATH || './data/tingting.sqlite';
  const dbPath =
    rawDbPath === ':memory:'
      ? ':memory:'
      : path.isAbsolute(rawDbPath)
        ? rawDbPath
        : path.resolve(PACKAGE_ROOT, rawDbPath);

  return {
    host: env.HOST || '127.0.0.1',
    port: Number.parseInt(env.PORT || '3000', 10) || 3000,
    apiKey: typeof env.API_KEY === 'string' ? env.API_KEY.trim() : '',
    adminPassword: typeof env.ADMIN_PASSWORD === 'string' ? env.ADMIN_PASSWORD.trim() : '',
    sessionSecret: typeof env.SESSION_SECRET === 'string' ? env.SESSION_SECRET.trim() : '',
    sessionTtlSeconds: Number.parseInt(env.SESSION_TTL_SECONDS || '604800', 10) || 604800,
    allowUnauthenticated: String(env.ALLOW_UNAUTHENTICATED || '').toLowerCase() === 'true',
    dbPath,
    defaultTimezone: env.DEFAULT_TIMEZONE || '+07:00',
    defaultCurrency: env.DEFAULT_CURRENCY || 'VND',
    iosShortcutIcloudUrl:
      typeof env.IOS_SHORTCUT_ICLOUD_URL === 'string' ? env.IOS_SHORTCUT_ICLOUD_URL.trim() : '',
    iosShortcutName:
      typeof env.IOS_SHORTCUT_NAME === 'string' && env.IOS_SHORTCUT_NAME.trim()
        ? env.IOS_SHORTCUT_NAME.trim()
        : 'TingTing-Forward',
    maxBodyBytes: Number.parseInt(env.MAX_BODY_BYTES || String(1024 * 1024), 10) || 1024 * 1024,
    packageRoot: PACKAGE_ROOT,
  };
}
