import { useEffect, useRef, useState } from 'react';
import { Database, Pencil, BookOpen, Zap, RotateCcw } from 'lucide-react';
import { Slider, Assumptions } from './common.jsx';
import { Segmented } from '../common/ui.jsx';

const initial = () => ({ primary: { value: 0, up: true }, replicas: [0, 0, 0], inflight: [], log: [], nextValue: 1, stale: 0, reads: 0, lost: 0, writes: 0, writeLatency: [] });

export default function ReplicationSim() {
  const [mode, setMode] = useState('async');
  const [lag, setLag] = useState(1500);
  const [replicaCount, setReplicaCount] = useState(2);
  const [, force] = useState(0);
  const st = useRef(initial());
  const log = (msg, kind = '') => {
    st.current.log = [{ t: new Date().toLocaleTimeString(), msg, kind }, ...st.current.log].slice(0, 12);
  };

  useEffect(() => {
    const id = setInterval(() => {
      const s = st.current;
      const now = Date.now();
      const due = s.inflight.filter((f) => f.at <= now);
      if (due.length) {
        for (const f of due) {
          s.replicas[f.replica] = Math.max(s.replicas[f.replica], f.value);
          if (mode === 'async') log(`Replica ${f.replica + 1} applied value ${f.value}`);
        }
        s.inflight = s.inflight.filter((f) => f.at > now);
        force((x) => x + 1);
      }
    }, 100);
    return () => clearInterval(id);
  }, [mode]);

  const write = () => {
    const s = st.current;
    if (!s.primary.up) {
      log('Write rejected: primary is down (read-only until a replica is promoted)', 'bad');
      force((x) => x + 1);
      return;
    }
    const v = s.nextValue++;
    s.primary.value = v;
    s.writes++;
    const delays = Array.from({ length: replicaCount }, () => lag * (0.6 + Math.random() * 0.8));
    if (mode === 'sync') {
      // The write is acknowledged only after every replica applied it.
      const wait = Math.max(...delays);
      delays.forEach((_, r) => (s.replicas[r] = v));
      s.writeLatency.push(wait);
      log(`Write ${v} acknowledged after ${Math.round(wait)} ms (waited for ${replicaCount} replicas)`, 'good');
    } else {
      delays.forEach((d, r) => s.inflight.push({ replica: r, value: v, at: Date.now() + d }));
      s.writeLatency.push(5);
      log(`Write ${v} acknowledged immediately; replicating in the background`, 'good');
    }
    force((x) => x + 1);
  };
  const read = (r) => {
    const s = st.current;
    s.reads++;
    const got = s.replicas[r];
    const latest = s.primary.up ? s.primary.value : Math.max(...s.replicas);
    if (got < s.primary.value) {
      s.stale++;
      log(`Read from replica ${r + 1} returned ${got} — STALE (latest is ${s.primary.value})`, 'bad');
    } else log(`Read from replica ${r + 1} returned ${got} (up to date)`, 'good');
    void latest;
    force((x) => x + 1);
  };
  const failPrimary = () => {
    const s = st.current;
    if (!s.primary.up) {
      // Promote the most up-to-date replica.
      const best = Math.max(...s.replicas.slice(0, replicaCount));
      const lostWrites = s.primary.value - best;
      s.lost += lostWrites;
      s.primary = { value: best, up: true };
      s.inflight = [];
      log(`Replica promoted to primary with value ${best}${lostWrites ? ` — ${lostWrites} acknowledged write(s) LOST` : ''}`, lostWrites ? 'bad' : 'good');
    } else {
      s.primary.up = false;
      s.inflight = [];
      log('Primary failed. Writes not yet replicated are stranded.', 'bad');
    }
    force((x) => x + 1);
  };
  const s = st.current;
  const avgWrite = s.writeLatency.length ? s.writeLatency.reduce((a, b) => a + b, 0) / s.writeLatency.length : 0;

  return (
    <div className="sim">
      <div className="sim-panel card">
        <Segmented
          label="Replication mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'async', label: 'Asynchronous' },
            { value: 'sync', label: 'Synchronous' },
          ]}
        />
        <div className="sim-sliders">
          <Slider label="Replication delay" value={lag} min={100} max={5000} step={100} onChange={setLag} format={(v) => `${(v / 1000).toFixed(1)} s`} />
          <Slider label="Read replicas" value={replicaCount} min={1} max={3} onChange={setReplicaCount} />
        </div>
        <div className="btn-row">
          <button className="btn btn-sm btn-primary" onClick={write}>
            <Pencil /> Write next value
          </button>
          {Array.from({ length: replicaCount }, (_, r) => (
            <button key={r} className="btn btn-sm" onClick={() => read(r)}>
              <BookOpen /> Read replica {r + 1}
            </button>
          ))}
          <button className="btn btn-sm" onClick={failPrimary}>
            <Zap /> {s.primary.up ? 'Fail primary' : 'Promote a replica'}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => ((st.current = initial()), force((x) => x + 1))}>
            <RotateCcw /> Reset
          </button>
        </div>
      </div>
      <div className="repl-stage">
        <div className={`repl-node primary${s.primary.up ? '' : ' down'}`}>
          <Database aria-hidden="true" /> Primary (master)
          <strong className="tabular">{s.primary.up ? s.primary.value : 'DOWN'}</strong>
        </div>
        <div className="repl-links">
          {Array.from({ length: replicaCount }, (_, r) => {
            const pending = s.inflight.filter((f) => f.replica === r).length;
            const stale = s.replicas[r] < s.primary.value;
            return (
              <div key={r} className="repl-row">
                <span className={`repl-wire${pending ? ' busy' : ''}`}>{pending ? `${pending} in flight` : ''}</span>
                <div className={`repl-node${stale ? ' stale' : ''}`}>
                  <Database aria-hidden="true" /> Replica {r + 1}
                  <strong className="tabular">{s.replicas[r]}</strong>
                  {stale && <span className="badge badge-warning">behind</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="out-grid">
        <div className="out">
          <div className="out-label">Stale reads</div>
          <div className="out-value tabular">
            {s.stale}/{s.reads}
          </div>
        </div>
        <div className="out">
          <div className="out-label">Average write latency</div>
          <div className="out-value tabular">{Math.round(avgWrite)} ms</div>
          <div className="out-sub">{mode === 'sync' ? 'waits for the slowest replica' : 'acknowledged before replication'}</div>
        </div>
        <div className="out">
          <div className="out-label">Acknowledged writes lost</div>
          <div className="out-value tabular">{s.lost}</div>
          <div className="out-sub">after primary failure + promotion</div>
        </div>
      </div>
      <ol className="event-log" aria-label="Event log">
        {s.log.map((e, i) => (
          <li key={i} className={e.kind}>
            <span className="faint">{e.t}</span> {e.msg}
          </li>
        ))}
      </ol>
      <p className="sim-insight">
        Write a value, then read a replica straight away. With <strong>asynchronous</strong> replication you can read stale data (eventual consistency) and lose acknowledged writes if
        the primary fails before replicating — both listed in the primer's replication disadvantages. <strong>Synchronous</strong> replication avoids that at the cost of slower writes.
      </p>
      <Assumptions>
        <li>One primary (master) and up to three read replicas; replication delay varies ±40% per replica.</li>
        <li>Synchronous mode waits for all replicas; real systems often use quorums or semi-synchronous replication.</li>
        <li>Promotion picks the most up-to-date replica; conflict resolution and failure detection time are not modelled.</li>
      </Assumptions>
    </div>
  );
}
