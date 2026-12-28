'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';

export type ThemePref = 'light' | 'dark' | 'system';

type ThemeCtx = {
  pref: ThemePref;
  resolved: 'light' | 'dark';
  setPref: (next: ThemePref) => void;
};

const ThemeContext = createContext<ThemeCtx>({
  pref: 'system',
  resolved: 'light',
  setPref: () => {},
});

function resolveTheme(pref: ThemePref): 'light' | 'dark' {
  if (pref !== 'system') return pref;
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>('system');
  const [resolved, setResolved] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    try {
      const saved = localStorage.getItem('apollo-theme') as ThemePref | null;
      const valid: ThemePref = saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
      setPrefState(valid);
      setResolved(resolveTheme(valid));
    } catch {}
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const r = resolveTheme(pref);
      setResolved(r);
      const root = document.documentElement;
      root.dataset.theme = r;
      root.dataset.themePref = pref;
      root.style.colorScheme = r;
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [pref]);

  const setPref = (next: ThemePref) => {
    setPrefState(next);
    try {
      localStorage.setItem('apollo-theme', next);
    } catch {}
  };

  return (
    <ThemeContext.Provider value={{ pref, resolved, setPref }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
