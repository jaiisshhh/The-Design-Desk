import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Info } from 'lucide-react';
import { capacity, availabilityDowntime, seriesParallel, convertUnits, formatBytes, formatSeconds, formatRate, UNITS, perSecondFromMonthly } from '../../services/calculators.js';
import { loadToolkitData, getItem } from '../../content/catalog.js';
import { bloomSize, bloomFalsePositiveRate } from '../../services/rateLimiters.js';
import { Loading, Segmented, LoadError } from '../common/ui.jsx';

function Num({ label, value, onChange, step = 1, min = 0, suffix, hint }) {
  return (
    <div className="field">
      <label>
        {label}
        {suffix && <span className="faint"> ({suffix})</span>}
      </label>
      <input className="input" type="number" value={value} min={min} step={step} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}

const Out = ({ label, value, sub }) => (
  <div className="out">
    <div className="out-label">{label}</div>
    <div className="out-value tabular">{value}</div>
    {sub && <div className="out-sub">{sub}</div>}
  </div>
);

export function CapacityCalculator() {
  const [v, setV] = useState({ dau: 1_000_000, mau: 10_000_000, requestsPerUserPerDay: 20, readWriteRatio: 10, requestSizeBytes: 1_000, responseSizeBytes: 10_000, peakMultiplier: 3, retentionYears: 3, replicationFactor: 3, compressionRatio: 1 });
  const set = (k) => (x) => setV((s) => ({ ...s, [k]: x }));
  const n = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x) || 0]));
  const r = capacity({ ...n, compressionRatio: Math.max(1, n.compressionRatio) });
  const [unitSys, setUnitSys] = useState('decimal');
  const b = (x) => formatBytes(x, unitSys);
  return (
    <div className="tool">
      <div className="tool-grid">
        <div className="tool-inputs card">
          <Num label="Daily active users" value={v.dau} onChange={set('dau')} step={1000} />
          <Num label="Monthly active users" value={v.mau} onChange={set('mau')} step={1000} hint="Used for DAU/MAU and storage per user" />
          <Num label="Requests per user per day" value={v.requestsPerUserPerDay} onChange={set('requestsPerUserPerDay')} />
          <Num label="Read-to-write ratio" value={v.readWriteRatio} onChange={set('readWriteRatio')} suffix="reads per write" step={0.5} />
          <Num label="Average request size" value={v.requestSizeBytes} onChange={set('requestSizeBytes')} suffix="bytes" step={100} hint="For writes this is the payload that gets stored" />
          <Num label="Average response size" value={v.responseSizeBytes} onChange={set('responseSizeBytes')} suffix="bytes" step={100} />
          <Num label="Peak traffic multiplier" value={v.peakMultiplier} onChange={set('peakMultiplier')} suffix="× average" step={0.5} />
          <Num label="Data retention" value={v.retentionYears} onChange={set('retentionYears')} suffix="years" step={0.5} />
          <Num label="Replication factor" value={v.replicationFactor} onChange={set('replicationFactor')} suffix="copies" />
          <Num label="Compression ratio" value={v.compressionRatio} onChange={set('compressionRatio')} suffix="original : stored" step={0.1} min={1} />
        </div>
        <div>
          <div className="toolbar" style={{ marginBottom: 10 }}>
            <Segmented
              label="Units"
              value={unitSys}
              onChange={setUnitSys}
              options={[
                { value: 'decimal', label: 'Decimal (KB, MB)' },
                { value: 'binary', label: 'Binary (KiB, MiB)' },
              ]}
            />
          </div>
          <div className="out-grid">
            <Out label="Average requests / s" value={formatRate(r.avgRequestsPerSecond)} sub={`${formatRate(r.requestsPerDay)} / day`} />
            <Out label="Peak requests / s" value={formatRate(r.peakRequestsPerSecond)} sub={`× ${n.peakMultiplier}`} />
            <Out label="Read requests / s" value={formatRate(r.avgReadsPerSecond)} sub={`peak ${formatRate(r.peakReadsPerSecond)}`} />
            <Out label="Write requests / s" value={formatRate(r.avgWritesPerSecond)} sub={`peak ${formatRate(r.peakWritesPerSecond)}`} />
            <Out label="Daily storage growth" value={b(r.dailyStorageBytes)} />
            <Out label="Annual storage growth" value={b(r.annualStorageBytes)} />
            <Out label="Total retained storage" value={b(r.retainedStorageBytes)} sub={`${n.retentionYears} years`} />
            <Out label="Replicated storage" value={b(r.replicatedStorageBytes)} sub={`× ${n.replicationFactor} copies`} />
            <Out label="Ingress bandwidth" value={`${b(r.ingressBytesPerSecond)}/s`} sub="average" />
            <Out label="Egress bandwidth" value={`${b(r.egressBytesPerSecond)}/s`} sub={`peak ${b(r.peakEgressBytesPerSecond)}/s`} />
            {r.dauMauRatio !== null && <Out label="DAU / MAU" value={`${Math.round(r.dauMauRatio * 100)}%`} sub={`${b(r.storagePerMauBytes)} retained per MAU`} />}
          </div>
        </div>
      </div>
      <details className="formulas" open>
        <summary>Formulas and assumptions</summary>
        <ul>
          <li>Requests/day = DAU × requests per user per day. Average requests/s = requests/day ÷ 86,400. Peak = average × peak multiplier.</li>
          <li>Writes = requests ÷ (1 + read:write ratio); reads = the rest. Only <strong>writes</strong> create persistent data; reads only return existing data.</li>
          <li>Daily storage = writes/day × request size ÷ compression ratio. Annual = daily × 365.25. Retained = annual × retention years. Replicated = retained × replication factor.</li>
          <li>Ingress = requests/s × request size; egress = requests/s × response size. Metadata, indexes and protocol overhead are not included.</li>
          <li>
            The primer's solutions use the shortcut <em>2.5 million seconds per month</em> (e.g. {formatRate(perSecondFromMonthly(100e6))} req/s for 100 million requests/month in{' '}
            <Link to={getItem('sd-pastebin').route}>Pastebin</Link>). This calculator works per day, so results differ slightly from that shortcut.
          </li>
        </ul>
      </details>
    </div>
  );
}

const PRESETS = [99, 99.5, 99.9, 99.95, 99.99, 99.999];
export function AvailabilityCalculator() {
  const [pct, setPct] = useState(99.9);
  const d = availabilityDowntime(Number(pct) || 0);
  const [components, setComponents] = useState([99.9, 99.9]);
  const [mode, setMode] = useState('sequence');
  const total = seriesParallel(components.map((c) => Number(c) || 0), mode);
  return (
    <div className="tool">
      <div className="card">
        <div className="chip-row">
          {PRESETS.map((p) => (
            <button key={p} className="chip" aria-pressed={Number(pct) === p} onClick={() => setPct(p)}>
              {p}%
            </button>
          ))}
        </div>
        <div style={{ maxWidth: 260, marginTop: 12 }}>
          <Num label="Availability target" value={pct} onChange={setPct} step={0.001} suffix="%" />
        </div>
        <div className="out-grid" style={{ marginTop: 14 }}>
          <Out label="Downtime per day" value={formatSeconds(d.day)} />
          <Out label="Downtime per week" value={formatSeconds(d.week)} />
          <Out label="Downtime per month" value={formatSeconds(d.month)} />
          <Out label="Downtime per year" value={formatSeconds(d.year)} />
        </div>
        <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
          Allowed downtime = (1 − availability) × period. A year is 365.25 days and a month is a twelfth of that, which reproduces the primer's tables (99.9% → 8h 45m 57s per year,
          43m 49.7s per month).
        </p>
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <strong>Availability in sequence vs in parallel</strong>
        <p className="muted" style={{ fontSize: 13.5, margin: '4px 0 10px' }}>
          Formulas from <Link to={getItem('availability-in-numbers').route}>Availability in numbers</Link>: sequence = A₁ × A₂ × …; parallel = 1 − (1 − A₁) × (1 − A₂) × …
        </p>
        <Segmented
          label="Composition"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'sequence', label: 'In sequence' },
            { value: 'parallel', label: 'In parallel' },
          ]}
        />
        <div className="btn-row" style={{ marginTop: 10 }}>
          {components.map((c, i) => (
            <div key={i} style={{ width: 130 }}>
              <Num label={`Component ${i + 1} (%)`} value={c} step={0.01} onChange={(x) => setComponents((cs) => cs.map((y, j) => (j === i ? x : y)))} />
            </div>
          ))}
          <button className="btn btn-sm" onClick={() => setComponents((c) => [...c, 99.9])} disabled={components.length >= 6}>
            Add
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => setComponents((c) => c.slice(0, -1))} disabled={components.length <= 1}>
            Remove
          </button>
        </div>
        <div className="out-grid" style={{ marginTop: 12 }}>
          <Out label={`Total availability (${mode})`} value={`${total.toFixed(total > 99.99 ? 5 : 3)}%`} sub={`≈ ${formatSeconds(availabilityDowntime(total).year)} downtime / year`} />
        </div>
      </div>
    </div>
  );
}

export function LatencyExplorer() {
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [scale, setScale] = useState('log');
  useEffect(() => {
    loadToolkitData().then(setData).catch(() => setData({ failed: true }));
  }, []);
  const rows = useMemo(() => (data ? data.latency.filter((l) => l.label.toLowerCase().includes(q.toLowerCase())) : []), [data, q]);
  if (!data) return <Loading />;
  if (data.failed) return <LoadError what="this tool's data" />;
  const max = Math.max(...data.latency.map((l) => l.ns));
  const fmt = (ns) => (ns >= 1e6 ? `${(ns / 1e6).toLocaleString()} ms` : ns >= 1e3 ? `${(ns / 1e3).toLocaleString()} µs` : `${ns} ns`);
  const width = (ns) => (scale === 'log' ? (Math.log10(ns + 1) / Math.log10(max + 1)) * 100 : (ns / max) * 100);
  return (
    <div className="tool">
      <div className="callout callout-warning" style={{ marginBottom: 14 }}>
        <Info aria-hidden="true" />
        <span>
          These are the primer's <strong>historical reference estimates</strong> (originally popularized around 2010–2012). Hardware has changed since; use them for orders of
          magnitude, not exact figures. Source: <Link to={getItem('latency-numbers').route}>Latency numbers every programmer should know</Link>.
        </span>
      </div>
      <div className="toolbar">
        <input className="input" style={{ maxWidth: 300 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter operations…" aria-label="Filter operations" />
        <Segmented
          label="Scale"
          value={scale}
          onChange={setScale}
          options={[
            { value: 'log', label: 'Log scale' },
            { value: 'linear', label: 'Linear scale' },
          ]}
        />
      </div>
      <div className="latency-list">
        {rows.map((l) => (
          <div key={l.label} className="latency-row">
            <div className="latency-label">
              {l.label}
              {l.note && <span className="faint"> — {l.note}</span>}
            </div>
            <div className="latency-bar-wrap">
              <span className="latency-bar" style={{ width: `${Math.max(0.6, width(l.ns))}%` }} />
            </div>
            <div className="latency-val tabular">{fmt(l.ns)}</div>
          </div>
        ))}
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <strong>Handy metrics (from the primer)</strong>
        <ul className="mini-list">
          {data.handyMetrics.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function UnitConverter() {
  const [value, setValue] = useState(1);
  const [from, setFrom] = useState('GB');
  const [data, setData] = useState(null);
  useEffect(() => {
    loadToolkitData().then(setData).catch(() => setData({ failed: true }));
  }, []);
  return (
    <div className="tool">
      <div className="card">
        <div className="btn-row">
          <div style={{ width: 180 }}>
            <Num label="Value" value={value} onChange={setValue} step={0.1} />
          </div>
          <div className="field" style={{ width: 140 }}>
            <label>Unit</label>
            <select className="select" value={from} onChange={(e) => setFrom(e.target.value)}>
              {UNITS.map((u) => (
                <option key={u.id}>{u.id}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="unit-cols">
          {['decimal', 'binary'].map((sys) => (
            <div key={sys}>
              <div className="rail-label" style={{ marginTop: 14 }}>
                {sys === 'decimal' ? 'Decimal (SI, powers of 1000)' : 'Binary (IEC, powers of 1024)'}
              </div>
              <table className="data-table">
                <tbody>
                  {UNITS.filter((u) => u.system === sys || u.id === 'B').map((u) => (
                    <tr key={u.id}>
                      <td style={{ width: 70 }}>
                        <strong>{u.id}</strong>
                      </td>
                      <td className="tabular">{Number(convertUnits(Number(value) || 0, from, u.id).toPrecision(8)).toLocaleString(undefined, { maximumFractionDigits: 6 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
        <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
          The primer's <Link to={getItem('powers-of-two').route}>powers of two table</Link> labels 2¹⁰ bytes as “1 KB” in the traditional binary sense; in strict IEC notation that is 1 KiB
          (1,024 bytes), while 1 KB (SI) is 1,000 bytes. The difference grows to ~10% at TB/TiB scale.
        </p>
      </div>
      {data && !data.failed && (
        <div className="card" style={{ marginTop: 14 }}>
          <strong>Powers of two (original table)</strong>
          <table className="data-table" style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th>Power</th>
                <th>Exact value</th>
                <th>Approx.</th>
                <th>Bytes</th>
              </tr>
            </thead>
            <tbody>
              {data.powersOfTwo.map((p) => (
                <tr key={p.power}>
                  <td>2^{p.power}</td>
                  <td className="tabular">{p.exact}</td>
                  <td>{p.approx}</td>
                  <td>{p.bytes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function BloomCalculator() {
  const [n, setN] = useState(1_000_000);
  const [p, setP] = useState(1);
  const size = bloomSize(Math.max(1, Number(n) || 1), Math.min(50, Math.max(0.0001, Number(p) || 1)) / 100);
  const [k2, setK2] = useState(3);
  const fpWithK = bloomFalsePositiveRate(Math.max(1, Number(n) || 1), size.m, Math.max(1, Number(k2) || 1));
  return (
    <div className="tool">
      <div className="tool-grid">
        <div className="tool-inputs card">
          <Num label="Expected number of items (n)" value={n} onChange={setN} step={1000} />
          <Num label="Target false-positive rate" value={p} onChange={setP} step={0.1} suffix="%" />
          <Num label="Compare: number of hash functions" value={k2} onChange={setK2} min={1} />
        </div>
        <div className="out-grid" style={{ marginTop: 0 }}>
          <Out label="Bits needed (m)" value={size.m.toLocaleString()} sub={`${size.bitsPerItem.toFixed(2)} bits per item`} />
          <Out label="Memory" value={formatBytes(size.bytes)} sub="independent of item size" />
          <Out label="Optimal hash functions (k)" value={size.k} />
          <Out label={`False positives with k = ${k2}`} value={`${(fpWithK * 100).toFixed(3)}%`} sub="same m, chosen k" />
        </div>
      </div>
      <details className="formulas" open>
        <summary>Formulas</summary>
        <ul>
          <li>m = −n · ln(p) / (ln 2)²; optimal k = (m / n) · ln 2.</li>
          <li>False-positive rate ≈ (1 − e^(−k·n/m))^k. There are never false negatives.</li>
          <li>
            Explained in <Link to={getItem('probabilistic-data-structures').route}>Probabilistic data structures</Link> (supplementary lesson).
          </li>
        </ul>
      </details>
    </div>
  );
}
