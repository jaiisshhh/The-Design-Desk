// Topic map: the structure of awesome-system-design-resources (GPL-3.0), with every topic linked to
// the lessons, problems and paper notes that teach it here. The articles the upstream list points to
// are third-party pages: this page links to them and never copies them.
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Map as MapIcon, ExternalLink, Search, Info, BookOpenText } from 'lucide-react';
import { getItem } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { useAsync, useHashScroll } from '../hooks/useContent.js';
import { Loading, LoadError, StatusIcon, useDocumentTitle } from '../components/common/ui.jsx';
import { statusOf } from '../services/stats.js';
import { ASDR_CREDIT } from '../components/learning/Implementations.jsx';

const loadTopicMap = () => import('../content/generated/topic-map.json').then((m) => m.default);

function hostLabel(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (host === 'algomaster.io') return 'AlgoMaster';
    if (host === 'blog.algomaster.io') return 'AlgoMaster blog';
    if (/youtube\.com$|youtu\.be$/.test(host)) return 'YouTube';
    return host;
  } catch {
    return 'link';
  }
}

function kindOf(it) {
  if (it.type === 'problem') return it.supplementary ? 'Worked problem · supplementary' : 'Worked problem';
  if (it.type === 'ood') return 'LLD problem';
  if (it.moduleId === 'paper-notes') return 'Paper note';
  if (it.supplementary) return 'In depth';
  return 'Primer';
}

function ItemChip({ id, progress }) {
  const it = getItem(id);
  if (!it) return null;
  const kind = kindOf(it);
  return (
    <Link to={it.route} className={`topic-chip${it.supplementary ? ' topic-chip-deep' : ''}`}>
      <StatusIcon status={statusOf(progress, id)} size={14} />
      <span>{it.title}</span>
      <span className="topic-chip-kind">{kind}</span>
    </Link>
  );
}

const matches = (t, q) => !q || t.title.toLowerCase().includes(q) || (t.items || []).some((id) => getItem(id)?.title.toLowerCase().includes(q));

export default function Topics() {
  useDocumentTitle('Topic map');
  const { progress } = useProgress();
  const { data, error, loading } = useAsync(loadTopicMap, []);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  useHashScroll(Boolean(data));

  const summary = useMemo(() => {
    if (!data) return null;
    const ids = [...new Set(data.groups.flatMap((g) => g.topics.flatMap((t) => t.items || [])))].filter((id) => getItem(id)?.type === 'lesson');
    return { lessons: ids.length, done: ids.filter((id) => statusOf(progress, id) === 'completed').length };
  }, [data, progress]);

  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">System design</div>
        <h1>
          <MapIcon className="inline-icon" style={{ width: 26, height: 26, verticalAlign: -4 }} /> Topic map
        </h1>
        <p>
          Every topic in{' '}
          <a href={data?.source.repository || 'https://github.com/ashishps1/awesome-system-design-resources'} target="_blank" rel="noreferrer">
            {ASDR_CREDIT}
          </a>
          , in its order, linked to the lessons that teach it here: the primer’s concise sections and the in-depth lessons written for this site. Each topic also links to the article
          the upstream list recommends.
        </p>
      </header>

      {loading && <Loading label="Loading the topic map…" />}
      {error && <LoadError what="the topic map" />}
      {data && (
        <>
          <div className="topic-toolbar">
            <label className="topic-search">
              <Search aria-hidden="true" />
              <span className="sr-only">Filter topics</span>
              <input type="search" placeholder="Filter topics (e.g. sharding, CDN, Kafka)" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            {summary && (
              <div className="topic-progress muted">
                {summary.done} of {summary.lessons} lessons on this map completed · {data.counts.mapped} of {data.counts.links} topics taught here
              </div>
            )}
          </div>
          <nav className="topic-jump" aria-label="Topic groups">
            {data.groups.map((g) => (
              <a key={g.id} href={`#${g.id}`}>
                {g.title}
              </a>
            ))}
          </nav>
          {data.startHere && !q && (
            <div className="callout callout-info" style={{ marginBottom: 18 }}>
              <BookOpenText aria-hidden="true" />
              <span>
                New to system design? Work through the groups in order: each one starts with the primer’s overview and then goes in depth. The upstream list’s own starting point is{' '}
                <a href={data.startHere.url} target="_blank" rel="noreferrer">
                  {data.startHere.title} <ExternalLink className="inline-icon" />
                </a>
                .
              </span>
            </div>
          )}

          {data.groups.map((g) => {
            const topics = g.topics.filter((t) => matches(t, q));
            if (!topics.length) return null;
            return (
              <section key={g.id} id={g.id} className="section topic-group" aria-labelledby={`${g.id}-h`}>
                <h2 id={`${g.id}-h`}>{g.title}</h2>
                {g.kind === 'resources' ? (
                  <ul className="topic-resources">
                    {topics.map((t) => (
                      <li key={t.url}>
                        <a href={t.url} target="_blank" rel="noreferrer">
                          {t.title} <ExternalLink className="inline-icon" />
                        </a>{' '}
                        <span className="muted">· {hostLabel(t.url)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <TopicRows topics={topics} grouped={g.kind === 'problems'} progress={progress} />
                )}
              </section>
            );
          })}

          <div className="callout" style={{ marginTop: 24 }}>
            <Info aria-hidden="true" />
            <span>
              Structure and links from{' '}
              <a href={`${data.source.repository}/tree/${data.source.commit}`} target="_blank" rel="noreferrer">
                {ASDR_CREDIT}
              </a>{' '}
              (GPL-3.0), vendored unmodified at commit <code>{data.source.commit.slice(0, 7)}</code>; the full list is on the <Link to={data.source.readme}>upstream README page</Link>.
              The linked articles belong to their authors and are not reproduced here. The in-depth lessons are original writing for The Design Desk. Not affiliated with or endorsed by
              the author.
            </span>
          </div>
        </>
      )}
    </div>
  );
}

function TopicRows({ topics, grouped, progress }) {
  const levels = grouped ? [...new Set(topics.map((t) => t.level || ''))] : [''];
  return levels.map((lvl) => (
    <div key={lvl || 'all'}>
      {lvl && <h3 className="topic-level">{lvl}</h3>}
      <ul className="topic-list">
        {topics
          .filter((t) => !grouped || (t.level || '') === lvl)
          .map((t) => (
            <li key={t.title} className="topic-row">
              <div className="topic-name">{t.title}</div>
              <div className="topic-items">
                {t.items?.length ? t.items.map((id) => <ItemChip key={id} id={id} progress={progress} />) : <span className="muted topic-none">Not covered here yet: external reading only</span>}
                {t.note && <div className="topic-note muted">{t.note}</div>}
                {t.linkStatus && (
                  <div className="topic-note muted">
                    The recommended article {t.linkStatus === 'not-found' ? 'no longer exists' : 'could not be reached'} at the last link check
                    {t.archive && (
                      <>
                        {' '}
                        (
                        <a href={t.archive} target="_blank" rel="noreferrer">
                          archived copy
                        </a>
                        )
                      </>
                    )}
                    .
                  </div>
                )}
              </div>
              <a className="topic-ext" href={t.url} target="_blank" rel="noreferrer" aria-label={`${t.title} on ${hostLabel(t.url)} (opens in a new tab)`}>
                {hostLabel(t.url)} <ExternalLink className="inline-icon" />
              </a>
            </li>
          ))}
      </ul>
    </div>
  ));
}
