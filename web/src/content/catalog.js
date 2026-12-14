// Catalog access + lazy content loaders. catalog.json is small metadata and is
// bundled eagerly; everything else is split into per-item chunks.
import catalog from './generated/catalog.json';
import { reloadForStaleChunk } from '../services/chunkRecovery.js';

export { catalog };
export const items = catalog.items;
export const modules = catalog.modules;
export const paths = catalog.paths;
export const stats = catalog.stats;

const itemMap = new Map(items.map((i) => [i.id, i]));
const moduleMap = new Map(modules.map((m) => [m.id, m]));
const moduleBySlug = new Map(modules.map((m) => [m.slug, m]));
const itemByRoute = new Map(items.map((i) => [i.route, i]));

export const getItem = (id) => itemMap.get(catalog.aliases?.[id] || id) || null;
export const getModule = (id) => moduleMap.get(id) || null;
export const getModuleBySlug = (slug) => moduleBySlug.get(slug) || null;
export const getItemByRoute = (route) => itemByRoute.get(route) || null;
export const getPath = (id) => paths.find((p) => p.id === id) || paths[0];
export const itemsOfModule = (moduleId) => getModule(moduleId)?.itemIds.map(getItem) || [];
export const lessonItems = items.filter((i) => i.type === 'lesson');
export const problemItems = items.filter((i) => i.type === 'problem');
export const oodItems = items.filter((i) => i.type === 'ood');

/** Previous/next within the active path (falls back to curriculum order). */
export function neighbours(id, pathId) {
  const p = getPath(pathId);
  let list = p.lessons.includes(id) ? p.lessons : items.map((i) => i.id);
  const idx = list.indexOf(id);
  return { prev: idx > 0 ? getItem(list[idx - 1]) : null, next: idx >= 0 && idx < list.length - 1 ? getItem(list[idx + 1]) : null, index: idx, total: list.length, inPath: p.lessons.includes(id) };
}

export function dependents(id) {
  return items.filter((i) => i.prerequisites.includes(id));
}

// ---- lazy loaders -------------------------------------------------------------
const itemLoaders = import.meta.glob('./generated/items/*.json', { import: 'default' });
const docLoaders = import.meta.glob('./generated/docs/*.json', { import: 'default' });
const cache = new Map();
function memo(key, fn) {
  if (!cache.has(key))
    cache.set(
      key,
      fn().catch((e) => {
        cache.delete(key);
        // Content chunks are content-hashed too: after a deploy, an old tab reloads to get the new names.
        reloadForStaleChunk(e);
        throw e;
      }),
    );
  return cache.get(key);
}

export const loadItem = (id) => memo(`item:${id}`, () => {
  const loader = itemLoaders[`./generated/items/${id}.json`];
  return loader ? loader() : Promise.reject(new Error(`No content for ${id}`));
});
export const loadDoc = (id) => memo(`doc:${id}`, () => {
  const loader = docLoaders[`./generated/docs/${id}.json`];
  return loader ? loader() : Promise.reject(new Error(`No document ${id}`));
});
export const loadFlashcards = () => memo('flashcards', () => import('./generated/flashcards.json').then((m) => m.default));
/** Card ids and lesson links only (a few KB), for counts and weak areas. */
export const loadFlashcardIndex = () => memo('flashcard-index', () => import('./generated/flashcard-index.json').then((m) => m.default));
export const loadResources = () => memo('resources', () => import('./generated/resources.json').then((m) => m.default));
export const loadRevision = () => memo('revision', () => import('./generated/revision.json').then((m) => m.default));
export const loadSearchDocs = () => memo('search', () => import('./generated/search-docs.json').then((m) => m.default));
export const loadPages = () => memo('pages', () => import('./generated/pages.json').then((m) => m.default));
export const loadToolkitData = () => memo('toolkit', () => import('./generated/toolkit-data.json').then((m) => m.default));
export const loadEstimation = () => memo('estimation', () => import('./generated/estimation.json').then((m) => m.default));
/** Several loads combined under one cached key (one stable promise per page). */
export const loadAll = (key, loaders) => memo(`all:${key}`, () => Promise.all(loaders.map((load) => load())));
export const loadCoverage = () => memo('coverage', () => import('./generated/coverage.json').then((m) => m.default));

export const GITHUB_URL = 'https://github.com/donnemartin/system-design-primer';
