#!/usr/bin/env node
// Checks every external resource URL and writes ../planning/link-check.json.
// The content pipeline attaches the result to the resource library and annotates
// dead links in lessons with an archived copy. Run: npm run check-links
//
// Politeness / accuracy:
// - at most one request at a time per host, a short pause between requests to the same host;
// - HEAD first, GET when HEAD is refused; 429/503 are retried after Retry-After (capped);
// - a 403 is retried once with full browser-like headers (many sites block unknown clients);
// - links that still look dead are looked up in the Wayback Machine availability API.
import fs from 'node:fs';
import path from 'node:path';
import { GENERATED_DIR, PLANNING_DIR, writeJson } from './lib/util.mjs';

const CONCURRENCY = 8; // distinct hosts in flight
const TIMEOUT_MS = 15_000;
const SAME_HOST_GAP_MS = 1200;
// Hosts that rate-limit aggressively get a longer pause between requests.
const HOST_GAP_MS = { 'web.archive.org': 6000, 'www.rfc-editor.org': 3000, 'medium.com': 3000 };
const MAX_RETRY_WAIT_MS = 20_000;
const UA = 'Mozilla/5.0 (compatible; TheDesignDesk-LinkCheck/1.1)';
const BROWSER_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};
const only = process.argv.slice(2); // optional: limit to URLs containing these substrings

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { resources } = JSON.parse(fs.readFileSync(path.join(GENERATED_DIR, 'resources.json'), 'utf8'));
// The Topic map's links (awesome-system-design-resources) are checked too; they are not in the resource library.
const topicMapPath = path.join(GENERATED_DIR, 'topic-map.json');
const topicUrls = fs.existsSync(topicMapPath) ? JSON.parse(fs.readFileSync(topicMapPath, 'utf8')).groups.flatMap((g) => g.topics.map((t) => t.url)) : [];
let urls = [...new Set([...resources.map((r) => r.url), ...topicUrls])];
if (only.length) urls = urls.filter((u) => only.some((o) => u.includes(o)));

function classify(code) {
  if (code >= 200 && code < 300) return 'ok';
  if (code === 404 || code === 410) return 'not-found';
  if (code === 401 || code === 403 || code === 429 || code === 999) return 'blocked';
  if (code >= 500) return 'server-error';
  return 'error';
}

async function request(url, method, headers) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { method, redirect: 'follow', signal: ctrl.signal, headers });
    if (method === 'GET') res.body?.cancel?.();
    return { code: res.status, finalUrl: res.url, redirected: res.redirected, retryAfter: res.headers.get('retry-after') };
  } finally {
    clearTimeout(t);
  }
}

async function check(url) {
  const base = { 'user-agent': UA, accept: '*/*' };
  try {
    let r = await request(url, 'HEAD', base);
    if (r.code >= 400) r = await request(url, 'GET', base);
    for (let attempt = 0; attempt < 2 && (r.code === 429 || r.code === 503); attempt++) {
      const wait = Math.min(MAX_RETRY_WAIT_MS, (Number(r.retryAfter) || 5 * (attempt + 1)) * 1000);
      await sleep(wait);
      r = await request(url, 'GET', BROWSER_HEADERS);
    }
    if (r.code === 403 || r.code === 401 || r.code === 999) r = await request(url, 'GET', BROWSER_HEADERS);
    const status = classify(r.code);
    const crossHost = r.redirected && new URL(r.finalUrl).hostname.replace(/^www\./, '') !== new URL(url).hostname.replace(/^www\./, '');
    return { status: status === 'ok' && crossHost ? 'redirected' : status, httpStatus: r.code, finalUrl: r.finalUrl !== url ? r.finalUrl : undefined };
  } catch (e) {
    return { status: 'unreachable', error: e.name === 'AbortError' ? 'timeout' : String(e.cause?.code || e.message).slice(0, 80) };
  }
}

async function wayback(url) {
  try {
    const res = await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, { headers: { 'user-agent': UA } });
    if (!res.ok) return null;
    const snap = (await res.json())?.archived_snapshots?.closest;
    return snap?.available && String(snap.status).startsWith('2') ? { url: snap.url.replace(/^http:/, 'https:'), timestamp: snap.timestamp } : null;
  } catch {
    return null;
  }
}

// Group by host; each worker takes a whole host so one site never sees parallel requests.
const byHost = new Map();
for (const u of urls) {
  const h = new URL(u).hostname;
  if (!byHost.has(h)) byHost.set(h, []);
  byHost.get(h).push(u);
}
const hosts = [...byHost.keys()].sort((a, b) => byHost.get(b).length - byHost.get(a).length);
const results = {};
let done = 0;
async function worker() {
  for (let h = hosts.shift(); h; h = hosts.shift()) {
    for (const [i, url] of byHost.get(h).entries()) {
      if (i) await sleep(HOST_GAP_MS[h] ?? SAME_HOST_GAP_MS);
      results[url] = await check(url);
      done++;
      if (done % 50 === 0) console.log(`[links] ${done}/${urls.length}`);
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

const dead = Object.entries(results).filter(([, r]) => ['not-found', 'unreachable', 'server-error', 'error'].includes(r.status));
console.log(`[links] looking up ${dead.length} dead/failing link(s) in the Wayback Machine…`);
for (const [url, r] of dead) {
  r.archived = (await wayback(url)) || undefined;
  await sleep(800);
}

// Keep earlier results for URLs not re-checked in a partial run.
const outPath = path.join(PLANNING_DIR, 'link-check.json');
const previous = only.length && fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')).results : {};
const merged = { ...previous, ...results };
const summary = Object.values(merged).reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {});
writeJson(outPath, { checkedAt: new Date().toISOString(), total: Object.keys(merged).length, summary, results: merged }, true);
console.log('[links] done', summary, `· archived copies found: ${dead.filter(([, r]) => r.archived).length}/${dead.length}`);
