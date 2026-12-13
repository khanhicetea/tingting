import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cfRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(cfRoot, '..');
const checkOnly = process.argv.includes('--check');

function collectFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, base));
    } else if (entry.isFile()) {
      out.push(path.relative(base, full));
    }
  }
  return out.sort();
}

function filesEqual(a, b) {
  if (!fs.existsSync(a) || !fs.existsSync(b)) return false;
  return fs.readFileSync(a).equals(fs.readFileSync(b));
}

const syncPairs = [
  {
    type: 'file',
    src: path.join(repoRoot, 'db', 'schema.sql'),
    dst: path.join(cfRoot, 'migrations', '0001_init.sql'),
    label: 'db/schema.sql -> cloudflare/migrations/0001_init.sql',
  },
  {
    type: 'dir',
    src: path.join(repoRoot, 'shared'),
    dst: path.join(cfRoot, 'src', 'shared'),
    label: 'shared/* -> cloudflare/src/shared/*',
  },
  {
    type: 'dir',
    src: path.join(repoRoot, 'node', 'public'),
    dst: path.join(cfRoot, 'public', 'web'),
    label: 'node/public/* -> cloudflare/public/web/*',
  },
];

if (checkOnly) {
  const drifts = [];
  for (const pair of syncPairs) {
    if (pair.type === 'file') {
      if (!filesEqual(pair.src, pair.dst)) {
        drifts.push(pair.label);
      }
    } else {
      const srcFiles = collectFiles(pair.src);
      const dstFiles = fs.existsSync(pair.dst) ? collectFiles(pair.dst) : [];
      if (srcFiles.length !== dstFiles.length || srcFiles.some((f, i) => f !== dstFiles[i])) {
        drifts.push(`${pair.label} (file list mismatch)`);
        continue;
      }
      for (const rel of srcFiles) {
        if (!filesEqual(path.join(pair.src, rel), path.join(pair.dst, rel))) {
          drifts.push(`${pair.label} (${rel})`);
        }
      }
    }
  }

  if (drifts.length > 0) {
    console.error('Sync drift detected! Run `cd cloudflare && npm run sync` to update:');
    for (const d of drifts) console.error(`  - ${d}`);
    process.exit(1);
  }
  console.log('All synced files in cloudflare/ match canonical sources.');
  process.exit(0);
}

for (const pair of syncPairs) {
  if (pair.type === 'file') {
    fs.mkdirSync(path.dirname(pair.dst), { recursive: true });
    fs.copyFileSync(pair.src, pair.dst);
  } else {
    fs.rmSync(pair.dst, { recursive: true, force: true });
    fs.mkdirSync(pair.dst, { recursive: true });
    fs.cpSync(pair.src, pair.dst, { recursive: true, force: true });
  }
  console.log(`Synced ${pair.label}`);
}
