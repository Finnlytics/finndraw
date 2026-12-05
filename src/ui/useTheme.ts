import { useEffect, useState } from 'react';
import { Moon, Sun, SunMoon } from 'lucide-react';

type Mode = 'light' | 'dark' | 'system';

/** Light, dark or follow the system, as in the logistics frontend. Sets data-theme on <html>. */
export function useThemeMode() {
  const [mode, setMode] = useState<Mode>(() => {
    try {
      return (localStorage.getItem('theme-mode') as Mode) || 'system';
    } catch {
      return 'system';
    }
  });

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const dark = mode === 'system' ? !media.matches : mode === 'dark';
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    };
    apply();
    try {
      if (mode === 'system') localStorage.removeItem('theme-mode');
      else localStorage.setItem('theme-mode', mode);
    } catch {
      // Only a preference.
    }
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [mode]);

  const cycle = () => setMode((prev) => (prev === 'light' ? 'dark' : prev === 'dark' ? 'system' : 'light'));
  const Icon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;
  const label = mode === 'light' ? 'Light' : mode === 'dark' ? 'Dark' : 'System';
  return { cycle, Icon, label };
}

/** Bumps when data-theme changes, for views that read colours at runtime. */
export function useThemeVersion() {
  const [v, setV] = useState(0);
  useEffect(() => {
    const obs = new MutationObserver(() => setV((x) => x + 1));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);
  return v;
}
