import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import catalog from '../src/content/generated/catalog.json';
import coverage from '../src/content/generated/coverage.json';
import topicMap from '../src/content/generated/topic-map.json';
import { ASDR_COMMIT, ASDR_ROOT, CODE, TOPICS } from '../curriculum/asdr.mjs';

// Topic map and in-depth lessons built on the vendored awesome-system-design-resources (DECISIONS D-029).
const REPO = path.resolve(__dirname, '..', '..');
const byId = new Map(catalog.items.map((i) => [i.id, i]));
const payload = (id) => JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'src/content/generated/items', `${id}.json`), 'utf8'));
const topicLessons = catalog.items.filter((i) => i.source?.file?.startsWith('web/supplementary/topics/'));

describe('topic map (awesome-system-design-resources)', () => {
  it('records the vendored commit and keeps every README link', () => {
    expect(fs.readFileSync(path.join(REPO, 'sources/README.md'), 'utf8')).toContain(ASDR_COMMIT);
    const readme = fs.readFileSync(path.join(REPO, ASDR_ROOT, 'README.md'), 'utf8');
    const listLinks = readme.split(/\r?\n/).filter((l) => /^\s*-\s+\[/.test(l)).length;
    // Every list link plus the one linked "##" heading (the interview framework).
    expect(topicMap.counts.links).toBe(listLinks + 1);
    expect(topicMap.groups.map((g) => g.title)).toContain('Core Concepts');
  });
  it('maps every non-resource link to existing items', () => {
    for (const g of topicMap.groups.filter((x) => x.kind !== 'resources')) {
      for (const t of g.topics) {
        expect(TOPICS[t.title], t.title).toBeDefined();
        for (const id of t.items) expect(byId.has(id), `${t.title} -> ${id}`).toBe(true);
      }
    }
    // Every concept topic (not interview problems, articles or papers) is taught here.
    const concepts = topicMap.groups.filter((g) => g.kind === 'topics').flatMap((g) => g.topics);
    expect(concepts.every((t) => t.items.length > 0)).toBe(true);
  });
  it('adds 17 in-depth topic lessons, labelled supplementary, with checks and takeaways', () => {
    expect(topicLessons).toHaveLength(17);
    for (const l of topicLessons) {
      expect(l.supplementary).toBe(true);
      expect(l.takeaways.length).toBeGreaterThanOrEqual(4);
      expect(l.checks.length).toBeGreaterThanOrEqual(3);
      expect(l.readingMinutes).toBeGreaterThan(8);
    }
    expect(catalog.stats.topicLessons).toBe(17);
  });
  it('links concise primer lessons to their in-depth lessons ("Go deeper")', () => {
    expect(byId.get('dns').deeper).toContain('dns-in-depth');
    expect(byId.get('sharding').deeper).toContain('partitioning-in-depth');
    for (const i of catalog.items.filter((x) => x.deeper)) {
      expect(i.supplementary).toBeFalsy();
      for (const d of i.deeper) expect(byId.get(d)?.supplementary).toBe(true);
    }
  });
  it('shows every vendored Python implementation under its lesson, with corrected versions for the buggy ones', () => {
    const vendored = fs.readdirSync(path.join(REPO, ASDR_ROOT, 'implementations/python'), { recursive: true }).filter((f) => String(f).endsWith('.py'));
    let shown = 0;
    for (const [lessonId, spec] of Object.entries(CODE)) {
      const impl = payload(lessonId).implementations;
      expect(impl.files.map((f) => f.name)).toEqual(spec.files.map((f) => f.file));
      for (const f of impl.files) {
        expect(f.url).toContain(`/blob/${ASDR_COMMIT}/implementations/python/`);
        if (spec.files.find((s) => s.file === f.name).fixed) expect(f.fixed.changes.length).toBeGreaterThan(0);
      }
      shown += impl.files.length;
    }
    expect(shown).toBe(vendored.length);
    expect(coverage.asdr).toMatchObject({ codeFiles: vendored.length, correctedFiles: 3 });
  });
});
