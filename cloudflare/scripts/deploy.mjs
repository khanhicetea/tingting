import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cfRoot = path.resolve(__dirname, '..');
const wranglerBin = path.join(cfRoot, 'node_modules', '.bin', 'wrangler');

const extraArgs = process.argv.slice(2);
const isDryRun = extraArgs.includes('--dry-run');

const d1DatabaseId = String(process.env.D1_DATABASE_ID || '').trim();
const d1DatabaseName = String(process.env.D1_DATABASE_NAME || '').trim();
const workerName = String(process.env.WORKER_NAME || '').trim();

const baseConfigPath = path.join(cfRoot, 'wrangler.jsonc');
const tempConfigPath = path.join(cfRoot, '.wrangler-deploy.jsonc');

let configArgs = [];
let createdTempConfig = false;

try {
  if (d1DatabaseId || d1DatabaseName || workerName) {
    let raw = fs.readFileSync(baseConfigPath, 'utf8');
    if (d1DatabaseId) {
      raw = raw.replace(/"database_id"\s*:\s*"[^"]*"/, `"database_id": ${JSON.stringify(d1DatabaseId)}`);
    }
    if (d1DatabaseName) {
      raw = raw.replace(/"database_name"\s*:\s*"[^"]*"/, `"database_name": ${JSON.stringify(d1DatabaseName)}`);
    }
    if (workerName) {
      raw = raw.replace(/"name"\s*:\s*"[^"]*"/, `"name": ${JSON.stringify(workerName)}`);
    }
    fs.writeFileSync(tempConfigPath, raw, 'utf8');
    createdTempConfig = true;
    configArgs = ['--config', tempConfigPath];
  }

  const runWrangler = (args) => {
    execFileSync(wranglerBin, [...args, ...configArgs], {
      cwd: cfRoot,
      stdio: 'inherit',
      env: process.env,
    });
  };

  if (!isDryRun) {
    runWrangler(['d1', 'migrations', 'apply', 'DB', '--remote']);
  }

  const deployArgs = ['deploy', '--keep-vars', ...extraArgs];
  runWrangler(deployArgs);
} finally {
  if (createdTempConfig && fs.existsSync(tempConfigPath)) {
    fs.rmSync(tempConfigPath, { force: true });
  }
}
