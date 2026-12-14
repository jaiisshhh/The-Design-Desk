import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Brain, Bookmark, Hash, Image as ImageIcon, NotebookPen, Repeat, Search, Table, Gauge, Flag } from 'lucide-react';
import { loadRevision, loadToolkitData, loadFlashcardIndex, getItem, loadAll } from '../content/catalog.js';
import { useAsync, useHashScroll } from '../hooks/useContent.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { Diagram } from '../components/markdown/Diagram.jsx';
import { Loading, SupplementaryBadge, useDocumentTitle, LoadError } from '../components/common/ui.jsx';
import { PinButton } from '../components/learning/StudyTools.jsx';
import { useSearchParams } from 'react-router';
import { isDue } from '../services/srs.js';

export default function Revision() {
  useDocumentTitle('Revision center');
  const { progress } = useProgress();
  const { data, error } = useAsync(() => loadAll('revision', [loadRevision, loadToolkitData, loadFlashcardIndex]), []);
  const [params] = useSearchParams();
  const termParam = params.get('term');
  const [q, setQ] = useState(termParam || '');
  const [scope, setScope] = useState('all');
  const [revision, toolkit, cards] = data || [];
  useHashScroll(Boolean(data));
  const allCards = cards ? cards.decks.flatMap((d) => d.cards) : [];
  const due = allCards.filter((c) => progress.flashcards[c.id] && isDue(progress.flashcards[c.id])).length;
  const fresh = allCards.filter((c) => !progress.flashcards[c.id]).length;
  const glossary = useMemo(() => {
    if (!revision) return [];
    const n = q.trim().toLowerCase();
    return revision.glossary
      .filter((g) => (scope === 'all' || (scope === 'primer' ? !g.supplementary : g.supplementary)) && (!n || `${g.term} ${g.definition} ${(g.aliases || []).join(' ')}`.toLowerCase().includes(n)))
      .sort((a, b) => a.term.localeCompare(b.term, undefined, { sensitivity: 'base' }));
  }, [revision, q, scope]);
  const letters = [...new Set(glossary.map((g) => g.term[0].toUpperCase()))];

  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Revision center</div>
        <h1>Revise and retain</h1>
        <p>Definitions, comparison tables, key numbers and every diagram — all extracted from the original content — plus your own revision list, bookmarks and notes.</p>
      </header>
      <div className="grid grid-4">
        <QuickTile to="/flashcards" icon={Brain} title="Flashcards" text={cards ? `${due} due · ${fresh} new of ${allCards.length}` : '…'} />
        <QuickTile to="/bookmarks" icon={Bookmark} title="Bookmarked" text={`${Object.keys(progress.bookmarks).length} saved items`} />
        <QuickTile to="/bookmarks" icon={Repeat} title="Marked for revision" text={`${Object.keys(progress.revisionTopics).length} topics`} />
        <QuickTile to="/bookmarks" icon={NotebookPen} title="Personal notes" text={`${Object.keys(progress.notes).length} notes`} />
        <QuickTile to="/interview?status=revisit" icon={Flag} title="Saved interview questions" text={`${Object.values(progress.interview).filter((v) => v.revisit).length} to revisit`} />
        <QuickTile to="/paths/revision" icon={Repeat} title="Quick-revision path" text="27 high-yield lessons" />
      </div>
      <nav className="toc-pills" aria-label="Revision sections">
        <a href="#definitions">Key definitions</a>
        <a href="#tables">Comparison tables</a>
        <a href="#numbers">Numbers to know</a>
        <a href="#diagrams">Diagrams</a>
      </nav>
      {!data && (error ? <LoadError what="the revision center" /> : <Loading />)}
      {data && (
        <>
          <section className="section" id="definitions">
            <div className="section-head">
              <div>
                <h2>
                  <Hash className="inline-icon" /> Key definitions ({revision.glossary.length})
                </h2>
                <p>
                  A–Z glossary: every term the primer defines in a "<strong>Term</strong> – definition" list (verbatim), plus a supplementary glossary written for this platform
                  (labelled). Pin any definition to your <Link to="/cheatsheet">cheat sheet</Link>.
                </p>
              </div>
              <div className="search-input" style={{ minWidth: 240 }}>
                <Search aria-hidden="true" />
                <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter definitions" aria-label="Filter definitions" />
              </div>
            </div>
            <div className="toolbar" style={{ marginBottom: 8 }}>
              <select className="select" style={{ width: 'auto' }} value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Glossary source">
                <option value="all">Primer + supplementary</option>
                <option value="primer">Primer definitions only</option>
                <option value="supplementary">Supplementary glossary only</option>
              </select>
              <span className="muted" style={{ fontSize: 13 }}>
                {glossary.length} terms
              </span>
            </div>
            <nav className="az-index" aria-label="Glossary letters">
              {letters.map((l) => (
                <a key={l} href={`#gl-${l}`}>
                  {l}
                </a>
              ))}
            </nav>
            <dl className="glossary">
              {glossary.map((g, i) => {
                const it = g.ownerId ? getItem(g.ownerId) : null;
                const first = i === 0 || glossary[i - 1].term[0].toUpperCase() !== g.term[0].toUpperCase();
                return (
                  <div key={`${g.term}-${g.ownerId}-${i}`} id={first ? `gl-${g.term[0].toUpperCase()}` : undefined} className={`glossary-row${termParam && g.term === termParam ? ' term-target' : ''}`}>
                    <dt style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'space-between' }}>
                      <span>
                        {g.term} {g.supplementary && <SupplementaryBadge title="Definition written for this platform." />}
                      </span>
                      <PinButton label={false} pin={{ id: `term:${g.term}:${g.supplementary ? 's' : 'p'}`, kind: 'term', title: g.term, text: g.definition, itemId: g.ownerId, anchor: g.anchor, supplementary: g.supplementary }} />
                    </dt>
                    <dd>
                      {g.definition}{' '}
                      {it && (
                        <Link to={`${it.route}${g.anchor ? `#${g.anchor}` : ''}`} className="faint" style={{ fontSize: 12 }}>
                          — {it.title}
                        </Link>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>

          <section className="section" id="tables">
            <div className="section-head">
              <div>
                <h2>
                  <Table className="inline-icon" /> Comparison tables ({revision.tables.length})
                </h2>
                <p>Every table in the primer's lessons, rendered as in the original, followed by tables from the supplementary lessons (labelled).</p>
              </div>
            </div>
            <div className="grid" style={{ gap: 18 }}>
              {revision.tables.map((t, i) => {
                const it = getItem(t.ownerId);
                return (
                  <div key={i} className="card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                      <strong>
                        {t.sectionTitle}{' '}
                        {t.supplementary && <span className="badge badge-supplementary">Supplementary</span>}
                      </strong>
                      <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <Link to={`${it.route}#${t.anchor}`} style={{ fontSize: 13 }}>
                          {it.title}
                        </Link>
                        <PinButton label={false} pin={{ id: `table:${t.ownerId}:${t.anchor}:${i}`, kind: 'table', title: t.sectionTitle, hast: t.table, itemId: t.ownerId, anchor: t.anchor, supplementary: t.supplementary }} />
                      </span>
                    </div>
                    <HastRenderer nodes={[t.table]} />
                  </div>
                );
              })}
            </div>
          </section>

          <section className="section" id="numbers">
            <div className="section-head">
              <div>
                <h2>
                  <Gauge className="inline-icon" /> Numbers to know
                </h2>
                <p>
                  From the primer's appendix. Latency figures are historical estimates (see the <Link to="/toolkit/latency">latency explorer</Link> for context).
                </p>
              </div>
            </div>
            <div className="grid grid-2">
              <div className="card">
                <strong>Powers of two</strong>
                <table className="data-table" style={{ marginTop: 8 }}>
                  <thead>
                    <tr>
                      <th>Power</th>
                      <th>Exact</th>
                      <th>Approx.</th>
                      <th>Bytes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {toolkit.powersOfTwo.map((p) => (
                      <tr key={p.power}>
                        <td>2^{p.power}</td>
                        <td className="tabular">{p.exact}</td>
                        <td>{p.approx}</td>
                        <td>{p.bytes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card">
                <strong>Latency numbers</strong>
                <table className="data-table" style={{ marginTop: 8 }}>
                  <tbody>
                    {toolkit.latency.map((l) => (
                      <tr key={l.label}>
                        <td>{l.label}</td>
                        <td className="tabular nowrap" style={{ textAlign: 'right' }}>
                          {l.ns.toLocaleString()} ns
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ul className="mini-list">
                  {toolkit.handyMetrics.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          <section className="section" id="diagrams">
            <div className="section-head">
              <div>
                <h2>
                  <ImageIcon className="inline-icon" /> Architecture diagrams ({revision.diagrams.length})
                </h2>
                <p>Every image in the repository — including unreferenced local renders — with a link to where it is used. Click to enlarge.</p>
              </div>
            </div>
            <div className="diagram-gallery">
              {revision.diagrams.map((d) => {
                const it = d.usedIn[0] ? getItem(d.usedIn[0]) : null;
                return (
                  <div key={d.src} className="gallery-item card">
                    <Diagram img={{ src: d.src, alt: d.repoPath || 'Remote diagram', dataRepoPath: d.repoPath, width: d.width, height: d.height }} />
                    <div style={{ float: 'right' }}>
                      <PinButton label={false} pin={{ id: `diagram:${d.src}`, kind: 'diagram', title: it?.title || d.repoPath || 'Diagram', src: d.src, repoPath: d.repoPath, itemId: d.usedIn[0] }} />
                    </div>
                    <div className="gallery-cap">
                      {it ? <Link to={it.route}>{it.title}</Link> : <span className="faint">{d.usedIn.length ? '' : d.resolution === 'unreferenced-local' ? 'Not referenced in Markdown' : 'Used in flashcards'}</span>}
                      {d.usedIn.length > 1 && <span className="faint"> +{d.usedIn.length - 1} more</span>}
                      <div className="faint mono" style={{ fontSize: 11 }}>
                        {d.repoPath || 'remote image'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function QuickTile({ to, icon: Icon, title, text }) {
  return (
    <Link to={to} className="card card-link tile">
      <Icon aria-hidden="true" />
      <div>
        <div className="card-title">{title}</div>
        <div className="card-sub">{text}</div>
      </div>
    </Link>
  );
}
