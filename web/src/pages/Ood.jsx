import { Link } from 'react-router';
import { Boxes, Clock, FileQuestion, CircleCheck, TriangleAlert } from 'lucide-react';
import { oodItems, catalog, getItem } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { DifficultyBadge, StatusIcon, useDocumentTitle } from '../components/common/ui.jsx';
import { BookmarkButton } from '../components/learning/LessonParts.jsx';
import { statusOf } from '../services/stats.js';

export default function Ood() {
  useDocumentTitle('Object-oriented design');
  const { progress } = useProgress();
  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Object-oriented design</div>
        <h1>Object-oriented design interview questions</h1>
        <p>
          Every OOD problem in the primer, with its constraints, the original Python implementation and the notebook version. The primer marks this section as{' '}
          <em>under development</em>; where an implementation leaves methods as stubs, the page says so.
        </p>
      </header>
      <div className="callout" style={{ marginBottom: 18 }}>
        <Boxes aria-hidden="true" />
        <span>
          Start with the overview lesson: <Link to={getItem('ood-overview').route}>Object-oriented design questions with solutions</Link>. Python code is shown, never executed.
        </span>
      </div>
      <div className="grid grid-3">
        {oodItems.map((p) => {
          const st = statusOf(progress, p.id);
          return (
            <article key={p.id} className="card">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <StatusIcon status={st} />
                <h2 className="card-title" style={{ fontSize: 16 }}>
                  <Link to={p.route} style={{ color: 'var(--text)' }}>
                    {p.title}
                  </Link>
                </h2>
              </div>
              <p className="card-sub">{(p.constraintsList || []).filter((c) => c.endsWith('?')).slice(0, 2).join(' ')}</p>
              <div className="card-meta">
                <DifficultyBadge level={p.difficulty} />
                <span>
                  <Clock /> ~{p.solvingMinutes} min solve
                </span>
                <span>{p.classCount} classes</span>
              </div>
              <div className="card-meta">
                {p.implementation === 'complete' ? (
                  <span className="badge badge-success">
                    <CircleCheck /> Complete implementation
                  </span>
                ) : (
                  <span className="badge badge-warning" title={`Stub methods: ${(p.stubMethods || []).join(', ')}`}>
                    <TriangleAlert /> Partial — {p.stubMethods.length} stub methods
                  </span>
                )}
              </div>
              <div className="btn-row" style={{ marginTop: 12 }}>
                <Link className="btn btn-sm btn-primary" to={p.route}>
                  Open
                </Link>
                <Link className="btn btn-sm" to={`${p.route}?practice=1`}>
                  Try first
                </Link>
                <BookmarkButton id={p.id} type="ood" withLabel={false} />
              </div>
            </article>
          );
        })}
        {catalog.oodUnsolved.map((u) => (
          <article key={u.title} className="card" style={{ borderStyle: 'dashed' }}>
            <h2 className="card-title" style={{ fontSize: 16 }}>
              {u.title}
            </h2>
            <p className="card-sub">{u.status}</p>
            {u.supplementaryRoute && (
              <p className="card-sub">
                A supplementary solution written for this platform is available: <Link to={u.supplementaryRoute}>Design a Circular Array</Link>.
              </p>
            )}
            <div className="card-meta">
              <span className="badge badge-outline">
                <FileQuestion /> No solution in repository
              </span>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
