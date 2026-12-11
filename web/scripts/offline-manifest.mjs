#!/usr/bin/env node
// Post-build: list every file in dist/ that the app needs offline (everything except the large
// downloadable originals), for the "Download for offline use" button in Settings.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WEB_ROOT, listFilesRecursive } from './lib/util.mjs';

const DIST = path.join(WEB_ROOT, 'dist');
if (!fs.existsSync(DIST)) {
  console.error('[offline] dist/ not found — run vite build first');
  process.exit(1);
}
const files = listFilesRecursive(DIST)
  .map((f) => '/' + path.relative(DIST, f).split(path.sep).join('/'))
  .filter((u) => !u.startsWith('/downloads/') && u !== '/offline-manifest.json' && u !== '/_redirects' && u !== '/sw.js');
const bytes = files.reduce((a, u) => a + fs.statSync(path.join(DIST, u)).size, 0);
const version = crypto.createHash('sha1').update(files.join('\n')).digest('hex').slice(0, 12);
fs.writeFileSync(path.join(DIST, 'offline-manifest.json'), JSON.stringify({ version, generatedAt: new Date().toISOString(), bytes, files }));
console.log(`[offline] ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB → dist/offline-manifest.json`);
