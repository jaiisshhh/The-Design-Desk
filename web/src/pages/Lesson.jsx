import { useEffect, useMemo, useRef } from 'react';
import { useParams, Link } from 'react-router';
import { Focus, Minimize2, Clock } from 'lucide-react';
import { getItemByRoute, getModule, loadItem, neighbours } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { usePreferences } from '../context/PreferencesContext.jsx';
import { useUi } from '../context/UiContext.jsx';
import { useAsync, useHashScroll, useScrollRatio } from '../hooks/useContent.js';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { LearnLayout } from '../components/learning/LearnLayout.jsx';
import { TocList, useActiveHeading } from '../components/learning/TocRail.jsx';
import { useStudyTimer, StudyTimerWidget } from '../components/learning/StudyTimer.jsx';
import {
  Breadcrumbs, BookmarkButton, CompleteButton, RevisionToggle, SourceNote, SupplementaryBanner, Prerequisites, Takeaways, KnowledgeCheck, NotesPanel,
  RelatedTopics, ToolLinks, PrevNext, ItemMetaLine,
} from '../components/learning/LessonParts.jsx';
import { Loading, StatusIcon, useDocumentTitle } from '../components/common/ui.jsx';
import { useHighlights, HighlightsPanel, ReadAloud, PrintButton, WhereUsed } from '../components/learning/StudyTools.jsx';
import { statusOf } from '../services/stats.js';
import NotFound from './NotFound.jsx';

export default function Lesson() {
  const { moduleSlug, lessonSlug } = useParams();
  const item = getItemByRoute(`/learn/${moduleSlug}/${lessonSlug}`);
  if (!item) return <NotFound what="lesson" />;
  return <LessonView key={item.id} item={item} />;
}

function LessonView({ item }) {
  const { progress, repo } = useProgress();
  const { focusMode, setFocusMode } = usePreferences();
  const { toast } = useUi();
  const mod = getModule(item.moduleId);
  const { data, error, loading } = useAsync(() => loadItem(item.id), [item.id]);
  const { prev, next, index, total, inPath } = neighbours(item.id, progress.activePath);
  const lp = progress.lessons[item.id];
  const timer = useStudyTimer(item.id);
  const ratio = useScrollRatio();
  const toc = data?.toc || [];
  const ids = useMemo(() => toc.map((t) => t.id), [toc]);
  const active = useActiveHeading(ids);
  const hadHash = useHashScroll(Boolean(data));
  const restored = useRef(false);
  const articleRef = useRef(null);
  const { toolbar } = useHighlights(articleRef, item.id, Boolean(data));
  useDocumentTitle(item.title);

  useEffect(() => {
    repo.recordVisit(item.id);
  }, [item.id, repo]);

  // Restore the previous reading position (unless the URL targets a section).
  useEffect(() => {
    if (!data || restored.current || hadHash) return;
    restored.current = true;
    const pos = progress.lessons[item.id]?.readingPosition;
    if (pos && pos.ratio > 0.04 && pos.ratio < 0.98) {
      requestAnimationFrame(() => {
        const el = pos.anchor && document.getElementById(pos.anchor);
        if (el) el.scrollIntoView({ block: 'start' });
        else window.scrollTo({ top: pos.ratio * (document.documentElement.scrollHeight - window.innerHeight) });
        toast('Restored your reading position', { action: { label: 'Back to top', onClick: () => window.scrollTo({ top: 0 }) } });
      });
    }
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist reading position (throttled) — separate from completion.
  useEffect(() => {
    if (!data) return undefined;
    const t = setTimeout(() => repo.saveReadingPosition(item.id, { anchor: active, ratio }), 800);
    return () => clearTimeout(t);
  }, [ratio, active, data, item.id, repo]);

  useEffect(() => () => setFocusMode(false), [setFocusMode]);

  const status = statusOf(progress, item.id);
  const estimateLabel = `Estimated reading: ${item.readingMinutes} min`;

  const rail = (
    <div className="rail">
      <StudyTimerWidget timer={timer} totalSeconds={lp?.studySeconds || 0} estimateLabel={estimateLabel} />
      <div>
        <div className="rail-label">On this page</div>
        <TocList toc={toc} active={active} />
      </div>
      <div className="rail-progress">
        <div className="rail-label">Lesson</div>
        <div className="rail-status">
          <StatusIcon status={status} /> {status === 'completed' ? 'Completed' : status === 'in-progress' ? 'In progress' : 'Not started'}
        </div>
        <div className="rail-status muted">Read {Math.round(ratio * 100)}% of page</div>
        {inPath && (
          <div className="rail-status muted">
            Item {index + 1} of {total} in path
          </div>
        )}
      </div>
      <Prerequisites item={item} />
      <WhereUsed itemId={item.id} />
      <ToolLinks item={item} />
      <HighlightsPanel itemId={item.id} containerRef={articleRef} />
      <RelatedTopics item={item} />
      <div className="btn-row">
        <BookmarkButton id={item.id} />
      </div>
    </div>
  );

  return (
    <>
      <div className="reading-progress" style={{ width: `${ratio * 100}%` }} aria-hidden="true" />
      {focusMode && (
        <div className="focus-bar">
          <span className="title">
            {mod.title} › {item.title}
          </span>
          <StudyTimerWidget timer={timer} totalSeconds={lp?.studySeconds || 0} compact />
          {next && (
            <Link className="btn btn-sm" to={next.route}>
              Next
            </Link>
          )}
          <button className="btn btn-sm" onClick={() => setFocusMode(false)}>
            <Minimize2 /> Exit focus
          </button>
        </div>
      )}
      <LearnLayout currentId={item.id} toc={toc} activeHeading={active} rail={rail}>
        <article className="learn-content">
          <header className="lesson-header">
            <Breadcrumbs trail={[{ label: 'Learn', to: '/learn' }, { label: `${mod.number}. ${mod.title}`, to: `/learn/${mod.slug}` }, { label: item.title }]} />
            <h1>{item.title}</h1>
            <ItemMetaLine item={item} />
            <div className="lesson-actions">
              <CompleteButton id={item.id} />
              <BookmarkButton id={item.id} />
              <RevisionToggle id={item.id} />
              <button className="btn btn-sm" onClick={() => setFocusMode(!focusMode)} aria-pressed={focusMode}>
                <Focus /> Focus mode
              </button>
              <ReadAloud containerRef={articleRef} />
              <PrintButton />
            </div>
            <div className="lesson-timer-mobile">
              <StudyTimerWidget timer={timer} totalSeconds={lp?.studySeconds || 0} estimateLabel={estimateLabel} />
            </div>
            <SourceNote item={item} />
          </header>
          <SupplementaryBanner item={item} />

          {loading && <Loading label="Loading lesson…" />}
          {error && <p className="callout callout-warning">Could not load this lesson: {String(error.message)}</p>}
          {data && (
            <div ref={articleRef} className={item.supplementary ? 'supplementary-content' : 'original-content'} aria-label={item.supplementary ? 'Supplementary content written for this platform' : 'Original content from the System Design Primer'}>
              <HastRenderer nodes={data.body} />
            </div>
          )}

          {toolbar}
          <footer className="lesson-footer">
            <Takeaways item={item} />
            <KnowledgeCheck item={item} />
            <NotesPanel id={item.id} />
            <div className="lesson-complete-row">
              <div>
                <div style={{ fontWeight: 650 }}>Finished this lesson?</div>
                <div className="muted" style={{ fontSize: 13.5 }}>
                  <Clock className="inline-icon" /> Completion is your decision — the timer never marks lessons complete automatically.
                </div>
              </div>
              <CompleteButton id={item.id} large />
            </div>
            <PrevNext prev={prev} next={next} />
          </footer>
        </article>
      </LearnLayout>
    </>
  );
}
