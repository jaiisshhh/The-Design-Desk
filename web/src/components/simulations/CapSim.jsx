import { useState } from 'react';
import { Unplug, Plug, Pencil, BookOpen, RotateCcw } from 'lucide-react';
import { Assumptions } from './common.jsx';
import { Segmented } from '../common/ui.jsx';

const init = () => ({ n1: { value: 1 }, n2: { value: 1 }, pendingToN2: null, log: [] });

export default function CapSim() {
  const [mode, setMode] = useState('CP');
  const [partitioned, setPartitioned] = useState(false);
  const [s, setS] = useState(init);
  const add = (state, msg, kind) => ({ ...state, log: [{ msg, kind, t: new Date().toLocaleTimeString() }, ...state.log].slice(0, 10) });

  const write = () =>
    setS((st) => {
      const v = Math.max(st.n1.value, st.n2.value) + 1;
      if (!partitioned) return add({ ...st, n1: { value: v }, n2: { value: v } }, `Client A wrote ${v} to N1; replicated to N2. Both nodes agree.`, 'good');
      if (mode === 'CP') return add(st, `Client A tried to write ${v} to N1, but N1 cannot replicate to N2 → write rejected (error/timeout). Consistency kept, availability lost.`, 'bad');
      return add({ ...st, n1: { value: v }, pendingToN2: v }, `Client A wrote ${v} to N1 (accepted). N2 cannot hear about it until the partition heals.`, 'warn');
    });
  const readN2 = () =>
    setS((st) => {
      if (!partitioned) return add(st, `Client B read ${st.n2.value} from N2 — the most recent write.`, 'good');
      if (mode === 'CP') return add(st, 'Client B read from N2: N2 cannot confirm it has the latest value → timeout error. Consistent, not available.', 'bad');
      const stale = st.n2.value < st.n1.value;
      return add(st, `Client B read ${st.n2.value} from N2 — ${stale ? `STALE (N1 has ${st.n1.value})` : 'happens to be current'}. Available, not consistent.`, stale ? 'warn' : 'good');
    });
  const togglePartition = () => {
    if (partitioned) {
      setS((st) => {
        const v = Math.max(st.n1.value, st.n2.value);
        return add({ ...st, n1: { value: v }, n2: { value: v }, pendingToN2: null }, `Partition healed. ${st.pendingToN2 ? `N2 catches up to ${v} (eventual consistency).` : 'Nodes already agree.'}`, 'good');
      });
      setPartitioned(false);
    } else {
      setS((st) => add(st, 'Network partition: N1 and N2 can no longer communicate.', 'warn'));
      setPartitioned(true);
    }
  };

  return (
    <div className="sim">
      <div className="callout callout-info" style={{ marginBottom: 12 }}>
        <span>
          CAP is <strong>not</strong> a general "pick any two" menu. The primer's point: networks aren't reliable, so partition tolerance is required, and the real trade-off appears{' '}
          <strong>during a partition</strong> — refuse requests to stay consistent (CP) or answer with possibly stale data to stay available (AP). Without a partition this demo gives
          both.
        </span>
      </div>
      <div className="sim-panel card">
        <Segmented
          label="System behaviour during a partition"
          value={mode}
          onChange={(m) => (setMode(m), setS((st) => add(st, `Switched to ${m}.`, '')))}
          options={[
            { value: 'CP', label: 'CP — consistency' },
            { value: 'AP', label: 'AP — availability' },
          ]}
        />
        <div className="btn-row">
          <button className="btn btn-sm btn-primary" onClick={write}>
            <Pencil /> Client A: write to N1
          </button>
          <button className="btn btn-sm" onClick={readN2}>
            <BookOpen /> Client B: read from N2
          </button>
          <button className={`btn btn-sm ${partitioned ? 'is-active' : ''}`} onClick={togglePartition}>
            {partitioned ? <Plug /> : <Unplug />} {partitioned ? 'Heal partition' : 'Cut the network'}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => (setS(init()), setPartitioned(false))}>
            <RotateCcw /> Reset
          </button>
        </div>
      </div>
      <div className="cap-stage">
        <div className="cap-node">
          <span className="faint">Client A</span>
          <div className="repl-node primary">
            N1 <strong className="tabular">{s.n1.value}</strong>
          </div>
        </div>
        <div className={`cap-link${partitioned ? ' cut' : ''}`}>{partitioned ? '✕ partition' : 'replication'}</div>
        <div className="cap-node">
          <span className="faint">Client B</span>
          <div className={`repl-node${s.n2.value < s.n1.value ? ' stale' : ''}`}>
            N2 <strong className="tabular">{s.n2.value}</strong>
          </div>
        </div>
      </div>
      <ol className="event-log">
        {s.log.map((e, i) => (
          <li key={i} className={e.kind}>
            <span className="faint">{e.t}</span> {e.msg}
          </li>
        ))}
      </ol>
      <Assumptions>
        <li>Two nodes holding one replicated value; replication is instant when the network is healthy.</li>
        <li>CP rejects writes it cannot replicate and reads it cannot confirm; real CP systems typically use majority quorums so a majority side can keep serving.</li>
        <li>AP accepts writes on any reachable node and reconciles after the partition with "highest value wins"; real systems need conflict resolution.</li>
      </Assumptions>
    </div>
  );
}
