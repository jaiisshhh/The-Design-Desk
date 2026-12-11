import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const WEB_ROOT = path.resolve(here, '..', '..');
// The original repository is the parent folder of web/ unless overridden.
export const REPO_ROOT = path.resolve(process.env.SDP_REPO_ROOT || path.join(WEB_ROOT, '..'));
export const PLANNING_DIR = path.join(REPO_ROOT, 'planning');
export const GENERATED_DIR = path.join(WEB_ROOT, 'src', 'content', 'generated');
export const PUBLIC_DIR = path.join(WEB_ROOT, 'public');
export const GITHUB_BASE = 'https://github.com/donnemartin/system-design-primer';
export const GITHUB_BLOB = `${GITHUB_BASE}/blob/master`;

export const toPosix = (p) => p.split(path.sep).join('/');
// Supplementary lessons (written for this platform) live in web/supplementary and are
// addressed as "supplementary/<name>.md" so they never mix with repository paths.
export const SUPP_PREFIX = 'supplementary/';
export const isSupplementary = (rel) => rel.startsWith(SUPP_PREFIX);
export const repoPath = (rel) => (isSupplementary(rel) ? path.join(WEB_ROOT, rel) : path.join(REPO_ROOT, rel));
export const readRepo = (rel) => fs.readFileSync(repoPath(rel), 'utf8');

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}
// Every file the pipeline writes, so stale outputs can be pruned afterwards
// (the output folders are never wiped up-front, which keeps a running dev server happy).
export const written = new Set();

export function listFilesRecursive(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listFilesRecursive(full, out);
    else out.push(full);
  }
  return out;
}

export function writeJson(file, data, pretty = false) {
  written.add(path.resolve(file));
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(data, null, pretty ? 2 : 0) + (pretty ? '\n' : ''));
}
export function writeText(file, text) {
  written.add(path.resolve(file));
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, text);
}
export function copyFile(src, dest) {
  written.add(path.resolve(dest));
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

/** Recursively list repository files (posix relative paths), skipping VCS and the app. */
export function listRepoFiles(dir = REPO_ROOT, base = REPO_ROOT, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'web', 'planning', '.claude'].includes(entry.name) && dir === base) continue;
    if (entry.name === 'AGENTS.md' && dir === base) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listRepoFiles(full, base, out);
    else out.push(toPosix(path.relative(base, full)));
  }
  return out.sort();
}

/** Strip unist `position` data to keep generated JSON small. */
export function stripPositions(node) {
  if (!node || typeof node !== 'object') return node;
  delete node.position;
  if (node.data && Object.keys(node.data).length === 0) delete node.data;
  if (Array.isArray(node.children)) node.children.forEach(stripPositions);
  return node;
}

/** Image dimensions from PNG/JPEG/GIF headers (no dependencies). */
export function imageSize(file) {
  try {
    const b = fs.readFileSync(file);
    if (b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (b.toString('ascii', 0, 3) === 'GIF') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch { /* ignore */ }
  return null;
}

export const words = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) || []).length;

export function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}
