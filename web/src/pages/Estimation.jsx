import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Calculator } from 'lucide-react';
import { loadEstimation } from '../content/catalog.js';
import { useAsync, useHashScroll } from '../hooks/useContent.js';
import { useProgress } from '../context/ProgressContext.jsx';
import { EstimationCard } from '../components/practice/EstimationCard.jsx';
import { EmptyState, Loading, Segmented, SupplementaryBadge, useDocumentTitle, LoadError } from '../components/common/ui.jsx';

export default function Estimation() {
  useDocumentTitle('Estimation practice');
  const { data, loading, error } = useAsync(() => loadEstimation(), []);
  const { progress } = useProgress();
  const [params] = useSearchParams();
  const only = params.get('exercise');
  const [level, setLevel] = useState('all');
  const [status, setStatus] = useState('all');
  useHashScroll(Boolean(data));
  const list = useMemo(() => {
    const all = data?.exercises || [];
    return all.filter((e) => (!only || e.id === only) && (level === 'all' || e.level === level) && (status === 'all' || (status === 'solved' ? progress.estimation[e.id]?.correct : !progress.estimation[e.id]?.correct)));
  }, [data, only, level, status, progress.estimation]);
  const solved = (data?.exercises || []).filter((e) => progress.estimation[e.id]?.correct).length;
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div className="eyebrow" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          Practice <SupplementaryBadge title="Exercises written for this platform." />
        </div>
        <h1>Back-of-the-envelope practice</h1>
        <p>
          Estimate first, then check. Answers are accepted within a tolerance because estimation is about the right order of magnitude. Each exercise has a fully worked answer.
          Use the <a href="/toolkit/capacity">capacity calculator</a> and the <a href="/toolkit/latency">latency explorer</a> for reference.
        </p>
      </header>
      {loading && <Loading />}
      {error && <LoadError what="the exercises" />}
      {data && !data.exercises.length && (
        <EmptyState icon={Calculator} title="No exercises yet">
          The exercise bank is generated from web/supplementary/data/estimation.json.
        </EmptyState>
      )}
      {data && data.exercises.length > 0 && (
        <>
          <div className="toolbar">
            <Segmented label="Level" value={level} onChange={setLevel} options={[{ value: 'all', label: 'All' }, { value: 'beginner', label: 'Beginner' }, { value: 'intermediate', label: 'Intermediate' }, { value: 'advanced', label: 'Advanced' }]} />
            <Segmented label="Status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'open', label: 'Unsolved' }, { value: 'solved', label: 'Solved' }]} />
            <span className="muted" style={{ fontSize: 13 }}>
              {solved} of {data.exercises.length} solved
            </span>
            {only && (
              <a className="btn btn-sm" href="/practice/estimation">
                Show all exercises
              </a>
            )}
          </div>
          <div className="grid" style={{ gap: 14 }}>
            {list.map((e) => (
              <div key={e.id} id={e.id}>
                <EstimationCard exercise={e} />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
