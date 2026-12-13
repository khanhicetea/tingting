import { createFetchApp } from './shared/app.js';
import { loadConfig } from './config.js';
import { TingTingD1DB } from './db.js';

export default {
  async fetch(request, env, _ctx) {
    const config = loadConfig(env);
    const db = new TingTingD1DB(env.DB, {
      defaultTimezone: config.defaultTimezone,
      defaultCurrency: config.defaultCurrency,
      iosShortcutIcloudUrl: config.iosShortcutIcloudUrl,
      iosShortcutName: config.iosShortcutName,
    });
    const handleRequest = createFetchApp({
      db,
      config,
      runtime: 'cloudflare',
      serveStatic: async (req, url) => {
        if (!env.ASSETS) return null;
        if (url.pathname === '/web') {
          const indexUrl = new URL(req.url);
          indexUrl.pathname = '/web/index.html';
          return await env.ASSETS.fetch(new Request(indexUrl.toString(), req));
        }
        return await env.ASSETS.fetch(req);
      },
      isFallbackShortcutAvailable: () => true,
    });
    return await handleRequest(request);
  },
};
