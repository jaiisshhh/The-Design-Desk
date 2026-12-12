import { useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import { useTicker, SimControls, Slider, Assumptions, arrivals } from './common.jsx';
import { makeLimiters } from '../../services/rateLimiters.js';

const ALGOS = [
  { id: 'fixed', label: 'Fixed window', note: 'Cheap; allows up to 2× the limit around window boundaries' },
  { id: 'log', label: 'Sliding window log', note: 'Exact; stores one timestamp per accepted request' },
  { id: 'counter', label: 'Sliding window counter', note: 'Two counters; close approximation of the sliding window' },
  { id: 'token', label: 'Token bucket', note: 'Allows bursts up to the bucket size, then the average rate' },
  { id: 'leaky', label: 'Leaky bucket (queue)', note: 'Accepts into a queue and releases at a constant rate' },
];
const HISTORY = 90;

const fresh = (cfg) => ({
  t: 0,
  limiters: makeLimiters(cfg),
  stats: Object.fromEntries(ALGOS.map((a) => [a.id, { ok: 0, rejected: 0, recent: [] }])),
  sent: 0,
});

export default function RateLimiterSim() {
  const [limit, setLimit] = useState(10);
  const [windowSec, setWindowSec] = useState(2);
  const [burst, setBurst] = useState(10);
  const [rate, setRate] = useState(6);
  const [running, setRunning] = useState(true);
  const sim = useRef(fresh({ limit: 10, windowSec: 2, burst: 10 }));
  const carry = useRef({ value: 0 });
  const [, force] = useState(0);

  const reset = (cfg = { limit, windowSec, burst }) => {
    sim.current = fresh(cfg);
    force((x) => x + 1);
  };
  const send = (n, now) => {
    const s = sim.current;
    for (let i = 0; i < n; i++) {
      s.sent++;
      for (const a of ALGOS) {
        const r = s.limiters[a.id].allow(now + i * 1e-6);
        const st = s.stats[a.id];
        if (r) st.ok++;
        else st.rejected++;
        st.recent.push(r === 'queued' ? 'q' : r ? 'y' : 'n');
        if (st.recent.length > HISTORY) st.recent.shift();
      }
    }
  };

  useTicker(
    (dt) => {
      const s = sim.current;
      s.t += dt;
      send(arrivals(rate, dt, carry.current), s.t);
      force((x) => x + 1);
    },
    running,
    100,
  );

  const s = sim.current;
  const allowedRate = (limit / windowSec).toFixed(1);
  return (
    <div className="sim">
      <div className="sim-panel card">
        <div className="sim-sliders">
          <Slider label="Limit (requests per window)" value={limit} min={2} max={40} onChange={(v) => (setLimit(v), reset({ limit: v, windowSec, burst }))} />
          <Slider label="Window" value={windowSec} min={1} max={10} onChange={(v) => (setWindowSec(v), reset({ limit, windowSec: v, burst }))} format={(v) => `${v} s`} />
          <Slider label="Bucket size (burst)" value={burst} min={1} max={40} onChange={(v) => (setBurst(v), reset({ limit, windowSec, burst: v }))} />
          <Slider label="Steady traffic" value={rate} min={0} max={30} onChange={setRate} format={(v) => `${v} req/s`} />
        </div>
        <SimControls running={running} onToggle={() => setRunning((r) => !r)} onReset={() => reset()}>
          <button
            className="btn btn-sm"
            onClick={() => {
              send(25, sim.current.t);
              force((x) => x + 1);
            }}
          >
            <Zap /> Send a burst of 25
          </button>
          <span className="faint" style={{ fontSize: 12.5 }}>
            Allowed average: {allowedRate} req/s · simulated time {s.t.toFixed(1)} s · {s.sent} requests sent
          </span>
        </SimControls>
      </div>
      <div className="rl-grid">
        {ALGOS.map((a) => {
          const st = s.stats[a.id];
          const total = st.ok + st.rejected || 1;
          return (
            <div key={a.id} className="rl-row card">
              <div className="rl-head">
                <strong>{a.label}</strong>
                <span className="faint" style={{ fontSize: 12.5 }}>
                  {a.id === 'leaky' ? 'queued' : 'allowed'} {st.ok} · rejected {st.rejected} ({Math.round((st.rejected / total) * 100)}%)
                  {a.id === 'leaky' && ` · current wait ${s.limiters.leaky.delay().toFixed(1)} s`}
                  {a.id === 'token' && ` · tokens ${s.limiters.token.tokens.toFixed(1)}`}
                </span>
              </div>
              <div className="rl-strip" role="img" aria-label={`${a.label}: recent decisions`}>
                {st.recent.map((r, i) => (
                  <span key={i} className={`rl-dot ${r}`} />
                ))}
              </div>
              <div className="faint" style={{ fontSize: 12 }}>
                {a.note}
              </div>
            </div>
          );
        })}
      </div>
      <div className="legend-row">
        <span>
          <i className="rl-dot y" /> allowed
        </span>
        <span>
          <i className="rl-dot q" /> queued (delayed)
        </span>
        <span>
          <i className="rl-dot n" /> rejected (HTTP 429)
        </span>
      </div>
      <p className="sim-insight">
        Every algorithm sees exactly the same requests. Keep steady traffic below {allowedRate} req/s and send a burst: the token bucket absorbs it up to the bucket size, the
        fixed window lets it through only if the window has room, and the sliding window variants spread the limit evenly. Push steady traffic above the limit to see each one
        reject the excess — and the leaky bucket's queueing delay grow until it overflows.
      </p>
      <Assumptions>
        <li>Single client, single limiter instance; distributed counters and network delays are not modelled.</li>
        <li>The token and leaky buckets refill/drain at limit ÷ window per second with the chosen bucket size.</li>
        <li>Requests in a burst arrive at (almost) the same instant.</li>
      </Assumptions>
    </div>
  );
}
