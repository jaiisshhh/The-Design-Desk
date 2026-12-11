import { useMemo, useRef, useState } from 'react';
import { useTicker, SimControls, Slider, Assumptions, arrivals, makeZipf } from './common.jsx';

const DB_MS = 20;
const CACHE_MS = 1;

function initial() {
  return { cache: new Map(), db: new Map(), t: 0, hits: 0, misses: 0, stale: 0, dbReads: 0, writes: 0, latency: 0, recent: [], evictions: 0, expired: 0 };
}

export default function CacheSim() {
  const [keys, setKeys] = useState(200);
  const [cacheSize, setCacheSize] = useState(40);
  const [skew, setSkew] = useState(1);
  const [ttl, setTtl] = useState(30);
  const [rate, setRate] = useState(50);
  const [writePct, setWritePct] = useState(5);
  const [invalidate, setInvalidate] = useState(true);
  const [running, setRunning] = useState(true);
  const s = useRef(initial());
  const carry = useRef({ value: 0 });
  const [, force] = useState(0);
  const sample = useMemo(() => makeZipf(keys, skew), [keys, skew]);

  const reset = () => {
    s.current = initial();
    force((x) => x + 1);
  };

  useTicker(
    (dt) => {
      const st = s.current;
      st.t += dt;
      const n = arrivals(rate, dt, carry.current);
      for (let i = 0; i < n; i++) {
        const k = sample();
        const version = st.db.get(k) || 0;
        if (Math.random() * 100 < writePct) {
          // Write goes to the database; optionally invalidate the cached copy.
          st.db.set(k, version + 1);
          st.writes++;
          if (invalidate) st.cache.delete(k);
          st.recent.push('w');
          continue;
        }
        const entry = st.cache.get(k);
        if (entry && st.t - entry.at > ttl) {
          st.cache.delete(k);
          st.expired++;
        }
        const e2 = st.cache.get(k);
        if (e2) {
          st.hits++;
          st.latency += CACHE_MS;
          if (e2.version !== version) st.stale++;
          st.cache.delete(k);
          st.cache.set(k, e2); // LRU: move to most-recent
          st.recent.push(e2.version !== version ? 's' : 'h');
        } else {
          // Cache-aside: miss -> read DB -> populate cache.
          st.misses++;
          st.dbReads++;
          st.latency += CACHE_MS + DB_MS;
          st.cache.set(k, { version, at: st.t });
          if (st.cache.size > cacheSize) {
            st.cache.delete(st.cache.keys().next().value);
            st.evictions++;
          }
          st.recent.push('m');
        }
      }
      if (st.recent.length > 80) st.recent.splice(0, st.recent.length - 80);
      force((x) => x + 1);
    },
    running,
    100,
  );

  const st = s.current;
  const reads = st.hits + st.misses;
  const hitRate = reads ? (st.hits / reads) * 100 : 0;
  const avgLatency = reads ? st.latency / reads : 0;
  const dbLoadPct = reads ? (st.dbReads / reads) * 100 : 100;
  return (
    <div className="sim">
      <div className="sim-panel card">
        <div className="sim-sliders">
          <Slider label="Cache size (entries)" value={cacheSize} min={5} max={200} step={5} onChange={setCacheSize} />
          <Slider label="Distinct keys" value={keys} min={20} max={1000} step={20} onChange={(v) => (setKeys(v), reset())} />
          <Slider label="Popularity skew" value={skew} min={0} max={1.6} step={0.1} onChange={setSkew} format={(v) => (v === 0 ? 'uniform' : v.toFixed(1))} />
          <Slider label="TTL (simulated s)" value={ttl} min={2} max={120} step={2} onChange={setTtl} />
          <Slider label="Requests/s" value={rate} min={5} max={200} step={5} onChange={setRate} />
          <Slider label="Writes" value={writePct} min={0} max={40} onChange={setWritePct} format={(v) => `${v}%`} />
        </div>
        <label className="checkbox">
          <input type="checkbox" checked={invalidate} onChange={(e) => setInvalidate(e.target.checked)} /> Invalidate the cache entry on write
        </label>
        <SimControls running={running} onToggle={() => setRunning((r) => !r)} onReset={reset} />
      </div>
      <div className="flow">
        <div className="flow-node">Client</div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">App server</div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          Cache
          <span className="faint tabular">
            {st.cache.size}/{cacheSize}
          </span>
        </div>
        <div className="flow-arrow">{dbLoadPct < 50 ? '⇢' : '→'}</div>
        <div className="flow-node">
          Database
          <span className="faint tabular">{Math.round(dbLoadPct)}% of reads</span>
        </div>
      </div>
      <div className="req-strip" aria-label="Recent requests: H hit, M miss, S stale hit, W write">
        {st.recent.map((r, i) => (
          <span key={i} className={`req req-${r}`} title={{ h: 'Hit', m: 'Miss', s: 'Stale hit', w: 'Write' }[r]} />
        ))}
      </div>
      <div className="legend-row">
        <span>
          <i className="req req-h" /> hit
        </span>
        <span>
          <i className="req req-m" /> miss
        </span>
        <span>
          <i className="req req-s" /> stale hit
        </span>
        <span>
          <i className="req req-w" /> write
        </span>
      </div>
      <div className="out-grid">
        <div className="out">
          <div className="out-label">Hit rate</div>
          <div className="out-value tabular">{hitRate.toFixed(1)}%</div>
          <div className="out-sub">
            {st.hits} hits · {st.misses} misses
          </div>
        </div>
        <div className="out">
          <div className="out-label">Average read latency</div>
          <div className="out-value tabular">{avgLatency.toFixed(1)} ms</div>
          <div className="out-sub">without cache: {DB_MS} ms</div>
        </div>
        <div className="out">
          <div className="out-label">Database load reduction</div>
          <div className="out-value tabular">{reads ? (100 - dbLoadPct).toFixed(0) : 0}%</div>
          <div className="out-sub">{st.dbReads} DB reads</div>
        </div>
        <div className="out">
          <div className="out-label">Stale reads</div>
          <div className="out-value tabular">{st.stale}</div>
          <div className="out-sub">
            {st.evictions} evictions · {st.expired} expirations
          </div>
        </div>
      </div>
      <p className="sim-insight">
        This is <strong>cache-aside</strong>: on a miss the application reads the database and populates the cache. Raise the skew to see popular keys absorb most reads; turn off
        invalidation with some writes to see <strong>stale data</strong> until the TTL expires — the trade-offs described in the cache-aside lesson.
      </p>
      <Assumptions>
        <li>Latencies are illustrative (cache {CACHE_MS} ms, database {DB_MS} ms), not measurements.</li>
        <li>Eviction is least-recently-used (LRU); TTL runs on simulated time.</li>
        <li>Key popularity follows a Zipf-like distribution; "skew 0" is uniform.</li>
        <li>Writes go straight to the database (no write-through or write-behind in this demo).</li>
      </Assumptions>
    </div>
  );
}
