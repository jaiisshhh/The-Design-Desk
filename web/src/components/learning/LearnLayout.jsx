import { useState } from 'react';
import { List, PanelLeftOpen, X, ChevronDown } from 'lucide-react';
import { usePreferences } from '../../context/PreferencesContext.jsx';
import { CurriculumSidebar } from './CurriculumSidebar.jsx';
import { TocList } from './TocRail.jsx';

/**
 * Three-column learning layout: curriculum sidebar | content | right rail.
 * Below 1240px the right rail collapses into an "On this page" disclosure; below
 * 900px the curriculum opens in a drawer.
 */
export function LearnLayout({ currentId, toc = [], activeHeading, rail, children }) {
  const { prefs, update } = usePreferences();
  const [drawer, setDrawer] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const collapsed = prefs.sidebarCollapsed;
  return (
    <div className={`learn-layout${collapsed ? ' sidebar-collapsed' : ''}${rail ? '' : ' no-toc'}`}>
      <aside className="learn-sidebar" aria-label="Curriculum navigation">
        {!collapsed && <CurriculumSidebar currentId={currentId} />}
      </aside>
      <div className="learn-main">
        <div className="learn-mobile-bar">
          <button className="btn btn-sm" onClick={() => setDrawer(true)}>
            <List /> Curriculum
          </button>
          {collapsed && (
            <button className="btn btn-sm desktop-sidebar-open" onClick={() => update({ sidebarCollapsed: false })}>
              <PanelLeftOpen /> Show curriculum
            </button>
          )}
          {/* Always rendered so the bar keeps its height while the lesson loads (no layout shift);
              invisible and disabled until the table of contents is known. */}
          <button
            className="btn btn-sm toc-toggle"
            aria-expanded={tocOpen}
            onClick={() => setTocOpen((o) => !o)}
            disabled={!toc.length}
            aria-hidden={!toc.length || undefined}
            tabIndex={toc.length ? undefined : -1}
            style={toc.length ? undefined : { visibility: 'hidden' }}
          >
            On this page <ChevronDown />
          </button>
        </div>
        {tocOpen && (
          <div className="toc-inline card">
            <TocList toc={toc} active={activeHeading} onSelect={() => setTocOpen(false)} />
          </div>
        )}
        {children}
      </div>
      {rail && (
        <aside className="learn-toc" aria-label="On this page">
          {rail}
        </aside>
      )}
      {drawer && (
        <>
          <div className="drawer-backdrop" onClick={() => setDrawer(false)} />
          <div className="drawer" role="dialog" aria-modal="true" aria-label="Curriculum">
            <div className="drawer-header">
              <strong>Curriculum</strong>
              <button className="btn btn-ghost btn-icon" onClick={() => setDrawer(false)} aria-label="Close curriculum" autoFocus>
                <X />
              </button>
            </div>
            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              <CurriculumSidebar currentId={currentId} onNavigate={() => setDrawer(false)} showCollapse={false} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
