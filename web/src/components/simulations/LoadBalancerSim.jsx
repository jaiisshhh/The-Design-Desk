import { useRef, useState } from 'react';
import { Server, ServerOff, Users } from 'lucide-react';
import { useTicker, SimControls, Slider, Assumptions, arrivals } from './common.jsx';
import { Segmented } from '../common/ui.jsx';

const STRATEGIES = [
  { value: 'round-robin', label: 'Round robin' },
  { value: 'weighted', label: 'Weighted RR' },
  { value: 'least', label: 'Least loaded' },
  { value: 'random', label: 'Random' },
  { value: 'session', label: 'Session (sticky)' },
];

const makeServers = (n, uneven) => Array.from({ length: n }, (_, i) => ({ id: i, capacity: uneven ? [40, 20, 10, 40, 20, 10, 40, 20][i] : 25, queue: 0, handled: 0, failed: 0, healthy: true }));

export default function LoadBalancerSim() {
  const [count, setCount] = useState(4);
  const [uneven, setUneven] = useState(false);
  const [rate, setRate] = useState(70);
  const [strategy, setStrategy] = useState('round-robin');
  const [healthChecks, setHealthChecks] = useState(true);
  const [running, setRunning] = useState(true);
  const sim = useRef({ servers: makeServers(4, false), sent: 0, dropped: 0 });
  const [, force] = useState(0);
  const servers = sim.current.servers;
  const stats = sim.current;
  const setServers = (fn) => {
    sim.current.servers = fn(sim.current.servers);
    force((x) => x + 1);
  };
  const rr = useRef(0);
  const wrr = useRef({ i: 0, left: 0 });
  const carry = useRef({ value: 0 });
  const MAXQ = 60;

  const reset = (n = count, u = uneven) => {
    sim.current = { servers: makeServers(n, u), sent: 0, dropped: 0 };
    rr.current = 0;
    force((x) => x + 1);
  };

  useTicker(
    (dt) => {
      {
        const s = sim.current.servers.map((x) => ({ ...x }));
        const n = arrivals(rate, dt, carry.current);
        let dropped = 0;
        const candidates = () => s.filter((x) => !healthChecks || x.healthy);
        for (let k = 0; k < n; k++) {
          const pool = candidates();
          if (!pool.length) {
            dropped++;
            continue;
          }
          let target;
          if (strategy === 'round-robin') target = pool[rr.current++ % pool.length];
          else if (strategy === 'weighted') {
            // Weighted round robin: each server gets a run proportional to its capacity.
            const w = wrr.current;
            if (w.left <= 0) {
              w.i = (w.i + 1) % pool.length;
              w.left = Math.max(1, Math.round(pool[w.i].capacity / 10));
            }
            target = pool[w.i % pool.length];
            w.left--;
          } else if (strategy === 'least') target = pool.reduce((a, b) => (b.queue / b.capacity < a.queue / a.capacity ? b : a));
          else if (strategy === 'random') target = pool[Math.floor(Math.random() * pool.length)];
          else {
            // Sticky sessions: a fixed client population hashed to servers; a few heavy clients.
            const client = Math.random() < 0.3 ? 0 : 1 + Math.floor(Math.random() * 40);
            target = pool[client % pool.length];
          }
          if (!target.healthy) target.failed++;
          else if (target.queue >= MAXQ) dropped++;
          else target.queue++;
        }
        for (const x of s) {
          if (!x.healthy) continue;
          const done = Math.min(x.queue, x.capacity * dt);
          x.queue -= done;
          x.handled += done;
        }
        sim.current = { servers: s, sent: sim.current.sent + n, dropped: sim.current.dropped + dropped };
        force((x) => x + 1);
      }
    },
    running,
    100,
  );

  const totalHandled = servers.reduce((a, s) => a + s.handled, 0) || 1;
  const totalCap = servers.filter((s) => s.healthy).reduce((a, s) => a + s.capacity, 0);
  const failed = servers.reduce((a, s) => a + s.failed, 0);
  return (
    <div className="sim">
      <div className="sim-panel card">
        <Segmented label="Strategy" value={strategy} onChange={setStrategy} options={STRATEGIES} />
        <div className="sim-sliders">
          <Slider label="Servers" value={count} min={2} max={8} onChange={(n) => (setCount(n), reset(n))} />
          <Slider label="Incoming requests/s" value={rate} min={10} max={250} step={5} onChange={setRate} />
        </div>
        <div className="btn-row">
          <label className="checkbox">
            <input type="checkbox" checked={uneven} onChange={(e) => (setUneven(e.target.checked), reset(count, e.target.checked))} /> Uneven server capacity
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={healthChecks} onChange={(e) => setHealthChecks(e.target.checked)} /> Health checks (skip unhealthy servers)
          </label>
        </div>
        <SimControls running={running} onToggle={() => setRunning((r) => !r)} onReset={() => reset()}>
          <span className="faint" style={{ fontSize: 12.5 }}>
            Click a server to take it down or bring it back.
          </span>
        </SimControls>
      </div>

      <div className="lb-stage">
        <div className="lb-clients">
          <Users aria-hidden="true" /> Clients
          <span className="faint tabular">{rate}/s</span>
        </div>
        <div className="lb-box">Load balancer</div>
        <div className="lb-servers">
          {servers.map((s) => {
            const util = s.healthy ? Math.min(100, (s.queue / MAXQ) * 100) : 0;
            return (
              <button key={s.id} className={`lb-server${s.healthy ? '' : ' down'}`} onClick={() => setServers((p) => p.map((x) => (x.id === s.id ? { ...x, healthy: !x.healthy, queue: 0 } : x)))} aria-label={`Server ${s.id + 1}, ${s.healthy ? 'healthy' : 'down'}. Click to toggle.`}>
                {s.healthy ? <Server aria-hidden="true" /> : <ServerOff aria-hidden="true" />}
                <span className="lb-server-name">S{s.id + 1}</span>
                <span className="faint" style={{ fontSize: 11 }}>
                  {s.capacity}/s
                </span>
                <span className="lb-queue" title="Queued requests">
                  <span style={{ height: `${util}%`, background: util > 80 ? 'var(--danger)' : util > 50 ? 'var(--warning)' : 'var(--success)' }} />
                </span>
                <span className="tabular" style={{ fontSize: 11.5 }}>
                  {Math.round((s.handled / totalHandled) * 100)}%
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="out-grid">
        <div className="out">
          <div className="out-label">Healthy capacity</div>
          <div className="out-value">{totalCap}/s</div>
          <div className="out-sub">{rate > totalCap ? 'Overloaded: demand exceeds capacity' : 'Enough capacity'}</div>
        </div>
        <div className="out">
          <div className="out-label">Requests sent</div>
          <div className="out-value tabular">{stats.sent.toLocaleString()}</div>
        </div>
        <div className="out">
          <div className="out-label">Dropped (queues full)</div>
          <div className="out-value tabular">{stats.dropped.toLocaleString()}</div>
        </div>
        <div className="out">
          <div className="out-label">Failed (sent to a down server)</div>
          <div className="out-value tabular">{failed.toLocaleString()}</div>
          <div className="out-sub">{healthChecks ? 'Health checks prevent this' : 'No health checks!'}</div>
        </div>
      </div>
      <p className="sim-insight">
        Try: <strong>uneven capacity</strong> with round robin (small servers overload) vs weighted or least-loaded; <strong>sticky sessions</strong> concentrate heavy clients on
        one server; turn off <strong>health checks</strong> and take a server down to see failed requests — the primer notes load balancers are effective at "preventing requests
        from going to unhealthy servers".
      </p>
      <Assumptions>
        <li>Each server processes a fixed number of requests per second; requests wait in a bounded queue (60) and are dropped when it is full.</li>
        <li>Health checks are instantaneous; real checks take time to detect failures.</li>
        <li>"Session (sticky)" models a fixed client population where one client sends 30% of traffic.</li>
        <li>No network latency, connection costs, retries or layer 4/7 differences are modelled.</li>
      </Assumptions>
    </div>
  );
}
