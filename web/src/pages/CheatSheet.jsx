import { Link } from 'react-router';
import { ArrowUp, ArrowDown, Pin, Trash2 } from 'lucide-react';
import { getItem } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { Diagram } from '../components/markdown/Diagram.jsx';
import { EmptyState, SupplementaryBadge, useDocumentTitle } from '../components/common/ui.jsx';
import { PrintButton } from '../components/learning/StudyTools.jsx';

export default function CheatSheet() {
  useDocumentTitle('My cheat sheet');
  const { progress, repo } = useProgress();
  const pins = progress.pins;
  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Revision</div>
        <h1>My cheat sheet</h1>
        <p>
          Your own one-pager. Pin definitions and tables from the <Link to="/revision">Revision center</Link>, diagrams from the gallery, and any text you select in a lesson. Reorder
          the cards, then print or save as PDF.
        </p>
        <div className="btn-row no-print" style={{ marginTop: 12 }}>
          <PrintButton label="Print cheat sheet" />
          <span className="muted" style={{ fontSize: 13 }}>
            {pins.length} pinned items
          </span>
        </div>
      </header>
      {!pins.length ? (
        <EmptyState icon={Pin} title="Nothing pinned yet" action={<Link className="btn" to="/revision">Open the Revision center</Link>}>
          Use the Pin buttons on definitions, tables and diagrams, or select text in a lesson and choose “Pin”.
        </EmptyState>
      ) : (
        <div className="cheatsheet-grid">
          {pins.map((p, i) => {
            const it = p.itemId ? getItem(p.itemId) : null;
            return (
              <article key={p.id} className="card">
                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                  <strong style={{ flex: 1 }}>{p.title}</strong>
                  {p.supplementary && <SupplementaryBadge />}
                  <span className="no-print" style={{ display: 'flex' }}>
                    <button className="btn btn-ghost btn-icon btn-sm" onClick={() => repo.movePin(p.id, -1)} disabled={i === 0} aria-label="Move up">
                      <ArrowUp />
                    </button>
                    <button className="btn btn-ghost btn-icon btn-sm" onClick={() => repo.movePin(p.id, 1)} disabled={i === pins.length - 1} aria-label="Move down">
                      <ArrowDown />
                    </button>
                    <button className="btn btn-ghost btn-icon btn-sm" onClick={() => repo.togglePin(p)} aria-label="Remove from cheat sheet">
                      <Trash2 />
                    </button>
                  </span>
                </div>
                {p.kind === 'term' && <p style={{ fontSize: 14, marginTop: 6 }}>{p.text}</p>}
                {p.kind === 'quote' && <blockquote style={{ fontSize: 14, margin: '8px 0 0', paddingLeft: 10, borderLeft: '3px solid var(--border-strong)' }}>{p.text}</blockquote>}
                {p.kind === 'table' && p.hast && <HastRenderer nodes={[p.hast]} />}
                {p.kind === 'diagram' && p.src && <Diagram img={{ src: p.src, alt: p.title, dataRepoPath: p.repoPath }} />}
                {it && (
                  <Link className="faint" style={{ fontSize: 12 }} to={`${it.route}${p.anchor ? `#${p.anchor}` : ''}`}>
                    — {it.title}
                  </Link>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
