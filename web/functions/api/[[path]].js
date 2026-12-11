// Cloudflare Pages Function: every /api/* request is handled by functions/_lib/api.js.
import { handle } from '../_lib/api.js';

/**
 * CSRF defence: refuse state-changing requests that a browser marks as coming from another site.
 * Compare hostnames only (scheme/port can differ behind Cloudflare's proxy), and trust the
 * browser's Sec-Fetch-Site header when present.
 */
export function isCrossSite(request) {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'cross-site';
  const origin = request.headers.get('origin');
  if (!origin || origin === 'null') return false;
  try {
    const host = request.headers.get('host') || new URL(request.url).host;
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export const onRequest = ({ env, request }) => {
  if (request.method !== 'GET' && isCrossSite(request)) {
    return new Response(JSON.stringify({ error: 'Cross-origin request refused.' }), { status: 403, headers: { 'content-type': 'application/json' } });
  }
  return handle(env, request);
};
