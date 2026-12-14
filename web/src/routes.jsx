// Page routes. Each page is code-split and loaded through the router's `lazy`, so the router
// fetches a page's code *before* committing the navigation: the URL and the page change
// together, and useNavigation() reports the pending state (shown as a progress bar).
import { matchRoutes } from 'react-router';
import NotFound from './pages/NotFound.jsx';
import { reloadForStaleChunk } from './services/chunkRecovery.js';

/** Import with one retry (flaky networks), then recover from deploys that removed old chunks. */
function load(importer) {
  return importer()
    .catch(() => new Promise((resolve) => setTimeout(resolve, 400)).then(importer))
    .catch((error) => {
      reloadForStaleChunk(error);
      throw error;
    });
}

const page = (importer, props) => {
  const lazy = async () => {
    const m = await load(importer);
    return props ? { element: <m.default {...props} /> } : { Component: m.default };
  };
  lazy.importer = importer; // used for prefetching
  return lazy;
};

const Home = () => import('./pages/Home.jsx');
const Problem = () => import('./pages/Problem.jsx');
const Toolkit = () => import('./pages/Toolkit.jsx');
const Mock = () => import('./pages/Mock.jsx');

/** Load the Toolkit page and the selected tool's code before the page renders (no spinner). */
async function preloadTool({ params }) {
  const m = await load(Toolkit);
  await m.TOOLS.find((t) => t.id === params.toolId)?.Component?.preload?.();
  return null;
}

const showCoverage = import.meta.env.DEV || import.meta.env.VITE_ENABLE_COVERAGE_PAGE === 'true';

export const pageRoutes = [
  { index: true, lazy: page(Home) },
  { path: 'roadmap', lazy: page(() => import('./pages/Roadmap.jsx')) },
  { path: 'roadmap/lld', lazy: page(() => import('./pages/Roadmap.jsx'), { track: 'lld' }) },
  { path: 'paths', lazy: page(() => import('./pages/Paths.jsx')) },
  { path: 'paths/:pathId', lazy: page(() => import('./pages/PathDetail.jsx')) },
  { path: 'learn', lazy: page(() => import('./pages/Learn.jsx')) },
  { path: 'learn/:moduleSlug', lazy: page(() => import('./pages/ModulePage.jsx')) },
  { path: 'learn/:moduleSlug/:lessonSlug', lazy: page(() => import('./pages/Lesson.jsx')) },
  { path: 'topics', lazy: page(() => import('./pages/Topics.jsx')) },
  { path: 'interview', lazy: page(() => import('./pages/Interview.jsx')) },
  { path: 'interview/:slug', lazy: page(Problem) },
  { path: 'interview/:slug/practice', lazy: page(Problem, { practice: true }) },
  { path: 'ood', lazy: page(() => import('./pages/Ood.jsx')) },
  { path: 'ood/:slug', lazy: page(() => import('./pages/OodProblem.jsx')) },
  { path: 'resources', lazy: page(() => import('./pages/Resources.jsx')) },
  { path: 'revision', lazy: page(() => import('./pages/Revision.jsx')) },
  { path: 'flashcards', lazy: page(() => import('./pages/Flashcards.jsx')) },
  { path: 'bookmarks', lazy: page(() => import('./pages/Bookmarks.jsx')) },
  { path: 'dashboard', lazy: page(() => import('./pages/Dashboard.jsx')) },
  { path: 'toolkit', lazy: page(Toolkit) },
  { path: 'toolkit/:toolId', lazy: page(Toolkit), loader: preloadTool, preload: preloadTool },
  { path: 'planner', lazy: page(() => import('./pages/Planner.jsx')) },
  { path: 'practice', lazy: page(() => import('./pages/Practice.jsx')) },
  { path: 'practice/estimation', lazy: page(() => import('./pages/Estimation.jsx')) },
  { path: 'review', lazy: page(() => import('./pages/Review.jsx')) },
  { path: 'mock', lazy: page(Mock) },
  { path: 'mock/:mockId', lazy: page(Mock) },
  { path: 'notebook', lazy: page(() => import('./pages/Notebook.jsx')) },
  { path: 'cheatsheet', lazy: page(() => import('./pages/CheatSheet.jsx')) },
  { path: 'print/module/:moduleSlug', lazy: page(() => import('./pages/PrintModule.jsx')) },
  { path: 'settings', lazy: page(() => import('./pages/Settings.jsx')) },
  { path: 'account', lazy: page(() => import('./pages/Account.jsx')) },
  { path: 'about', lazy: page(() => import('./pages/About.jsx')) },
  { path: 'docs/:docId', lazy: page(() => import('./pages/Doc.jsx')) },
  ...(showCoverage ? [{ path: 'dev/coverage', lazy: page(() => import('./pages/Coverage.jsx')) }] : []),
  { path: '*', Component: NotFound },
];

/** Start loading the code for a URL (no-op if already loaded). */
export function prefetchRouteCode(pathname) {
  const matches = matchRoutes([{ path: '/', children: pageRoutes }], pathname) || [];
  for (const m of matches) {
    m.route.lazy?.importer?.().catch(() => {});
    m.route.preload?.({ params: m.params })?.catch?.(() => {});
  }
}

/** Load every page's code in idle time (small parallel batches), so later navigations never wait. */
export function prefetchAllRouteCode() {
  const importers = [...new Set(pageRoutes.map((r) => r.lazy?.importer).filter(Boolean))];
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
  const batch = () => {
    const group = importers.splice(0, 6);
    if (!group.length) return;
    Promise.allSettled(group.map((imp) => imp())).then(() => idle(batch, { timeout: 1000 }));
  };
  idle(batch, { timeout: 1000 });
}
