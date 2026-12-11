import { useRef, useState } from 'react';
import { Globe, Server, RefreshCw, RotateCcw, Upload } from 'lucide-react';
import { Slider, Assumptions } from './common.jsx';
import { Segmented } from '../common/ui.jsx';

const REGIONS = [
  { id: 'us', label: 'North America', edgeMs: 15, originMs: 40 },
  { id: 'eu', label: 'Europe', edgeMs: 18, originMs: 120 },
  { id: 'ap', label: 'Asia-Pacific', edgeMs: 20, originMs: 210 },
];
const init = () => ({ origin: 1, edges: {}, log: [], hits: 0, misses: 0, originReqs: 0, stale: 0, time: 0 });

export default function CdnSim() {
  const [mode, setMode] = useState('pull');
  const [ttl, setTtl] = useState(60);
  const [, force] = useState(0);
  const s = useRef(init());
  const clock = () => s.current.time; // simulated seconds advanced by the buttons below
  const log = (msg, kind) => (s.current.log = [{ msg, kind }, ...s.current.log].slice(0, 10));

  const request = (r) => {
    const st = s.current;
    const e = st.edges[r.id];
    const fresh = e && (mode === 'push' || clock() - e.at < ttl);
    if (fresh) {
      st.hits++;
      const stale = e.version < st.origin;
      if (stale) st.stale++;
      log(`${r.label}: edge HIT in ${r.edgeMs} ms${stale ? ` — STALE v${e.version} (origin has v${st.origin})` : ` (v${e.version})`}`, stale ? 'warn' : 'good');
    } else {
      st.misses++;
      st.originReqs++;
      st.edges[r.id] = { version: st.origin, at: clock() };
      log(`${r.label}: edge MISS${e ? ' (TTL expired)' : ''} → fetched from origin in ${r.edgeMs + r.originMs} ms, now cached`, 'bad');
    }
    force((x) => x + 1);
  };
  const advance = (sec) => {
    s.current.time += sec;
    log(`${sec} simulated seconds pass`, '');
    force((x) => x + 1);
  };
  const updateOrigin = () => {
    const st = s.current;
    st.origin++;
    if (mode === 'push') {
      REGIONS.forEach((r) => (st.edges[r.id] = { version: st.origin, at: clock() }));
      st.originReqs += 0;
      log(`Content updated to v${st.origin} and pushed to every edge`, 'good');
    } else log(`Content updated to v${st.origin} at the origin. Pull edges keep v${st.origin - 1} until their TTL expires.`, 'warn');
    force((x) => x + 1);
  };
  const st = s.current;
  return (
    <div className="sim">
      <div className="sim-panel card">
        <Segmented
          label="CDN type"
          value={mode}
          onChange={(m) => {
            setMode(m);
            s.current = init();
            if (m === 'push') REGIONS.forEach((r) => (s.current.edges[r.id] = { version: 1, at: 0 }));
            force((x) => x + 1);
          }}
          options={[
            { value: 'pull', label: 'Pull CDN' },
            { value: 'push', label: 'Push CDN' },
          ]}
        />
        {mode === 'pull' && (
          <div className="sim-sliders">
            <Slider label="TTL" value={ttl} min={10} max={300} step={10} onChange={setTtl} format={(v) => `${v} s`} />
          </div>
        )}
        <div className="btn-row">
          {REGIONS.map((r) => (
            <button key={r.id} className="btn btn-sm" onClick={() => request(r)}>
              <Globe /> Request from {r.label}
            </button>
          ))}
        </div>
        <div className="btn-row">
          <button className="btn btn-sm" onClick={() => advance(30)}>
            <RefreshCw /> +30 s
          </button>
          <button className="btn btn-sm" onClick={updateOrigin}>
            <Upload /> Update content at origin
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => ((s.current = init()), force((x) => x + 1))}>
            <RotateCcw /> Reset
          </button>
          <span className="faint" style={{ fontSize: 12.5 }}>Simulated time: {st.time} s</span>
        </div>
      </div>
      <div className="cdn-stage">
        <div className="repl-node primary">
          <Server aria-hidden="true" /> Origin <strong>v{st.origin}</strong>
        </div>
        <div className="cdn-edges">
          {REGIONS.map((r) => {
            const e = st.edges[r.id];
            const expired = e && mode === 'pull' && st.time - e.at >= ttl;
            return (
              <div key={r.id} className={`repl-node${e && e.version < st.origin ? ' stale' : ''}`}>
                Edge · {r.label}
                <strong>{e ? `v${e.version}` : 'empty'}</strong>
                {e && mode === 'pull' && <span className="faint" style={{ fontSize: 11 }}>{expired ? 'expired' : `TTL left ${Math.max(0, ttl - (st.time - e.at))} s`}</span>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="out-grid">
        <div className="out">
          <div className="out-label">Edge hit rate</div>
          <div className="out-value tabular">{st.hits + st.misses ? Math.round((st.hits / (st.hits + st.misses)) * 100) : 0}%</div>
        </div>
        <div className="out">
          <div className="out-label">Requests reaching the origin</div>
          <div className="out-value tabular">{st.originReqs}</div>
        </div>
        <div className="out">
          <div className="out-label">Stale responses</div>
          <div className="out-value tabular">{st.stale}</div>
        </div>
      </div>
      <ol className="event-log">
        {st.log.map((e, i) => (
          <li key={i} className={e.kind}>
            {e.msg}
          </li>
        ))}
      </ol>
      <p className="sim-insight">
        A <strong>pull CDN</strong> fetches content on the first request (a slower request until cached) and keeps it for the TTL — so updates can be served stale until expiry. A{' '}
        <strong>push CDN</strong> receives content whenever it changes, so edges are always current but you upload and manage it yourself. Both behaviours come from the primer's CDN lesson.
      </p>
      <Assumptions>
        <li>Latencies per region are illustrative, not measurements.</li>
        <li>One asset; each region has a single edge server.</li>
        <li>Time advances only when you click "+30 s" so the TTL effect is easy to follow.</li>
      </Assumptions>
    </div>
  );
}
