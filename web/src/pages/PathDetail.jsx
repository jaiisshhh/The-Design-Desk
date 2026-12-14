import { Link, useParams } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { paths, getItem, getModule, activePathFor, TRACKS } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { scopeProgress, recommendNext, formatMinutes } from '../services/stats.js';
import { ProgressBar, Ring, useDocumentTitle } from '../components/common/ui.jsx';
import { ItemRow } from '../components/learning/ItemRow.jsx';
import { Breadcrumbs } from '../components/learning/LessonParts.jsx';
import NotFound from './NotFound.jsx';

export default function PathDetail() {
  const { pathId } = useParams();
  const p = paths.find((x) => x.id === pathId);
  useDocumentTitle(p?.title);
  const { progress, repo } = useProgress();
  if (!p) return <NotFound what="learning path" />;
  const pr = scopeProgress(progress, p.lessons, getItem);
  const next = recommendNext(progress, p.lessons, getItem);
  const track = p.track || 'system-design';
  const active = activePathFor(progress, track).id === p.id;
  // Group consecutive items by module for readability
  const groups = [];
  p.lessons.forEach((id, i) => {
    const it = getItem(id);
    const last = groups[groups.length - 1];
    if (last && last.moduleId === it.moduleId) last.items.push({ it, i });
    else groups.push({ moduleId: it.moduleId, items: [{ it, i }] });
  });
  return (
    <div className="page page-narrow">
      <Breadcrumbs trail={[{ label: 'Paths', to: '/paths' }, { label: TRACKS[track].title, to: `/paths#${track}` }, { label: p.title }]} />
      <header className="module-hero">
        <div style={{ flex: 1 }}>
          <div className="eyebrow">Learning path</div>
          <h1>{p.title}</h1>
          <p className="muted" style={{ marginTop: 6 }}>
            {p.audience}
          </p>
          <div className="card-meta" style={{ fontSize: 13.5 }}>
            <span>{p.lessons.length} items</span>
            <span>{formatMinutes(p.studyMinutes)} study</span>
            <span>{formatMinutes(pr.remainingMinutes)} remaining</span>
            <span>{p.difficulty}</span>
          </div>
          <div className="btn-row" style={{ marginTop: 14 }}>
            {!active && (
              <button className="btn btn-primary" onClick={() => repo.setActivePath(p.id, track)}>
                Make this my active path
              </button>
            )}
            {next && (
              <Link className={`btn ${active ? 'btn-primary' : ''}`} to={next.route} onClick={() => repo.setActivePath(p.id, track)}>
                Next: {next.title} <ArrowRight />
              </Link>
            )}
          </div>
        </div>
        <Ring value={pr.pct} size={84} />
      </header>
      <div style={{ margin: '18px 0' }}>
        <ProgressBar value={pr.timeWeightedPct} label="Time-weighted progress (by estimated study time)" />
      </div>
      {groups.map((g, gi) => {
        const m = getModule(g.moduleId);
        return (
          <section key={gi} style={{ marginTop: 22 }}>
            <h2 style={{ fontSize: 15, marginBottom: 8 }}>
              <Link to={`/learn/${m.slug}`} style={{ color: 'var(--text)' }}>
                Module {m.number} · {m.title}
              </Link>
            </h2>
            <ul className="item-list">
              {g.items.map(({ it, i }) => (
                <ItemRow key={it.id} item={it} index={i + 1} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
