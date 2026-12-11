import { Link } from 'react-router';
import { ArrowRight, Clock, Layers } from 'lucide-react';
import { SupplementaryBadge } from '../components/common/ui.jsx';
import { modules, getItem, catalog, paths } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { scopeProgress, recommendNext, formatMinutes } from '../services/stats.js';
import { DifficultyBadge, ProgressBar, useDocumentTitle } from '../components/common/ui.jsx';

export default function Learn() {
  useDocumentTitle('Learn');
  const { progress } = useProgress();
  const path = paths.find((p) => p.id === progress.activePath) || paths[0];
  const next = recommendNext(progress, path.lessons, getItem);
  const overall = scopeProgress(progress, catalog.items.map((i) => i.id), getItem);
  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Curriculum</div>
        <h1>Learn</h1>
        <p>
          {catalog.stats.modules} modules, {catalog.stats.chapters} chapters and {catalog.items.length} learning items covering every section of the System Design Primer, in a
          prerequisite-respecting order — plus {catalog.stats.supplementaryLessons} clearly labelled supplementary lessons on topics the primer does not cover.
        </p>
      </header>
      <div className="learn-summary card">
        <div style={{ flex: 1, minWidth: 220 }}>
          <ProgressBar value={overall.pct} label={`Overall — ${overall.completed} of ${overall.total} items complete`} />
        </div>
        {next && (
          <Link className="btn btn-primary" to={next.route}>
            {overall.completed || overall.inProgress ? 'Continue' : 'Start'}: {next.title} <ArrowRight />
          </Link>
        )}
      </div>
      <div className="grid grid-2" style={{ marginTop: 20 }}>
        {modules.map((m) => {
          const pr = scopeProgress(progress, m.itemIds, getItem);
          return (
            <Link key={m.id} to={`/learn/${m.slug}`} className="card card-link module-tile">
              <div className="module-tile-num">{m.number}</div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="card-title">
                  {m.title} {m.supplementary && <SupplementaryBadge title="All lessons in this module were written for this platform." />}
                </div>
                <div className="card-sub">{m.summary}</div>
                <div className="card-meta">
                  <DifficultyBadge level={m.difficulty} />
                  <span>
                    <Layers /> {m.itemIds.length} items · {m.chapters.length} chapters
                  </span>
                  <span>
                    <Clock /> {formatMinutes(m.readingMinutes)}
                  </span>
                </div>
                <div style={{ marginTop: 10 }}>
                  <ProgressBar value={pr.pct} label={`${pr.completed}/${pr.total}`} />
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
