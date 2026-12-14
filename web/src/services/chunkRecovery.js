// After a deploy, an open tab may ask for code chunks that no longer exist (their file names
// are content hashes). Instead of leaving the page stuck, reload once so the browser fetches
// the new version. A short guard prevents reload loops if the network is genuinely down.
const KEY = 'sda.chunk-reload-at';
const CHUNK_ERROR = /dynamically imported module|Importing a module script failed|error loading dynamically imported|Unable to preload CSS|ChunkLoadError/i;

export function isChunkError(error) {
  return CHUNK_ERROR.test(String(error?.message || error || ''));
}

/** Reload the current URL once per minute at most. Returns true if a reload was started. */
export function reloadForStaleChunk(error) {
  if (error && !isChunkError(error)) return false;
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* storage unavailable: still try once */
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  window.location.reload();
  return true;
}
