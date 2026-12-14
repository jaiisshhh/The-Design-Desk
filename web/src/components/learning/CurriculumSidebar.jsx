import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ChevronRight, PanelLeftClose, Search, Sparkles } from 'lucide-react';
import { getItem, trackOf, modulesOf, pathsOf, activePathFor } from '../../content/catalog.js';
import { useProgress } from '../../context/ProgressContext.jsx';
import { usePreferences } from '../../context/PreferencesContext.jsx';
import { StatusIcon } from '../common/ui.jsx';
import { scopeProgress, statusOf } from '../../services/stats.js';

/** Curriculum navigation: path selector, filter, expandable modules with per-item status. */
export function CurriculumSidebar({ currentId, onNavigate, showCollapse = true, track: trackProp }) {
  const { progress, repo } = useProgress();
  const { prefs, update, toggleModule } = usePreferences();
  const [filter, setFilter] = useState('');
  const activeRef = useRef(null);
  const current = currentId ? getItem(currentId) : null;
  // Only the current track's modules and paths: System Design and LLD never mix (D-030).
  const track = trackProp || (current ? trackOf(current) : 'system-design');
  const path = activePathFor(progress, track);
  const inPath = useMemo(() => new Set(path.lessons), [path]);

  // Always expand the module that contains the current lesson.
  useEffect(() => {
    if (current && !prefs.expandedModules.includes(current.moduleId)) toggleModule(current.moduleId, true);
  }, [current?.moduleId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'center' });
  }, [currentId]);

  const q = filter.trim().toLowerCase();
  const visibleModules = modulesOf(track)
    .map((m) => ({ ...m, items: m.itemIds.map(getItem).filter((it) => inPath.has(it.id) && (!q || it.title.toLowerCase().includes(q))) }))
    .filter((m) => m.items.length);

  return (
    <div className="sidebar">
      <div className="sidebar-top">
        <div className="sidebar-row">
          <label className="sr-only" htmlFor="path-select">
            Learning path
          </label>
          <select id="path-select" className="select select-sm" value={path.id} onChange={(e) => repo.setActivePath(e.target.value, track)}>
            {pathsOf(track).map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.lessons.length})
              </option>
            ))}
          </select>
          {showCollapse && (
            <button className="btn btn-ghost btn-icon btn-sm" onClick={() => update({ sidebarCollapsed: true })} aria-label="Collapse sidebar" title="Collapse sidebar">
              <PanelLeftClose />
            </button>
          )}
        </div>
        <div className="search-input">
          <Search aria-hidden="true" />
          <input className="input input-sm" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter lessons…" aria-label="Filter lessons" />
        </div>
      </div>
      <nav className="sidebar-scroll" aria-label="Curriculum">
        {visibleModules.map((m) => {
          const open = q ? true : prefs.expandedModules.includes(m.id);
          const pr = scopeProgress(progress, m.items.map((i) => i.id), getItem);
          return (
            <div key={m.id} className="side-module">
              <button className="side-module-head" aria-expanded={open} onClick={() => toggleModule(m.id)}>
                <ChevronRight className={`chev${open ? ' open' : ''}`} aria-hidden="true" />
                <span className="side-module-num">{m.number}</span>
                <span className="side-module-title">
                  {m.title}
                  {m.supplementary && <Sparkles className="supp-mark" aria-label="Supplementary module" />}
                </span>
                <span className="side-module-count tabular" title={`${pr.completed} of ${pr.total} completed`}>
                  {pr.completed}/{pr.total}
                </span>
              </button>
              <div className="side-module-bar" aria-hidden="true">
                <span style={{ width: `${pr.pct}%` }} />
              </div>
              {open && (
                <ul className="side-items">
                  {m.chapters.map((c) => {
                    const its = c.items.map(getItem).filter((it) => m.items.includes(it));
                    if (!its.length) return null;
                    return (
                      <li key={c.id}>
                        {m.chapters.length > 1 && <div className="side-chapter">{c.title}</div>}
                        <ul>
                          {its.map((it) => (
                            <li key={it.id}>
                              <Link
                                to={it.route}
                                ref={it.id === currentId ? activeRef : undefined}
                                className={`side-item${it.id === currentId ? ' current' : ''}`}
                                aria-current={it.id === currentId ? 'page' : undefined}
                                onClick={onNavigate}
                              >
                                <StatusIcon status={statusOf(progress, it.id)} size={15} />
                                <span className="side-item-title">
                                  {it.title}
                                  {it.supplementary && <Sparkles className="supp-mark" aria-label="Supplementary lesson" />}
                                </span>
                                <span className="side-item-min">{it.type === 'lesson' ? `${it.readingMinutes}m` : it.type === 'problem' ? 'SD' : it.origin ? 'LLD' : 'OOD'}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
        {!visibleModules.length && <p className="muted" style={{ padding: 12, fontSize: 13 }}>No lessons match "{filter}".</p>}
      </nav>
    </div>
  );
}
