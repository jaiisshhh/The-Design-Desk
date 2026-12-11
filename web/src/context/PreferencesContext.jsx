import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const KEY = 'sda.prefs.v1';
const DEFAULTS = {
  theme: 'system', // light | dark | system
  fontScale: 1,
  width: 'normal', // narrow | normal | wide
  sidebarCollapsed: false,
  expandedModules: [],
  timerAutoStart: true,
  inactivityMinutes: 3,
  showTimer: true,
  practiceHideSolution: true,
};
const WIDTHS = { narrow: '64ch', normal: '74ch', wide: '92ch' };

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

const PreferencesContext = createContext(null);

export function PreferencesProvider({ children }) {
  const [prefs, setPrefs] = useState(load);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  const [focusMode, setFocusMode] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return undefined;
    const fn = (e) => setSystemDark(e.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);

  const resolvedTheme = prefs.theme === 'system' ? (systemDark ? 'dark' : 'light') : prefs.theme;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.style.setProperty('--reading-scale', String(prefs.fontScale));
    root.style.setProperty('--reading-width', WIDTHS[prefs.width] || WIDTHS.normal);
  }, [resolvedTheme, prefs.fontScale, prefs.width]);

  useEffect(() => {
    document.body.classList.toggle('focus-mode', focusMode);
  }, [focusMode]);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch { /* ignore */ }
  }, [prefs]);

  const update = useCallback((patch) => setPrefs((p) => ({ ...p, ...(typeof patch === 'function' ? patch(p) : patch) })), []);
  const toggleModule = useCallback(
    (id, open) =>
      setPrefs((p) => {
        const set = new Set(p.expandedModules);
        const shouldOpen = open ?? !set.has(id);
        if (shouldOpen) set.add(id);
        else set.delete(id);
        return { ...p, expandedModules: [...set] };
      }),
    [],
  );

  const value = useMemo(
    () => ({ prefs, update, resolvedTheme, toggleModule, focusMode, setFocusMode, reset: () => setPrefs({ ...DEFAULTS }) }),
    [prefs, update, resolvedTheme, toggleModule, focusMode],
  );
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export const usePreferences = () => useContext(PreferencesContext);
