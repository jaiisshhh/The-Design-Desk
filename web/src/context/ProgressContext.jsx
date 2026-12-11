import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import { ProgressRepository } from '../services/progress/ProgressRepository.js';
import { LocalStorageAdapter } from '../services/progress/LocalStorageAdapter.js';
import { catalog } from '../content/catalog.js';

// Phase 3: swap LocalStorageAdapter for an ApiAdapter with the same interface.
const repository = new ProgressRepository(new LocalStorageAdapter({ aliases: catalog.aliases || {} }), { aliases: catalog.aliases || {} });

const ProgressContext = createContext({ repo: repository });

export function ProgressProvider({ children }) {
  const value = useMemo(() => ({ repo: repository }), []);
  return <ProgressContext.Provider value={value}>{children}</ProgressContext.Provider>;
}

/** Subscribe to the whole progress document. */
export function useProgress() {
  const { repo } = useContext(ProgressContext);
  const progress = useSyncExternalStore(repo.subscribe, repo.getSnapshot, repo.getSnapshot);
  return { progress, repo };
}

export const getRepository = () => repository;
export const storageRecoveredKey = () => repository.adapter.recovered;
