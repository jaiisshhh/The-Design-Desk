import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ExternalLink, Search, Archive, Download, Library } from 'lucide-react';
import { loadResources, getItem, getModule, modules, catalog, TRACKS, modulesOf } from '../content/catalog.js';
import { useAsync } from '../hooks/useContent.js';
import { EmptyState, Loading, useDocumentTitle, LoadError } from '../components/common/ui.jsx';

const TYPE_LABEL = {
  article: 'Technical article',
  'engineering-blog': 'Engineering blog',
  documentation: 'Official documentation',
  paper: 'Research paper',
  book: 'Book',
  video: 'Video / talk',
  slides: 'Slides',
  repository: 'GitHub repository',
  architecture: 'Architecture write-up',
  reference: 'Reference (encyclopedia)',
  'q&a': 'Q&A discussion',
};
const PRIORITY = {
  essential: { label: 'Essential', cls: 'badge-accent', hint: 'Explicitly recommended as a starting step in the primer' },
  'further-reading': { label: 'Further reading', cls: '', hint: 'Listed under "Source(s) and further reading"' },
  'inline-reference': { label: 'Referenced in text', cls: 'badge-outline', hint: 'Linked from the lesson text' },
  'diagram-credit': { label: 'Diagram source', cls: 'badge-outline', hint: 'Credited as the source of a diagram' },
};
const PAGE = 60;

export default function Resources() {
  useDocumentTitle('Resource library');
  const { data, loading, error } = useAsync(() => loadResources(), []);
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') || '');
  const [limit, setLimit] = useState(PAGE);
  const type = params.get('type') || 'all';
  const topic = params.get('topic') || 'all';
  const priority = params.get('priority') || 'all';
  const origin = params.get('origin') || 'all';
  const linkStatus = params.get('status') || 'all';
  const set = (k, v) => {
    const n = new URLSearchParams(params);
    if (v === 'all') n.delete(k);
    else n.set(k, v);
    setParams(n, { replace: true });
    setLimit(PAGE);
  };
  const list = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    const typeSet = type === 'article' ? ['article', 'engineering-blog', 'architecture'] : type === 'book' ? ['book', 'reference', 'documentation'] : [type];
    return data.resources.filter(
      (r) =>
        (type === 'all' || typeSet.includes(r.type)) &&
        (topic === 'all' || r.topics.includes(topic)) &&
        (priority === 'all' || r.priority === priority) &&
        (origin === 'all' || (origin === 'primer' ? !r.supplementaryOnly : r.citedBySupplementary)) &&
        (linkStatus === 'all' || (linkStatus === 'ok' ? LINK_OK.has(r.status) : !LINK_OK.has(r.status))) &&
        (!needle || `${r.title} ${r.titles.join(' ')} ${r.host} ${r.url}`.toLowerCase().includes(needle)),
    );
  }, [data, q, type, topic, priority, origin, linkStatus]);
  const checkedAt = data?.resources.find((r) => r.checkedAt)?.checkedAt;
  const typeCounts = useMemo(() => (data ? data.resources.reduce((a, r) => ((a[r.type] = (a[r.type] || 0) + 1), a), {}) : {}), [data]);

  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Resource library</div>
        <h1>External & downloadable resources</h1>
        <p>
          Every external link in the primer and its solutions — {catalog.stats.externalResources} unique resources, deduplicated by URL while keeping every lesson they appear in — plus{' '}
          {catalog.stats.supplementaryResources} further sources cited only by the supplementary lessons (labelled).
          Links open in a new tab, so you never lose your place.{' '}
          {checkedAt ? (
            <>
              Links were last checked automatically on <strong>{new Date(checkedAt).toLocaleDateString()}</strong>; some sites block automated checks, so “could not verify” does
              not always mean the link is broken.
            </>
          ) : (
            <>
              <strong>Link status has not been checked</strong>; some older links may have moved.
            </>
          )}
        </p>
      </header>
      <div className="toolbar">
        <div className="search-input">
          <Search aria-hidden="true" />
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles, sites…" aria-label="Search resources" />
        </div>
        <select className="select" style={{ width: 'auto' }} value={type} onChange={(e) => set('type', e.target.value)} aria-label="Resource type">
          <option value="all">All types</option>
          {Object.entries(TYPE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v} ({typeCounts[k] || 0})
            </option>
          ))}
        </select>
        <select className="select" style={{ width: 'auto', maxWidth: 240 }} value={topic} onChange={(e) => set('topic', e.target.value)} aria-label="Topic">
          <option value="all">All topics</option>
          {['system-design', 'lld'].map((track) => (
            <optgroup key={track} label={TRACKS[track].title}>
              {modulesOf(track).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.number}. {m.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <select className="select" style={{ width: 'auto' }} value={origin} onChange={(e) => set('origin', e.target.value)} aria-label="Cited by">
          <option value="all">Primer + supplementary</option>
          <option value="primer">Cited by the primer</option>
          <option value="supplementary">Cited by supplementary lessons</option>
        </select>
        {checkedAt && (
          <select className="select" style={{ width: 'auto' }} value={linkStatus} onChange={(e) => set('status', e.target.value)} aria-label="Link status">
            <option value="all">Any link status</option>
            <option value="ok">Working links</option>
            <option value="problem">Broken or unverified</option>
          </select>
        )}
        <select className="select" style={{ width: 'auto' }} value={priority} onChange={(e) => set('priority', e.target.value)} aria-label="Importance">
          <option value="all">Any importance</option>
          {Object.entries(PRIORITY).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
      <DownloadsStrip />
      {loading && <Loading />}
      {error && <LoadError what="the resource library" />}
      {data && (
        <>
          <p className="muted" style={{ fontSize: 13, margin: '4px 0 10px' }}>
            {list.length} resources
          </p>
          {list.length ? (
            <ul className="resource-list">
              {list.slice(0, limit).map((r) => (
                <li key={r.id} className="resource">
                  <div className="resource-main">
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="resource-title">
                      {r.title} <ExternalLink className="inline-icon" />
                    </a>
                    <div className="resource-meta">
                      <span className="badge">{TYPE_LABEL[r.type] || r.type}</span>
                      <span className={`badge ${PRIORITY[r.priority].cls}`} title={PRIORITY[r.priority].hint}>
                        {PRIORITY[r.priority].label}
                      </span>
                      <span className="faint">{r.host}</span>
                      {r.supplementaryOnly && (
                        <span className="badge badge-supplementary" title="Cited only by supplementary lessons, not by the System Design Primer">
                          Supplementary source
                        </span>
                      )}
                      {r.archived && (
                        <span className="badge badge-outline" title="Points to an archived copy on web.archive.org">
                          <Archive /> Archived copy
                        </span>
                      )}
                      <LinkStatus r={r} />
                    </div>
                    <div className="resource-used">
                      Used in:{' '}
                      {[...new Map(r.occurrences.filter((o) => o.route).map((o) => [o.ownerId, o])).values()].slice(0, 4).map((o, i) => (
                        <span key={o.ownerId}>
                          {i > 0 && ' · '}
                          <Link to={o.route}>{o.ownerTitle}</Link>
                          {o.sectionTitle && <span className="faint"> ({o.sectionTitle})</span>}
                        </span>
                      ))}
                      {r.lessonIds.length > 4 && <span className="faint"> +{r.lessonIds.length - 4} more</span>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Library} title="No resources match">
              Try a different search or clear the filters.
            </EmptyState>
          )}
          {list.length > limit && (
            <div style={{ textAlign: 'center', marginTop: 16 }}>
              <button className="btn" onClick={() => setLimit((l) => l + PAGE)}>
                Show more ({list.length - limit} remaining)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DownloadsStrip() {
  return (
    <section className="card downloads" aria-label="Downloadable originals">
      <div className="rail-label" style={{ marginBottom: 6 }}>
        <Download className="inline-icon" /> Downloadable originals from the repository
      </div>
      <div className="downloads-row">
        {catalog.decks.map((d) => (
          <a key={d.id} className="btn btn-sm" href={d.download} download>
            {d.title} deck (.apkg, {d.count} cards)
          </a>
        ))}
        <a className="btn btn-sm" href="/downloads/resources/study_guide.png" download>
          Study guide (.png)
        </a>
        <a className="btn btn-sm" href="/downloads/resources/study_guide.graffle" download>
          Study guide (.graffle)
        </a>
        <Link className="btn btn-sm btn-ghost" to="/about#downloads">
          All downloads
        </Link>
      </div>
    </section>
  );
}

const LINK_OK = new Set(['ok', 'redirected']);
const LINK_LABEL = {
  ok: ['Link OK', 'badge-success'],
  redirected: ['Redirects to another site', 'badge-outline'],
  moved: ['Moved (original page gone)', 'badge-warning'],
  'not-found': ['Broken (not found)', 'badge-danger'],
  blocked: ['Could not verify (site blocks checks)', 'badge-outline'],
  'server-error': ['Site error', 'badge-warning'],
  unreachable: ['Unreachable', 'badge-danger'],
  error: ['Could not verify', 'badge-outline'],
};
function LinkStatus({ r }) {
  if (!r.status || r.status === 'not-checked')
    return (
      <span className="faint" title="No automated link check has been performed">
        Status: not checked
      </span>
    );
  const [label, cls] = LINK_LABEL[r.status] || ['Unknown', 'badge-outline'];
  const badge = (
    <span className={`badge ${cls}`} title={[r.linkNote, r.verifiedVia && `verified via ${r.verifiedVia}`, r.httpStatus && `HTTP ${r.httpStatus}`, r.finalUrl && `→ ${r.finalUrl}`, r.checkedAt && `checked ${new Date(r.checkedAt).toLocaleDateString()}`].filter(Boolean).join(' · ')}>
      {label}
    </span>
  );
  if (!r.archived?.url) return badge;
  return (
    <>
      {badge}
      <a href={r.archived.url} target="_blank" rel="noopener noreferrer" className="link-archive" title={`Wayback Machine snapshot from ${r.archived.timestamp?.slice(0, 4) || 'an earlier date'}`}>
        Archived copy ({r.archived.timestamp?.slice(0, 4)})
      </a>
    </>
  );
}
