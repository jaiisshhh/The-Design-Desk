import { Link } from 'react-router';
import { ArrowRight, Clock, Layers, Boxes, Map as MapIcon, Compass } from 'lucide-react';
import { SupplementaryBadge } from '../components/common/ui.jsx';
import { getItem, modulesOf, itemsOf, activePathFor } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { scopeProgress, recommendNext, formatMinutes } from '../services/stats.js';
import { DifficultyBadge, ProgressBar, useDocumentTitle } from '../components/common/ui.jsx';

export default function Learn() {
  useDocumentTitle('System Design');
  const { progress } = useProgress();
  const modules = modulesOf('system-design');
  const sdItems = itemsOf('system-design');
  const path = activePathFor(progress, 'system-design');
  const next = recommendNext(progress, path.lessons, getItem);
  const overall = scopeProgress(progress, sdItems.map((i) => i.id), getItem);
  const supp = sdItems.filter((i) => i.type === 'lesson' && i.supplementary).length;
  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Track · System Design</div>
        <h1>System Design</h1>
        <p>
          {modules.length} modules and {sdItems.length} items: every section of the System Design Primer in a prerequisite-respecting order, the in-depth lessons that go
          beyond it ({supp} supplementary lessons, clearly labelled), and worked interview problems.
        </p>
        <div className="btn-row" style={{ marginTop: 12 }}>
          <Link className="btn btn-sm" to="/roadmap">
            <MapIcon /> System Design roadmap
          </Link>
          <Link className="btn btn-sm" to="/topics">
            <Compass /> Topic map
          </Link>
        </div>
      </header>
      <div className="callout" style={{ marginBottom: 16 }}>
        <Boxes aria-hidden="true" />
        <span>
          Low-level (object-oriented) design is a separate track with its own modules, paths and <Link to="/roadmap/lld">roadmap</Link>: see{' '}
          <Link to="/ood">Low-Level Design</Link>.
        </span>
      </div>
      <div className="learn-summary card">
        <div style={{ flex: 1, minWidth: 220 }}>
          <ProgressBar value={overall.pct} label={`System Design — ${overall.completed} of ${overall.total} items complete`} />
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
