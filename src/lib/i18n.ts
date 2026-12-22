import { useSyncExternalStore } from 'react';

export type AppLanguage = 'de' | 'en';

const STORAGE_KEY = 'ortinga_lang_v1';

const listeners = new Set<() => void>();

function readInitialLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'de';
  try {
    const param = new URLSearchParams(window.location.search).get('lang')?.toLowerCase();
    if (param === 'en' || param === 'de') return param;
  } catch {
    // ignore URL parse errors
  }
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'de') return saved;
  } catch {
    // ignore storage restrictions
  }
  const isVitest = typeof import.meta !== 'undefined' && Boolean(import.meta.env?.VITEST);
  if (!isVitest && typeof navigator !== 'undefined') {
    const navLang = (navigator.language || '').toLowerCase();
    if (navLang && !navLang.startsWith('de')) return 'en';
  }
  return 'de';
}

let currentLanguage: AppLanguage = readInitialLanguage();

function syncDocumentLang(lang: AppLanguage): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
}

syncDocumentLang(currentLanguage);

export function getLanguage(): AppLanguage {
  return currentLanguage;
}

export function setLanguage(next: AppLanguage): void {
  if (next !== 'de' && next !== 'en') return;
  if (currentLanguage === next) return;
  currentLanguage = next;
  syncDocumentLang(next);
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, next);
    }
  } catch {
    // ignore storage errors
  }
  for (const listener of listeners) listener();
}

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Lightweight zero-dependency i18n hook (`de` / `en`) backed by `useSyncExternalStore`.
 * Switching language in Settings updates every subscribed view instantaneously.
 */
export function useI18n() {
  const lang = useSyncExternalStore(subscribeLanguage, getLanguage, () => 'de' as AppLanguage);
  const t = (de: string, en: string): string => (lang === 'en' ? en : de);
  return { lang, setLang: setLanguage, t };
}
