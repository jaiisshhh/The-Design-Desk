import { useMemo, useState } from 'react';
import { Slider, Assumptions } from './common.jsx';
import { Segmented } from '../common/ui.jsx';

const SURNAMES = 'Adams Allen Baker Brown Campbell Carter Clark Collins Cook Davis Edwards Evans Garcia Gonzalez Green Hall Harris Hernandez Hill Jackson Johnson Jones Kim King Lee Lewis Lopez Martin Martinez Miller Mitchell Moore Morgan Murphy Nguyen Nelson Parker Patel Perez Phillips Roberts Robinson Rodriguez Sanchez Scott Smith Stewart Taylor Thomas Thompson Turner Walker White Williams Wilson Wright Young'.split(' ');
const CITIES = ['US-East', 'US-West', 'EU', 'India', 'Brazil', 'Japan'];

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Deterministic sample user table; some "power users" generate far more traffic.
const USERS = Array.from({ length: 600 }, (_, i) => {
  const r = hash(`u${i}`);
  // Real surname frequencies are skewed; weight early alphabet + common names.
  const name = SURNAMES[(r % 997) % SURNAMES.length];
  const region = CITIES[(r >>> 8) % 100 < 45 ? 0 : (r >>> 8) % CITIES.length];
  return { id: `user-${i}`, name, region, power: i % 60 === 0 };
});

function ringFor(n, vnodes = 40) {
  const ring = [];
  for (let s = 0; s < n; s++) for (let v = 0; v < vnodes; v++) ring.push({ h: hash(`shard-${s}-v${v}`), s });
  return ring.sort((a, b) => a.h - b.h);
}
function lookupRing(ring, h) {
  let lo = 0;
  let hi = ring.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ring[mid].h < h) lo = mid + 1;
    else hi = mid;
  }
  return ring[lo % ring.length].s;
}

function assign(strategy, n) {
  const ring = strategy === 'consistent' ? ringFor(n) : null;
  return USERS.map((u) => {
    if (strategy === 'initial') {
      const idx = u.name.toUpperCase().charCodeAt(0) - 65; // A..Z ranges
      return Math.min(n - 1, Math.floor((idx / 26) * n));
    }
    if (strategy === 'geo') return CITIES.indexOf(u.region) % n;
    if (strategy === 'modulo') return hash(u.id) % n;
    return lookupRing(ring, hash(u.id));
  });
}

export default function ShardingSim() {
  const [strategy, setStrategy] = useState('modulo');
  const [n, setN] = useState(4);
  const [power, setPower] = useState(true);
  const [prevN, setPrevN] = useState(null);
  const current = useMemo(() => assign(strategy, n), [strategy, n]);
  const before = useMemo(() => (prevN ? assign(strategy, prevN) : null), [strategy, prevN]);
  const moved = before ? current.filter((s, i) => s !== before[i]).length : null;

  const shards = Array.from({ length: n }, (_, s) => {
    const members = USERS.filter((_, i) => current[i] === s);
    const load = members.reduce((a, u) => a + (power && u.power ? 50 : 1), 0);
    return { s, records: members.length, load, power: members.filter((u) => u.power).length };
  });
  const maxRecords = Math.max(...shards.map((x) => x.records), 1);
  const maxLoad = Math.max(...shards.map((x) => x.load), 1);
  const avgLoad = shards.reduce((a, x) => a + x.load, 0) / n;
  const hottest = shards.reduce((a, b) => (b.load > a.load ? b : a));

  return (
    <div className="sim">
      <div className="sim-panel card">
        <Segmented
          label="Partitioning"
          value={strategy}
          onChange={(v) => (setStrategy(v), setPrevN(null))}
          options={[
            { value: 'initial', label: 'Last-name initial' },
            { value: 'geo', label: 'Geography' },
            { value: 'modulo', label: 'hash(id) mod N' },
            { value: 'consistent', label: 'Consistent hashing' },
          ]}
        />
        <div className="sim-sliders">
          <Slider label="Shards" value={n} min={2} max={10} onChange={(v) => (setPrevN(n), setN(v))} />
        </div>
        <label className="checkbox">
          <input type="checkbox" checked={power} onChange={(e) => setPower(e.target.checked)} /> Include "power users" (1 in 60 users sends 50× traffic)
        </label>
      </div>
      <div className="shard-grid">
        {shards.map((x) => (
          <div key={x.s} className={`shard${x === hottest && x.load > avgLoad * 1.5 ? ' hot' : ''}`}>
            <div className="shard-name">Shard {x.s + 1}</div>
            <div className="shard-bars">
              <div title={`${x.records} records`}>
                <span className="faint" style={{ fontSize: 11 }}>
                  records
                </span>
                <div className="hbar">
                  <span style={{ width: `${(x.records / maxRecords) * 100}%` }} />
                </div>
                <span className="tabular" style={{ fontSize: 12 }}>
                  {x.records}
                </span>
              </div>
              <div title={`load ${x.load}`}>
                <span className="faint" style={{ fontSize: 11 }}>
                  traffic
                </span>
                <div className="hbar load">
                  <span style={{ width: `${(x.load / maxLoad) * 100}%` }} />
                </div>
                <span className="tabular" style={{ fontSize: 12 }}>
                  {Math.round((x.load / (avgLoad * n)) * 100)}%
                </span>
              </div>
            </div>
            {x.power > 0 && power && <div className="faint" style={{ fontSize: 11 }}>{x.power} power users</div>}
          </div>
        ))}
      </div>
      <div className="out-grid">
        <div className="out">
          <div className="out-label">Hottest shard</div>
          <div className="out-value tabular">{(hottest.load / avgLoad).toFixed(2)}× average</div>
          <div className="out-sub">Shard {hottest.s + 1}</div>
        </div>
        <div className="out">
          <div className="out-label">Records moved by the last shard change</div>
          <div className="out-value tabular">{moved === null ? '—' : `${moved} (${Math.round((moved / USERS.length) * 100)}%)`}</div>
          <div className="out-sub">{prevN ? `${prevN} → ${n} shards` : 'Change the shard count to measure'}</div>
        </div>
      </div>
      <p className="sim-insight">
        The primer's sharding lesson suggests sharding users by <strong>last-name initial</strong> or <strong>geography</strong>, warns that distribution can become{' '}
        <strong>lopsided</strong> (e.g. power users), and notes that <strong>consistent hashing</strong> reduces the data transferred when rebalancing. Compare how many records move
        when you go from 4 to 5 shards with <em>mod N</em> versus consistent hashing.
      </p>
      <Assumptions>
        <li>600 synthetic users with a deterministic, skewed surname and region distribution (not real data).</li>
        <li>"Last-name initial" splits A–Z into equal alphabetical ranges, so common initials crowd some shards.</li>
        <li>Consistent hashing uses 40 virtual nodes per shard; replication and query routing are not modelled.</li>
      </Assumptions>
    </div>
  );
}
