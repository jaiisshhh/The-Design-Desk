#!/usr/bin/env node
// Lint supplementary content against web/supplementary/AUTHORING.md.
// Usage: node scripts/check-supplementary.mjs [path-prefix]   e.g. problems/  ood/  data/
// Checks: required headings, sidecars, ```diagram JSON, link schemes and targets, Python runs.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import GithubSlugger from 'github-slugger';
import { parseMarkdown, splitSections } from './lib/markdown.mjs';
import { visit } from 'unist-util-visit';
import { WEB_ROOT } from './lib/util.mjs';

const SUPP = path.join(WEB_ROOT, 'supplementary');
const prefix = (process.argv[2] || '').replace(/\\/g, '/');
const problems = [];
const warn = (f, m) => problems.push(`${f}: ${m}`);
const NODE_TYPES = new Set(['client', 'dns', 'cdn', 'lb', 'web', 'service', 'worker', 'queue', 'stream', 'cache', 'sql', 'nosql', 'object-store', 'search', 'analytics', 'external', 'scheduler', 'monitor']);

const guide = fs.readFileSync(path.join(SUPP, 'AUTHORING.md'), 'utf8');
const idsBlock = guide.slice(guide.indexOf('## Existing item ids'), guide.indexOf('## Primer README anchors'));
const anchorsBlock = guide.slice(guide.indexOf('## Primer README anchors'));
// Ids are the comma-separated lists after each "Label:" in the ids section (single-word ids included).
const knownIds = new Set(
  idsBlock
    .split('\n')
    .filter((l) => /^[A-Z][\w ]*:/.test(l))
    .flatMap((l) => l.split(/(?:^|\.\s+)[A-Z][\w ]*:/))
    .flatMap((part) => part.split(/[,\s]+/))
    .map((w) => w.replace(/\.$/, ''))
    .filter((w) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(w)),
);
const readmeAnchors = new Set(anchorsBlock.split('\n').slice(2).join(' ').split(/[,\s]+/).filter(Boolean));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}
const rel = (f) => path.relative(SUPP, f).replace(/\\/g, '/');
const all = walk(SUPP).filter((f) => rel(f) !== 'AUTHORING.md');
const files = all.filter((f) => rel(f).startsWith(prefix));
const mdExists = (name) => fs.existsSync(path.join(SUPP, `${name}.md`));
// Collect ids defined by sidecars anywhere, so cross-references between new items validate.
for (const f of all.filter((x) => x.endsWith('.json') && !rel(x).startsWith('data/'))) {
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (j.id) knownIds.add(j.id);
  } catch { /* reported below */ }
}


for (const f of files) {
  const r = rel(f);
  if (f.endsWith('.md')) {
    const text = fs.readFileSync(f, 'utf8');
    const tree = parseMarkdown(text);
    const sections = splitSections(tree, r);
    const h1 = sections.find((s) => s.depth === 1);
    if (!h1) warn(r, 'missing "# Title" heading');
    const own = new Set(sections.map((s) => s.anchor));
    if (r.startsWith('problems/')) {
      for (const need of [/^Step 1: Outline use cases and constraints$/, /^We'll scope the problem to handle only the following use cases$/, /^State assumptions$/, /^Calculate usage$/, /^Step 2: Create a high level design$/, /^Step 3: Design core components$/, /^Step 4: Scale the design$/, /^Additional talking points$/, /^Source\(s\) and further reading$/]) {
        if (!sections.some((s) => need.test(s.title || ''))) warn(r, `missing heading matching ${need}`);
      }
      if (!sections.some((s) => /^Use case: /.test(s.title || ''))) warn(r, 'no "### Use case: …" sections in Step 3');
      const diagrams = (text.match(/```diagram/g) || []).length;
      if (diagrams < 2) warn(r, `expected 2 diagram blocks (high-level + scaled), found ${diagrams}`);
    }
    if (r.startsWith('ood/')) {
      for (const need of [/^Constraints and assumptions$/, /^Approach$/, /^Solution walkthrough$/, /^Source\(s\) and further reading$/]) {
        if (!sections.some((s) => need.test(s.title || ''))) warn(r, `missing heading matching ${need}`);
      }
    }
    if (!sections.some((s) => /^Source\(s\) and further reading$/.test(s.title || ''))) warn(r, 'missing "## Source(s) and further reading"');
    visit(tree, 'code', (node) => {
      if (node.lang !== 'diagram') return;
      let d;
      try {
        d = JSON.parse(node.value);
      } catch (e) {
        return warn(r, `diagram JSON invalid (line ${node.position?.start.line}): ${e.message}`);
      }
      const ids = new Set();
      const cells = new Set();
      for (const n of d.nodes || []) {
        if (!n.id || ids.has(n.id)) warn(r, `diagram: missing/duplicate node id ${n.id}`);
        ids.add(n.id);
        if (!NODE_TYPES.has(n.type)) warn(r, `diagram: unknown node type "${n.type}"`);
        if (!Number.isInteger(n.x) || !Number.isInteger(n.y) || n.x < 0 || n.x > 9 || n.y < 0 || n.y > 7) warn(r, `diagram: node ${n.id} out of grid (${n.x},${n.y})`);
        if (cells.has(`${n.x},${n.y}`)) warn(r, `diagram: two nodes in cell ${n.x},${n.y}`);
        cells.add(`${n.x},${n.y}`);
        if ((n.label || '').length > 22) warn(r, `diagram: label too long "${n.label}"`);
      }
      for (const e of d.edges || []) if (!ids.has(e.from) || !ids.has(e.to)) warn(r, `diagram: edge ${e.from}→${e.to} references a missing node`);
    });
    visit(tree, 'link', (node) => {
      const url = node.url;
      if (url.startsWith('#')) {
        const a = url.slice(1);
        if (!own.has(a) && !readmeAnchors.has(a)) warn(r, `unknown anchor ${url}`);
      } else if (url.startsWith('supp:')) {
        const [name, hash] = url.slice(5).split('#');
        if (!mdExists(name)) warn(r, `supp link target missing: ${name}.md (fine if another writer is still creating it)`);
        else if (hash) {
          const target = splitSections(parseMarkdown(fs.readFileSync(path.join(SUPP, `${name}.md`), 'utf8')), 'x').map((s) => s.anchor);
          if (!target.includes(hash)) warn(r, `anchor #${hash} not found in ${name}.md`);
        }
      } else if (url.startsWith('primer:')) {
        const p = url.slice(7).split('#')[0];
        if (!fs.existsSync(path.join(WEB_ROOT, '..', p))) warn(r, `primer path not found: ${p}`);
      } else if (!/^(https?:|mailto:|\/)/.test(url)) warn(r, `unsupported link "${url}" — use #anchor, primer:, supp:, /route or https://`);
    });
  } else if (f.endsWith('.json')) {
    let j;
    try {
      j = JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch (e) {
      warn(r, `invalid JSON: ${e.message}`);
      continue;
    }
    if (r.startsWith('data/')) continue;
    const md = f.replace(/\.meta\.json$|\.json$/, '.md');
    if (!fs.existsSync(md)) warn(r, 'sidecar without a matching .md');
    else {
      const h1 = splitSections(parseMarkdown(fs.readFileSync(md, 'utf8')), 'x').find((s) => s.depth === 1);
      if (h1 && h1.title !== j.title) warn(r, `title "${j.title}" does not equal the # heading "${h1.title}"`);
    }
    for (const id of [...(j.prerequisites || []), ...(j.related || [])]) if (!knownIds.has(id)) warn(r, `unknown item id "${id}"`);
    if (!['beginner', 'intermediate', 'advanced'].includes(j.difficulty)) warn(r, `invalid difficulty ${j.difficulty}`);
    if (r.startsWith('problems/') && !/^sd-x-/.test(j.id)) warn(r, 'problem id must start with sd-x-');
    if (r.startsWith('ood/') && !/^ood-x-/.test(j.id)) warn(r, 'ood id must start with ood-x-');
  } else if (f.endsWith('.py')) {
    const res = spawnSync('python', ['-I', f], { encoding: 'utf8', timeout: 60000 });
    if (res.status !== 0) warn(r, `python exited ${res.status}: ${(res.stderr || '').trim().split('\n').slice(-3).join(' | ')}`);
  }
}
for (const f of files.filter((x) => rel(x).startsWith('data/') && x.endsWith('.json'))) {
  const r = rel(f);
  let arr;
  try {
    arr = JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    continue;
  }
  for (const x of arr) {
    for (const id of [x.lessonId, ...(x.lessonIds || [])].filter(Boolean)) if (!knownIds.has(id)) warn(r, `${x.id || x.term}: unknown item id "${id}"`);
  }
  if (r.endsWith('estimation.json')) for (const x of arr) if (!(x.answer && typeof x.answer.value === 'number')) warn(r, `${x.id}: answer.value must be a number`);
}
console.log(`checked ${files.length} file(s) under supplementary/${prefix}`);
problems.forEach((p) => console.log('  ✗', p));
console.log(problems.length ? `${problems.length} issue(s)` : 'OK — no issues');
process.exitCode = problems.length ? 1 : 0;
