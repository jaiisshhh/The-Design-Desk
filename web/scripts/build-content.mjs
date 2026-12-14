#!/usr/bin/env node
// =============================================================================
// Content ingestion pipeline: original repository -> structured app content.
// Run: npm run content   (from web/)
// Inputs : ../README.md, ../solutions/**, ../resources/**, curriculum/curriculum.mjs
// Outputs: src/content/generated/**  (app data, lazy-loaded per item)
//          public/content-assets/**  (images copied from the repository)
//          public/downloads/**       (decks, notebooks, sources, diagrams sources)
//          ../planning/*.json|md     (inventories, content map, dependencies)
// =============================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { modules, pages, documents, paths, estimation } from '../curriculum/curriculum.mjs';
import { discoveryWarnings } from '../curriculum/supplementary.mjs';
import { LLD_ROOT, LLD_REPO, LLD_COMMIT, lldWarnings } from '../curriculum/lld.mjs';
import { ASDR_ROOT, ASDR_REPO, ASDR_COMMIT, ASDR_ORIGIN, asdrReadme, TOPICS as ASDR_TOPICS, RESOURCE_SECTIONS as ASDR_RESOURCE_SECTIONS, README_NOTES as ASDR_NOTES, CODE as ASDR_CODE } from '../curriculum/asdr.mjs';
import { parseMarkdown, splitSections, mdToString } from './lib/markdown.mjs';
import { renderSection, highlightFile, measure, plainText, sectionKind } from './lib/render.mjs';
import { AssetRegistry } from './lib/assets.mjs';
import { extractDecks } from './lib/anki.mjs';
import { readNotebook, splitWritefile, scanPythonClasses } from './lib/ood.mjs';
import {
  REPO_ROOT, PLANNING_DIR, GENERATED_DIR, PUBLIC_DIR, GITHUB_BASE, GITHUB_BLOB,
  listRepoFiles, readRepo, writeJson, writeText, copyFile, slugify, toPosix, words, written, listFilesRecursive, isSupplementary, repoPath,
} from './lib/util.mjs';

const t0 = Date.now();
const errors = [];
const warnings = [];
const log = (...a) => console.log('[content]', ...a);

// Low-Level Design source: a vendored, unmodified copy of awesome-low-level-design (GPL-3.0).
// Links into parts that are not vendored go to GitHub at the pinned commit (DECISIONS D-027).
const isLld = (rel) => typeof rel === 'string' && rel.startsWith(`${LLD_ROOT}/`);
const lldUrl = (rel) => {
  const inner = rel === LLD_ROOT ? '' : rel.slice(LLD_ROOT.length + 1);
  if (!inner) return LLD_REPO;
  return `${LLD_REPO}/${path.posix.extname(inner) ? 'blob' : 'tree'}/${LLD_COMMIT}/${inner.split('/').map(encodeURIComponent).join('/')}`;
};
const LLD_ORIGIN = 'awesome-lld';
// System design topic map source: a vendored, unmodified copy of awesome-system-design-resources (GPL-3.0, D-029).
const isAsdr = (rel) => typeof rel === 'string' && rel.startsWith(`${ASDR_ROOT}/`);
const asdrUrl = (rel) => {
  const inner = rel === ASDR_ROOT ? '' : rel.slice(ASDR_ROOT.length + 1);
  if (!inner) return ASDR_REPO;
  return `${ASDR_REPO}/${path.posix.extname(inner) ? 'blob' : 'tree'}/${ASDR_COMMIT}/${inner.split('/').map(encodeURIComponent).join('/')}`;
};
const isVendored = (rel) => isLld(rel) || isAsdr(rel);
// The file a curriculum ref points to (primer refs point into PRIMER.md).
const refFile = (r) => (r.startsWith('supp:') ? `supplementary/${r.slice(5)}.md` : r.startsWith('file:') ? r.slice(5) : 'PRIMER.md');

// Output folders (generated data only — never touches the original repo). Files are
// overwritten in place and stale ones are pruned at the end of the run.
const OUTPUT_DIRS = [GENERATED_DIR, path.join(PUBLIC_DIR, 'content-assets'), path.join(PUBLIC_DIR, 'downloads')];
const previousOutputs = OUTPUT_DIRS.flatMap((d) => listFilesRecursive(d));

// -----------------------------------------------------------------------------
// 1. Repository inventory
// -----------------------------------------------------------------------------
const repoFiles = listRepoFiles();
log(`repository files: ${repoFiles.length}`);

// -----------------------------------------------------------------------------
// 2. Flatten curriculum into ordered items
// -----------------------------------------------------------------------------
const items = [];
const itemById = new Map();
let order = 0;
// Modules are numbered within their track (System Design 0…n, LLD 1…n), D-030.
const trackCounters = {};
modules.forEach((mod) => {
  mod.track = mod.track || 'system-design';
  trackCounters[mod.track] = (trackCounters[mod.track] ?? (mod.track === 'system-design' ? -1 : 0)) + 1;
  mod.number = trackCounters[mod.track];
  mod.chapters.forEach((ch, ci) => {
    ch.number = ci + 1;
    ch.lessons.forEach((l) => {
      const type = l.type || 'lesson';
      const route =
        type === 'problem' ? `/interview/${l.slug}` : type === 'ood' ? `/ood/${l.slug}` : `/learn/${mod.slug}/${l.slug}`;
      const item = { ...l, type, moduleId: mod.id, track: mod.track, chapterId: ch.id, order: order++, route, prerequisites: l.prerequisites || [], related: l.related || [], tags: l.tags || [] };
      if (itemById.has(item.id)) errors.push(`Duplicate item id: ${item.id}`);
      items.push(item);
      itemById.set(item.id, item);
    });
  });
});
for (const it of items) {
  for (const p of [...it.prerequisites, ...it.related]) if (!itemById.has(p)) errors.push(`${it.id}: unknown prerequisite/related id "${p}"`);
}
for (const p of paths) {
  if (p.lessons !== '*') for (const id of p.lessons) if (!itemById.has(id)) errors.push(`path ${p.id}: unknown lesson id "${id}"`);
}

// -----------------------------------------------------------------------------
// 3. Parse Markdown sources
// -----------------------------------------------------------------------------
const sources = new Map(); // file -> { sections, byAnchor }
function loadSource(file) {
  if (sources.has(file)) return sources.get(file);
  const text = readRepo(file);
  const root = parseMarkdown(text);
  const sections = splitSections(root, file);
  for (const s of sections) s.hash = crypto.createHash('sha1').update(text.split('\n').slice((s.startLine || 1) - 1, s.endLine).join('\n')).digest('hex').slice(0, 12);
  const byAnchor = new Map(sections.map((s) => [s.anchor, s]));
  const src = { file, text, sections, byAnchor };
  sources.set(file, src);
  return src;
}
// The primer's main document. It lives in PRIMER.md (moved from README.md so the repository's
// README can describe the website — DECISIONS D-025). Links that still say "README.md"
// (translations, GitHub URLs) are treated as pointing here.
const README = 'PRIMER.md';
const PRIMER_ALIASES = new Set(['README.md', README]);
loadSource(README);

// -----------------------------------------------------------------------------
// 4. Assign every source section to exactly one owner (lesson/problem/page)
// -----------------------------------------------------------------------------
const targets = new Map(); // sectionKey -> { owner, mode }
const refErrors = [];
function addTarget(section, owner, mode) {
  if (targets.has(section.key)) refErrors.push(`Section ${section.key} referenced by both ${targets.get(section.key).owner} and ${owner}`);
  targets.set(section.key, { owner, mode });
}
function resolveRef(ref, owner) {
  if (ref.startsWith('supp:')) {
    const file = `supplementary/${ref.slice(5)}.md`;
    if (!fs.existsSync(repoPath(file))) return refErrors.push(`${owner}: supplementary file ${file} not found`);
    const src = loadSource(file);
    for (const s of src.sections) addTarget(s, owner, 'tree');
    return;
  }
  if (ref.startsWith('file:')) {
    const src = loadSource(ref.slice(5));
    for (const s of src.sections) addTarget(s, owner, 'tree');
    return;
  }
  const src = sources.get(README);
  let mode = 'tree';
  let r = ref;
  if (r.endsWith('!')) {
    mode = 'self';
    r = r.slice(0, -1);
  }
  const [anchor, childTitle] = r.split(' > ').map((x) => x.trim());
  let sec = src.byAnchor.get(anchor);
  if (sec && childTitle) {
    sec = src.sections.find((s) => s.parentKey === sec.key && s.title === childTitle);
  }
  if (!sec) return refErrors.push(`${owner}: reference "${ref}" not found in ${README}`);
  addTarget(sec, owner, mode);
}
for (const it of items) {
  it.supplementary = (it.refs || []).some((r) => r.startsWith('supp:'));
  for (const ref of it.refs || []) resolveRef(ref, it.id);
}
for (const pg of pages) for (const ref of pg.refs) resolveRef(ref, `page:${pg.id}`);
errors.push(...refErrors);

const ownerOf = new Map(); // sectionKey -> owner
const unmapped = [];
for (const src of sources.values()) {
  const byKey = new Map(src.sections.map((s) => [s.key, s]));
  for (const s of src.sections) {
    let cur = s;
    let owner = null;
    while (cur) {
      const t = targets.get(cur.key);
      if (t && (t.mode === 'tree' || cur === s)) {
        owner = t.owner;
        break;
      }
      cur = cur.parentKey ? byKey.get(cur.parentKey) : null;
    }
    if (owner) ownerOf.set(s.key, owner);
    else unmapped.push(s);
  }
}
for (const s of unmapped) errors.push(`Unmapped source section: ${s.key} (line ${s.startLine}) "${s.title}"`);

// -----------------------------------------------------------------------------
// 5. Anchor map + link resolution
// -----------------------------------------------------------------------------
const ownerRoute = (owner) => (owner.startsWith('page:') ? pages.find((p) => `page:${p.id}` === owner).route : itemById.get(owner).route);
const anchorMap = new Map(); // `${file}#${anchor}` -> route#anchor
for (const src of sources.values()) {
  for (const s of src.sections) {
    const owner = ownerOf.get(s.key);
    if (owner) anchorMap.set(`${src.file}#${s.anchor}`, { href: `${ownerRoute(owner)}#${s.anchor}`, owner });
  }
}
const problemByDir = new Map(items.filter((i) => i.type === 'problem' && i.refs[0].startsWith('file:')).map((i) => [path.posix.dirname(i.refs[0].slice(5)), i]));
const oodByDir = new Map(items.filter((i) => i.type === 'ood' && i.dir).map((i) => [`solutions/object_oriented_design/${i.dir}`, i]));
const docByFile = new Map(documents.map((d) => [d.file, d]));
const downloads = new Map(); // repo path -> public url
// LLD repo paths (Markdown files and folders) -> the item that presents them.
const lldTargets = new Map();
for (const it of items.filter((i) => i.origin === LLD_ORIGIN)) {
  const add = (p) => p && !lldTargets.has(p) && lldTargets.set(p, it);
  for (const r of it.refs || []) {
    if (!r.startsWith('file:')) continue;
    add(r.slice(5));
    if (it.lld?.kind !== 'problem') add(path.posix.dirname(r.slice(5)));
  }
  add(it.lld?.pyDir);
  add(it.lld?.pyLink);
  add(it.lld?.codeDir);
}
function lldTargetOf(rel) {
  for (let p = rel; p.length > LLD_ROOT.length; p = path.posix.dirname(p)) if (lldTargets.has(p)) return lldTargets.get(p);
  return null;
}
function resolveLldPath(rel, hash, original) {
  if (rel === LLD_ROOT || rel === `${LLD_ROOT}/README.md`) return { href: `/docs/awesome-low-level-design${hash ? `#${hash}` : ''}`, kind: 'internal' };
  const target = lldTargetOf(rel);
  if (target) {
    const hit = hash && anchorMap.get(`${rel}#${hash}`);
    return { href: hit ? hit.href : target.route, kind: 'internal' };
  }
  if (docByFile.has(rel)) return { href: `/docs/${docByFile.get(rel).id}${hash ? `#${hash}` : ''}`, kind: 'internal' };
  if (fs.existsSync(path.join(REPO_ROOT, rel)) && fs.statSync(path.join(REPO_ROOT, rel)).isFile()) return { href: publishDownload(rel), kind: 'download' };
  // Not vendored (other languages, other folders): the upstream file at the pinned commit.
  // Kept out of the resource library, which lists cited reading, not source folders.
  return { href: lldUrl(rel) + (hash ? `#${hash}` : ''), kind: 'external', upstream: true, original };
}

function resolveAsdrPath(rel, hash, original) {
  if (rel === ASDR_ROOT || rel === asdrReadme) return { href: `/docs/awesome-system-design-resources${hash ? `#${hash}` : ''}`, kind: 'internal' };
  if (fs.existsSync(path.join(REPO_ROOT, rel)) && fs.statSync(path.join(REPO_ROOT, rel)).isFile()) return { href: publishDownload(rel), kind: 'download' };
  return { href: asdrUrl(rel) + (hash ? `#${hash}` : ''), kind: 'external', upstream: true, original };
}

function publishDownload(rel) {
  if (!downloads.has(rel)) {
    copyFile(repoPath(rel), path.join(PUBLIC_DIR, 'downloads', rel));
    downloads.set(rel, `/downloads/${rel.split('/').map(encodeURIComponent).join('/')}`);
  }
  return downloads.get(rel);
}

function resolveRepoPath(rel, hash, original) {
  rel = rel.replace(/\/$/, '');
  if (rel === LLD_ROOT || isLld(rel)) return resolveLldPath(rel, hash, original);
  if (rel === ASDR_ROOT || isAsdr(rel)) return resolveAsdrPath(rel, hash, original);
  if (PRIMER_ALIASES.has(rel)) {
    if (!hash) return { href: '/learn', kind: 'internal' };
    const hit = anchorMap.get(`${README}#${hash}`);
    return hit ? { href: hit.href, kind: 'internal' } : { href: original, kind: 'broken', original, reason: `anchor #${hash} not found` };
  }
  const probDir = problemByDir.get(rel) || problemByDir.get(path.posix.dirname(rel));
  if (probDir && (rel.endsWith('README.md') || problemByDir.has(rel))) {
    const hit = hash && anchorMap.get(`${probDir.refs[0].slice(5)}#${hash}`);
    return { href: hit ? hit.href : probDir.route + (hash ? `#${hash}` : ''), kind: 'internal' };
  }
  const oodDir = oodByDir.get(path.posix.dirname(rel)) || oodByDir.get(rel);
  if (oodDir) return { href: oodDir.route, kind: 'internal' };
  if (docByFile.has(rel)) return { href: `/docs/${docByFile.get(rel).id}${hash ? `#${hash}` : ''}`, kind: 'internal' };
  if (fs.existsSync(path.join(REPO_ROOT, rel)) && fs.statSync(path.join(REPO_ROOT, rel)).isFile()) {
    return { href: publishDownload(rel), kind: 'download' };
  }
  return { href: original, kind: 'broken', original, reason: `file ${rel} not found` };
}

function resolveLink(href, fromFile) {
  const original = href;
  if (/^mailto:/i.test(href)) return { href, kind: 'external' };
  // Supplementary lessons link to the primer with "primer:<repo path>#anchor" and to each other with "supp:<name>#anchor".
  if (href.startsWith('primer:')) {
    const [p, hash] = href.slice(7).split('#');
    return resolveRepoPath(p || README, hash ? decodeURIComponent(hash) : null, original);
  }
  if (href.startsWith('supp:')) {
    const [name, hash] = href.slice(5).split('#');
    const target = items.find((i) => (i.refs || []).includes(`supp:${name}`));
    if (!target) return { href, kind: 'broken', original, reason: `no supplementary lesson "${name}"` };
    if (hash && !anchorMap.has(`supplementary/${name}.md#${hash}`)) return { href, kind: 'broken', original, reason: `anchor #${hash} not found in ${name}` };
    return { href: `${target.route}${hash ? `#${hash}` : ''}`, kind: 'internal' };
  }
  // Root-relative app routes written in supplementary lessons (e.g. /toolkit/sharding).
  if (href.startsWith('/') && !href.startsWith('//')) return { href, kind: 'internal' };
  if (href.startsWith('#')) {
    const anchor = decodeURIComponent(href.slice(1));
    if (docByFile.has(fromFile) || fromFile.endsWith('.apkg')) return { href, kind: 'anchor' };
    const hit = anchorMap.get(`${fromFile}#${anchor}`) || (fromFile !== README && !isLld(fromFile) && anchorMap.get(`${README}#${anchor}`));
    return hit ? { href: hit.href, kind: 'internal' } : { href, kind: 'broken', original, reason: `anchor ${href} not found in ${fromFile}` };
  }
  const lgh = /^https?:\/\/github\.com\/ashishps1\/awesome-low-level-design(?:\/(?:tree|blob)\/[^/]+\/([^#?]*))?\/?(?:#(.*))?$/i.exec(href);
  if (lgh) return resolveRepoPath(lgh[1] ? `${LLD_ROOT}/${decodeURIComponent(lgh[1])}` : LLD_ROOT, lgh[2] ? decodeURIComponent(lgh[2]) : null, original);
  const gh = /^https?:\/\/github\.com\/donnemartin\/system-design-primer(?:\/(?:tree|blob)\/master\/([^#?]*))?\/?(?:#(.*))?$/i.exec(href);
  if (gh) {
    const rel = gh[1] ? decodeURIComponent(gh[1]) : README;
    return resolveRepoPath(rel, gh[2] ? decodeURIComponent(gh[2]) : null, original);
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return { href, kind: 'external' };
  const [p, hash] = href.split('#');
  const rel = toPosix(path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), decodeURIComponent(p))));
  return resolveRepoPath(rel, hash ? decodeURIComponent(hash) : null, original);
}

const assets = new AssetRegistry();
// Images an upstream source references but does not contain (documented in sources/README.md).
const KNOWN_MISSING_UPSTREAM = new Set([`${LLD_ROOT}/class-diagrams/trafficsignalsystem-class-diagram.png`]);
const resolveImage = (src, fromFile, usage) => {
  const info = assets.resolveImage(src, fromFile, usage);
  if (info.resolution === 'missing' && KNOWN_MISSING_UPSTREAM.has(info.repoPath)) {
    assets.assets.get(info.repoPath).resolution = 'missing-upstream';
    info.resolution = 'missing-upstream';
    info.missingUpstream = true;
  }
  if (isLld(info.repoPath)) info.originalUrl = lldUrl(info.repoPath);
  if (isAsdr(info.repoPath)) info.originalUrl = asdrUrl(info.repoPath);
  return info;
};

// -----------------------------------------------------------------------------
// 6. Rendering helpers
// -----------------------------------------------------------------------------
const allExternal = [];
const allBroken = [];
const allCode = [];

function makeCtx(ownerId, headingLevel) {
  const ctx = { ownerId, headingLevel, resolveImage, resolveLink: (h, f) => resolveLink(h, f), externalLinks: [], images: [], codeBlocks: [], brokenLinks: [] };
  return ctx;
}
function finishCtx(ctx, extra = {}) {
  allExternal.push(...ctx.externalLinks.map((l) => ({ ...l, ownerId: ctx.ownerId, ...extra })));
  allBroken.push(...ctx.brokenLinks.map((l) => ({ ...l, ownerId: ctx.ownerId })));
  allCode.push(...ctx.codeBlocks.map((c) => ({ ...c, ownerId: ctx.ownerId })));
}

function estimateMinutes(m, override = {}) {
  const complex = m.imageBytes.filter((b) => b >= estimation.complexDiagramMinBytes).length;
  const simple = m.images - complex;
  const seconds =
    (m.proseWords / estimation.proseWordsPerMinute) * 60 +
    (m.codeLines / estimation.codeLinesPerMinute) * 60 +
    simple * (override.imageSeconds ?? estimation.simpleDiagramSeconds) +
    complex * (override.imageSeconds ?? estimation.complexDiagramSeconds) +
    m.tableRows * estimation.tableRowSeconds +
    m.links * estimation.externalLinkSeconds;
  // Always round up: estimates are meant to err on the long side.
  const padded = seconds * (estimation.readingMargin || 1);
  return { minutes: Math.max(estimation.minimumMinutes, Math.ceil(padded / 60)), seconds: Math.round(padded), breakdown: { ...m, imageBytes: undefined, complexDiagrams: complex, simpleDiagrams: simple } };
}

function tocOf(hastSections) {
  const toc = [];
  const walk = (n) => {
    if (n.type !== 'element') return;
    if (/^h[2-4]$/.test(n.tagName) && n.properties?.id) toc.push({ id: n.properties.id, title: plainText(n), level: Number(n.tagName[1]) });
    (n.children || []).forEach(walk);
  };
  hastSections.forEach(walk);
  return toc;
}

const norm = (s) => slugify(s).replace(/-(and|the|a|of)-/g, '-');

function sectionsOwnedBy(id, file = README) {
  return sources.get(file).sections.filter((s) => ownerOf.get(s.key) === id);
}

// -----------------------------------------------------------------------------
// 7. Render lessons
// -----------------------------------------------------------------------------
const itemPayloads = new Map();
const searchDocs = [];
const glossary = [];
const comparisonTables = [];

function extractGlossary(section, ownerId) {
  for (const node of section.nodes) {
    if (node.type !== 'list') continue;
    for (const li of node.children) {
      const para = li.children?.[0];
      if (!para || para.type !== 'paragraph') continue;
      const [first, second] = para.children;
      if (first?.type !== 'strong' || second?.type !== 'text') continue;
      const m = /^\s*[-:–]\s*(.+)$/s.exec(second.value);
      if (!m) continue;
      const term = mdToString(first).trim();
      const definition = (m[1] + para.children.slice(2).map((c) => mdToString(c)).join('')).replace(/\s+/g, ' ').trim();
      if (term.length > 60 || definition.length < 8) continue;
      glossary.push({ term, definition, ownerId, sectionTitle: section.title, anchor: section.anchor });
    }
  }
}

for (const it of items.filter((i) => i.type === 'lesson')) {
  const suppFile = it.supplementary ? `supplementary/${it.refs[0].slice(5)}.md` : null;
  const lldFile = it.origin === LLD_ORIGIN ? refFile(it.refs[0]) : null;
  const secs = lldFile
    ? [...new Set(it.refs.map(refFile))].flatMap((f) => sectionsOwnedBy(it.id, f)).filter((s) => s.heading || s.nodes.length)
    : sectionsOwnedBy(it.id, suppFile || README);
  if (!secs.length) {
    errors.push(`Lesson ${it.id} has no content`);
    continue;
  }
  const first = secs[0];
  const firstRef = it.refs[0];
  const titlesMatch = norm(first.title) === norm(it.title) || norm(it.title).includes(norm(first.title));
  const hideFirst = first.heading && (norm(first.title) === norm(it.title) || (titlesMatch && (firstRef.endsWith('!') || it.refs.length === 1)));
  const baseDepth = Math.min(...secs.map((s) => s.depth || 1));
  const offset = hideFirst && first.depth === baseDepth ? baseDepth + 1 : baseDepth;
  const ctx = makeCtx(it.id, (s) => (s === first && hideFirst ? null : Math.min(6, Math.max(2, 2 + s.depth - offset))));
  const body = secs.map((s) => renderSection(s, ctx));
  finishCtx(ctx, it.supplementary ? { supplementary: true } : lldFile ? { origin: LLD_ORIGIN } : {});
  const m = measure(body);
  const est = estimateMinutes(m, it.estimateOverride);
  // The glossary and the Revision comparison tables are built from the primer only.
  if (!it.supplementary && !lldFile) secs.forEach((s) => extractGlossary(s, it.id));
  // tables for revision
  if (!lldFile) body.forEach((sec, i) => {
    const walk = (n) => {
      if (n.type !== 'element') return;
      if (n.tagName === 'table') comparisonTables.push({ ownerId: it.id, sectionTitle: secs[i].title, anchor: secs[i].anchor, table: n, supplementary: it.supplementary });
      (n.children || []).forEach(walk);
    };
    walk(sec);
  });
  it.readingMinutes = est.minutes;
  it.studyMinutes = Math.max(est.minutes, Math.ceil(est.minutes * estimation.studyMultiplier));
  it.estimate = est.breakdown;
  it.sourceSections = secs.map((s) => ({ key: s.key, file: s.file, anchor: s.anchor, title: s.title, line: s.startLine }));
  it.source = it.supplementary
    ? { file: `web/${suppFile}`, heading: first.title, anchor: first.anchor, url: null, line: 1, supplementary: true }
    : lldFile
      ? { file: lldFile.slice(LLD_ROOT.length + 1), heading: first.title, anchor: first.anchor, url: lldUrl(lldFile), line: first.startLine, origin: LLD_ORIGIN }
      : { file: README, heading: first.title, anchor: first.anchor, url: `${GITHUB_BASE}#${first.anchor}`, line: first.startLine };
  if (lldFile) it.license = 'GPL-3.0';
  it.diagrams = ctx.images.map((i) => ({ src: i.src, sectionTitle: i.sectionTitle, resolution: i.resolution }));
  it.externalCount = ctx.externalLinks.length;
  it.codeCount = ctx.codeBlocks.length;
  const toc = tocOf(body);
  itemPayloads.set(it.id, { id: it.id, body, toc });
  // search: one doc per source section
  secs.forEach((s, i) => {
    const text = plainText(body[i]);
    if (!text) return;
    searchDocs.push({ id: `${it.id}#${s.anchor}`, kind: 'lesson', itemId: it.id, title: it.title, section: s === first ? '' : s.title, route: `${it.route}${s === first ? '' : `#${s.anchor}`}`, text: text.slice(0, 2500), ...(it.supplementary ? { supplementary: true } : {}), ...(lldFile ? { origin: LLD_ORIGIN } : {}) });
  });
}

// awesome-system-design-resources: Python implementations shown, unmodified, under the lessons that
// teach them (curriculum/asdr.mjs CODE), each with notes on its defects and any corrected version.
const asdrShownFiles = new Set();
for (const [lessonId, spec] of Object.entries(ASDR_CODE)) {
  const it = itemById.get(lessonId);
  const payload = itemPayloads.get(lessonId);
  if (!it || !payload) {
    errors.push(`asdr CODE: lesson ${lessonId} not found`);
    continue;
  }
  const dir = `${ASDR_ROOT}/${spec.dir}`;
  const files = [];
  for (const s of spec.files) {
    const f = `${dir}/${s.file}`;
    if (!repoFiles.includes(f)) {
      errors.push(`asdr CODE: ${f} is not in the vendored source`);
      continue;
    }
    const text = readRepo(f);
    publishDownload(f);
    asdrShownFiles.add(f);
    const fixed = s.fixed ? buildCorrectedFile(`supplementary/asdr-code/${s.fixed}.py`, lessonId) : null;
    if (s.fixed && !fixed) errors.push(`asdr CODE: corrected version supplementary/asdr-code/${s.fixed}.py is missing`);
    files.push({
      name: s.file, title: s.title, path: f.slice(ASDR_ROOT.length + 1), url: asdrUrl(f), lines: text.split('\n').length,
      code: highlightFile(text.replace(/\n$/, ''), 'python'), download: downloads.get(f), note: s.note || null, fixed,
      classes: scanPythonClasses(text).map((c) => c.name),
    });
  }
  for (const f of repoFiles.filter((x) => x.startsWith(`${dir}/`) && x.endsWith('.py'))) if (!asdrShownFiles.has(f)) errors.push(`asdr CODE: ${f} is not listed for lesson ${lessonId}`);
  payload.implementations = { source: { title: 'awesome-system-design-resources', author: 'Ashish Pratap Singh', license: 'GPL-3.0', dir: spec.dir, url: asdrUrl(dir), repository: ASDR_REPO }, files };
  payload.toc.push({ id: 'implementations', title: 'Reference implementations', level: 2 });
  const codeLines = files.reduce((a, f) => a + f.lines + (f.fixed?.lines || 0), 0);
  // Optional reference code under the lesson: counted at a skimming pace (3x the close-reading rate).
  it.readingMinutes += Math.ceil(codeLines / (estimation.codeLinesPerMinute * 3));
  it.studyMinutes = Math.max(it.studyMinutes, Math.ceil(it.readingMinutes * estimation.studyMultiplier));
  it.asdrCodeFiles = files.length;
  it.codeCount += files.length;
  searchDocs.push({ id: `${it.id}#implementations`, kind: 'lesson', itemId: it.id, title: it.title, section: 'Reference implementations', route: `${it.route}#implementations`, text: files.map((f) => `${f.title} ${f.name} ${f.classes.join(' ')} ${f.fixed?.classes.join(' ') || ''}`).join(' '), origin: ASDR_ORIGIN });
}

// -----------------------------------------------------------------------------
// 8. System design problems (solution READMEs)
// -----------------------------------------------------------------------------
const STEP_KIND = [
  [/^step 1/i, 'requirements', 'Use cases & constraints'],
  [/^step 2/i, 'high-level', 'High-level design'],
  [/^step 3/i, 'core', 'Core components'],
  [/^step 4/i, 'scale', 'Scale the design'],
  [/^additional talking points/i, 'talking-points', 'Additional talking points'],
];
const listItemsText = (section) =>
  section?.nodes
    .filter((n) => n.type === 'list')
    .flatMap((l) => l.children.map((li) => mdToString(li.children[0] || li).replace(/\s+/g, ' ').trim())) || [];

for (const it of items.filter((i) => i.type === 'problem')) {
  const file = it.supplementary ? `supplementary/${it.refs[0].slice(5)}.md` : it.refs[0].slice(5);
  const dir = path.posix.dirname(file);
  const src = sources.get(file);
  const secs = src.sections;
  const titleSec = secs.find((s) => s.depth === 1);
  const ctx = makeCtx(it.id, (s) => (s === titleSec ? null : Math.min(6, s.depth)));
  const groups = [];
  let current = { id: 'overview', kind: 'overview', title: 'Problem', sections: [] };
  groups.push(current);
  for (const s of secs) {
    if (s.depth === 2) {
      const k = STEP_KIND.find(([re]) => re.test(s.title));
      current = { id: s.anchor, kind: k ? k[1] : 'other', title: s.title, label: k ? k[2] : s.title, sections: [] };
      groups.push(current);
    }
    current.sections.push(s);
  }
  const steps = groups.map((g) => {
    const body = g.sections.map((s) => {
      const node = renderSection(s, ctx);
      if (/^calculate usage/i.test(s.title)) node.properties.dataPractice = 'reveal';
      return node;
    });
    return { id: g.id, kind: g.kind, title: g.title, label: g.label || g.title, body, toc: tocOf(body), measure: measure(body) };
  });
  finishCtx(ctx, it.supplementary ? { supplementary: true } : {});
  // Statement = overview + use cases & assumptions (minus "Calculate usage")
  const statementSecs = steps.filter((s) => s.kind === 'overview' || s.kind === 'requirements');
  const solutionSecs = steps.filter((s) => !(s.kind === 'overview' || s.kind === 'requirements'));
  const sum = (arr) => arr.reduce((a, s) => ({ proseWords: a.proseWords + s.measure.proseWords, codeLines: a.codeLines + s.measure.codeLines, tableRows: a.tableRows + s.measure.tableRows, images: a.images + s.measure.images, links: a.links + s.measure.links, imageBytes: [...a.imageBytes, ...s.measure.imageBytes] }), { proseWords: 0, codeLines: 0, tableRows: 0, images: 0, links: 0, imageBytes: [] });
  const statementEst = estimateMinutes(sum(statementSecs));
  const solutionEst = estimateMinutes(sum(solutionSecs));
  const useCaseSec = secs.find((s) => /^we'll scope the problem/i.test(s.title));
  const outOfScopeSec = secs.find((s) => /^out of scope/i.test(s.title));
  const assumptionsSec = secs.find((s) => /^state assumptions/i.test(s.title));
  const hints = secs.filter((s) => s.depth === 3 && groups.find((g) => g.kind === 'core')?.sections.includes(s)).map((s) => s.title);
  // concepts linked from the solution
  const conceptCounts = new Map();
  for (const s of secs) {
    // Links inside the core design steps say more about a problem than the
    // generic "Additional talking points" list repeated in every solution.
    const group = groups.find((g) => g.sections.includes(s));
    const weight = group && ['core', 'scale', 'high-level', 'requirements'].includes(group.kind) ? 3 : 1;
    const walkLinks = (n) => {
      if (n.type === 'link') {
        const r = resolveLink(n.url, file);
        if (r.kind === 'internal') {
          const route = r.href.split('#')[0];
          const owner = items.find((x) => x.route === route && x.type === 'lesson' && x.id !== 'topic-index');
          if (owner) conceptCounts.set(owner.id, (conceptCounts.get(owner.id) || 0) + weight);
        }
      }
      (n.children || []).forEach(walkLinks);
    };
    s.nodes.forEach(walkLinks);
  }
  const codeFiles = repoFiles
    .filter((f) => f.startsWith(dir + '/') && f.endsWith('.py') && !f.endsWith('__init__.py'))
    .map((f) => {
      const text = readRepo(f);
      publishDownload(f);
      return { name: path.posix.basename(f), path: f, lines: text.split('\n').length, code: highlightFile(text.replace(/\n$/, ''), 'python'), download: downloads.get(f) };
    });
  for (const f of repoFiles.filter((x) => x.startsWith(dir + '/') && x.endsWith('.graffle'))) publishDownload(f);
  it.concepts = [...conceptCounts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  it.useCases = listItemsText(useCaseSec);
  it.outOfScope = listItemsText(outOfScopeSec);
  it.assumptions = listItemsText(assumptionsSec);
  it.hints = hints;
  it.statementMinutes = statementEst.minutes;
  it.solutionReviewMinutes = Math.ceil(solutionEst.minutes * estimation.problemReviewMultiplier);
  it.readingMinutes = statementEst.minutes + solutionEst.minutes;
  it.solvingMinutes = it.solvingMinutes || 45;
  it.studyMinutes = it.statementMinutes + it.solvingMinutes + it.solutionReviewMinutes;
  it.summary = titleSec ? plainText(renderSection({ ...titleSec, heading: null }, makeCtx(it.id, () => null))).slice(0, 280) : '';
  it.source = it.supplementary
    ? { file: `web/${file}`, heading: titleSec?.title, anchor: titleSec?.anchor, url: null, line: 1, supplementary: true }
    : { file, heading: titleSec?.title, anchor: titleSec?.anchor, url: `${GITHUB_BLOB}/${file}`, line: 1 };
  it.sourceSections = secs.map((s) => ({ key: s.key, file, anchor: s.anchor, title: s.title, line: s.startLine }));
  it.diagrams = ctx.images.map((i) => ({ src: i.src, sectionTitle: i.sectionTitle, resolution: i.resolution }));
  it.boards = ctx.boards || 0;
  it.externalCount = ctx.externalLinks.length;
  it.codeCount = ctx.codeBlocks.length + codeFiles.length;
  it.solutionAvailable = true;
  const translation = documents.find((d) => d.translationOf === file);
  itemPayloads.set(it.id, { id: it.id, steps: steps.map(({ measure: _m, ...s }) => s), codeFiles, translationDocId: translation?.id || null });
  for (const st of steps) {
    for (const node of st.body) {
      const key = node.properties.dataSourceKey;
      const s = secs.find((x) => x.key === key);
      const text = plainText(node);
      if (text) searchDocs.push({ id: `${it.id}#${s.anchor}`, kind: 'problem', itemId: it.id, title: it.title, section: s === titleSec ? '' : s.title, route: `${it.route}${s === titleSec ? '' : `#${s.anchor}`}`, text: text.slice(0, 2500), ...(it.supplementary ? { supplementary: true } : {}) });
    }
  }
}

// -----------------------------------------------------------------------------
// 9. Object-oriented design problems (notebooks + Python)
// -----------------------------------------------------------------------------
function buildSupplementaryOod(it) {
  const file = `supplementary/${it.refs[0].slice(5)}.md`;
  const src = sources.get(file);
  const ctx = makeCtx(it.id, (s) => (s.depth === 1 ? null : Math.min(6, s.depth)));
  const titleSec = src.sections.find((s) => s.depth === 1);
  const constraintSecs = src.sections.filter((s) => /constraints/i.test(s.title || ''));
  const otherSecs = src.sections.filter((s) => s !== titleSec && !constraintSecs.includes(s));
  const intro = titleSec && titleSec.nodes.length ? [renderSection(titleSec, ctx)] : [];
  const constraints = constraintSecs.map((s) => renderSection(s, ctx));
  const other = otherSecs.map((s) => renderSection(s, ctx));
  finishCtx(ctx, { supplementary: true });
  const text = fs.readFileSync(repoPath(it.pyFile), 'utf8');
  publishDownload(it.pyFile);
  const classes = scanPythonClasses(text);
  const files = [{ name: path.posix.basename(it.pyFile), path: `web/${it.pyFile}`, lines: text.split('\n').length, code: highlightFile(text.replace(/\n$/, ''), 'python'), download: downloads.get(it.pyFile), matchesNotebook: null, notebookCode: null, classes }];
  const m = measure([...constraints, ...other]);
  const est = estimateMinutes({ ...m, codeLines: m.codeLines + files[0].lines });
  it.readingMinutes = est.minutes;
  it.solvingMinutes = it.solvingMinutes || 30;
  it.statementMinutes = estimateMinutes(measure(constraints)).minutes;
  it.solutionReviewMinutes = Math.max(1, Math.ceil((est.minutes - it.statementMinutes) * estimation.problemReviewMultiplier));
  it.studyMinutes = it.statementMinutes + it.solvingMinutes + it.solutionReviewMinutes;
  it.constraintsList = constraintSecs.flatMap((s) => listItemsText(s));
  it.source = { file: `web/${file}`, heading: titleSec?.title, url: null, line: 1, supplementary: true };
  it.sourceSections = src.sections.map((s) => ({ key: s.key, file, anchor: s.anchor, title: s.title, line: s.startLine }));
  it.classCount = classes.length;
  it.stubMethods = [...new Set(classes.flatMap((c) => c.methods.filter((mm) => mm.stub).map((mm) => `${c.name}.${mm.name}`)))];
  it.implementation = it.stubMethods.length ? 'partial' : 'complete';
  it.codeCount = 1;
  it.solutionAvailable = true;
  it.notebook = null;
  itemPayloads.set(it.id, { id: it.id, attribution: [], intro, constraints, other, files, toc: tocOf(other) });
  searchDocs.push({ id: it.id, kind: 'ood', itemId: it.id, title: it.title, section: '', route: it.route, supplementary: true, text: [...intro, ...constraints, ...other].map(plainText).join(' ').slice(0, 4000) + ' ' + classes.map((c) => c.name).join(' ') });
}

// LLD problems and design patterns (awesome-low-level-design). A pattern page pairs a supplementary
// note (web/supplementary/lld-patterns) with the upstream example code, shown unmodified.
const lldShownFiles = new Set();
function buildFixedVersion(name, ownerId) {
  return buildCorrectedFile(`supplementary/lld-patterns/${name}.py`, ownerId);
}
/** A corrected version written for this site; its module docstring lists the fixes under "What changed:". */
function buildCorrectedFile(rel, ownerId) {
  if (!fs.existsSync(repoPath(rel))) return null;
  const name = path.posix.basename(rel, '.py');
  const text = readRepo(rel);
  const doc = /^\s*("{3}|'{3})([\s\S]*?)\1/.exec(text)?.[2] || '';
  const changes = [];
  const after = doc.split(/^What changed:\s*$/m)[1] || '';
  for (const line of after.split('\n')) {
    if (/^\s*-\s+/.test(line)) changes.push(line.replace(/^\s*-\s+/, '').trim());
    else if (line.trim() && changes.length) changes[changes.length - 1] += ` ${line.trim()}`;
  }
  if (!changes.length) errors.push(`${rel}: module docstring has no "What changed:" list`);
  publishDownload(rel);
  return {
    name: `${name}.py`, path: `web/${rel}`, lines: text.split('\n').length, code: highlightFile(text.replace(/\n$/, ''), 'python'),
    download: downloads.get(rel), changes, classes: scanPythonClasses(text).map((c) => c.name), ownerId,
  };
}
const isDemoFile = (name) => /(^|_)(demo|main|app|client)\.py$|^demo_/i.test(name);
function buildLldOod(it) {
  const files = [...new Set(it.refs.map(refFile))];
  const primary = files[0];
  const secs = files.flatMap((f) => sectionsOwnedBy(it.id, f)).filter((s) => s.heading || s.nodes.length);
  const titleSec = secs.find((s) => s.file === primary && s.depth === 1);
  const reqKeys = new Set();
  for (const s of secs) if (/^requirements\b/i.test(s.title || '') || (s.parentKey && reqKeys.has(s.parentKey))) reqKeys.add(s.key);
  // Heading levels never skip (upstream problem files put h4 links under an h2).
  const byKey = new Map(secs.map((s) => [s.key, s]));
  const levels = new Map();
  const level = (s) => {
    if (s === titleSec) return null;
    if (!levels.has(s.key)) {
      const base = s.file === primary ? Math.max(2, s.depth) : s.depth + 1;
      const parent = byKey.get(s.parentKey);
      const parentLevel = parent && parent !== titleSec ? level(parent) : null;
      levels.set(s.key, Math.min(6, parentLevel ? Math.min(base, parentLevel + 1) : Math.min(base, 2)));
    }
    return levels.get(s.key);
  };
  const suppCtx = makeCtx(it.id, level);
  const srcCtx = makeCtx(it.id, level);
  const render = (s) => renderSection(s, isSupplementary(s.file) ? suppCtx : srcCtx);
  const intro = titleSec && titleSec.nodes.length ? [render(titleSec)] : [];
  const constraintSecs = secs.filter((s) => reqKeys.has(s.key));
  const constraints = constraintSecs.map(render);
  const other = secs.filter((s) => s !== titleSec && !reqKeys.has(s.key)).map(render);
  finishCtx(suppCtx, { supplementary: true });
  finishCtx(srcCtx, { origin: LLD_ORIGIN });
  const dir = it.lld.pyDir || it.lld.codeDir;
  const codeFiles = dir
    ? repoFiles
        .filter((f) => f.startsWith(`${dir}/`) && f.endsWith('.py') && !f.endsWith('__init__.py'))
        .map((f) => ({ f, name: f.slice(dir.length + 1) }))
        .sort((a, b) => Number(isDemoFile(path.posix.basename(a.name))) - Number(isDemoFile(path.posix.basename(b.name))) || a.name.localeCompare(b.name))
    : [];
  const out = codeFiles.map(({ f, name }) => {
    const text = readRepo(f);
    publishDownload(f);
    lldShownFiles.add(f);
    // Upstream files are shown exactly as vendored; an empty file is still listed so the page matches the repository.
    return {
      name, path: f.slice(LLD_ROOT.length + 1), lines: text ? text.split('\n').length : 0,
      code: highlightFile(text.trim() ? text.replace(/\n$/, '') : '# (this file is empty in the upstream repository)', 'python'),
      download: downloads.get(f), matchesNotebook: null, notebookCode: null, classes: scanPythonClasses(text), empty: !text.trim(),
    };
  });
  const m = measure([...intro, ...constraints, ...other]);
  const est = estimateMinutes({ ...m, codeLines: m.codeLines + out.reduce((a, f) => a + f.lines, 0) });
  it.readingMinutes = est.minutes;
  it.statementMinutes = estimateMinutes(measure(constraints.length ? constraints : intro)).minutes;
  it.solutionReviewMinutes = Math.max(1, Math.ceil((est.minutes - it.statementMinutes) * estimation.problemReviewMultiplier));
  it.studyMinutes = it.statementMinutes + it.solvingMinutes + it.solutionReviewMinutes;
  it.constraintsList = constraintSecs.flatMap((s) => listItemsText(s));
  it.summary = (intro.length ? plainText(intro[0]) : constraints.length ? plainText(constraints[0]).replace(/^requirements\s*/i, '') : '').slice(0, 280);
  it.source = isSupplementary(primary)
    ? { file: `web/${primary}`, heading: titleSec?.title, url: null, line: 1, supplementary: true }
    : { file: primary.slice(LLD_ROOT.length + 1), heading: titleSec?.title, url: lldUrl(primary), line: 1, origin: LLD_ORIGIN };
  it.codeSource = dir ? { dir: dir.slice(LLD_ROOT.length + 1), url: lldUrl(dir) } : null;
  it.license = 'GPL-3.0';
  it.sourceSections = secs.map((s) => ({ key: s.key, file: s.file, anchor: s.anchor, title: s.title, line: s.startLine }));
  const classes = out.flatMap((f) => f.classes);
  it.classCount = classes.length;
  it.stubMethods = [...new Set(classes.flatMap((c) => c.methods.filter((mm) => mm.stub).map((mm) => `${c.name}.${mm.name}`)))];
  it.implementation = !out.length ? 'none' : it.stubMethods.length ? 'partial' : 'complete';
  it.emptyFiles = out.filter((f) => f.empty).map((f) => f.name);
  // A corrected version written for this site (web/supplementary/lld-patterns/<pattern>.py), shown after the
  // unmodified upstream code. Its module docstring lists the fixes under "What changed:".
  const fixed = it.lld.kind === 'pattern' ? buildFixedVersion(path.posix.basename(it.lld.codeDir), it.id) : null;
  it.fixedVersion = Boolean(fixed);
  it.codeCount = out.length;
  it.solutionAvailable = out.length > 0;
  it.notebook = null;
  it.diagrams = [...suppCtx.images, ...srcCtx.images].map((i) => ({ src: i.src, sectionTitle: i.sectionTitle, resolution: i.resolution }));
  itemPayloads.set(it.id, { id: it.id, attribution: [], intro, constraints, other, files: out, fixed, toc: tocOf(other) });
  searchDocs.push({ id: it.id, kind: 'ood', itemId: it.id, title: it.title, section: '', route: it.route, origin: LLD_ORIGIN, ...(it.supplementary ? { supplementary: true } : {}), text: [...intro, ...constraints, ...other].map(plainText).join(' ').slice(0, 4000) + ' ' + [...classes.map((c) => c.name), ...(fixed?.classes || [])].join(' ') });
}

for (const it of items.filter((i) => i.type === 'ood')) {
  if (it.lld) {
    buildLldOod(it);
    continue;
  }
  if (it.supplementary) {
    buildSupplementaryOod(it);
    continue;
  }
  const dir = `solutions/object_oriented_design/${it.dir}`;
  const nbPath = `${dir}/${it.notebook}`;
  const cells = readNotebook(nbPath);
  publishDownload(nbPath);
  const ctx = makeCtx(it.id, (s) => (s.depth === 1 ? null : Math.min(6, s.depth)));
  const mdCells = [];
  const codeCells = [];
  for (const c of cells) {
    if (c.type === 'markdown') {
      const root = parseMarkdown(c.source);
      const secs = splitSections(root, nbPath);
      mdCells.push({ index: c.index, sections: secs, raw: c.source });
    } else if (c.type === 'code') {
      codeCells.push({ index: c.index, ...splitWritefile(c.source) });
    }
  }
  const attribution = mdCells.find((c) => /prepared by/i.test(c.raw));
  const titleCell = mdCells.find((c) => c.sections.some((s) => s.depth === 1));
  const titleSec = titleCell?.sections.find((s) => s.depth === 1);
  const constraintSecs = mdCells.flatMap((c) => c.sections).filter((s) => /constraints/i.test(s.title || ''));
  const otherSecs = mdCells.filter((c) => c !== attribution && c !== titleCell).flatMap((c) => c.sections).filter((s) => !constraintSecs.includes(s));
  const renderAll = (secs) => secs.map((s) => renderSection(s, ctx));
  const constraints = renderAll(constraintSecs);
  const other = renderAll(otherSecs.filter((s) => s.nodes.length || s.heading));
  const attributionHast = attribution ? renderAll(attribution.sections) : [];
  finishCtx(ctx);
  const files = repoFiles
    .filter((f) => f.startsWith(dir + '/') && f.endsWith('.py') && !f.endsWith('__init__.py'))
    .map((f) => {
      const text = readRepo(f);
      publishDownload(f);
      const nbCode = codeCells.find((c) => c.filename === path.posix.basename(f));
      const identical = nbCode ? nbCode.code.trim() === text.trim() : null;
      if (identical === false) warnings.push(`${f} differs from its notebook cell; both are shown`);
      return {
        name: path.posix.basename(f), path: f, lines: text.split('\n').length, code: highlightFile(text.replace(/\n$/, ''), 'python'),
        download: downloads.get(f), matchesNotebook: identical,
        notebookCode: identical === false ? highlightFile(nbCode.code, 'python') : null,
        classes: scanPythonClasses(text),
      };
    });
  const m = measure([...constraints, ...other]);
  const est = estimateMinutes({ ...m, codeLines: m.codeLines + files.reduce((a, f) => a + f.lines, 0) });
  it.readingMinutes = est.minutes;
  it.solvingMinutes = it.solvingMinutes || 25;
  it.statementMinutes = estimateMinutes(measure(constraints)).minutes;
  it.solutionReviewMinutes = Math.max(1, Math.ceil((est.minutes - it.statementMinutes) * estimation.problemReviewMultiplier));
  it.studyMinutes = it.statementMinutes + it.solvingMinutes + it.solutionReviewMinutes;
  it.constraintsList = constraintSecs.flatMap((s) => listItemsText(s));
  it.source = { file: nbPath, heading: titleSec?.title, url: `${GITHUB_BLOB}/${nbPath}`, line: 1 };
  it.sourceSections = [{ key: `${nbPath}#cells`, file: nbPath, title: `${cells.length} notebook cells`, line: 1 }];
  it.classCount = files.reduce((a, f) => a + f.classes.length, 0);
  // Some original implementations leave methods as stubs (`pass` / `# ...`): report honestly.
  const stubs = files.flatMap((f) => [...f.classes, ...(f.notebookCode ? scanPythonClasses(codeCells.find((c) => c.filename === f.name).code) : [])].flatMap((c) => c.methods.filter((m) => m.stub).map((m) => `${c.name}.${m.name}`)));
  it.stubMethods = [...new Set(stubs)];
  it.implementation = it.stubMethods.length ? 'partial' : 'complete';
  it.codeCount = files.length;
  it.solutionAvailable = true;
  it.notebook = { path: nbPath, download: downloads.get(nbPath), cells: cells.length };
  itemPayloads.set(it.id, { id: it.id, attribution: attributionHast, constraints, other, files, toc: [] });
  searchDocs.push({ id: it.id, kind: 'ood', itemId: it.id, title: it.title, section: '', route: it.route, text: [...constraints, ...other].map(plainText).join(' ') + ' ' + files.flatMap((f) => f.classes.map((c) => c.name)).join(' ') });
}
// OOD question listed without a solution (README table)
const circularArray = items.find((i) => i.id === 'ood-x-circular-array');
const oodUnsolved = [{ title: 'Design a circular array', status: 'No solution in the repository — listed as "Contribute" in the README.', supplementaryRoute: circularArray?.route || null }];

// -----------------------------------------------------------------------------
// 10. Pages (About) + repository documents & translations
// -----------------------------------------------------------------------------
const pagePayloads = {};
for (const pg of pages) {
  const ctx = makeCtx(`page:${pg.id}`, () => 2);
  pagePayloads[pg.id] = sectionsOwnedBy(`page:${pg.id}`).map((s) => renderSection(s, ctx));
  finishCtx(ctx);
}
const docMeta = [];
for (const d of documents) {
  const src = loadSource(d.file);
  const ctx = makeCtx(`doc:${d.id}`, (s) => Math.min(6, Math.max(1, s.depth)));
  const body = src.sections.map((s) => renderSection(s, ctx));
  finishCtx(ctx, { document: d.id });
  const toc = tocOf(body);
  writeJson(path.join(GENERATED_DIR, 'docs', `${d.id}.json`), { ...d, body, toc });
  docMeta.push({ ...d, sections: src.sections.length, words: words(src.text), hasTitle: src.sections.some((s) => s.depth === 1), url: isLld(d.file) ? lldUrl(d.file) : isAsdr(d.file) ? asdrUrl(d.file) : `${GITHUB_BLOB}/${d.file}`, ...(isVendored(d.file) ? { license: 'GPL-3.0' } : {}) });
}

// Topic map (/topics): awesome-system-design-resources' README structure, with every link mapped to
// the lessons that teach it here (curriculum/asdr.mjs TOPICS). The linked articles are third-party
// pages: the map links to them and never copies them.
const topicMap = (() => {
  const text = readRepo(asdrReadme);
  const groups = [];
  let group = null;
  let level = null;
  const linkRe = /\[([^\]]+)\]\(([^)\s]+)\)/;
  const usedTitles = new Set();
  const plain = (t) => t.replace(/^[^\p{L}\p{N}[]+/u, '').trim();
  for (const line of text.split(/\r?\n/)) {
    const h2 =/^##\s+(.+?)\s*$/.exec(line);
    if (h2) {
      const heading = plain(h2[1]);
      const link = linkRe.exec(heading);
      level = null;
      if (link) {
        // "## ✅ [How to Answer a System Design Interview Problem](url)": a section that is itself one link.
        group = { id: slugify(link[1]), title: link[1], kind: 'topics', topics: [] };
        groups.push(group);
        group.topics.push({ title: link[1], url: link[2] });
        continue;
      }
      const kind = ASDR_RESOURCE_SECTIONS.includes(heading) ? 'resources' : /interview problems/i.test(heading) ? 'problems' : /papers/i.test(heading) ? 'papers' : /articles/i.test(heading) ? 'articles' : 'topics';
      group = { id: slugify(heading), title: heading, kind, topics: [] };
      groups.push(group);
      continue;
    }
    const h3 = /^###\s+(.+?)\s*$/.exec(line);
    if (h3 && group) {
      level = h3[1].trim();
      continue;
    }
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    const link = li && linkRe.exec(li[1]);
    if (!link || !group) continue;
    group.topics.push({ title: link[1], url: link[2], ...(level ? { level } : {}) });
  }
  const deeper = new Map();
  for (const g of groups) {
    for (const t of g.topics) {
      if (ASDR_NOTES[t.title]) t.note = ASDR_NOTES[t.title];
      if (g.kind === 'resources') continue;
      const ids = ASDR_TOPICS[t.title];
      if (!ids) {
        errors.push(`asdr topic map: README link "${t.title}" has no entry in curriculum/asdr.mjs TOPICS`);
        continue;
      }
      usedTitles.add(t.title);
      for (const id of ids) if (!itemById.has(id)) errors.push(`asdr topic map: "${t.title}" maps to unknown item ${id}`);
      // The topic map is System Design only; low-level design is a separate track (D-030).
      for (const id of ids) if (itemById.get(id)?.track === 'lld') errors.push(`asdr topic map: "${t.title}" maps to LLD item ${id}; the topic map is System Design only`);
      t.items = ids.filter((id) => itemById.has(id));
      // "Go deeper": a primer lesson links to the in-depth supplementary lessons mapped to the same topic.
      const primer = t.items.filter((id) => { const i = itemById.get(id); return i.type === 'lesson' && !i.supplementary && !i.origin; });
      const deep = t.items.filter((id) => { const i = itemById.get(id); return i.type === 'lesson' && i.supplementary; });
      for (const p of primer) for (const d of deep) (deeper.get(p) || deeper.set(p, new Set()).get(p)).add(d);
    }
  }
  for (const k of Object.keys(ASDR_TOPICS)) if (!usedTitles.has(k)) warnings.push(`asdr topic map: TOPICS entry "${k}" matches no README link`);
  for (const [p, set] of deeper) itemById.get(p).deeper = [...set];
  // Dead links (from the last link check) are marked, with an archived copy when one exists.
  const lcPath = path.join(PLANNING_DIR, 'link-check.json');
  const lcResults = fs.existsSync(lcPath) ? JSON.parse(fs.readFileSync(lcPath, 'utf8')).results || {} : {};
  for (const t of groups.flatMap((g) => g.topics)) {
    const lc = lcResults[t.url];
    if (lc && ['not-found', 'unreachable', 'server-error', 'error', 'moved'].includes(lc.status)) Object.assign(t, { linkStatus: lc.status, ...(lc.archived?.url ? { archive: lc.archived.url } : {}) });
  }
  const start = /start here:\s*\[([^\]]+)\]\(([^)\s]+)\)/i.exec(text);
  const links = groups.reduce((a, g) => a + g.topics.length, 0);
  const mapped = groups.reduce((a, g) => a + g.topics.filter((t) => t.items?.length).length, 0);
  return {
    source: { title: 'awesome-system-design-resources', author: 'Ashish Pratap Singh', license: 'GPL-3.0', repository: ASDR_REPO, commit: ASDR_COMMIT, readme: '/docs/awesome-system-design-resources' },
    startHere: start ? { title: start[1], url: start[2] } : null,
    groups,
    counts: { links, mapped, external: links - mapped, groups: groups.length },
  };
})();
writeJson(path.join(GENERATED_DIR, 'topic-map.json'), topicMap);
log(`topic map: ${topicMap.counts.links} links in ${topicMap.counts.groups} groups, ${topicMap.counts.mapped} mapped to lessons here`);

// -----------------------------------------------------------------------------
// 11. Flashcards (original Anki decks)
// -----------------------------------------------------------------------------
const decks = extractDecks({ resolveImage, resolveLink: (h, f) => resolveLink(h, f) });

// Supplementary data banks (web/supplementary/data/*.json)
function readSuppData(name) {
  const f = path.join(repoPath('supplementary/data'), name);
  if (!fs.existsSync(f)) return [];
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Array.isArray(j) ? j : [];
  } catch (e) {
    errors.push(`supplementary/data/${name}: ${e.message}`);
    return [];
  }
}
function markdownToHast(text, ownerId) {
  const tree = parseMarkdown(String(text || ''));
  const ctx = makeCtx(ownerId, () => 4);
  const node = renderSection({ key: `supplementary/data#${ownerId}`, file: 'supplementary/data', anchor: '', title: '', depth: 0, nodes: tree.children, heading: null }, ctx);
  finishCtx(ctx, { supplementary: true, dataBank: true });
  return node.children;
}
const suppCards = readSuppData('flashcards.json');
if (suppCards.length) {
  decks.push({
    id: 'supplementary',
    title: 'Beyond the Primer (supplementary)',
    file: null,
    supplementary: true,
    mediaFiles: 0,
    cards: suppCards.map((c, i) => {
      const back = markdownToHast(c.back, c.lessonId || 'flashcards');
      return { id: `supplementary:${c.id}`, ankiNoteId: null, order: i, front: c.front, back: { type: 'root', children: back }, backText: plainText({ type: 'root', children: back }), tags: [], relatedId: itemById.has(c.lessonId) ? c.lessonId : null };
    }),
  });
}
const suppGlossary = readSuppData('glossary.json').map((g) => ({ term: g.term, definition: g.definition, aliases: g.aliases || [], ownerId: itemById.has(g.lessonId) ? g.lessonId : null, anchor: null, supplementary: true }));
const estimationBank = readSuppData('estimation.json').map((e) => ({
  ...e,
  promptHast: markdownToHast(e.prompt, 'estimation'),
  stepsHast: (e.steps || []).map((s) => markdownToHast(s, 'estimation')),
  lessonIds: (e.lessonIds || []).filter((id) => itemById.has(id)),
}));
writeJson(path.join(GENERATED_DIR, 'estimation.json'), { exercises: estimationBank });
for (const e of estimationBank) searchDocs.push({ id: `est:${e.id}`, kind: 'estimation', itemId: e.lessonIds[0] || null, title: e.title, section: 'Estimation practice', route: `/practice/estimation?exercise=${e.id}`, text: `${e.prompt} ${(e.givens || []).join(' ')}`, supplementary: true });
const lessonByAnchor = (front) => {
  const a = slugify(front).replace(/-+/g, '-');
  const hit = anchorMap.get(`${README}#${a}`) || anchorMap.get(`${README}#${slugify(front.replace(/[()]/g, ''))}`);
  if (hit && !hit.owner.startsWith('page:')) return hit.owner;
  const byTitle = items.find((i) => norm(i.title) === norm(front) || (i.type !== 'lesson' && norm(i.title).startsWith(norm(front).slice(0, 24))));
  return byTitle?.id || null;
};
for (const deck of decks) {
  if (deck.supplementary) continue;
  publishDownload(deck.file);
  deck.download = downloads.get(deck.file);
  for (const c of deck.cards) c.relatedId = lessonByAnchor(c.front);
}
for (const deck of decks) for (const c of deck.cards) searchDocs.push({ id: `card:${c.id}`, kind: 'flashcard', itemId: c.relatedId, title: c.front, section: deck.title, route: `/flashcards?deck=${deck.id}&card=${encodeURIComponent(c.id)}`, text: c.backText.slice(0, 600) });

// -----------------------------------------------------------------------------
// 12. Downloadable originals: diagram sources, study guide, template
// -----------------------------------------------------------------------------
for (const f of repoFiles.filter((x) => /\.(graffle)$/i.test(x) || x === 'resources/study_guide.png')) publishDownload(f);
// LLD files no page presents (code without a problem statement, unused class diagrams, the license)
// stay downloadable. LLD diagrams are kept out of the primer's Revision diagram library.
for (const f of repoFiles.filter((x) => isLld(x))) {
  const shown = lldShownFiles.has(f) || (/\.png$/i.test(f) && assets.assets.get(f)?.usages.length);
  if (!shown && (/\.(py|png)$/i.test(f) || f === `${LLD_ROOT}/LICENSE`) && !f.endsWith('__init__.py')) publishDownload(f);
}
// awesome-system-design-resources: the license and the image the README does not show stay downloadable.
for (const f of repoFiles.filter((x) => isAsdr(x))) {
  if (f === `${ASDR_ROOT}/LICENSE` || (/\.png$/i.test(f) && !assets.assets.get(f)?.usages.length)) publishDownload(f);
}
assets.registerUnreferenced(repoFiles.filter((x) => !isVendored(x)));

// -----------------------------------------------------------------------------
// 13. External resource library
// -----------------------------------------------------------------------------
function classify(url, text, sectionTitle) {
  const u = url.toLowerCase();
  const host = (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
  let type = 'article';
  if (/youtube\.com|youtu\.be|vimeo|infoq\.com\/presentations/.test(u)) type = 'video';
  else if (/\.pdf($|\?)|research\.google|usenix|acm\.org|ijcai|seas\.harvard|cs\.[a-z]+\.edu|stanford\.edu/.test(u)) type = 'paper';
  else if (/slideshare\.net/.test(u)) type = 'slides';
  else if (/wikipedia\.org/.test(u)) type = 'reference';
  else if (/amazon\.com\/(dp|s\/)/.test(u)) type = 'book';
  else if (/github\.com|gist\.github/.test(u)) type = 'repository';
  else if (/docs\.|\/docs?\/|documentation|developerguide|\/manual|refman|apache\.org|consul\.io|redis\.io|rabbitmq|celery|memcached\.org|protobuf|thrift|avro|neo4j/.test(u)) type = 'documentation';
  else if (/highscalability\.com/.test(u)) type = 'architecture';
  else if (/stackoverflow|stackexchange|quora|superuser|arstechnica\.com\/civis/.test(u)) type = 'q&a';
  if (/engineering blogs/i.test(sectionTitle || '')) type = 'engineering-blog';
  if (/company architectures|real world architectures/i.test(sectionTitle || '') && type === 'article') type = 'architecture';
  return { type, host, archived: /web\.archive\.org/.test(u) };
}
const linkCheckPath = path.join(PLANNING_DIR, 'link-check.json');
const linkCheck = fs.existsSync(linkCheckPath) ? JSON.parse(fs.readFileSync(linkCheckPath, 'utf8')) : null;
// Hand-verified results (sites that refuse automated checks) override the automated ones.
const linkManualPath = path.join(PLANNING_DIR, 'link-check-manual.json');
if (linkCheck && fs.existsSync(linkManualPath)) {
  for (const [u, m] of Object.entries(JSON.parse(fs.readFileSync(linkManualPath, 'utf8')).results || {})) linkCheck.results[u] = { ...linkCheck.results[u], ...m, archived: m.archived || (m.status === 'ok' ? undefined : linkCheck.results[u]?.archived) };
}
const resourceMap = new Map();
for (const l of allExternal) {
  if (l.document) continue; // translations repeat README links; counted via README
  const key = l.url.replace(/^http:/, 'https:').replace(/\/$/, '');
  let r = resourceMap.get(key);
  const owner = itemById.get(l.ownerId);
  if (!r) {
    const c = classify(l.url, l.text, l.sectionTitle);
    r = { id: `res-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 10)}`, url: l.url, title: l.text || c.host, titles: [], ...c, occurrences: [], status: 'not-checked' };
    resourceMap.set(key, r);
  }
  if (l.text && !r.titles.includes(l.text)) r.titles.push(l.text);
  // Prefer a descriptive title over generic ones such as "Wikipedia" or a hostname.
  if (l.text && l.text.length > r.title.length && !/^(wikipedia|slideshare\.net|highscalability\.com|youtube\.com)$/i.test(l.text)) r.title = l.text;
  const role = l.inFigureCaption ? 'diagram-credit' : l.sectionKind === 'sources' ? 'further-reading' : /^(step-1-review|step-2-review)/.test(l.sectionKey.split('/').pop()) ? 'essential' : 'inline-reference';
  r.occurrences.push({ ownerId: l.ownerId, ownerTitle: owner?.title || l.ownerId, route: owner?.route || null, sectionTitle: l.sectionTitle, sectionKey: l.sectionKey, role, ...(l.supplementary ? { supplementary: true } : {}), ...(l.origin ? { origin: l.origin } : {}) });
}
const resources = [...resourceMap.values()].map((r) => {
  const roles = new Set(r.occurrences.map((o) => o.role));
  r.priority = roles.has('essential') ? 'essential' : roles.has('further-reading') ? 'further-reading' : roles.has('inline-reference') ? 'inline-reference' : 'diagram-credit';
  r.topics = [...new Set(r.occurrences.map((o) => itemById.get(o.ownerId)?.moduleId).filter(Boolean))];
  r.lessonIds = [...new Set(r.occurrences.map((o) => o.ownerId))];
  const lc = linkCheck?.results?.[r.url];
  if (lc) Object.assign(r, { status: lc.status, httpStatus: lc.httpStatus, finalUrl: lc.finalUrl, archived: lc.archived, checkedAt: lc.verifiedAt || linkCheck.checkedAt, verifiedVia: lc.verifiedVia, linkNote: lc.note });
  r.supplementaryOnly = r.occurrences.every((o) => o.supplementary);
  // Cited only by awesome-low-level-design pages (not by the primer or by supplementary lessons).
  r.lldOnly = r.occurrences.every((o) => o.origin === LLD_ORIGIN);
  r.citedBySupplementary = r.occurrences.some((o) => o.supplementary);
  return r;
});
for (const r of resources) searchDocs.push({ id: r.id, kind: 'resource', itemId: r.lessonIds[0], title: r.title, section: r.host, route: `/resources?q=${encodeURIComponent(r.title.slice(0, 40))}`, text: `${r.titles.join(' ')} ${r.host} ${r.type}` });
for (const g of suppGlossary) searchDocs.push({ id: `term:${g.term}:supp`, kind: 'term', itemId: g.ownerId, title: g.term, section: 'Glossary (supplementary)', route: `/revision?term=${encodeURIComponent(g.term)}#definitions`, text: `${g.definition} ${g.aliases.join(' ')}`, supplementary: true });
for (const g of glossary) searchDocs.push({ id: `term:${g.term}:${g.ownerId}`, kind: 'term', itemId: g.ownerId, title: g.term, section: 'Definition', route: `${itemById.get(g.ownerId)?.route}#${g.anchor}`, text: g.definition });

// -----------------------------------------------------------------------------
// 14. Toolkit reference data parsed from the original appendix
// -----------------------------------------------------------------------------
function codeOf(anchor) {
  const s = sources.get(README).byAnchor.get(anchor);
  return s?.nodes.find((n) => n.type === 'code')?.value || '';
}
const latency = codeOf('latency-numbers-every-programmer-should-know')
  .split('\n')
  .map((line) => /^(.+?)\s{2,}([\d,.]+)\s+ns(?:\s+([\d,]+)\s+us)?(?:\s+([\d,]+)\s+ms)?\s*(.*)$/.exec(line))
  .filter(Boolean)
  .map((m) => ({ label: m[1].trim(), ns: Number(m[2].replace(/,/g, '')), note: m[5].trim() }));
const powersOfTwo = codeOf('powers-of-two-table')
  .split('\n')
  .map((line) => /^(\d+)\s+([\d,]+)\s*(.*?)\s*$/.exec(line))
  .filter(Boolean)
  .map((m) => {
    const rest = m[3].split(/\s{2,}/).map((x) => x.trim()).filter(Boolean);
    const bytes = rest.find((x) => /\b[KMGT]B$/.test(x)) || '';
    const approx = rest.find((x) => !/\b[KMGT]B$/.test(x)) || '';
    return { power: Number(m[1]), exact: m[2], approx, bytes };
  });
const handyMetrics = listItemsText(sources.get(README).byAnchor.get('latency-numbers-every-programmer-should-know'));
const availabilityTables = ['999-availability---three-9s', '9999-availability---four-9s'].map((a) => {
  const s = sources.get(README).byAnchor.get(a);
  const table = s.nodes.find((n) => n.type === 'table');
  return { title: s.title, rows: table.children.slice(1).map((r) => r.children.map((c) => mdToString(c).trim())) };
});
const latencyItem = items.find((i) => i.id === 'latency-numbers');

// -----------------------------------------------------------------------------
// 15. Statistics (all derived from the data above)
// -----------------------------------------------------------------------------
const lessonItems = items.filter((i) => i.type === 'lesson');
const problemItems = items.filter((i) => i.type === 'problem');
const oodItems = items.filter((i) => i.type === 'ood');
const additionalQuestions = (() => {
  const s = sources.get(README).byAnchor.get('additional-system-design-interview-questions');
  const t = s.nodes.find((n) => n.type === 'table');
  return t.children.slice(1).map((r) => ({ title: mdToString(r.children[0]).trim(), refs: r.children[1] ? r.children[1].children.filter((c) => c.type === 'link').map((c) => ({ url: c.url, text: mdToString(c) })) : [] })).filter((q) => !/^add a system design question/i.test(q.title));
})();
const diagramAssets = assets.list().filter((a) => !isVendored(a.local) && (a.usages.length || a.resolution === 'unreferenced-local'));
const primerOod = oodItems.filter((i) => !i.lld);
const lldItems = items.filter((i) => i.origin === LLD_ORIGIN);
const stats = {
  modules: modules.length,
  chapters: modules.reduce((a, m) => a + m.chapters.length, 0),
  lessons: lessonItems.length,
  primerLessons: lessonItems.filter((i) => !i.supplementary && !i.origin).length,
  supplementaryLessons: lessonItems.filter((i) => i.supplementary).length,
  learningItems: items.length,
  systemDesignProblems: problemItems.length,
  systemDesignSolutions: problemItems.filter((p) => p.solutionAvailable).length,
  additionalQuestions: additionalQuestions.length,
  oodProblems: primerOod.length,
  oodSolutions: primerOod.filter((p) => p.solutionAvailable).length,
  lldProblems: lldItems.filter((i) => i.lld?.kind === 'problem').length,
  lldPatterns: lldItems.filter((i) => i.lld?.kind === 'pattern').length,
  lldOopLessons: lldItems.filter((i) => i.lld?.kind === 'oop').length,
  lldItems: lldItems.length,
  topicLessons: items.filter((i) => i.refs?.[0]?.startsWith('supp:topics/')).length,
  topicMapLinks: topicMap.counts.links,
  topicMapMapped: topicMap.counts.mapped,
  asdrCodeFiles: asdrShownFiles.size,
  lldCodeFiles: lldItems.reduce((a, i) => a + (itemPayloads.get(i.id).files?.length || 0), 0),
  lldClassDiagrams: assets.list().filter((a) => isLld(a.local) && a.usages.length).length,
  diagrams: diagramAssets.filter((a) => a.publicUrl || a.remoteUrl).length,
  localDiagrams: diagramAssets.filter((a) => a.publicUrl).length,
  externalResources: resources.filter((r) => !r.supplementaryOnly && !r.lldOnly).length,
  lldResources: resources.filter((r) => r.lldOnly).length,
  supplementaryResources: resources.filter((r) => r.supplementaryOnly).length,
  flashcards: decks.filter((d) => !d.supplementary).reduce((a, d) => a + d.cards.length, 0),
  supplementaryFlashcards: decks.filter((d) => d.supplementary).reduce((a, d) => a + d.cards.length, 0),
  supplementaryProblems: problemItems.filter((i) => i.supplementary).length,
  supplementaryOod: primerOod.filter((i) => i.supplementary).length,
  supplementaryGlossaryTerms: suppGlossary.length,
  estimationExercises: estimationBank.length,
  codeExamples: allCode.filter((c) => !c.ownerId.startsWith('doc:') && !itemById.get(c.ownerId)?.supplementary && !itemById.get(c.ownerId)?.origin).length + problemItems.reduce((a, p) => a + itemPayloads.get(p.id).codeFiles.length, 0) + primerOod.reduce((a, p) => a + itemPayloads.get(p.id).files.length, 0),
  glossaryTerms: glossary.length,
  resourceTypes: resources.reduce((a, r) => ((a[r.type] = (a[r.type] || 0) + 1), a), {}),
  comparisonTables: comparisonTables.length,
  totalReadingMinutes: items.reduce((a, i) => a + i.readingMinutes, 0),
  totalStudyMinutes: items.reduce((a, i) => a + i.studyMinutes, 0),
};

// -----------------------------------------------------------------------------
// 16. Write app data
// -----------------------------------------------------------------------------
// The catalog ships in the main bundle, so it only carries what the app reads.
// sourceSections (about half the catalog) is used only by the coverage reports, which keep their own copy.
const publicItem = (i) => {
  const { refs, sourceSections, ...rest } = i;
  // LLD build paths are only needed here; the page needs the kind, level, category and known issues.
  if (rest.lld) {
    const { md, pyDir, pyLink, codeDir, ...lld } = rest.lld;
    rest.lld = lld;
  }
  return rest;
};
const moduleOut = modules.map((m) => ({
  id: m.id, track: m.track, number: m.number, slug: m.slug, title: m.title, summary: m.summary, why: m.why, outcomes: m.outcomes, supplementary: Boolean(m.supplementary),
  chapters: m.chapters.map((c) => ({ id: c.id, number: c.number, title: c.title, items: c.lessons.map((l) => l.id) })),
  itemIds: m.chapters.flatMap((c) => c.lessons.map((l) => l.id)),
  readingMinutes: m.chapters.flatMap((c) => c.lessons).reduce((a, l) => a + itemById.get(l.id).readingMinutes, 0),
  studyMinutes: m.chapters.flatMap((c) => c.lessons).reduce((a, l) => a + itemById.get(l.id).studyMinutes, 0),
  prerequisiteModules: [...new Set(m.chapters.flatMap((c) => c.lessons).flatMap((l) => (l.prerequisites || []).map((p) => itemById.get(p)?.moduleId)).filter((x) => x && x !== m.id))],
}));
moduleOut.forEach((m) => {
  const diffs = m.itemIds.map((id) => itemById.get(id).difficulty);
  m.difficulty = diffs.includes('advanced') && diffs.filter((d) => d === 'advanced').length >= diffs.length / 2 ? 'advanced' : diffs.every((d) => d === 'beginner') ? 'beginner' : diffs.includes('beginner') && !diffs.includes('advanced') ? 'beginner-intermediate' : 'intermediate';
});
const pathOut = paths.map((p) => {
  const ids = p.lessons === '*' ? items.map((i) => i.id) : p.lessons;
  return { ...p, lessons: ids, moduleIds: [...new Set(ids.map((id) => itemById.get(id)?.moduleId))], readingMinutes: ids.reduce((a, id) => a + (itemById.get(id)?.readingMinutes || 0), 0), studyMinutes: ids.reduce((a, id) => a + (itemById.get(id)?.studyMinutes || 0), 0) };
});
const aliases = {};
for (const i of items) for (const a of i.aliases || []) aliases[a] = i.id;

// No build timestamp here: catalog.json ships in the main bundle, and a timestamp would rename
// every code chunk on every deploy (breaking navigation in tabs opened before the deploy).
writeJson(path.join(GENERATED_DIR, 'catalog.json'), {
  source: { repository: GITHUB_BASE, license: 'CC BY 4.0', author: 'Donne Martin' },
  sources: [
    { id: 'primer', title: 'System Design Primer', repository: GITHUB_BASE, license: 'CC BY 4.0', author: 'Donne Martin' },
    { id: LLD_ORIGIN, title: 'awesome-low-level-design', repository: LLD_REPO, commit: LLD_COMMIT, license: 'GPL-3.0', author: 'Ashish Pratap Singh and contributors', licenseUrl: downloads.get(`${LLD_ROOT}/LICENSE`) || null },
    { id: ASDR_ORIGIN, title: 'awesome-system-design-resources', repository: ASDR_REPO, commit: ASDR_COMMIT, license: 'GPL-3.0', author: 'Ashish Pratap Singh', licenseUrl: downloads.get(`${ASDR_ROOT}/LICENSE`) || null },
  ],
  stats,
  modules: moduleOut,
  items: items.map(publicItem),
  paths: pathOut,
  aliases,
  oodUnsolved,
  additionalQuestions,
  documents: docMeta,
  decks: decks.map((d) => ({ id: d.id, title: d.title, file: d.file, download: d.download, count: d.cards.length, supplementary: Boolean(d.supplementary) })),
  // The About page lists the primer's downloads; LLD files are downloadable from their own pages.
  downloads: [...downloads.entries()].filter(([p]) => !isVendored(p)).map(([p, url]) => ({ path: p, url, bytes: fs.statSync(repoPath(p)).size })),
  license: readRepo('LICENSE.txt'),
});
// Mark external links found dead by the last link check, and attach an archived copy when one exists.
// The link itself (and the primer's text) is never changed.
const DEAD = new Set(['not-found', 'unreachable', 'server-error', 'error', 'moved']);
let deadLinkMarks = 0;
function markDeadLinks(node) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach(markDeadLinks);
  if (node.tagName === 'a' && node.properties?.dataLinkKind === 'external') {
    const lc = linkCheck?.results?.[node.properties.href];
    if (lc && DEAD.has(lc.status)) {
      node.properties.dataLinkStatus = lc.status;
      if (lc.archived?.url) node.properties.dataArchive = lc.archived.url;
      deadLinkMarks++;
    }
  }
  for (const v of Object.values(node)) if (v && typeof v === 'object') markDeadLinks(v);
}
if (linkCheck) {
  for (const payload of itemPayloads.values()) markDeadLinks(payload);
  markDeadLinks(pagePayloads);
  console.log(`[content] dead external links marked in content: ${deadLinkMarks}`);
}
for (const [id, payload] of itemPayloads) writeJson(path.join(GENERATED_DIR, 'items', `${id}.json`), payload);
writeJson(path.join(GENERATED_DIR, 'pages.json'), pagePayloads);
writeJson(path.join(GENERATED_DIR, 'flashcards.json'), { decks });
// Small index (ids and lesson links only) for pages that count or rank cards without showing them.
writeJson(path.join(GENERATED_DIR, 'flashcard-index.json'), { decks: decks.map((d) => ({ id: d.id, cards: d.cards.map((c) => ({ id: c.id, relatedId: c.relatedId || null })) })) });
writeJson(path.join(GENERATED_DIR, 'resources.json'), { resources });
writeJson(path.join(GENERATED_DIR, 'search-docs.json'), searchDocs);
writeJson(path.join(GENERATED_DIR, 'revision.json'), {
  glossary: [...glossary, ...suppGlossary],
  tables: comparisonTables,
  diagrams: diagramAssets.map((a) => ({ src: a.publicUrl || a.remoteUrl, local: Boolean(a.publicUrl), repoPath: a.local, width: a.width, height: a.height, usedIn: [...new Set(a.usages.map((u) => u.ownerId).filter((x) => x && itemById.has(x)))], sections: [...new Set(a.usages.map((u) => u.sectionKey?.split('/').pop()).filter(Boolean))].slice(0, 3), resolution: a.resolution })),
});
writeJson(path.join(GENERATED_DIR, 'toolkit-data.json'), { latency, powersOfTwo, handyMetrics, availabilityTables, latencySource: latencyItem?.route });

// -----------------------------------------------------------------------------
// 17. Planning artifacts (inventories, content map, dependencies, curriculum)
// -----------------------------------------------------------------------------
function classifyLld(f) {
  if (f === 'sources/README.md') return { type: 'markdown', role: 'vendoring-note', unique: true, status: 'non-educational-metadata', note: 'Provenance of the vendored sources (upstream, commit, license, subset)' };
  if (f === `${LLD_ROOT}/LICENSE`) return { type: 'text', role: 'license', unique: true, status: 'preserved-as-downloadable', download: downloads.get(f), note: 'GPL-3.0 license of awesome-low-level-design; linked from the About page' };
  if (docByFile.has(f)) return { type: 'markdown', role: 'repository-document', unique: true, status: 'fully-integrated', destination: `/docs/${docByFile.get(f).id}`, note: 'awesome-low-level-design README (resource list)' };
  if (f.endsWith('__init__.py')) return { type: 'python', role: 'package-marker', unique: false, status: 'non-educational-metadata', note: 'Python package marker (upstream)' };
  const target = lldTargetOf(f);
  if (/\.md$/.test(f)) return target ? { type: 'markdown', role: target.lld?.kind === 'problem' ? 'lld-problem' : 'lld-lesson', unique: true, status: 'fully-integrated', destination: target.route } : { type: 'markdown', role: 'lld-markdown', unique: true, status: 'UNMAPPED' };
  if (/\.py$/.test(f)) {
    if (lldShownFiles.has(f)) return { type: 'python', role: 'lld-solution-code', unique: true, status: 'fully-integrated', destination: target?.route, download: downloads.get(f) };
    return { type: 'python', role: 'lld-solution-code', unique: true, status: 'preserved-as-downloadable', download: downloads.get(f), note: 'Not presented on a page (no problem statement or pattern folder upstream); downloadable' };
  }
  if (/\.png$/i.test(f)) {
    const a = assets.assets.get(f);
    if (a?.usages.length) return { type: 'image', role: 'lld-class-diagram', unique: true, status: 'fully-integrated', destination: a.publicUrl, note: `Class diagram, referenced ${a.usages.length} time(s)` };
    return { type: 'image', role: 'lld-class-diagram', unique: true, status: 'preserved-as-downloadable', download: downloads.get(f), note: 'Class diagram no problem page references upstream; downloadable' };
  }
  return { type: path.extname(f).slice(1) || 'file', role: 'lld-file', unique: true, status: 'UNMAPPED' };
}
function classifyAsdr(f) {
  if (f === `${ASDR_ROOT}/LICENSE`) return { type: 'text', role: 'license', unique: true, status: 'preserved-as-downloadable', download: downloads.get(f), note: 'GPL-3.0 license of awesome-system-design-resources; linked from the About page' };
  if (docByFile.has(f)) return { type: 'markdown', role: 'repository-document', unique: true, status: 'fully-integrated', destination: `/docs/${docByFile.get(f).id}`, note: `awesome-system-design-resources README; its ${topicMap.counts.links} links are mapped on the Topic map (/topics)` };
  if (/\.py$/.test(f)) {
    const owner = Object.entries(ASDR_CODE).find(([, spec]) => f.startsWith(`${ASDR_ROOT}/${spec.dir}/`));
    if (asdrShownFiles.has(f)) return { type: 'python', role: 'asdr-implementation', unique: true, status: 'fully-integrated', destination: `${itemById.get(owner[0]).route}#implementations`, download: downloads.get(f) };
    return { type: 'python', role: 'asdr-implementation', unique: true, status: 'UNMAPPED' };
  }
  if (/\.png$/i.test(f)) {
    const a = assets.assets.get(f);
    if (a?.usages.length) return { type: 'image', role: 'asdr-image', unique: true, status: 'fully-integrated', destination: a.publicUrl, note: 'Shown in the upstream README (/docs/awesome-system-design-resources)' };
    return { type: 'image', role: 'asdr-image', unique: true, status: 'preserved-as-downloadable', download: downloads.get(f), note: 'Not referenced by the upstream README; downloadable' };
  }
  return { type: path.extname(f).slice(1) || 'file', role: 'asdr-file', unique: true, status: 'UNMAPPED' };
}
function classifyFile(f) {
  if (isAsdr(f)) return classifyAsdr(f);
  if (isLld(f) || f === 'sources/README.md') return classifyLld(f);
  if (f === README) return { type: 'markdown', role: 'primary-educational-source', unique: true, status: 'fully-integrated', destination: 'Lessons across all modules (section-level mapping in CONTENT_MAP.json)', note: 'The primer’s original README.md, moved to PRIMER.md' };
  if (f === 'README.md') return { type: 'markdown', role: 'project-readme', unique: true, status: 'non-educational-metadata', note: 'README describing The Design Desk website (not primer content)' };
  if (/^README-(ja|zh-Hans|zh-TW)\.md$/.test(f) || /README-zh-Hans\.md$/.test(f)) {
    const d = docByFile.get(f);
    return { type: 'markdown', role: 'translation', unique: false, status: 'translation-of-integrated-resource', destination: d ? `/docs/${d.id}` : null, translationOf: d?.translationOf };
  }
  if (/solutions\/system_design\/[^/]+\/README\.md$/.test(f)) {
    const p = problemByDir.get(path.posix.dirname(f));
    return { type: 'markdown', role: 'interview-solution', unique: true, status: 'fully-integrated', destination: p?.route };
  }
  if (/\.ipynb$/.test(f)) {
    const o = oodByDir.get(path.posix.dirname(f));
    return { type: 'notebook', role: 'ood-solution', unique: true, status: 'fully-integrated', destination: o?.route, download: downloads.get(f) };
  }
  if (/solutions\/object_oriented_design\/.+\.py$/.test(f) && !f.endsWith('__init__.py')) {
    const o = oodByDir.get(path.posix.dirname(f));
    return { type: 'python', role: 'ood-solution-code', unique: true, status: 'fully-integrated', destination: o?.route, download: downloads.get(f), note: 'Identical to the %%writefile cell of the notebook (verified by the pipeline)' };
  }
  if (/solutions\/system_design\/.+\.py$/.test(f) && !f.endsWith('__init__.py')) {
    const p = problemByDir.get(path.posix.dirname(f));
    return { type: 'python', role: 'interview-solution-code', unique: true, status: 'fully-integrated', destination: p?.route, download: downloads.get(f) };
  }
  if (f.endsWith('__init__.py')) return { type: 'python', role: 'package-marker', unique: false, status: 'non-educational-metadata', note: 'Empty Python package marker' };
  if (/\.apkg$/.test(f)) return { type: 'anki-deck', role: 'flashcards', unique: true, status: 'fully-integrated', destination: '/flashcards', download: downloads.get(f), note: 'Cards extracted into the flashcard trainer; original deck downloadable' };
  if (/\.graffle$/.test(f)) return { type: 'omnigraffle', role: 'diagram-source', unique: true, status: 'preserved-as-downloadable', download: downloads.get(f), note: 'Editable OmniGraffle source of a diagram; the rendered PNG is shown in the app' };
  if (/\.(png|jpe?g|gif)$/i.test(f)) {
    const a = assets.assets.get(f);
    return { type: 'image', role: 'diagram', unique: true, status: a?.usages.length ? 'fully-integrated' : 'fully-integrated', destination: a?.publicUrl, note: a?.usages.length ? `Referenced ${a.usages.length} time(s)` : 'Not referenced by any Markdown; shown in the Revision diagram library' };
  }
  if (docByFile.has(f)) return { type: 'markdown', role: 'repository-document', unique: true, status: 'fully-integrated', destination: `/docs/${docByFile.get(f).id}` };
  if (f === 'LICENSE.txt') return { type: 'text', role: 'license', unique: true, status: 'fully-integrated', destination: '/about', note: 'License text rendered on the About page' };
  return { type: path.extname(f).slice(1) || 'file', role: 'repository-tooling', unique: true, status: 'non-educational-metadata', note: { '.gitattributes': 'Git attributes', '.gitignore': 'Git ignore rules', 'generate-epub.sh': 'EPUB build script (pandoc)', 'epub-metadata.yaml': 'EPUB metadata', '.github/PULL_REQUEST_TEMPLATE.md': 'GitHub pull request template', 'LICENSING.md': 'Licensing overview of the website and its sources' }[f] || 'Repository tooling' };
}
const inventory = {
  generatedAt: new Date().toISOString(),
  repositoryRoot: '.',
  files: repoFiles.map((f) => {
    const c = classifyFile(f);
    const src = sources.get(f);
    return {
      id: `file:${f}`,
      path: f,
      bytes: fs.statSync(path.join(REPO_ROOT, f)).size,
      ...c,
      sections: src && (c.role === 'primary-educational-source' || c.role === 'interview-solution')
        ? src.sections.map((s) => {
            const owner = ownerOf.get(s.key);
            const it = owner && itemById.get(owner);
            const imgs = assets.list().filter((a) => a.usages.some((u) => u.sectionKey === s.key)).map((a) => a.local || a.remoteUrl);
            const ext = allExternal.filter((l) => l.sectionKey === s.key);
            return {
              id: s.key,
              title: s.title,
              anchor: s.anchor,
              depth: s.depth,
              line: s.startLine,
              primaryTopic: it ? modules.find((m) => m.id === it.moduleId)?.title : 'About',
              owner: owner || null,
              destination: owner ? `${ownerRoute(owner)}#${s.anchor}` : null,
              images: imgs,
              codeBlocks: s.nodes.filter((n) => n.type === 'code').length,
              tables: s.nodes.filter((n) => n.type === 'table').length,
              externalLinks: ext.length,
              status: owner ? 'fully-integrated' : 'UNMAPPED',
              renderingNotes: [s.nodes.some((n) => n.type === 'html') && 'raw HTML sanitized', s.nodes.some((n) => n.type === 'table') && 'responsive table', s.nodes.some((n) => n.type === 'code') && 'syntax highlighted'].filter(Boolean),
            };
          })
        : undefined,
    };
  }),
};
writeJson(path.join(PLANNING_DIR, 'content-inventory.json'), inventory, true);

writeJson(path.join(PLANNING_DIR, 'asset-inventory.json'), {
  generatedAt: new Date().toISOString(),
  summary: {
    total: assets.list().length,
    byResolution: assets.list().reduce((a, x) => ((a[x.resolution] = (a[x.resolution] || 0) + 1), a), {}),
  },
  assets: assets.list().map((a) => ({
    key: a.key, localPath: a.local, remoteUrl: a.remoteUrl, publicUrl: a.publicUrl || null, bytes: a.bytes, width: a.width, height: a.height,
    animated: /\.gif$/i.test(a.key), resolution: a.resolution, originalRefs: a.originalRefs,
    referencedBy: a.usages.map((u) => ({ file: u.file, owner: u.ownerId || (u.anki ? 'flashcards' : null), section: u.sectionKey || null, line: u.line || null })),
    sharedAcrossOwners: new Set(a.usages.map((u) => u.ownerId).filter(Boolean)).size > 1,
  })),
}, true);

writeJson(path.join(PLANNING_DIR, 'external-resources.json'), {
  generatedAt: new Date().toISOString(),
  note: 'Link status is "not-checked": no automated link checking has been performed.',
  totalLinkOccurrences: allExternal.filter((l) => !l.document && !l.supplementary && !l.origin).length,
  supplementaryLinkOccurrences: allExternal.filter((l) => l.supplementary).length,
  uniqueResources: resources.length,
  byType: resources.reduce((a, r) => ((a[r.type] = (a[r.type] || 0) + 1), a), {}),
  resources: resources.map((r) => ({ id: r.id, title: r.title, url: r.url, type: r.type, host: r.host, archived: r.archived, priority: r.priority, status: r.status, sourceFile: [...new Set(r.occurrences.map((o) => o.sectionKey.split('#')[0]))], associatedTopics: r.topics, occurrences: r.occurrences.map((o) => ({ owner: o.ownerId, section: o.sectionTitle, role: o.role })) })),
}, true);

// Content map with section hashes (used to detect added/modified/removed sections)
const contentMapPath = path.join(PLANNING_DIR, 'CONTENT_MAP.json');
const previousMap = fs.existsSync(contentMapPath) ? JSON.parse(fs.readFileSync(contentMapPath, 'utf8')) : null;
const contentMap = {
  generatedAt: new Date().toISOString(),
  description: 'Mapping from every original source section/file to its website destination. Hashes allow change detection on re-ingest.',
  sections: [...sources.values()].filter((s) => !docByFile.has(s.file) && !isSupplementary(s.file)).flatMap((src) => src.sections.map((s) => ({ key: s.key, title: s.title, anchor: s.anchor, line: s.startLine, hash: s.hash, owner: ownerOf.get(s.key) || null, destination: ownerOf.get(s.key) ? `${ownerRoute(ownerOf.get(s.key))}#${s.anchor}` : null }))),
  items: items.map((i) => ({ id: i.id, type: i.type, route: i.route, sources: (i.sourceSections || []).map((s) => s.key) })),
  documents: docMeta.map((d) => ({ id: d.id, file: d.file, route: `/docs/${d.id}`, kind: d.kind })),
  flashcardDecks: decks.map((d) => ({ id: d.id, file: d.file, cards: d.cards.length, route: `/flashcards?deck=${d.id}` })),
};
const changes = { added: [], removed: [], modified: [] };
if (previousMap) {
  const prev = new Map(previousMap.sections.map((s) => [s.key, s]));
  const cur = new Map(contentMap.sections.map((s) => [s.key, s]));
  for (const [k, s] of cur) if (!prev.has(k)) changes.added.push(k); else if (prev.get(k).hash !== s.hash) changes.modified.push(k);
  for (const k of prev.keys()) if (!cur.has(k)) changes.removed.push(k);
}
writeJson(contentMapPath, contentMap, true);

writeJson(path.join(PLANNING_DIR, 'topic-dependencies.json'), {
  generatedAt: new Date().toISOString(),
  note: 'Generated from web/curriculum/curriculum.mjs. "prerequisites" are mandatory; "related" and "recommendedNext" are recommended.',
  topics: items.map((i, idx) => {
    const nextInChapter = items[idx + 1];
    return {
      id: i.id,
      title: i.title,
      type: i.type,
      module: i.moduleId,
      chapter: i.chapterId,
      difficulty: i.difficulty,
      prerequisites: i.prerequisites,
      recommendedPriorKnowledge: [...new Set(i.prerequisites.flatMap((p) => itemById.get(p)?.prerequisites || []))].filter((x) => !i.prerequisites.includes(x)),
      related: [...new Set([...(i.related || []), ...(i.concepts || []).slice(0, 6)])],
      recommendedNext: [...items.filter((x) => x.prerequisites.includes(i.id)).map((x) => x.id), ...(nextInChapter && !items.filter((x) => x.prerequisites.includes(i.id)).length ? [nextInChapter.id] : [])],
    };
  }),
}, true);

// Human-readable curriculum (generated so it never drifts from the definition)
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);
let md = `# Curriculum\n\n> Generated by \`web/scripts/build-content.mjs\` from \`web/curriculum/curriculum.mjs\` on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.\n\n`;
md += `**${stats.modules} modules · ${stats.chapters} chapters · ${stats.learningItems} learning items (${stats.lessons} lessons, ${stats.systemDesignProblems} system design problems, ${stats.oodProblems} OOD problems) · reading ${fmtMin(stats.totalReadingMinutes)} · study ${fmtMin(stats.totalStudyMinutes)}**\n\n`;
md += `Hierarchy: Learning path → Module → Chapter → Lesson (item) → Source sections → Supporting resources.\n\n`;
for (const m of moduleOut) {
  md += `## Module ${m.number} — ${m.title}\n\n${m.summary}\n\n*Why:* ${m.why}  \n*Difficulty:* ${m.difficulty} · *Reading:* ${fmtMin(m.readingMinutes)} · *Study:* ${fmtMin(m.studyMinutes)}${m.prerequisiteModules.length ? ` · *Builds on:* ${m.prerequisiteModules.join(', ')}` : ''}\n\n`;
  for (const c of m.chapters) {
    md += `### ${m.number}.${c.number} ${c.title}\n\n| # | Item | Type | Difficulty | Read | Prerequisites | Source sections |\n|---|---|---|---|---|---|---|\n`;
    c.items.forEach((id, k) => {
      const i = itemById.get(id);
      md += `| ${k + 1} | [${i.title}](${i.route}) \`${i.id}\`${i.supplementary ? ' *(supplementary)*' : ''} | ${i.type} | ${i.difficulty} | ${i.readingMinutes}m | ${i.prerequisites.join(', ') || '—'} | ${(i.sourceSections || []).map((s) => `${s.file.replace('solutions/', '')}#${s.anchor || ''}`).slice(0, 4).join('<br>')}${(i.sourceSections || []).length > 4 ? `<br>+${i.sourceSections.length - 4} more` : ''} |\n`;
    });
    md += '\n';
  }
}
md += `## Learning paths\n\n`;
for (const p of pathOut) md += `### ${p.title} (\`${p.id}\`)\n\n- Audience: ${p.audience}\n- Items: ${p.lessons.length} · Reading ${fmtMin(p.readingMinutes)} · Study ${fmtMin(p.studyMinutes)}\n- Difficulty: ${p.difficulty}\n- Modules: ${p.moduleIds.join(', ')}\n\n`;
writeText(path.join(PLANNING_DIR, 'curriculum.md'), md);

// Coverage facts consumed by validate-content.mjs and the /dev/coverage page
writeJson(path.join(GENERATED_DIR, 'coverage.json'), {
  errors,
  warnings,
  unmapped: unmapped.map((s) => ({ key: s.key, title: s.title, line: s.startLine })),
  brokenLinks: allBroken,
  changes: previousMap ? changes : null,
  sections: contentMap.sections,
  files: inventory.files.map((f) => ({ path: f.path, type: f.type, role: f.role, status: f.status, destination: f.destination || f.download || null, note: f.note || null, sectionCount: f.sections?.length || 0 })),
  assets: assets.list().map((a) => ({ key: a.key, resolution: a.resolution, publicUrl: a.publicUrl || null, remoteUrl: a.remoteUrl, uses: a.usages.length })),
  code: { blocks: allCode.filter((c) => !c.ownerId.startsWith('doc:') && !itemById.get(c.ownerId)?.origin).length, problemFiles: problemItems.reduce((a, p) => a + itemPayloads.get(p.id).codeFiles.length, 0), oodFiles: primerOod.reduce((a, p) => a + itemPayloads.get(p.id).files.length, 0), lldFiles: stats.lldCodeFiles },
  externalLinkOccurrences: allExternal.filter((l) => !l.document && !l.supplementary && !l.origin).length,
  resources: resources.filter((r) => !r.supplementaryOnly && !r.lldOnly).length,
  lld: { items: stats.lldItems, problems: stats.lldProblems, patterns: stats.lldPatterns, oopLessons: stats.lldOopLessons, codeFiles: stats.lldCodeFiles, classDiagrams: stats.lldClassDiagrams, sections: [...sources.values()].filter((x) => isLld(x.file) && !docByFile.has(x.file)).reduce((a, x) => a + x.sections.length, 0), linkOccurrences: allExternal.filter((l) => l.origin === LLD_ORIGIN).length, commit: LLD_COMMIT },
  asdr: { commit: ASDR_COMMIT, links: topicMap.counts.links, mappedLinks: topicMap.counts.mapped, externalOnlyLinks: topicMap.counts.external, groups: topicMap.counts.groups, codeFiles: asdrShownFiles.size, correctedFiles: Object.values(ASDR_CODE).flatMap((c) => c.files).filter((x) => x.fixed).length, primerLessonsWithDeeper: items.filter((i) => i.deeper?.length).length, topicLessons: items.filter((i) => i.refs?.[0]?.startsWith('supp:topics/')).length },
  supplementary: {
    lessons: items.filter((i) => i.supplementary && !i.origin).map((i) => ({ id: i.id, type: i.type, title: i.title, file: i.source.file, route: i.route, sections: i.sourceSections.length, readingMinutes: i.readingMinutes })),
    flashcards: decks.filter((d) => d.supplementary).reduce((a, d) => a + d.cards.length, 0),
    glossaryTerms: suppGlossary.length,
    estimationExercises: estimationBank.length,
    sections: [...sources.values()].filter((s) => isSupplementary(s.file)).reduce((a, s) => a + s.sections.length, 0),
    linkOccurrences: allExternal.filter((l) => l.supplementary).length,
    resourcesOnlyCitedBySupplementary: resources.filter((r) => r.supplementaryOnly).length,
  },
  decks: decks.map((d) => ({ id: d.id, cards: d.cards.length, mapped: d.cards.filter((c) => c.relatedId).length })),
  downloads: [...downloads.entries()].map(([k, v]) => ({ path: k, url: v })),
  stats,
});

// Prune outputs from previous runs that were not regenerated this time.
let pruned = 0;
for (const f of previousOutputs) {
  if (!written.has(path.resolve(f))) {
    fs.rmSync(f, { force: true });
    pruned++;
  }
}
if (pruned) log(`pruned ${pruned} stale generated file(s)`);

log(`items: ${items.length} (lessons ${lessonItems.length}, problems ${problemItems.length}, ood ${oodItems.length})`);
log(`sections mapped: ${ownerOf.size}, unmapped: ${unmapped.length}; images: ${assets.list().length}; resources: ${resources.length}; cards: ${stats.flashcards}; search docs: ${searchDocs.length}`);
warnings.push(...discoveryWarnings, ...lldWarnings);
if (warnings.length) warnings.forEach((w) => log('warning:', w));
if (errors.length) {
  errors.forEach((e) => console.error('[content] ERROR', e));
  console.error(`[content] ${errors.length} error(s). Fix the curriculum mapping and re-run.`);
  process.exitCode = 1;
}
log(`done in ${Date.now() - t0} ms`);
