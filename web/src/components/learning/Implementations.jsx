// Reference implementations from awesome-system-design-resources (GPL-3.0), shown unmodified under
// the lesson that teaches them, with notes on upstream defects and corrected versions written for
// this site. Also the "Go deeper" call-out that links a concise primer lesson to its in-depth lessons.
import { useState } from 'react';
import { Link } from 'react-router';
import { FileCode2, TriangleAlert, Info, CircleCheck, BookOpenText } from 'lucide-react';
import { CodeBlock } from '../markdown/CodeBlock.jsx';
import { SupplementaryBadge, StatusIcon } from '../common/ui.jsx';
import { getItem } from '../../content/catalog.js';
import { useProgress } from '../../context/ProgressContext.jsx';
import { statusOf } from '../../services/stats.js';

export const ASDR_CREDIT = 'awesome-system-design-resources by Ashish Pratap Singh';
export const ASDR_REPO_URL = 'https://github.com/ashishps1/awesome-system-design-resources';

/** Render `code` spans in a short plain-text note. */
export function InlineCode({ text }) {
  return text.split(/(`[^`]+`)/).map((part, i) => (part.startsWith('`') && part.endsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part));
}

export function Implementations({ data }) {
  const files = data?.files || [];
  const [selected, setSelected] = useState(0);
  if (!files.length) return null;
  const f = files[Math.min(selected, files.length - 1)];
  const isDefect = f.fixed || /^(Bug|Flaw)/.test(f.note || '');
  return (
    <section id="implementations" className="implementations" aria-labelledby="implementations-title">
      <h2 id="implementations-title">
        <FileCode2 className="inline-icon" /> Reference implementations
      </h2>
      <p className="muted" style={{ fontSize: 14 }}>
        Python sketches from{' '}
        <a href={data.source.url} target="_blank" rel="noreferrer">
          {ASDR_CREDIT}
        </a>{' '}
        (GPL-3.0), shown exactly as they are upstream. The notes and corrected versions were written for The Design Desk.
      </p>
      {files.length > 1 && (
        <div className="file-chips" role="group" aria-label={`Implementations (${files.length})`}>
          {files.map((x, i) => (
            <button key={x.name} type="button" className="file-chip" aria-pressed={i === selected} onClick={() => setSelected(i)}>
              {x.title}
              {x.fixed && <span className="file-chip-flag"> · corrected</span>}
            </button>
          ))}
        </div>
      )}
      <h3 className="impl-title">{f.title}</h3>
      {f.note && (
        <div className={`callout ${isDefect ? 'callout-warning' : 'callout-info'}`} role="note" style={{ margin: '8px 0 12px' }}>
          {isDefect ? <TriangleAlert aria-hidden="true" /> : <Info aria-hidden="true" />}
          <div>
            <strong>Note</strong> <SupplementaryBadge title="Written for The Design Desk; not part of awesome-system-design-resources." />{' '}
            <InlineCode text={f.note} />
            {f.fixed && ' A corrected version follows the original.'}
          </div>
        </div>
      )}
      <CodeBlock node={f.code} fileName={f.path} download={f.download} defaultExpanded />
      {f.fixed && (
        <div className="impl-fixed">
          <h4>
            <CircleCheck className="inline-icon" /> Corrected version <SupplementaryBadge title="Written for The Design Desk from the upstream file (so it is also GPL-3.0)." />
          </h4>
          <ul className="prose" style={{ fontSize: 14.5, margin: '0 0 8px' }}>
            {f.fixed.changes.map((c) => (
              <li key={c}>
                <InlineCode text={c} />
              </li>
            ))}
          </ul>
          <CodeBlock node={f.fixed.code} fileName={f.fixed.path} download={f.fixed.download} defaultExpanded />
        </div>
      )}
    </section>
  );
}

/** On a primer lesson: links to the supplementary lessons that cover the same topic in depth. */
export function GoDeeper({ item }) {
  const { progress } = useProgress();
  const deeper = (item?.deeper || []).map(getItem).filter(Boolean);
  if (!deeper.length) return null;
  return (
    <aside className="go-deeper" aria-label="In-depth lessons on this topic">
      <BookOpenText aria-hidden="true" />
      <div>
        <div className="go-deeper-title">Go deeper</div>
        <p>This primer section is a concise overview. For a detailed explanation, read:</p>
        <ul>
          {deeper.map((d) => (
            <li key={d.id}>
              <Link to={d.route}>
                <StatusIcon status={statusOf(progress, d.id)} size={14} /> {d.title}
              </Link>{' '}
              <span className="muted">· {d.readingMinutes} min</span>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
