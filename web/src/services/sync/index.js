import { useEffect, useState } from 'react';
import { SyncEngine } from './SyncEngine.js';
import { getRepository } from '../../context/ProgressContext.jsx';

// The API is served from the same origin (Cloudflare Pages Functions) unless overridden.
const apiBase = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

let engine;
export function getSyncEngine() {
  if (!engine) engine = new SyncEngine({ repo: getRepository(), apiBase }).start();
  return engine;
}

export function useSync() {
  const e = getSyncEngine();
  const [state, setState] = useState(e.getState());
  useEffect(() => e.subscribe(setState), [e]);
  return { ...state, engine: e };
}
