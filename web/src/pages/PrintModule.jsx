import { useParams, Link } from 'react-router';
import { getModuleBySlug, getItem, loadItem, loadAll } from '../content/catalog.js';
import { useAsync } from '../hooks/useContent.js';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { Loading, useDocumentTitle, LoadError } from '../components/common/ui.jsx';
import { PrintButton } from '../components/learning/StudyTools.jsx';
import NotFound from './NotFound.jsx';

/** A whole module on one page, formatted for printing / saving as PDF. */
export default function PrintModule() {
  const { moduleSlug } = useParams();
  const m = getModuleBySlug(moduleSlug);
  useDocumentTitle(m ? `${m.title} (print)` : 'Print');
  const { data, loading, error } = useAsync(() => (m ? loadAll(`print:${m.id}`, m.itemIds.map((id) => () => loadItem(id).then((p) => ({ it: getItem(id), p })))) : Promise.resolve([])), [moduleSlug]);
  if (!m) return <NotFound what="module" />;
  return (
    <div className="page page-narrow">
      <div className="no-print btn-row" style={{ marginBottom: 16 }}>
        <PrintButton label="Print / save as PDF" />
        <Link className="btn btn-sm btn-ghost" to={`/learn/${m.slug}`}>
          Back to module
        </Link>
        <span className="faint" style={{ fontSize: 12.5 }}>
          Tip: choose “Save as PDF” in the print dialog.
        </span>
      </div>
      <header className="page-header">
        <div className="eyebrow">Module {m.number}</div>
        <h1>{m.title}</h1>
        <p>{m.summary}</p>
        <p className="faint" style={{ fontSize: 12 }}>
          {m.supplementary
            ? 'Supplementary module written for The Design Desk.'
            : m.itemIds.some((id) => getItem(id)?.origin === 'awesome-lld')
              ? 'Content from The System Design Primer by Donne Martin and contributors (CC BY 4.0) and awesome-low-level-design by Ashish Pratap Singh and contributors (GPL-3.0), reorganized by The Design Desk.'
              : 'Content from The System Design Primer by Donne Martin and contributors (CC BY 4.0), reorganized by The Design Desk.'}
        </p>
      </header>
      {loading && <Loading label="Preparing the module…" />}
      {error && <LoadError what="this module" />}
      {data?.map(({ it, p }, i) => (
        <section key={it.id} className={i ? 'print-break' : ''} style={{ marginTop: 28 }}>
          <h2 style={{ fontSize: 22, marginBottom: 4 }}>{it.title}</h2>
          <p className="faint" style={{ fontSize: 12, marginBottom: 12 }}>
            {it.origin === 'awesome-lld'
              ? `Source: awesome-low-level-design (GPL-3.0) — ${it.source?.heading || it.title}${it.supplementary ? ' · note written for The Design Desk' : ''}`
              : it.supplementary
                ? 'Supplementary lesson (The Design Desk)'
                : `Source: System Design Primer — ${it.source?.heading || it.title}`}
          </p>
          {p.body && <HastRenderer nodes={p.body} />}
          {p.steps && p.steps.map((s) => <HastRenderer key={s.id} nodes={s.body} />)}
          {p.constraints && <HastRenderer nodes={[...(p.intro || []), ...p.constraints, ...(p.other || [])]} />}
          {it.takeaways?.length > 0 && (
            <div className="supp" style={{ marginTop: 12 }}>
              <strong>Key takeaways (supplementary)</strong>
              <ul>
                {it.takeaways.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
