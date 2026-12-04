import { useSyncExternalStore } from 'react';
import { wrightTestDarkTheme, wrightTestTheme } from './tokens';

export type ThemeMode = 'system' | 'light' | 'dark';
const key = 'wt_theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function readMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Storage can be disabled in private browsing.
  }
  return 'system';
}

function resolve(mode: ThemeMode) {
  const scheme = mode === 'system' ? (media.matches ? 'dark' : 'light') : mode;
  document.documentElement.dataset.theme = scheme;
  return { mode, scheme, theme: scheme === 'dark' ? wrightTestDarkTheme : wrightTestTheme };
}

let current = resolve(readMode());

function update(mode: ThemeMode) {
  current = resolve(mode);
  listeners.forEach(notify => notify());
}

export function setThemeMode(mode: ThemeMode) {
  try { localStorage.setItem(key, mode); } catch { /* Keep the in-memory preference. */ }
  update(mode);
}

function onSystemChange() {
  if (current.mode === 'system') update('system');
}

function onStorage(event: StorageEvent) {
  if (event.key === key || event.key === null) update(readMode());
}

function subscribe(notify: () => void) {
  if (!listeners.size) {
    media.addEventListener('change', onSystemChange);
    window.addEventListener('storage', onStorage);
    onSystemChange();
  }
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      media.removeEventListener('change', onSystemChange);
      window.removeEventListener('storage', onStorage);
    }
  };
}

export function useAppearance() {
  return useSyncExternalStore(subscribe, () => current);
}
