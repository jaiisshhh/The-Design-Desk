import { Link, useNavigate } from 'react-router';
import { Target, Check, ArrowRight } from 'lucide-react';
import { getItem, getModule, pathsOf, activePathFor, TRACKS } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { scopeProgress, recommendNext, formatMinutes } from '../services/stats.js';
import { ProgressBar, useDocumentTitle } from '../components/common/ui.jsx';

export default function Paths() {
  useDocumentTitle('Learning paths');
  const { progress, repo } = useProgress();
  const navigate = useNavigate();
  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Learning paths</div>
        <h1>Choose how you want to learn</h1>
        <p>
          System Design and Low-Level Design are separate tracks, each with its own paths. Progress is shared within a track: a lesson completed in one path is complete in
          every path. Each track remembers its own active path, which drives its sidebar, "next lesson" buttons and recommendations.
        </p>
      </header>
      {['system-design', 'lld'].map((track) => (
        <section key={track} id={track} className="section" aria-labelledby={`paths-${track}`}>
          <h2 id={`paths-${track}`} style={{ fontSize: 20, marginBottom: 10 }}>
            {TRACKS[track].title} paths
          </h2>
      <div className="grid grid-2">
        {pathsOf(track).map((p) => {
          const pr = scopeProgress(progress, p.lessons, getItem);
          const active = activePathFor(progress, track).id === p.id;
          const counts = p.lessons.reduce((a, id) => ((a[getItem(id).type] = (a[getItem(id).type] || 0) + 1), a), {});
          return (
            <div key={p.id} className={`card path-card${active ? ' active' : ''}`}>
              <div className="path-card-head">
                <Target aria-hidden="true" />
                {active && <span className="badge badge-accent">Active path</span>}
              </div>
              <h2 className="card-title" style={{ fontSize: 18 }}>
                {p.title}
              </h2>
              <p className="card-sub">
                <strong>For:</strong> {p.audience}
              </p>
              <ul className="check-bullets">
                {p.objectives.map((o) => (
                  <li key={o}>
                    <Check aria-hidden="true" /> {o}
                  </li>
                ))}
              </ul>
              <dl className="path-facts">
                <div>
                  <dt>Items</dt>
                  <dd>
                    {p.lessons.length} ({counts.lesson || 0} lessons, {track === 'lld' ? `${counts.ood || 0} patterns and problems` : `${counts.problem || 0} problems`})
                  </dd>
                </div>
                <div>
                  <dt>Estimated time</dt>
                  <dd>
                    {formatMinutes(p.readingMinutes)} reading · {formatMinutes(p.studyMinutes)} study
                  </dd>
                </div>
                <div>
                  <dt>Difficulty</dt>
                  <dd>{p.difficulty}</dd>
                </div>
                <div>
                  <dt>Modules</dt>
                  <dd>{p.moduleIds.map((id) => getModule(id)?.number).join(', ')}</dd>
                </div>
              </dl>
              <ProgressBar value={pr.pct} label={`${pr.completed}/${pr.total} complete`} />
              <div className="btn-row" style={{ marginTop: 14 }}>
                <button
                  className={`btn btn-sm ${active ? '' : 'btn-primary'}`}
                  onClick={() => {
                    repo.setActivePath(p.id, track);
                    const n = recommendNext(progress, p.lessons, getItem);
                    navigate(n ? n.route : `/paths/${p.id}`);
                  }}
                >
                  {active ? 'Continue' : 'Make active & start'} <ArrowRight />
                </button>
                <Link className="btn btn-sm btn-ghost" to={`/paths/${p.id}`}>
                  View all items
                </Link>
              </div>
            </div>
          );
        })}
      </div>
        </section>
      ))}
      <p className="muted" style={{ marginTop: 20, fontSize: 13.5 }}>
        Want a day-by-day schedule? Use the <Link to="/planner">study planner</Link>.
      </p>
    </div>
  );
}
