import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Boxes, Clock, Download, Eye, EyeOff, TriangleAlert, CircleCheck, FlaskConical, GitBranch, FileCode2 } from 'lucide-react';
import { getItemByRoute, loadItem, neighbours } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { useAsync } from '../hooks/useContent.js';
import { HastRenderer } from '../components/markdown/HastRenderer.jsx';
import { CodeBlock } from '../components/markdown/CodeBlock.jsx';
import { LearnLayout } from '../components/learning/LearnLayout.jsx';
import { useStudyTimer, StudyTimerWidget } from '../components/learning/StudyTimer.jsx';
import { Breadcrumbs, BookmarkButton, CompleteButton, SourceNote, SupplementaryBanner, PrevNext, ItemLink, NotesPanel } from '../components/learning/LessonParts.jsx';
import { PrintButton } from '../components/learning/StudyTools.jsx';
import { DifficultyBadge, Loading, Tabs, SupplementaryBadge, useDocumentTitle, LoadError } from '../components/common/ui.jsx';
import NotFound from './NotFound.jsx';

export default function OodProblem() {
  const { slug } = useParams();
  const item = getItemByRoute(`/ood/${slug}`);
  if (!item) return <NotFound what="OOD problem" />;
  return <OodView key={item.id} item={item} />;
}

function OodView({ item }) {
  const { progress, repo } = useProgress();
  const [params, setParams] = useSearchParams();
  const lld = item.origin === 'awesome-lld';
  const pattern = item.lld?.kind === 'pattern';
  const practice = params.get('practice') === '1' && !pattern;
  const { data, loading, error } = useAsync(() => loadItem(item.id), [item.id]);
  const timer = useStudyTimer(item.id);
  const { prev, next } = neighbours(item.id, progress.activePath);
  useDocumentTitle(item.title);
  useEffect(() => {
    repo.recordVisit(item.id);
  }, [item.id, repo]);

  const rail = (
    <div className="rail">
      <StudyTimerWidget timer={timer} totalSeconds={progress.lessons[item.id]?.studySeconds || 0} estimateLabel={`Solve ~${item.solvingMinutes} min · read ${item.readingMinutes} min`} />
      <div>
        <div className="rail-label">On this page</div>
        <ul className="toc-list">
          {tocEntries(item, lld, pattern).map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`}>{label}</a>
            </li>
          ))}
        </ul>
      </div>
      {item.related?.length > 0 && (
        <div>
          <div className="rail-label">Related concepts</div>
          <ul className="plain-list">
            {item.related.map((r) => (
              <li key={r}>
                <ItemLink id={r} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  return (
    <LearnLayout currentId={item.id} rail={rail}>
      <article className="learn-content">
        <header className="lesson-header">
          <Breadcrumbs trail={[{ label: 'Low-level design', to: '/ood' }, { label: item.title }]} />
          <h1>{item.title}</h1>
          <div className="item-meta">
            <DifficultyBadge level={item.difficulty} />
            <span>
              <Clock className="inline-icon" /> ~{item.solvingMinutes} min to solve · {item.readingMinutes} min to read
            </span>
            {item.codeCount > 0 && <span>{item.classCount} classes</span>}
            {lld && item.codeCount > 1 && <span>{item.codeCount} files</span>}
          </div>
          <div className="lesson-actions">
            <CompleteButton id={item.id} />
            <BookmarkButton id={item.id} type="ood" />
            {!pattern && (
              <button className={`btn btn-sm ${practice ? 'is-active' : ''}`} aria-pressed={practice} onClick={() => setParams(practice ? {} : { practice: '1' }, { replace: true })}>
                {practice ? <Eye /> : <EyeOff />} {practice ? 'Show solution' : 'Try it first (hide solution)'}
              </button>
            )}
            {item.notebook?.download && (
              <a className="btn btn-sm" href={item.notebook.download} download>
                <Download /> Notebook (.ipynb)
              </a>
            )}
          </div>
          <SourceNote item={item} />
          <div className="btn-row" style={{ marginTop: 10 }}>
            <PrintButton />
          </div>
        </header>
        <SupplementaryBanner item={item} />
        {loading && <Loading />}
        {error && <LoadError what="this problem" />}
        {data && (
          <>
            {data.attribution?.length > 0 && <HastRenderer nodes={data.attribution} className="prose attribution" />}
            {data.intro?.length > 0 && <HastRenderer nodes={data.intro} />}
            {data.constraints?.length > 0 && (
              <section id="constraints">
                <HastRenderer nodes={data.constraints} />
              </section>
            )}

            {pattern && data.other?.length > 0 && (
              <section id="note">
                <HastRenderer nodes={data.other} />
              </section>
            )}

            <KnownIssues item={item} />
            {item.implementation === 'none' || (item.implementation === 'complete' && (item.lld?.knownIssues || item.emptyFiles?.length)) ? null : item.implementation === 'partial' ? (
              <div className="callout callout-warning" style={{ margin: '18px 0' }}>
                <TriangleAlert aria-hidden="true" />
                <span>
                  <strong>Partial implementation in the {lld ? 'upstream' : 'original'} repository.</strong> These methods are stubs (<code>pass</code> or <code># ...</code>):{' '}
                  {item.stubMethods.map((m) => (
                    <code key={m} style={{ marginRight: 6 }}>
                      {m}
                    </code>
                  ))}
                  . They are shown exactly as written — completing them is a good exercise.
                </span>
              </div>
            ) : (
              <div className="callout callout-success" style={{ margin: '18px 0' }}>
                <CircleCheck aria-hidden="true" />
                <span>Every method in the {lld ? 'upstream' : 'original'} implementation has a body.</span>
              </div>
            )}

            {practice ? (
              <div className="empty" style={{ margin: '20px 0' }}>
                <EyeOff aria-hidden="true" />
                <h3>Solution hidden</h3>
                <p>
                  Design the classes, responsibilities and relationships yourself, write them in your notes below, then reveal the {lld ? 'class diagram, design notes' : 'original object model'} and code.
                </p>
                <button className="btn btn-primary" onClick={() => setParams({}, { replace: true })}>
                  <Eye /> Reveal solution
                </button>
              </div>
            ) : (
              <>
                {lld && !pattern && data.other?.length > 0 && (
                  <section id="design">
                    <HastRenderer nodes={data.other} />
                  </section>
                )}
                {data.files.length > 0 && <ObjectModel files={data.files} />}
                {data.files.length > 0 && <Implementation files={data.files} lld={lld} />}
                {data.fixed && <CorrectedVersion fixed={data.fixed} upstreamCode={data.files.length > 0} />}
                {!lld && data.other?.length > 0 && <HastRenderer nodes={data.other} />}
              </>
            )}
            <div className="callout" style={{ marginTop: 18 }}>
              <FlaskConical aria-hidden="true" />
              <span>
                {lld
                  ? item.codeCount > 0
                    ? `The upstream repository does not include tests for this code. It is shown exactly as published and is never run on this site.${item.fixedVersion ? ' The corrected version ends with assertions that check each fix; they pass with Python 3.10+.' : ''}`
                    : item.fixedVersion
                      ? 'There is no upstream code for this pattern. The example above was written for this site and ends with assertions that pass with Python 3.10+.'
                      : 'There is no upstream code for this page.'
                  : item.supplementary
                  ? 'The solution file includes a runnable __main__ block with assertions that exercise the main flows (verified with Python when the content was built).'
                  : 'The repository does not include tests for this problem.'}
              </span>
            </div>
            <div id="notes" style={{ marginTop: 18 }}>
              <NotesPanel id={item.id} label="Your design notes" placeholder="Classes, responsibilities, relationships, design principles…" />
            </div>
          </>
        )}
        <footer className="lesson-footer">
          <PrevNext prev={prev} next={next} />
        </footer>
      </article>
    </LearnLayout>
  );
}

function tocEntries(item, lld, pattern) {
  if (pattern)
    return [
      ['note', 'The pattern'],
      ...(item.codeCount > 0 ? [['object-model', 'Object model'], ['implementation', 'Example code']] : []),
      ...(item.fixedVersion ? [['corrected', item.codeCount > 0 ? 'Corrected version' : 'Example code']] : []),
      ['notes', 'Your notes'],
    ];
  if (lld)
    return [
      ['constraints', 'Requirements'],
      ['design', 'Class diagram & design'],
      ['object-model', 'Object model'],
      ['implementation', 'Implementation'],
      ['notes', 'Your notes'],
    ];
  return [
    ['constraints', 'Constraints & assumptions'],
    ['object-model', 'Object model'],
    ['implementation', 'Implementation'],
    ['notes', 'Your notes'],
  ];
}

// Known problems in an upstream LLD example (the pattern note explains each one). The code is never modified.
const ISSUE_TEXT = {
  missing: 'The upstream repository has no example code for this pattern.',
  broken: 'This upstream example does not run as published (the note above says what fails and how to fix it). It is shown unmodified.',
  flawed: 'This upstream example runs but has flaws that the note above points out. It is shown unmodified.',
};
function KnownIssues({ item }) {
  const kind = item.lld?.knownIssues;
  const empty = item.emptyFiles || [];
  if (!kind && !empty.length) return null;
  return (
    <div className="callout callout-warning" style={{ margin: '18px 0' }} role="note">
      <TriangleAlert aria-hidden="true" />
      <span>
        <strong>Known issues in this example.</strong> {kind ? ISSUE_TEXT[kind] : 'The code is shown exactly as published upstream.'}
        {item.fixedVersion && (kind === 'missing' ? ' An example written for this site is shown instead.' : ' A corrected version written for this site follows the upstream code.')}
        {empty.length > 0 && (
          <>
            {' '}
            {empty.length === 1 ? 'This file is' : 'These files are'} empty upstream:{' '}
            {empty.map((f) => (
              <code key={f} style={{ marginRight: 6 }}>
                {f}
              </code>
            ))}
          </>
        )}
      </span>
    </div>
  );
}

// Our own corrected version of a flawed upstream pattern example (web/supplementary/lld-patterns/<pattern>.py).
function CorrectedVersion({ fixed, upstreamCode }) {
  return (
    <section id="corrected" style={{ marginTop: 28 }}>
      <h2 style={{ fontSize: 20, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <CircleCheck className="inline-icon" /> {upstreamCode ? 'Corrected version' : 'Example code'}{' '}
        <SupplementaryBadge title="Written for The Design Desk. Not part of awesome-low-level-design." />
      </h2>
      <p className="muted" style={{ fontSize: 14, marginBottom: 8 }}>
        {upstreamCode
          ? 'Written for The Design Desk from the upstream example above (so it is also GPL-3.0). It keeps the same scenario and class names where they were not the problem, in one file you can run.'
          : 'Written for The Design Desk, because the upstream repository has no code for this pattern. One file you can run.'}
      </p>
      {fixed.changes.length > 0 && (
        <>
          <h3 style={{ fontSize: 15.5, margin: '12px 0 6px' }}>{upstreamCode ? 'What changed' : 'About this example'}</h3>
          <ul className="prose" style={{ fontSize: 14.5, margin: '0 0 8px' }}>
            {fixed.changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </>
      )}
      <CodeBlock node={fixed.code} fileName={fixed.path} download={fixed.download} defaultExpanded />
    </section>
  );
}

function ObjectModel({ files }) {
  const classes = files.flatMap((f) => f.classes.map((c) => ({ ...c, file: f.name })));
  const edges = classes.flatMap((c) => c.bases.filter((b) => b !== 'Enum' && b !== 'ABCMeta').map((b) => ({ from: c.name, to: b })));
  return (
    <section id="object-model" className="prose" style={{ marginTop: 8 }}>
      <h2 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        Object model <SupplementaryBadge title="Derived automatically from the class and method declarations in the original Python file. Not written by the original author." />
      </h2>
      <p className="muted" style={{ fontSize: 14 }}>
        Classes and responsibilities extracted from the original code (declarations only).
      </p>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Table: classes in the object model">
        <table>
          <thead>
            <tr>
              <th>Class</th>
              <th>Inherits</th>
              <th>Responsibilities (methods)</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {classes.map((c) => (
              <tr key={c.file + c.name}>
                <td>
                  <code>{c.name}</code>
                  {c.abstract && (
                    <div className="faint" style={{ fontSize: 12 }}>
                      abstract
                    </div>
                  )}
                </td>
                <td>{c.bases.length ? c.bases.map((b) => <code key={b}>{b}</code>) : '—'}</td>
                <td>
                  {c.enumMembers.length ? (
                    <span className="muted">Values: {c.enumMembers.join(', ')}</span>
                  ) : (
                    c.methods
                      .filter((m) => m.name !== '__init__')
                      .map((m, mi) => (
                        <code key={`${m.name}-${mi}`} style={{ marginRight: 6, display: 'inline-block', opacity: m.stub ? 0.6 : 1 }} title={m.stub ? 'Stub in the original code' : undefined}>
                          {m.name}({m.params.join(', ')}){m.stub ? ' *' : ''}
                        </code>
                      ))
                  )}
                </td>
                <td style={{ fontSize: 13 }}>{c.attributes.join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edges.length > 0 && (
        <>
          <h3>
            <GitBranch className="inline-icon" /> Inheritance relationships
          </h3>
          <ul>
            {edges.map((e) => (
              <li key={e.from + e.to}>
                <code>{e.from}</code> is a <code>{e.to}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="faint" style={{ fontSize: 12.5 }}>
        * stub method (no implementation in the original).
      </p>
    </section>
  );
}

function Implementation({ files, lld }) {
  const versions = files.flatMap((f) => [
    {
      id: `py:${f.name}`, label: f.name, node: f.code, file: f.path, download: f.download,
      note: lld ? (f.empty ? "Empty file in the upstream repository" : "Unmodified from upstream") : f.matchesNotebook === false ? 'The .py file in the repository' : f.matchesNotebook === null ? 'The solution file' : 'Identical to the notebook cell',
    },
    ...(f.notebookCode ? [{ id: `nb:${f.name}`, label: `${f.name} (notebook version)`, node: f.notebookCode, file: `${f.name} — %%writefile cell in the notebook`, note: 'The version written by the notebook cell, which differs from the .py file' }] : []),
  ]);
  const [tab, setTab] = useState(versions[0].id);
  const v = versions.find((x) => x.id === tab) || versions[0];
  return (
    <section id="implementation" style={{ marginTop: 24 }}>
      <h2 style={{ fontSize: 20, marginBottom: 6 }}>
        <Boxes className="inline-icon" /> {lld ? 'Python implementation (upstream)' : 'Original implementation'}
      </h2>
      {files.some((f) => f.notebookCode) && (
        <p className="muted" style={{ fontSize: 13.5, marginBottom: 8 }}>
          The notebook and the <code>.py</code> file differ in the repository, so both are shown separately.
        </p>
      )}
      {versions.length > 4 ? (
        <div className="file-chips" role="group" aria-label={`Files (${versions.length})`}>
          {versions.map((x) => (
            <button key={x.id} type="button" className="file-chip" aria-pressed={x.id === v.id} onClick={() => setTab(x.id)}>
              <FileCode2 aria-hidden="true" /> {x.label}
            </button>
          ))}
        </div>
      ) : (
        <Tabs tabs={versions.map((x) => ({ id: x.id, label: x.label }))} value={tab} onChange={setTab} label="Code versions" />
      )}
      <p className="faint" style={{ fontSize: 12.5, margin: '8px 0 0' }}>
        {v.note}
      </p>
      <CodeBlock node={v.node} fileName={v.file} download={v.download} defaultExpanded />
    </section>
  );
}
