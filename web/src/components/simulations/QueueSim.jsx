import { useRef, useState } from 'react';
import { useTicker, SimControls, Slider, Assumptions, arrivals, Sparkline } from './common.jsx';

const MEMORY_LIMIT = 400; // jobs that fit in memory before spilling to disk
const init = () => ({ queue: 0, processed: 0, rejected: 0, history: [], retryPool: 0, t: 0 });

export default function QueueSim() {
  const [produce, setProduce] = useState(60);
  const [consumers, setConsumers] = useState(3);
  const [perConsumer, setPerConsumer] = useState(15);
  const [backPressure, setBackPressure] = useState(true);
  const [maxQueue, setMaxQueue] = useState(150);
  const [backoff, setBackoff] = useState(true);
  const [running, setRunning] = useState(true);
  const s = useRef(init());
  const carry = useRef({ value: 0 });
  const [, force] = useState(0);

  useTicker(
    (dt) => {
      const st = s.current;
      st.t += dt;
      let incoming = arrivals(produce, dt, carry.current);
      // Rejected clients retry later; with exponential backoff they trickle back slowly.
      const retrying = Math.min(st.retryPool, Math.ceil(st.retryPool * (backoff ? 0.05 : 0.6) * dt * 10));
      st.retryPool -= retrying;
      incoming += retrying;
      for (let i = 0; i < incoming; i++) {
        if (backPressure && st.queue >= maxQueue) {
          st.rejected++;
          st.retryPool++;
        } else st.queue++;
      }
      // Beyond memory, workers slow down (disk reads, cache misses).
      const slowdown = st.queue > MEMORY_LIMIT ? 0.5 : 1;
      const capacity = consumers * perConsumer * dt * slowdown;
      const done = Math.min(st.queue, capacity);
      st.queue -= done;
      st.processed += done;
      st.history.push(st.queue);
      if (st.history.length > 150) st.history.shift();
      force((x) => x + 1);
    },
    running,
    100,
  );

  const st = s.current;
  const capacity = consumers * perConsumer;
  const waitSeconds = capacity ? st.queue / capacity : Infinity;
  return (
    <div className="sim">
      <div className="sim-panel card">
        <div className="sim-sliders">
          <Slider label="Producers: jobs/s" value={produce} min={5} max={200} step={5} onChange={setProduce} />
          <Slider label="Consumers (workers)" value={consumers} min={1} max={10} onChange={setConsumers} />
          <Slider label="Jobs/s per worker" value={perConsumer} min={1} max={40} onChange={setPerConsumer} />
          <Slider label="Max queue size" value={maxQueue} min={20} max={400} step={10} onChange={setMaxQueue} />
        </div>
        <div className="btn-row">
          <label className="checkbox">
            <input type="checkbox" checked={backPressure} onChange={(e) => setBackPressure(e.target.checked)} /> Back pressure (limit queue size, reply 503)
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={backoff} onChange={(e) => setBackoff(e.target.checked)} /> Clients retry with exponential backoff
          </label>
        </div>
        <SimControls running={running} onToggle={() => setRunning((r) => !r)} onReset={() => ((s.current = init()), force((x) => x + 1))} />
      </div>
      <div className="flow">
        <div className="flow-node">Producers {produce}/s</div>
        <div className="flow-arrow">→</div>
        <div className={`flow-node accent${st.queue > MEMORY_LIMIT ? ' danger' : ''}`}>
          Queue <span className="tabular">{Math.round(st.queue)}</span>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          {consumers} workers <span className="faint">{capacity}/s</span>
        </div>
      </div>
      <div className="card" style={{ padding: 12 }}>
        <div className="rail-label">Queue length over time</div>
        <Sparkline values={st.history.length ? st.history : [0]} max={Math.max(MEMORY_LIMIT * 1.1, ...st.history)} danger={MEMORY_LIMIT} label="Queue length over time" />
        <div className="faint" style={{ fontSize: 12 }}>Dashed line: memory limit ({MEMORY_LIMIT} jobs). Above it, processing slows down.</div>
      </div>
      <div className="out-grid">
        <div className="out">
          <div className="out-label">Throughput vs demand</div>
          <div className="out-value tabular">
            {capacity} / {produce} jobs/s
          </div>
          <div className="out-sub">{capacity < produce ? 'Bottleneck: consumers too slow' : 'Consumers keep up'}</div>
        </div>
        <div className="out">
          <div className="out-label">Wait for a new job</div>
          <div className="out-value tabular">{Number.isFinite(waitSeconds) ? `${waitSeconds.toFixed(1)} s` : '∞'}</div>
        </div>
        <div className="out">
          <div className="out-label">Processed</div>
          <div className="out-value tabular">{Math.round(st.processed).toLocaleString()}</div>
        </div>
        <div className="out">
          <div className="out-label">Rejected (HTTP 503)</div>
          <div className="out-value tabular">{st.rejected.toLocaleString()}</div>
          <div className="out-sub">{st.retryPool} clients waiting to retry</div>
        </div>
      </div>
      <p className="sim-insight">
        Set producers above worker capacity. Without back pressure the queue grows past memory and everything slows down; with back pressure the queue stays bounded, jobs already
        queued keep good response times, and overflow clients get <strong>HTTP 503</strong> and retry — ideally with <strong>exponential backoff</strong>, as the primer's back pressure
        lesson describes.
      </p>
      <Assumptions>
        <li>Jobs are identical; workers process a fixed number per second.</li>
        <li>Crossing the memory limit halves throughput to illustrate disk spill; real degradation varies.</li>
        <li>Backoff is modelled as a slow retry trickle, not per-client timers.</li>
      </Assumptions>
    </div>
  );
}
