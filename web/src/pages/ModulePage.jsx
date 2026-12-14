import { Link, useParams } from 'react-router';
import { ArrowLeft, ArrowRight, Clock, Target, Sparkles } from 'lucide-react';
import { getModuleBySlug, getModule, getItem, modulesOf, TRACKS } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { scopeProgress, formatMinutes } from '../services/stats.js';
import { DifficultyBadge, ProgressBar, Ring, SupplementaryBadge, useDocumentTitle } from '../components/common/ui.jsx';
import { ItemRow } from '../components/learning/ItemRow.jsx';
import { Breadcrumbs } from '../components/learning/LessonParts.jsx';
import NotFound from './NotFound.jsx';

export default function ModulePage() {
  const { moduleSlug } = useParams();
  const m = getModuleBySlug(moduleSlug);
  useDocumentTitle(m?.title);
  const { progress } = useProgress();
  if (!m) return <NotFound what="module" />;
  const pr = scopeProgress(progress, m.itemIds, getItem);
  // Previous/next module within the same track only (System Design and LLD never mix).
  const track = TRACKS[m.track] || TRACKS['system-design'];
  const siblings = modulesOf(track.id);
  const at = siblings.findIndex((x) => x.id === m.id);
  const prev = siblings[at - 1];
  const next = siblings[at + 1];
  const first = m.itemIds.map(getItem).find((it) => progress.lessons[it.id]?.status !== 'completed') || getItem(m.itemIds[0]);
  let counter = 0;
  return (
    <div className="page page-narrow">
      <Breadcrumbs trail={[{ label: track.title, to: track.home }, { label: `Module ${m.number}` }]} />
      <header className="module-hero">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="eyebrow">
            {track.title} · Module {m.number}
          </div>
          <h1>{m.title}</h1>
          <p className="muted" style={{ marginTop: 6, fontSize: 15.5 }}>
            {m.summary}
          </p>
          <div className="card-meta" style={{ fontSize: 13.5 }}>
            <DifficultyBadge level={m.difficulty} />
            <span>
              <Clock /> {formatMinutes(m.readingMinutes)} reading · {formatMinutes(m.studyMinutes)} study
            </span>
            <span>{m.itemIds.length} items</span>
          </div>
          <div className="btn-row" style={{ marginTop: 16 }}>
            <Link className="btn btn-primary" to={first.route}>
              {pr.pct === 100 ? 'Review module' : pr.completed ? 'Continue module' : 'Start module'} <ArrowRight />
            </Link>
          </div>
        </div>
        <Ring value={pr.pct} size={84} />
      </header>

      {m.supplementary && (
        <div className="supp-banner" role="note" style={{ marginTop: 16 }}>
          <Sparkles aria-hidden="true" />
          <div>
            <strong>Supplementary module.</strong> Every lesson here was written for The Design Desk to cover topics the System Design Primer does not include. None of it is original repository content.
          </div>
        </div>
      )}
      <section className="supp" style={{ marginTop: 18 }}>
        <div className="supp-header">
          <Target aria-hidden="true" /> Why this module
          <SupplementaryBadge />
        </div>
        <p style={{ fontSize: 14.5, color: 'var(--text-2)' }}>{m.why}</p>
        {m.outcomes?.length > 0 && (
          <>
            <div className="rail-label" style={{ marginTop: 12 }}>
              After this module you should be able to
            </div>
            <ul>
              {m.outcomes.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
          </>
        )}
        {m.prerequisiteModules.length > 0 && (
          <p style={{ marginTop: 12, fontSize: 14 }}>
            <strong>Builds on:</strong>{' '}
            {m.prerequisiteModules.map((id, i) => {
              const pm = getModule(id);
              return (
                <span key={id}>
                  {i > 0 && ', '}
                  <Link to={`/learn/${pm.slug}`}>{pm.title}</Link>
                </span>
              );
            })}
          </p>
        )}
      </section>

      {m.chapters.map((c) => (
        <section key={c.id} className="section" style={{ marginTop: 28 }}>
          <div className="section-head" style={{ marginBottom: 10 }}>
            <h2 style={{ fontSize: 17 }}>
              {m.number}.{c.number} {c.title}
            </h2>
            <span className="muted" style={{ fontSize: 13 }}>
              {formatMinutes(c.items.reduce((a, id) => a + getItem(id).readingMinutes, 0))}
            </span>
          </div>
          <ul className="item-list">
            {c.items.map((id) => (
              <ItemRow key={id} item={getItem(id)} index={++counter} />
            ))}
          </ul>
        </section>
      ))}

      <nav className="prev-next" style={{ marginTop: 36 }} aria-label="Module navigation">
        {prev ? (
          <Link to={`/learn/${prev.slug}`} className="prev-next-card">
            <span className="muted">
              <ArrowLeft className="inline-icon" /> Previous module
            </span>
            <span className="pn-title">{prev.title}</span>
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link to={`/learn/${next.slug}`} className="prev-next-card next">
            <span className="muted">
              Next module <ArrowRight className="inline-icon" />
            </span>
            <span className="pn-title">{next.title}</span>
          </Link>
        ) : (
          <span />
        )}
      </nav>
    </div>
  );
}
