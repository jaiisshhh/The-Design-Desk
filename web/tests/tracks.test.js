import { describe, it, expect } from 'vitest';
import catalog from '../src/content/generated/catalog.json';
import topicMap from '../src/content/generated/topic-map.json';
import { normalizeProgress } from '../src/services/progress/schema.js';

// System Design and Low-Level Design are separate tracks (DECISIONS D-030).
const byId = new Map(catalog.items.map((i) => [i.id, i]));
const sd = catalog.modules.filter((m) => m.track === 'system-design');
const lld = catalog.modules.filter((m) => m.track === 'lld');

describe('two separate tracks', () => {
  it('puts every module and item in exactly one track, System Design first', () => {
    expect(catalog.modules.every((m) => ['system-design', 'lld'].includes(m.track))).toBe(true);
    expect(catalog.items.every((i) => i.track === byId.get(i.id).track && catalog.modules.find((m) => m.id === i.moduleId).track === i.track)).toBe(true);
    const firstLld = catalog.modules.findIndex((m) => m.track === 'lld');
    expect(catalog.modules.slice(firstLld).every((m) => m.track === 'lld')).toBe(true);
    expect(sd.length).toBeGreaterThan(10);
    expect(lld).toHaveLength(3);
  });
  it('numbers modules within each track', () => {
    expect(sd.map((m) => m.number)).toEqual(sd.map((_, i) => i));
    expect(lld.map((m) => m.number)).toEqual([1, 2, 3]);
  });
  it('keeps each path inside one track', () => {
    for (const p of catalog.paths) {
      expect(['system-design', 'lld']).toContain(p.track);
      expect(p.lessons.every((id) => byId.get(id)?.track === p.track), p.id).toBe(true);
    }
    expect(catalog.paths.filter((p) => p.track === 'lld').map((p) => p.id)).toEqual(['low-level-design', 'lld-interview']);
  });
  it('keeps the topic map System Design only', () => {
    for (const t of topicMap.groups.flatMap((g) => g.topics)) for (const id of t.items || []) expect(byId.get(id).track, `${t.title} -> ${id}`).toBe('system-design');
  });
  it('keeps prerequisites within a track', () => {
    for (const i of catalog.items) for (const p of i.prerequisites) expect(byId.get(p).track, `${i.id} -> ${p}`).toBe(i.track);
  });
  it('remembers an active path per track, moving an old LLD choice to the LLD slot', () => {
    const fresh = normalizeProgress({});
    expect(fresh.activePath).toBe('complete');
    expect(fresh.activeLldPath).toBe('low-level-design');
    const old = normalizeProgress({ activePath: 'low-level-design' });
    expect(old.activePath).toBe('complete');
    expect(old.activeLldPath).toBe('low-level-design');
    const oldInterview = normalizeProgress({ activePath: 'lld-interview' });
    expect(oldInterview.activeLldPath).toBe('lld-interview');
  });
});
