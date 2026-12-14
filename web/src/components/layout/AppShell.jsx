import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigation } from 'react-router';
import {
  Network, Map as MapIcon, BookOpen, MessageSquare, Boxes, Repeat, Library, Wrench, LayoutDashboard, Bookmark, Search, Sun, Moon, Monitor,
  Menu, X, ChevronDown, Settings, Info, CalendarDays, Route as RouteIcon, Layers, Brain, Swords, NotebookText, Pin, PencilRuler, Compass,
} from 'lucide-react';
import { usePreferences } from '../../context/PreferencesContext.jsx';
import { useUi } from '../../context/UiContext.jsx';
import { Toasts, Loading } from '../common/ui.jsx';
import { storageRecoveredKey } from '../../context/ProgressContext.jsx';
import { SyncIndicator } from '../sync/SyncIndicator.jsx';
import { lazyComponent } from '../common/lazyComponent.jsx';
import { prefetchRouteCode, prefetchAllRouteCode } from '../../routes.jsx';
import { getItemByRoute, getModuleBySlug, loadItem, loadDoc } from '../../content/catalog.js';

// Preloadable (no Suspense): opening search never waits on React's minimum spinner time.
const SearchDialog = lazyComponent(
  () =>
    import('../search/SearchDialog.jsx').then((m) => {
      m.warmSearch(); // start indexing as soon as the search code arrives (hover, focus or open)
      return m;
    }),
  { fallback: null },
);

/**
 * Which top-level item is current. LLD module and lesson pages live under /learn/ but belong to
 * the LLD track, so they light up "LLD", never "System Design" (the tracks are separate, D-030).
 */
export function navActive(to, pathname) {
  const under = (p) => pathname === p || pathname.startsWith(`${p}/`);
  const learnModule = /^\/learn\/([^/]+)/.exec(pathname)?.[1];
  const lldPage = under('/ood') || (learnModule && getModuleBySlug(learnModule)?.track === 'lld');
  if (to === '/learn') return under('/learn') && !lldPage;
  if (to === '/ood') return Boolean(lldPage);
  return under(to);
}

export const NAV = [
  { to: '/learn', label: 'System Design', icon: BookOpen, title: 'System Design track: modules, lessons and worked problems' },
  { to: '/roadmap', label: 'Roadmap', icon: MapIcon, title: 'Roadmaps: System Design and Low-Level Design (separate)' },
  { to: '/topics', label: 'Topics', icon: Compass, title: 'Topic map: every system design topic, linked to its lessons' },
  { to: '/interview', label: 'Interview', icon: MessageSquare },
  { to: '/ood', label: 'LLD', icon: Boxes, title: 'Low-Level Design track (object-oriented design): foundations, patterns, problems' },
  { to: '/practice', label: 'Practice', icon: Swords, title: 'Daily review, mock interviews, estimation and drawing board' },
  { to: '/revision', label: 'Revision', icon: Repeat, secondary: true },
  { to: '/resources', label: 'Resources', icon: Library, secondary: true },
  { to: '/toolkit', label: 'Toolkit', icon: Wrench, secondary: true },
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
];
export const MORE = [
  { to: '/paths', label: 'Learning paths', icon: RouteIcon },
  { to: '/planner', label: 'Study planner', icon: CalendarDays },
  { to: '/flashcards', label: 'Flashcards', icon: Brain },
  { to: '/bookmarks', label: 'Bookmarks', icon: Bookmark },
  { to: '/notebook', label: 'My notebook', icon: NotebookText },
  { to: '/cheatsheet', label: 'My cheat sheet', icon: Pin },
  { to: '/toolkit/board', label: 'Drawing board', icon: PencilRuler },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/about', label: 'About & license', icon: Info },
];

function ThemeToggle() {
  const { prefs, update } = usePreferences();
  const order = ['light', 'dark', 'system'];
  const Icon = prefs.theme === 'light' ? Sun : prefs.theme === 'dark' ? Moon : Monitor;
  const next = order[(order.indexOf(prefs.theme) + 1) % order.length];
  return (
    <button className="btn btn-ghost btn-icon" onClick={() => update({ theme: next })} aria-label={`Theme: ${prefs.theme}. Switch to ${next}.`} title={`Theme: ${prefs.theme} (click for ${next})`}>
      <Icon />
    </button>
  );
}

function MoreMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="nav-more" ref={ref}>
      <button className="btn btn-ghost btn-sm" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
        More <ChevronDown />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-label">Study</div>
          {NAV.filter((n) => n.secondary).map((n) => (
            <NavLink key={n.to} to={n.to} role="menuitem" className="more-secondary">
              <n.icon /> {n.label}
            </NavLink>
          ))}
          {MORE.slice(0, 7).map((n) => (
            <NavLink key={n.to} to={n.to} role="menuitem">
              <n.icon /> {n.label}
            </NavLink>
          ))}
          <div className="menu-sep" />
          {MORE.slice(7).map((n) => (
            <NavLink key={n.to} to={n.to} role="menuitem">
              <n.icon /> {n.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

function MobileDrawer({ open, onClose }) {
  const loc = useLocation();
  useEffect(() => onClose(), [loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <nav className="drawer" aria-label="Main navigation">
        <div className="drawer-header">
          <Brand />
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close menu" autoFocus>
            <X />
          </button>
        </div>
        <div className="drawer-body menu" style={{ position: 'static', boxShadow: 'none', border: 0, animation: 'none' }}>
          <NavLink to="/" end>
            <Layers /> Home
          </NavLink>
          {NAV.map((n) => {
            const active = navActive(n.to, loc.pathname);
            return (
              <Link key={n.to} to={n.to} className={active ? 'active' : undefined} aria-current={active ? 'page' : undefined}>
                <n.icon /> {n.label}
              </Link>
            );
          })}
          <div className="menu-sep" />
          {MORE.map((n) => (
            <NavLink key={n.to} to={n.to}>
              <n.icon /> {n.label}
            </NavLink>
          ))}
        </div>
      </nav>
    </>
  );
}

function Brand() {
  return (
    <Link to="/" className="brand" aria-label="The Design Desk home">
      <span className="brand-mark" aria-hidden="true">
        <Network />
      </span>
      <span>The Design Desk</span>
    </Link>
  );
}

/** Prefetch a page's code and content when the user shows intent (hover, focus, touch). */
function prefetchUrl(href) {
  let url;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return;
  }
  if (url.origin !== window.location.origin) return;
  const path = url.pathname.replace(/\/practice$/, '');
  prefetchRouteCode(url.pathname);
  const item = getItemByRoute(path);
  if (item) loadItem(item.id).catch(() => {});
  const doc = /^\/docs\/([^/]+)$/.exec(url.pathname);
  if (doc) loadDoc(doc[1]).catch(() => {});
}

function usePrefetchOnIntent() {
  useEffect(() => {
    let timer = null;
    const linkOf = (e) => e.target?.closest?.('a[href^="/"]');
    const onOver = (e) => {
      const a = linkOf(e);
      if (!a) return;
      clearTimeout(timer);
      timer = setTimeout(() => prefetchUrl(a.getAttribute('href')), 65); // ignore links the pointer only passes over
    };
    const onOut = () => clearTimeout(timer);
    const onNow = (e) => {
      const a = linkOf(e);
      if (a) prefetchUrl(a.getAttribute('href'));
    };
    document.addEventListener('pointerover', onOver, { passive: true });
    document.addEventListener('pointerout', onOut, { passive: true });
    document.addEventListener('touchstart', onNow, { passive: true });
    document.addEventListener('focusin', onNow);
    // After the first page has settled, fetch the remaining page code in idle time.
    const idleStart = setTimeout(prefetchAllRouteCode, 2500);
    return () => {
      clearTimeout(timer);
      clearTimeout(idleStart);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('touchstart', onNow);
      document.removeEventListener('focusin', onNow);
    };
  }, []);
}

/** Thin bar at the top while the next page's code or data is loading. */
function NavigationProgress() {
  const navigation = useNavigation();
  const busy = navigation.state !== 'idle';
  return <div className={`nav-progress${busy ? ' active' : ''}`} aria-hidden="true" />;
}

/** First-load placeholder: the header frame and a loading line, without any page code. */
export function ShellFallback() {
  return (
    <>
      <header className="topnav">
        <span className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Network />
          </span>
          <span>The Design Desk</span>
        </span>
      </header>
      <main id="main" tabIndex={-1}>
        <Loading />
      </main>
    </>
  );
}

export function AppShell() {
  const { openSearch, searchOpen, setSearchOpen, toast } = useUi();
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  const navigation = useNavigation();
  usePrefetchOnIntent();
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  useEffect(() => {
    const key = storageRecoveredKey();
    if (key) toast(`Saved progress was unreadable and has been backed up as "${key}". Starting fresh.`, { duration: 9000 });
  }, [toast]);

  return (
    <>
      {/* New pages start at the top (or at #anchor); Back/Forward return to where you were. */}
      <ScrollRestoration />
      <NavigationProgress />
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topnav">
        <button className="btn btn-ghost btn-icon mobile-only" onClick={() => setDrawer(true)} aria-label="Open menu">
          <Menu />
        </button>
        <Brand />
        <nav className="nav-links" aria-label="Main">
          {NAV.map((n) => {
            const active = navActive(n.to, loc.pathname);
            return (
              <Link key={n.to} to={n.to} className={`nav-link${active ? ' active' : ''}${n.secondary ? ' secondary' : ''}`} title={n.title} aria-current={active ? 'page' : undefined}>
                {n.label}
              </Link>
            );
          })}
        </nav>
        <span className="nav-spacer" />
        <button className="search-trigger" onClick={() => openSearch()} onPointerEnter={() => SearchDialog.preload().catch(() => {})} onFocus={() => SearchDialog.preload().catch(() => {})} aria-label={`Search topics… ${isMac ? '⌘' : 'Ctrl'} K`}>
          <Search aria-hidden="true" />
          <span className="label">Search topics…</span>{' '}
          <span className="kbd">{isMac ? '⌘' : 'Ctrl'} K</span>
        </button>
        <div className="nav-actions">
          <SyncIndicator />
          <NavLink to="/bookmarks" className="btn btn-ghost btn-icon" aria-label="Bookmarks" title="Bookmarks">
            <Bookmark />
          </NavLink>
          <ThemeToggle />
          <span className="desktop-only">
            <MoreMenu />
          </span>
        </div>
      </header>
      <MobileDrawer open={drawer} onClose={() => setDrawer(false)} />
      {/* The single "main" landmark for every page; tabIndex lets the skip link move focus here. */}
      <main id="main" tabIndex={-1} aria-busy={navigation.state !== 'idle' || undefined}>
        <Suspense fallback={<Loading />}>
          <Outlet />
        </Suspense>
      </main>
      <footer className="site-footer">
        <div className="site-footer-inner">
          <span>
            Content from{' '}
            <a href="https://github.com/donnemartin/system-design-primer" target="_blank" rel="noopener noreferrer">
              The System Design Primer
            </a>{' '}
            by Donne Martin and contributors (CC BY 4.0),{' '}
            <a href="https://github.com/ashishps1/awesome-low-level-design" target="_blank" rel="noopener noreferrer">
              awesome-low-level-design
            </a>{' '}
            by Ashish Pratap Singh and contributors (GPL-3.0) and{' '}
            <a href="https://github.com/ashishps1/awesome-system-design-resources" target="_blank" rel="noopener noreferrer">
              awesome-system-design-resources
            </a>{' '}
            by Ashish Pratap Singh (GPL-3.0) · Reorganized for learning; not affiliated with or endorsed by any of the authors.
          </span>
          <span>
            <Link to="/about">About</Link> · <Link to="/settings">Settings</Link>
          </span>
        </div>
      </footer>
      {searchOpen && <SearchDialog onClose={() => setSearchOpen(false)} />}
      <Toasts />
    </>
  );
}
