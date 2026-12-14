import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import catalog from '../src/content/generated/catalog.json';
import coverage from '../src/content/generated/coverage.json';
import revision from '../src/content/generated/revision.json';
import { LLD_COMMIT, LLD_ROOT } from '../curriculum/lld.mjs';

// Low-Level Design track built from the vendored copy of awesome-low-level-design (DECISIONS D-027).
const REPO = path.resolve(__dirname, '..', '..');
const payload = (id) => JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'src/content/generated/items', `${id}.json`), 'utf8'));
const lld = catalog.items.filter((i) => i.origin === 'awesome-lld');
const problems = lld.filter((i) => i.lld?.kind === 'problem');
const patterns = lld.filter((i) => i.lld?.kind === 'pattern');
const oop = lld.filter((i) => i.lld?.kind === 'oop');

describe('low-level design source', () => {
  it('adds 33 problems, 22 patterns, 9 OOP lessons and the patterns index', () => {
    expect(problems).toHaveLength(33);
    expect(patterns).toHaveLength(22);
    expect(oop).toHaveLength(9);
    expect(lld).toHaveLength(65);
    expect(lld.every((i) => i.license === 'GPL-3.0' && i.moduleId === 'object-oriented-design')).toBe(true);
    expect(catalog.stats).toMatchObject({ lldProblems: 33, lldPatterns: 22, lldOopLessons: 9 });
  });
  it('records the vendored commit in sources/README.md and links source notes to it', () => {
    expect(fs.readFileSync(path.join(REPO, 'sources/README.md'), 'utf8')).toContain(LLD_COMMIT);
    for (const i of problems) {
      expect(i.source.url).toContain(`/blob/${LLD_COMMIT}/problems/`);
      expect(i.codeSource.url).toContain(`/tree/${LLD_COMMIT}/solutions/python/`);
    }
    const src = catalog.sources.find((s) => s.id === 'awesome-lld');
    expect(src).toMatchObject({ license: 'GPL-3.0', commit: LLD_COMMIT });
    expect(fs.existsSync(path.join(REPO, LLD_ROOT, 'LICENSE'))).toBe(true);
  });
  it('gives every problem its requirements, Python files and class diagram', () => {
    for (const i of problems) {
      const p = payload(i.id);
      expect(p.constraints.length, i.id).toBeGreaterThan(0);
      expect(p.files.length, i.id).toBeGreaterThan(0);
      expect(p.files.every((f) => !f.name.endsWith('__init__.py'))).toBe(true);
      expect(i.solutionAvailable).toBe(true);
      const imgs = JSON.stringify(p.other).match(/class-diagrams\/[\w-]+\.png/g) || [];
      expect(imgs.length, i.id).toBeGreaterThan(0);
    }
  });
  it('marks the one diagram missing upstream instead of failing or substituting', () => {
    const missing = coverage.assets.filter((a) => a.resolution === 'missing-upstream').map((a) => a.key);
    expect(missing).toEqual([`${LLD_ROOT}/class-diagrams/trafficsignalsystem-class-diagram.png`]);
    expect(coverage.assets.some((a) => a.resolution === 'missing')).toBe(false);
    expect(JSON.stringify(payload('lld-traffic-signal').other)).toContain('"dataMissing":"upstream"');
  });
  it('pairs each pattern note (supplementary) with the upstream code and flags known issues', () => {
    for (const i of patterns) {
      expect(i.supplementary).toBe(true);
      expect(i.source.file).toMatch(/^web\/supplementary\/lld-patterns\/[a-z]+\.md$/);
      expect(i.route).toMatch(/^\/ood\/pattern-/);
    }
    const visitor = patterns.find((i) => i.id === 'lld-pattern-visitor');
    expect(visitor.implementation).toBe('none');
    expect(visitor.lld.knownIssues).toBe('missing');
    expect(payload('lld-pattern-visitor').files).toEqual([]);
    expect(patterns.find((i) => i.id === 'lld-pattern-flyweight').emptyFiles.length).toBeGreaterThan(0);
  });
  it('adds a corrected version (supplementary) for every pattern example with known issues', () => {
    const flagged = patterns.filter((i) => i.lld.knownIssues);
    expect(flagged).toHaveLength(13);
    for (const i of flagged) {
      expect(i.fixedVersion, i.id).toBe(true);
      const { fixed } = payload(i.id);
      expect(fixed.path).toMatch(/^web\/supplementary\/lld-patterns\/[a-z]+\.py$/);
      expect(fixed.changes.length, i.id).toBeGreaterThan(0);
      expect(fixed.download).toMatch(/^\/downloads\/supplementary\/lld-patterns\//);
      // The upstream files stay as published; the corrected file is separate.
      expect(payload(i.id).files.every((f) => !f.path.startsWith('web/'))).toBe(true);
    }
    expect(patterns.filter((i) => !i.lld.knownIssues).every((i) => !i.fixedVersion)).toBe(true);
  });
  it('maps every LLD section and classifies every vendored file', () => {
    expect(coverage.lld.sections).toBeGreaterThan(0);
    const lldSections = coverage.sections.filter((s) => s.key.startsWith('sources/'));
    expect(lldSections.length).toBe(coverage.lld.sections);
    expect(lldSections.every((s) => s.owner)).toBe(true);
    const files = coverage.files.filter((f) => f.path.startsWith('sources/'));
    expect(files.length).toBeGreaterThan(600);
    expect(files.every((f) => f.status && f.status !== 'UNMAPPED')).toBe(true);
    expect(coverage.brokenLinks).toEqual([]);
  });
  it('keeps primer metrics and the primer diagram library free of LLD content', () => {
    expect(catalog.stats.primerLessons).toBe(65);
    expect(catalog.stats.oodProblems).toBe(15);
    expect(revision.diagrams.every((d) => !(d.repoPath || '').startsWith('sources/'))).toBe(true);
    expect(revision.tables.every((t) => !t.ownerId.startsWith('lld-'))).toBe(true);
    expect(revision.glossary.every((g) => !(g.ownerId || '').startsWith('lld-'))).toBe(true);
    expect(catalog.downloads.every((d) => !d.path.startsWith('sources/'))).toBe(true);
  });
  it('adds a Low-Level Design path in curriculum order and the problems to the interview paths', () => {
    const p = catalog.paths.find((x) => x.id === 'low-level-design');
    const mod = catalog.modules.find((m) => m.id === 'object-oriented-design');
    expect(p.lessons).toEqual(mod.itemIds);
    for (const id of ['interview', 'problem-practice']) {
      const lessons = catalog.paths.find((x) => x.id === id).lessons;
      expect(problems.every((i) => lessons.includes(i.id))).toBe(true);
    }
    const order = new Map(catalog.items.map((i, idx) => [i.id, idx]));
    for (const i of lld) for (const pre of i.prerequisites) expect(order.get(pre), `${i.id} -> ${pre}`).toBeLessThan(order.get(i.id));
  });
});
