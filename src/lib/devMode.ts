import { useSyncExternalStore } from 'react';

/**
 * Developer switch for tools that do not belong in everyday route planning (the Android Auto
 * / bolus wizard simulator). Off by default; on in `npm run dev`, via ?dev=1 (stays on until
 * ?dev=0) or the switch in Settings.
 */
const KEY = 'sbrp_dev_mode_v1';
const EVENT = 'sbrp-dev-mode';

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setDevMode(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: the switch only lasts for this page.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Applies ?dev=1 / ?dev=0 from the address bar once at start-up. */
export function applyDevModeFromUrl(search = window.location.search) {
  const value = new URLSearchParams(search).get('dev');
  if (value === '1') setDevMode(true);
  if (value === '0') setDevMode(false);
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function useDevMode(): boolean {
  return useSyncExternalStore(subscribe, read, () => false) || import.meta.env.DEV;
}

/** Stored switch only (ignores the dev server), for the settings toggle. */
export function useDevModeSetting(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
