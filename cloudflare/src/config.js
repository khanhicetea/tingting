export function loadConfig(env = {}) {
  return {
    apiKey: typeof env.API_KEY === 'string' ? env.API_KEY.trim() : '',
    adminPassword: typeof env.ADMIN_PASSWORD === 'string' ? env.ADMIN_PASSWORD.trim() : '',
    sessionSecret: typeof env.SESSION_SECRET === 'string' ? env.SESSION_SECRET.trim() : '',
    sessionTtlSeconds: Number.parseInt(env.SESSION_TTL_SECONDS || '604800', 10) || 604800,
    allowUnauthenticated: String(env.ALLOW_UNAUTHENTICATED || '').toLowerCase() === 'true',
    defaultTimezone: env.DEFAULT_TIMEZONE || '+07:00',
    defaultCurrency: env.DEFAULT_CURRENCY || 'VND',
    iosShortcutIcloudUrl:
      typeof env.IOS_SHORTCUT_ICLOUD_URL === 'string' ? env.IOS_SHORTCUT_ICLOUD_URL.trim() : '',
    iosShortcutName:
      typeof env.IOS_SHORTCUT_NAME === 'string' && env.IOS_SHORTCUT_NAME.trim()
        ? env.IOS_SHORTCUT_NAME.trim()
        : 'TingTing-Forward',
    maxBodyBytes: Number.parseInt(env.MAX_BODY_BYTES || String(1024 * 1024), 10) || 1024 * 1024,
  };
}
