// Generates content on first run (used by `npm run dev`) so a fresh clone just works.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { GENERATED_DIR } from './lib/util.mjs';

if (!fs.existsSync(path.join(GENERATED_DIR, 'catalog.json'))) {
  console.log('[content] generated content missing — running the content pipeline once…');
  const r = spawnSync(process.execPath, ['scripts/build-content.mjs'], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
