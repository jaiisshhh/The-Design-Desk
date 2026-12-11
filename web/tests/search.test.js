import { describe, it, expect } from 'vitest';
import docs from '../src/content/generated/search-docs.json';
import catalog from '../src/content/generated/catalog.json';
import { createIndex, runSearch, catalogContext } from '../src/services/search.js';

const ms = createIndex(docs, catalogContext(catalog));
const top = (q, n = 5) => runSearch(ms, q).slice(0, n).map((r) => r.itemId);

describe('search relevance', () => {
  it('surfaces replication lessons for "database replication"', () => {
    const ids = top('database replication');
    expect(ids.some((id) => ['master-slave-replication', 'master-master-replication', 'replication-tradeoffs'].includes(id))).toBe(true);
    expect(ids[0]).not.toBe('cache-locations');
  });
  it('finds cache-aside', () => expect(top('cache-aside', 3)).toContain('cache-aside'));
  it('finds the CAP lesson by abbreviation', () => expect(top('CAP', 5)).toContain('cap-theorem'));
  it('maps "url shortener" to the Pastebin problem', () => expect(top('url shortener', 5)).toContain('sd-pastebin'));
  it('expands "lb" to load balancer', () => expect(top('lb', 5)).toContain('load-balancer'));
  it('tolerates a typo', () => expect(top('shardng', 5)).toContain('sharding'));
  it('indexes OOD problems and flashcards', () => {
    expect(top('parking lot', 5)).toContain('ood-parking-lot');
    expect(runSearch(ms, 'consistency patterns').some((r) => r.kind === 'flashcard')).toBe(true);
  });
});
