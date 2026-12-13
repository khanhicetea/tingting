import http from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { TingTingDB } from './db.js';

const config = loadConfig();
const db = new TingTingDB(config.dbPath, {
  defaultTimezone: config.defaultTimezone,
  defaultCurrency: config.defaultCurrency,
  iosShortcutIcloudUrl: config.iosShortcutIcloudUrl,
  iosShortcutName: config.iosShortcutName,
});

const app = createApp({ db, config });
const server = http.createServer(app);

server.listen(config.port, config.host, () => {
  console.log(`TingTing (node) listening at http://${config.host}:${config.port}`);
  console.log(`Admin WebUI: http://${config.host}:${config.port}/web`);
  console.log(`SQLite DB:   ${config.dbPath}`);
  if (!config.apiKey && !config.allowUnauthenticated) {
    console.warn('WARNING: API_KEY is not set. /webhook/* will return 503 until configured.');
  }
  if (!config.adminPassword && !config.allowUnauthenticated) {
    console.warn('WARNING: ADMIN_PASSWORD is not set. /web login and /api/* will return 503 until configured.');
  }
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
