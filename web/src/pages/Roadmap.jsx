import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Network, List, ZoomIn, ZoomOut, ChevronRight, Clock } from 'lucide-react';
import { getItem, modulesOf, itemsOf, TRACKS } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { scopeProgress, statusOf, formatMinutes } from '../services/stats.js';
import { DifficultyBadge, Segmented, StatusIcon, ProgressBar, useDocumentTitle } from '../components/common/ui.jsx';

const FILTERS = [
  { id: 'all', label: 'All topics' },
  { id: 'completed', label: 'Completed' },
  { id: 'in-progress', label: 'In progress' },
  { id: 'remaining', label: 'Remaining' },
  { id: 'beginner', label: 'Beginner' },
  { id: 'intermediate', label: 'Intermediate' },
  { id: 'advanced', label: 'Advanced' },
  { id: 'interview', label: 'Interview-related' },
];

const COL_W = 236;
const COL_GAP = 64;
const NODE_H = 58;
const NODE_GAP = 12;
const HEAD_H = 64;

function matches(filter, item, status) {
  switch (filter) {
    case 'completed':
      return status === 'completed';
    case 'in-progress':
      return status === 'in-progress';
    case 'remaining':
      return status !== 'completed';
    case 'beginner':
    case 'intermediate':
    case 'advanced':
      return item.difficulty === filter;
    case 'interview':
      return (item.tags || []).includes('interview') || item.type !== 'lesson';
    default:
      return true;
  }
}

/** One roadmap per track (D-030): System Design at /roadmap, Low-Level Design at /roadmap/lld. */
export default function Roadmap({ track = 'system-design' }) {
  return <RoadmapView key={track} track={track} />;
}

function RoadmapView({ track }) {
  const t = TRACKS[track] || TRACKS['system-design'];
  const other = TRACKS[track === 'lld' ? 'system-design' : 'lld'];
  const modules = modulesOf(track);
  const items = itemsOf(track);
  useDocumentTitle(`${t.title} roadmap`);
  const { progress } = useProgress();
  const [filter, setFilter] = useState('all');
  const [view, setView] = useState(() => (window.innerWidth < 768 ? 'list' : 'graph'));
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState(null);
  const [showRelated, setShowRelated] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const fn = () => mq.matches && setView('list');
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);

  const layout = useMemo(() => {
    const pos = new Map();
    let maxRows = 0;
    modules.forEach((m, ci) => {
      m.itemIds.forEach((id, ri) => pos.set(id, { x: ci * (COL_W + COL_GAP), y: HEAD_H + ri * (NODE_H + NODE_GAP), col: ci }));
      maxRows = Math.max(maxRows, m.itemIds.length);
    });
    const edges = [];
    for (const it of items) {
      for (const p of it.prerequisites) if (pos.has(p)) edges.push({ from: p, to: it.id, kind: 'prereq' });
      for (const r of it.related || []) if (pos.has(r)) edges.push({ from: r, to: it.id, kind: 'related' });
    }
    return { pos, edges, width: modules.length * (COL_W + COL_GAP) - COL_GAP, height: HEAD_H + maxRows * (NODE_H + NODE_GAP) + 20 };
  }, []);

  const highlight = useMemo(() => {
    if (!hover) return null;
    const set = new Set([hover]);
    const it = getItem(hover);
    it.prerequisites.forEach((p) => set.add(p));
    items.filter((x) => x.prerequisites.includes(hover)).forEach((x) => set.add(x.id));
    return set;
  }, [hover]);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, items.filter((it) => matches(f.id, it, statusOf(progress, it.id))).length])), [progress]);

  const edgePath = (a, b) => {
    const A = layout.pos.get(a);
    const B = layout.pos.get(b);
    if (!A || !B) return null;
    if (A.col === B.col) {
      const x = A.x;
      const y1 = A.y + NODE_H / 2;
      const y2 = B.y + NODE_H / 2;
      const bulge = Math.min(40, 14 + Math.abs(y2 - y1) / 10);
      return `M ${x} ${y1} C ${x - bulge} ${y1}, ${x - bulge} ${y2}, ${x} ${y2}`;
    }
    const x1 = A.x + COL_W;
    const y1 = A.y + NODE_H / 2;
    const x2 = B.x;
    const y2 = B.y + NODE_H / 2;
    const dx = Math.max(30, (x2 - x1) / 2);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  };

  return (
    <div className="page roadmap-page" style={{ maxWidth: 'none' }}>
      <header className="page-header" style={{ maxWidth: 1200, margin: '0 auto 18px' }}>
        <div className="eyebrow">Interactive roadmap · {t.title}</div>
        <h1>{t.title} roadmap</h1>
        <p>
          {track === 'lld'
            ? 'Low-level design is its own track: foundations first, then the design patterns, then interview problems from easy to hard. '
            : 'System design is its own track: fundamentals, building blocks, distributed systems, then the interview method and worked problems. '}
          The <Link to={other.roadmap}>{other.title} roadmap</Link> is separate. Modules are stages, left to right. Solid lines are <strong>mandatory prerequisites</strong>; dashed lines (optional) are <strong>recommended related topics</strong>.
          Hover a topic to trace what it depends on and what it unlocks. Click to open it.
        </p>
      </header>
      <div className="toolbar roadmap-toolbar" style={{ maxWidth: 1200, margin: '0 auto 14px' }}>
        <div className="chip-row" role="group" aria-label="Filter topics">
          {FILTERS.map((f) => (
            <button key={f.id} className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label} <span className="count">{counts[f.id]}</span>
            </button>
          ))}
        </div>
        <span style={{ flex: 1 }} />
        {view === 'graph' && (
          <>
            <label className="checkbox" style={{ fontSize: 13 }}>
              <input type="checkbox" checked={showRelated} onChange={(e) => setShowRelated(e.target.checked)} /> Show related links
            </label>
            <div className="btn-row">
              <button className="btn btn-sm btn-icon" onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))} aria-label="Zoom out">
                <ZoomOut />
              </button>
              <span className="tabular" style={{ fontSize: 12.5, width: 38, textAlign: 'center' }}>
                {Math.round(zoom * 100)}%
              </span>
              <button className="btn btn-sm btn-icon" onClick={() => setZoom((z) => Math.min(1.3, z + 0.1))} aria-label="Zoom in">
                <ZoomIn />
              </button>
            </div>
          </>
        )}
        <Segmented
          label="Roadmap view"
          value={view}
          onChange={setView}
          options={[
            { value: 'graph', label: 'Graph', icon: Network },
            { value: 'list', label: 'Stages', icon: List },
          ]}
        />
      </div>
      <div className="roadmap-legend" style={{ maxWidth: 1200, margin: '0 auto 12px' }}>
        <span>
          <StatusIcon status="not-started" size={14} label={false} /> Not started
        </span>
        <span>
          <StatusIcon status="in-progress" size={14} label={false} /> In progress
        </span>
        <span>
          <StatusIcon status="completed" size={14} label={false} /> Completed
        </span>
        <span>
          <i className="legend-diff beginner" /> Beginner
        </span>
        <span>
          <i className="legend-diff intermediate" /> Intermediate
        </span>
        <span>
          <i className="legend-diff advanced" /> Advanced
        </span>
        <span>
          <i className="legend-line" /> Prerequisite
        </span>
        <span>
          <i className="legend-line dashed" /> Related (recommended)
        </span>
        <span>
          <i className="legend-supp" /> Supplementary (not from the primer)
        </span>
      </div>

      {view === 'graph' ? (
        <div className="roadmap-canvas" role="region" aria-label="Roadmap graph (scrollable)" tabIndex={0}>
          <div style={{ width: layout.width * zoom + 40, height: layout.height * zoom + 20 }}>
            <div style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})`, transformOrigin: '0 0', position: 'relative', margin: '0 20px' }}>
              <svg width={layout.width} height={layout.height} className="roadmap-edges" aria-hidden="true">
                <defs>
                  <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M0,0 L8,4 L0,8 z" fill="currentColor" />
                  </marker>
                </defs>
                {layout.edges
                  .filter((e) => e.kind === 'prereq' || showRelated)
                  .map((e, i) => {
                    const d = edgePath(e.from, e.to);
                    if (!d) return null;
                    const on = highlight ? highlight.has(e.from) && highlight.has(e.to) && (e.from === hover || e.to === hover) : false;
                    return <path key={i} d={d} className={`edge ${e.kind}${on ? ' on' : ''}${highlight && !on ? ' dim' : ''}`} markerEnd="url(#arrow)" />;
                  })}
              </svg>
              {modules.map((m, ci) => {
                const pr = scopeProgress(progress, m.itemIds, getItem);
                return (
                  <div key={m.id} className="rm-col-head" style={{ left: ci * (COL_W + COL_GAP), width: COL_W }}>
                    <Link to={`/learn/${m.slug}`}>
                      <span className="rm-col-num">{m.number}</span> {m.title}
                      {m.supplementary && <span className="badge badge-supplementary" style={{ height: 18 }}>S</span>}
                    </Link>
                    <div className="rm-col-bar">
                      <span style={{ width: `${pr.pct}%` }} />
                    </div>
                  </div>
                );
              })}
              {items.map((it) => {
                const p = layout.pos.get(it.id);
                const st = statusOf(progress, it.id);
                const match = matches(filter, it, st);
                const dim = !match || (highlight && !highlight.has(it.id));
                return (
                  <button
                    key={it.id}
                    className={`rm-node ${st} diff-${it.difficulty}${dim ? ' dim' : ''}${hover === it.id ? ' hover' : ''}${it.type !== 'lesson' ? ' practice' : ''}${it.supplementary ? ' supp' : ''}`}
                    style={{ left: p.x, top: p.y, width: COL_W, height: NODE_H }}
                    onMouseEnter={() => setHover(it.id)}
                    onMouseLeave={() => setHover(null)}
                    onFocus={() => setHover(it.id)}
                    onBlur={() => setHover(null)}
                    onClick={() => navigate(it.route)}
                    aria-label={`${it.title} ${it.supplementary ? 'Supplementary · ' : ''}${it.type === 'problem' ? 'System design problem · ' : it.type === 'ood' ? 'OOD problem · ' : ''}${it.type === 'lesson' ? `${it.readingMinutes} min` : `~${it.studyMinutes} min`}. ${st.replace('-', ' ')}. ${it.difficulty}.${it.prerequisites.length ? ` Prerequisites: ${it.prerequisites.map((x) => getItem(x)?.title).join(', ')}` : ''}`}
                  >
                    <StatusIcon status={st} size={15} label={false} />
                    <span className="rm-node-text">
                      <span className="rm-node-title">{it.title}</span>{' '}
                      <span className="rm-node-meta">
                        {it.supplementary ? 'Supplementary · ' : ''}
                        {it.type === 'problem' ? 'System design problem · ' : it.type === 'ood' ? 'OOD problem · ' : ''}
                        {it.type === 'lesson' ? `${it.readingMinutes} min` : `~${it.studyMinutes} min`}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <ol className="stage-list" style={{ maxWidth: 1000, margin: '0 auto' }}>
          {modules.map((m) => (
            <StageRow key={m.id} m={m} filter={filter} progress={progress} />
          ))}
        </ol>
      )}
    </div>
  );
}

function StageRow({ m, filter, progress }) {
  const pr = scopeProgress(progress, m.itemIds, getItem);
  const its = m.itemIds.map(getItem).filter((it) => matches(filter, it, statusOf(progress, it.id)));
  const [open, setOpen] = useState(pr.inProgress > 0 || (pr.completed > 0 && pr.pct < 100) || m.number === 0);
  if (!its.length) return null;
  return (
    <li className="stage">
      <button className="stage-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="module-num" aria-hidden="true">
          {m.number}
        </span>
        <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
          <span className="stage-title">
            {m.title}
            {m.supplementary && <span className="badge badge-supplementary" style={{ height: 18, marginLeft: 6 }}>Supplementary</span>}
          </span>
          <span className="stage-sub">
            {its.length} topics · {formatMinutes(m.readingMinutes)} · {pr.completed}/{pr.total} done
          </span>
        </span>
        <span style={{ width: 90 }}>
          <ProgressBar value={pr.pct} showLabel={false} />
        </span>
        <ChevronRight className={`chev${open ? ' open' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <ul className="stage-items">
          {its.map((it) => {
            const st = statusOf(progress, it.id);
            return (
              <li key={it.id}>
                <Link to={it.route} className="stage-item">
                  <StatusIcon status={st} size={16} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="stage-item-title">
                      {it.title}
                      {it.supplementary && <span className="badge badge-supplementary" style={{ height: 18, marginLeft: 6 }}>Supplementary</span>}
                    </span>
                    {it.prerequisites.length > 0 && <span className="stage-item-pre">Needs: {it.prerequisites.map((p) => getItem(p)?.title).join(' · ')}</span>}
                  </span>
                  <DifficultyBadge level={it.difficulty} compact />
                  <span className="faint tabular" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                    <Clock className="inline-icon" /> {it.type === 'lesson' ? it.readingMinutes : it.studyMinutes}m
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
