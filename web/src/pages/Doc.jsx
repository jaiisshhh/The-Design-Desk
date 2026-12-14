import { useMemo } from 'react';
import { Link, useParams } from 'react-router';
import { ExternalLink, Languages } from 'lucide-react';
import { catalog, loadDoc, getItem } from '../content/catalog.js';
import { useAsync, useHashScroll } from '../hooks/useContent.js';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { TocList, useActiveHeading } from '../components/learning/TocRail.jsx';
import { Loading, useDocumentTitle, LoadError } from '../components/common/ui.jsx';
import { Breadcrumbs } from '../components/learning/LessonParts.jsx';
import NotFound from './NotFound.jsx';

export default function Doc() {
  const { docId } = useParams();
  const meta = catalog.documents.find((d) => d.id === docId);
  useDocumentTitle(meta?.title);
  const { data, loading, error } = useAsync(() => (meta ? loadDoc(docId) : Promise.reject(new Error('missing'))), [docId]);
  const toc = useMemo(() => (data?.toc || []).filter((t) => t.level <= 3), [data]);
  const active = useActiveHeading(useMemo(() => toc.map((t) => t.id), [toc]));
  useHashScroll(Boolean(data));
  if (!meta) return <NotFound what="document" />;
  const original = meta.translationOf ? (meta.translationOf === 'README.md' ? '/learn' : getItem(catalog.items.find((i) => i.source?.file === meta.translationOf)?.id)?.route) : null;
  return (
    <div className="learn-layout no-toc doc-layout">
      <aside className="learn-sidebar" aria-label="Document contents">
        <div className="sidebar-scroll" style={{ padding: 14 }}>
          <div className="rail-label">Contents</div>
          <TocList toc={toc} active={active} />
        </div>
      </aside>
      <div className="learn-main">
        <article className="learn-content" lang={meta.lang || 'en'}>
          <Breadcrumbs trail={[{ label: 'About', to: '/about' }, { label: meta.title }]} />
          <div className="callout" style={{ marginBottom: 18 }}>
            {meta.kind === 'translation' ? <Languages aria-hidden="true" /> : null}
            <span>
              {meta.kind === 'translation' ? (
                <>
                  Translation of <code>{meta.translationOf}</code> maintained by the community (see <Link to="/docs/translations">TRANSLATIONS.md</Link>).
                  {original && (
                    <>
                      {' '}
                      English version: <Link to={original}>open in the curriculum</Link>.
                    </>
                  )}{' '}
                </>
              ) : (
                <>Repository document. </>
              )}
              Source:{' '}
              <a href={meta.url} target="_blank" rel="noopener noreferrer">
                <code>{meta.file}</code> <ExternalLink className="inline-icon" />
              </a>
            </span>
          </div>
          {loading && <Loading />}
          {error && meta && <LoadError what="this document" />}
          {data && <HastRenderer nodes={data.body} />}
        </article>
      </div>
    </div>
  );
}
