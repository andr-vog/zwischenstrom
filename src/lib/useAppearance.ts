import { useEffect, useState } from 'react';
import { saveMapTheme } from './storage';

type Mode = 'system' | 'light' | 'dark';
const key = 'sbrp_appearance_v1';

export function useAppearance() {
  const [mode, setMode] = useState<Mode>(() => {
    const saved = localStorage.getItem(key) ?? localStorage.getItem('sbrp_map_theme_v1');
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  });
  const [light, setLight] = useState(() => matchMedia('(prefers-color-scheme: light)').matches);
  const theme = mode === 'system' ? (light ? 'light' : 'dark') : mode;
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: light)');
    const change = () => setLight(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    localStorage.setItem(key, mode);
    saveMapTheme(theme);
    document
      .querySelector('meta[name=theme-color]')
      ?.setAttribute('content', theme === 'light' ? '#ffffff' : '#111315');
  }, [mode, theme]);
  function cycle() {
    setMode(
      mode === 'system'
        ? light
          ? 'dark'
          : 'light'
        : mode === (light ? 'light' : 'dark')
          ? 'system'
          : light
            ? 'light'
            : 'dark',
    );
  }
  return { theme, mode, cycle };
}
