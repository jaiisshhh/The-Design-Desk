import { Link } from 'react-router';
import { Activity, Bookmark, CalendarDays, CircleCheck, Clock, Flame, MessageSquare, Repeat, Target, History, LayoutDashboard } from 'lucide-react';
import { modules, catalog, getItem, problemItems, activePathFor, modulesOf, TRACKS } from '../content/catalog.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { scopeProgress, recommendNext, lastNDays, completionsOverTime, formatMinutes, humanSeconds, statusOf } from '../services/stats.js';
import { EmptyState, ProgressBar, Ring, StatusIcon, useDocumentTitle } from '../components/common/ui.jsx';
import { WeeklyGoals, WeakAreasCard, PracticeCard } from '../components/practice/DashboardCards.jsx';
import { interviewStatus } from './Interview.jsx';

export default function Dashboard() {
  useDocumentTitle('Dashboard');
  const { progress, repo } = useProgress();
  const all = catalog.items.map((i) => i.id);
  const overall = scopeProgress(progress, all, getItem);
  const path = activePathFor(progress, 'system-design');
  const pathProg = scopeProgress(progress, path.lessons, getItem);
  const studyStats = repo.getStudyStatistics();
  const next = recommendNext(progress, path.lessons, getItem);
  const last = progress.lastVisited ? getItem(progress.lastVisited.itemId) : null;
  const completedModules = modules.filter((m) => scopeProgress(progress, m.itemIds, getItem).pct === 100).length;
  const recentDone = Object.entries(progress.lessons)
    .filter(([, l]) => l.status === 'completed' && l.completedAt)
    .sort((a, b) => b[1].completedAt - a[1].completedAt)
    .slice(0, 6)
    .map(([id, l]) => ({ it: getItem(id), at: l.completedAt }))
    .filter((x) => x.it);
  const bookmarks = repo.getBookmarks().map((b) => getItem(b.id)).filter(Boolean).slice(0, 6);
  const attempted = problemItems.filter((p) => interviewStatus(progress, p.id) !== 'unattempted').length;
  const completedProblems = problemItems.filter((p) => interviewStatus(progress, p.id) === 'completed').length;
  const revision = Object.keys(progress.revisionTopics).map(getItem).filter(Boolean);
  const week = lastNDays(progress, 7);
  const days84 = lastNDays(progress, 84);
  const over = completionsOverTime(progress, 30);
  const byDiff = ['beginner', 'intermediate', 'advanced'].map((d) => ({ d, ...scopeProgress(progress, catalog.items.filter((i) => i.difficulty === d).map((i) => i.id), getItem) }));
  const isNew = !progress.lastVisited && overall.completed === 0 && studyStats.totalSeconds === 0;

  return (
    <div className="page">
      <header className="page-header">
        <div className="eyebrow">Personal dashboard</div>
        <h1>Your learning progress</h1>
        <p>Everything here is calculated from your own activity stored in this browser. Nothing is estimated or simulated.</p>
      </header>

      {isNew && (
        <div style={{ marginBottom: 20 }}>
          <EmptyState
            icon={LayoutDashboard}
            title="No activity yet"
            action={
              next && (
                <Link className="btn btn-primary" to={next.route}>
                  Start with “{next.title}”
                </Link>
              )
            }
          >
            Open a lesson to start the study timer. Completion, study time, streaks and charts will appear here as you learn.
          </EmptyState>
        </div>
      )}

      <section className="dash-top">
        <div className="card dash-overall">
          <Ring value={overall.pct} size={96} />
          <div>
            <div className="stat-value">{overall.pct}%</div>
            <div className="stat-label">Overall completion</div>
            <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
              {overall.completed} completed · {overall.remaining} remaining · {completedModules}/{modules.length} modules
            </div>
            <div className="muted" style={{ fontSize: 13 }}>Time-weighted: {overall.timeWeightedPct}%</div>
          </div>
        </div>
        <div className="stat-grid">
          <Stat icon={Clock} value={humanSeconds(studyStats.totalSeconds)} label="Total study time" />
          <Stat icon={Activity} value={humanSeconds(studyStats.todaySeconds)} label="Today" />
          <Stat icon={CalendarDays} value={humanSeconds(studyStats.weekSeconds)} label="Last 7 days" />
          <Stat icon={Flame} value={`${studyStats.streakDays} d`} label="Current streak" />
          <Stat icon={Target} value={formatMinutes(pathProg.remainingMinutes)} label={`Remaining in "${path.title}"`} />
          <Stat icon={MessageSquare} value={`${attempted}/${problemItems.length}`} label={`Problems attempted (${completedProblems} completed)`} />
        </div>
      </section>

      <div className="dash-grid">
        <WeeklyGoals />
        <WeakAreasCard />
        <PracticeCard />
        <section className="card">
          <h2 className="dash-h">Current path</h2>
          <div style={{ fontWeight: 650 }}>{path.title}</div>
          <div style={{ margin: '10px 0' }}>
            <ProgressBar value={pathProg.pct} label={`${pathProg.completed}/${pathProg.total} items`} />
          </div>
          {next && (
            <Link to={next.route} className="next-up">
              <span className="eyebrow">Recommended next</span>
              <span className="next-up-title">{next.title}</span>
            </Link>
          )}
          {last && (
            <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
              <History className="inline-icon" /> Last studied: <Link to={last.route}>{last.title}</Link>
            </p>
          )}
        </section>

        <section className="card">
          <h2 className="dash-h">Weekly study activity</h2>
          <BarChart data={week.map((d) => ({ label: d.date.toLocaleDateString(undefined, { weekday: 'short' }), value: d.seconds / 60 }))} unit="min" />
        </section>

        <section className="card dash-wide">
          <h2 className="dash-h">Module completion</h2>
          {['system-design', 'lld'].map((track) => (
          <div key={track} className="module-bars" style={{ marginBottom: 14 }}>
            <h3 className="dash-subh">{TRACKS[track].title}</h3>
            {modulesOf(track).map((m) => {
              const pr = scopeProgress(progress, m.itemIds, getItem);
              return (
                <Link key={m.id} to={`/learn/${m.slug}`} className="module-bar">
                  <span className="module-bar-label">
                    {m.number}. {m.title}
                  </span>
                  <span className="module-bar-track">
                    <span style={{ width: `${pr.pct}%` }} />
                  </span>
                  <span className="tabular faint" style={{ fontSize: 12, width: 44, textAlign: 'right' }}>
                    {pr.completed}/{pr.total}
                  </span>
                </Link>
              );
            })}
          </div>
          ))}
        </section>

        <section className="card dash-wide">
          <h2 className="dash-h">Learning activity — last 12 weeks</h2>
          <Heatmap days={days84} />
        </section>

        <section className="card">
          <h2 className="dash-h">Progress over time (30 days)</h2>
          <LineChart data={over.map((d) => d.completed)} total={overall.total} />
        </section>

        <section className="card">
          <h2 className="dash-h">Completion by difficulty</h2>
          <div style={{ display: 'grid', gap: 12 }}>
            {byDiff.map((d) => (
              <ProgressBar key={d.d} value={d.pct} label={`${d.d[0].toUpperCase()}${d.d.slice(1)} — ${d.completed}/${d.total}`} />
            ))}
          </div>
        </section>

        <section className="card">
          <h2 className="dash-h">
            <CircleCheck className="inline-icon" /> Recently completed
          </h2>
          {recentDone.length ? (
            <ul className="plain-list">
              {recentDone.map(({ it, at }) => (
                <li key={it.id} className="dash-li">
                  <Link to={it.route}>{it.title}</Link>
                  <span className="faint">{new Date(at).toLocaleDateString()}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted dash-empty">Lessons you mark as complete will appear here.</p>
          )}
        </section>

        <section className="card">
          <h2 className="dash-h">
            <Bookmark className="inline-icon" /> Bookmarks
          </h2>
          {bookmarks.length ? (
            <ul className="plain-list">
              {bookmarks.map((it) => (
                <li key={it.id}>
                  <Link to={it.route}>{it.title}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted dash-empty">Use the bookmark button on any lesson or problem.</p>
          )}
          <Link className="btn btn-sm btn-ghost" to="/bookmarks" style={{ marginTop: 8 }}>
            All bookmarks
          </Link>
        </section>

        <section className="card">
          <h2 className="dash-h">
            <Repeat className="inline-icon" /> Marked for revision
          </h2>
          {revision.length ? (
            <ul className="plain-list">
              {revision.map((it) => (
                <li key={it.id}>
                  <StatusIcon status={statusOf(progress, it.id)} size={14} /> <Link to={it.route}>{it.title}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted dash-empty">Use “Mark for revision” on a lesson to collect topics to review.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ icon: Icon, value, label }) {
  return (
    <div className="stat">
      <Icon className="inline-icon faint" aria-hidden="true" />
      <span className="stat-value" style={{ fontSize: 20 }}>
        {value}
      </span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

export function BarChart({ data, unit }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const total = data.reduce((a, d) => a + d.value, 0);
  return (
    <figure className="bar-chart" aria-label={`Bar chart, total ${Math.round(total)} ${unit}`}>
      <div className="bars">
        {data.map((d, i) => (
          <div key={i} className="bar-col" title={`${d.label}: ${Math.round(d.value)} ${unit}`}>
            <span className="bar-val tabular">{d.value >= 1 ? Math.round(d.value) : ''}</span>
            <span className="bar" style={{ height: `${(d.value / max) * 100}%` }} />
            <span className="bar-label">{d.label}</span>
          </div>
        ))}
      </div>
      {total === 0 && <figcaption className="muted dash-empty">No study time recorded this week.</figcaption>}
    </figure>
  );
}

function Heatmap({ days }) {
  const max = Math.max(1, ...days.map((d) => d.seconds));
  const level = (s) => (s <= 0 ? 0 : s < max * 0.25 ? 1 : s < max * 0.5 ? 2 : s < max * 0.75 ? 3 : 4);
  // Align columns to weeks (Mon first)
  const pad = (days[0].date.getDay() + 6) % 7;
  const cells = [...Array(pad).fill(null), ...days];
  const active = days.filter((d) => d.seconds > 0).length;
  return (
    <div>
      <div className="heatmap" role="img" aria-label={`Study activity heatmap: ${active} active days in the last 12 weeks`}>
        {cells.map((d, i) => (d ? <span key={i} className={`hm l${level(d.seconds)}`} title={`${d.key}: ${humanSeconds(d.seconds)}`} /> : <span key={i} className="hm empty" />))}
      </div>
      <div className="heatmap-legend">
        <span>{active} active days</span>
        <span style={{ flex: 1 }} />
        Less {[0, 1, 2, 3, 4].map((l) => <span key={l} className={`hm l${l}`} />)} More
      </div>
    </div>
  );
}

function LineChart({ data, total }) {
  const w = 320;
  const h = 120;
  const max = Math.max(1, ...data);
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - (v / max) * (h - 10) - 5}`).join(' ');
  if (!data.some((v) => v > 0)) return <p className="muted dash-empty">Your cumulative completions will be charted once you complete a lesson.</p>;
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${w} ${h}`} className="line-chart" role="img" aria-label={`Cumulative completed items over 30 days, now ${data[data.length - 1]} of ${total}`}>
        <polyline points={`0,${h} ${pts} ${w},${h}`} className="area" />
        <polyline points={pts} className="line" />
      </svg>
      <figcaption className="muted" style={{ fontSize: 12.5, display: 'flex', justifyContent: 'space-between' }}>
        <span>30 days ago</span>
        <span>
          {data[data.length - 1]} of {total} items completed
        </span>
        <span>today</span>
      </figcaption>
    </figure>
  );
}
