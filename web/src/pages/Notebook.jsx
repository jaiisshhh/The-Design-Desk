import { Link } from 'react-router';
import { Download, NotebookText, Highlighter, StickyNote } from 'lucide-react';
import { getItem, getModule } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { EmptyState, useDocumentTitle } from '../components/common/ui.jsx';
import { PrintButton } from '../components/learning/StudyTools.jsx';

/** Collect notes, highlights and practice notes per item, in curriculum order. */
export function collectNotebook(progress) {
  const ids = new Set([...Object.keys(progress.notes).map((k) => k.replace(/^practice:/, '')), ...Object.keys(progress.highlights)]);
  return [...ids]
    .map((id) => getItem(id))
    .filter(Boolean)
    .sort((a, b) => a.order - b.order)
    .map((it) => ({
      it,
      note: progress.notes[it.id]?.text || '',
      practice: progress.notes[`practice:${it.id}`]?.text || '',
      highlights: progress.highlights[it.id] || [],
    }));
}

export function notebookMarkdown(entries) {
  let md = `# My System Design Notebook\n\n_Exported ${new Date().toLocaleString()} from System Design Academy._\n`;
  let lastModule = null;
  for (const e of entries) {
    const m = getModule(e.it.moduleId);
    if (m && m.id !== lastModule) {
      md += `\n## ${m.number}. ${m.title}\n`;
      lastModule = m.id;
    }
    md += `\n### ${e.it.title}\n\n`;
    if (e.note) md += `${e.note}\n\n`;
    if (e.practice) md += `**Practice notes**\n\n${e.practice}\n\n`;
    for (const h of e.highlights) md += `> ${h.text.replace(/\n+/g, ' ')}\n${h.note ? `\n- Note: ${h.note}\n` : ''}\n`;
  }
  return md;
}

export default function Notebook() {
  useDocumentTitle('My notebook');
  const { progress } = useProgress();
  const entries = collectNotebook(progress);
  const download = () => {
    const blob = new Blob([notebookMarkdown(entries)], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `system-design-notebook-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
  };
  const totalHl = entries.reduce((a, e) => a + e.highlights.length, 0);
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow">Your notes</div>
        <h1>My notebook</h1>
        <p>Every note, practice note and highlight you have made, organized by module. Export it as Markdown or print it as a PDF.</p>
        <div className="btn-row no-print" style={{ marginTop: 12 }}>
          <button className="btn btn-primary" onClick={download} disabled={!entries.length}>
            <Download /> Export Markdown
          </button>
          <PrintButton />
          <span className="muted" style={{ fontSize: 13 }}>
            {entries.length} topics · {totalHl} highlights
          </span>
        </div>
      </header>
      {!entries.length ? (
        <EmptyState icon={NotebookText} title="Your notebook is empty">
          Write in the notes box at the end of any lesson, or select text in a lesson to highlight it.
        </EmptyState>
      ) : (
        <div className="grid" style={{ gap: 14 }}>
          {entries.map(({ it, note, practice, highlights }) => (
            <article key={it.id} className="card">
              <h2 style={{ fontSize: 16 }}>
                <Link to={it.route}>{it.title}</Link>
              </h2>
              <div className="faint" style={{ fontSize: 12 }}>
                {getModule(it.moduleId)?.title}
              </div>
              {note && <p style={{ whiteSpace: 'pre-wrap', fontSize: 14, marginTop: 8 }}>{note}</p>}
              {practice && (
                <>
                  <div className="rail-label" style={{ marginTop: 10 }}>
                    <StickyNote className="inline-icon" /> Practice notes
                  </div>
                  <p style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{practice}</p>
                </>
              )}
              {highlights.length > 0 && (
                <>
                  <div className="rail-label" style={{ marginTop: 10 }}>
                    <Highlighter className="inline-icon" /> Highlights
                  </div>
                  <ul className="hl-list">
                    {highlights.map((h) => (
                      <li key={h.id} className={`hl-item${h.note ? ' has-note' : ''}`}>
                        <Link to={`${it.route}${h.anchor ? `#${h.anchor}` : ''}`} className="hl-text">
                          “{h.text}”
                        </Link>
                        {h.note && <div className="hl-note">{h.note}</div>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
