// Pure calculator functions for the Toolkit. Every formula is documented in the UI.

export const SECONDS_PER_DAY = 86_400;
export const DAYS_PER_YEAR = 365.25; // matches the primer's availability table
export const SECONDS_PER_YEAR = DAYS_PER_YEAR * SECONDS_PER_DAY;
export const PRIMER_SECONDS_PER_MONTH = 2_500_000; // "Handy conversion guide" in the solutions

/**
 * Capacity estimate.
 * Assumptions: writes persist their request payload (after compression); reads
 * persist nothing; every request carries `requestSizeBytes` inbound and
 * `responseSizeBytes` outbound.
 */
export function capacity({
  dau = 1_000_000,
  mau = 0,
  requestsPerUserPerDay = 10,
  readWriteRatio = 10, // reads per write
  requestSizeBytes = 1_000,
  responseSizeBytes = 10_000,
  peakMultiplier = 2,
  retentionYears = 3,
  replicationFactor = 3,
  compressionRatio = 1, // original size / stored size (>= 1)
}) {
  const requestsPerDay = dau * requestsPerUserPerDay;
  const avgRequestsPerSecond = requestsPerDay / SECONDS_PER_DAY;
  const writeShare = 1 / (1 + readWriteRatio);
  const avgWritesPerSecond = avgRequestsPerSecond * writeShare;
  const avgReadsPerSecond = avgRequestsPerSecond - avgWritesPerSecond;
  const writesPerDay = requestsPerDay * writeShare;
  const dailyStorageBytes = (writesPerDay * requestSizeBytes) / Math.max(1, compressionRatio);
  const annualStorageBytes = dailyStorageBytes * DAYS_PER_YEAR;
  const retainedStorageBytes = annualStorageBytes * retentionYears;
  const replicatedStorageBytes = retainedStorageBytes * replicationFactor;
  return {
    requestsPerDay,
    avgRequestsPerSecond,
    peakRequestsPerSecond: avgRequestsPerSecond * peakMultiplier,
    avgReadsPerSecond,
    avgWritesPerSecond,
    peakReadsPerSecond: avgReadsPerSecond * peakMultiplier,
    peakWritesPerSecond: avgWritesPerSecond * peakMultiplier,
    dailyStorageBytes,
    monthlyStorageBytes: dailyStorageBytes * (DAYS_PER_YEAR / 12),
    annualStorageBytes,
    retainedStorageBytes,
    replicatedStorageBytes,
    ingressBytesPerSecond: avgRequestsPerSecond * requestSizeBytes,
    egressBytesPerSecond: avgRequestsPerSecond * responseSizeBytes,
    peakEgressBytesPerSecond: avgRequestsPerSecond * peakMultiplier * responseSizeBytes,
    storagePerMauBytes: mau ? retainedStorageBytes / mau : null,
    dauMauRatio: mau ? dau / mau : null,
  };
}

/** Requests per second from a monthly volume, using the primer's 2.5 M seconds/month. */
export const perSecondFromMonthly = (perMonth, secondsPerMonth = PRIMER_SECONDS_PER_MONTH) => perMonth / secondsPerMonth;

/** Allowed downtime (seconds) for an availability percentage. */
export function availabilityDowntime(pct) {
  const down = 1 - pct / 100;
  return {
    year: down * SECONDS_PER_YEAR,
    month: (down * SECONDS_PER_YEAR) / 12,
    week: down * 7 * SECONDS_PER_DAY,
    day: down * SECONDS_PER_DAY,
  };
}

/** Combined availability (percent) of components in sequence or in parallel. */
export function seriesParallel(pcts, mode) {
  const a = pcts.map((p) => p / 100);
  const total = mode === 'parallel' ? 1 - a.reduce((acc, x) => acc * (1 - x), 1) : a.reduce((acc, x) => acc * x, 1);
  return total * 100;
}

export const UNITS = [
  { id: 'B', factor: 1, system: 'both' },
  { id: 'KB', factor: 1e3, system: 'decimal' },
  { id: 'MB', factor: 1e6, system: 'decimal' },
  { id: 'GB', factor: 1e9, system: 'decimal' },
  { id: 'TB', factor: 1e12, system: 'decimal' },
  { id: 'PB', factor: 1e15, system: 'decimal' },
  { id: 'KiB', factor: 2 ** 10, system: 'binary' },
  { id: 'MiB', factor: 2 ** 20, system: 'binary' },
  { id: 'GiB', factor: 2 ** 30, system: 'binary' },
  { id: 'TiB', factor: 2 ** 40, system: 'binary' },
  { id: 'PiB', factor: 2 ** 50, system: 'binary' },
];
export function convertUnits(value, from, to) {
  const f = UNITS.find((u) => u.id === from);
  const t = UNITS.find((u) => u.id === to);
  return (value * f.factor) / t.factor;
}

export function formatBytes(bytes, system = 'decimal') {
  if (!Number.isFinite(bytes)) return '—';
  const units = system === 'binary' ? ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'] : ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  const base = system === 'binary' ? 1024 : 1000;
  let i = 0;
  let v = bytes;
  while (Math.abs(v) >= base && i < units.length - 1) {
    v /= base;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`;
}

export function formatSeconds(s) {
  if (s < 1) return `${(s * 1000).toFixed(0)} ms`;
  const parts = [];
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (sec >= 0.05 || !parts.length) parts.push(`${sec < 10 && parts.length === 0 ? sec.toFixed(1) : sec.toFixed(1).replace(/\.0$/, '')}s`);
  return parts.join(' ');
}

export function formatRate(n) {
  if (!Number.isFinite(n)) return '—';
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)} M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)} K`;
  return n >= 10 ? n.toFixed(0) : n.toFixed(2);
}
