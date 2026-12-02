/* Theme: dark studio (default) or light. Canvases read the same tokens as CSS. */
import { useSyncExternalStore } from 'react';

export type ThemeName = 'dark' | 'light';
export interface Palette {
  name: ThemeName;
  ground: string; surface: string; raised: string; rule: string; ruleStrong: string;
  ink: string; muted: string; faint: string; signal: string; signalInk: string;
  rgb: { ink: [number, number, number]; signal: [number, number, number] };
  version: number;
}

const subs = new Set<() => void>();
let palette: Palette | null = null;
let version = 0;

const hexRgb = (h: string): [number, number, number] => {
  const m = h.trim().replace('#', '');
  const n = parseInt(m.length === 3 ? m.split('').map(c => c + c).join('') : m, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function read(): Palette {
  const s = getComputedStyle(document.documentElement);
  const v = (k: string) => s.getPropertyValue(k).trim();
  const name = (document.documentElement.dataset.theme as ThemeName) || 'dark';
  return {
    name, ground: v('--ground'), surface: v('--surface'), raised: v('--surface-raised'), rule: v('--rule'), ruleStrong: v('--rule-strong'),
    ink: v('--ink'), muted: v('--ink-muted'), faint: v('--ink-faint'), signal: v('--signal'), signalInk: v('--signal-ink'),
    rgb: { ink: hexRgb(v('--ink')), signal: hexRgb(v('--signal')) },
    version,
  };
}

/* current palette (cheap: cached until the theme changes) */
export function pal(): Palette { return palette ?? (palette = read()); }

/* ink / signal at an opacity, for canvas strokes */
export const ink = (a = 1) => { const [r, g, b] = pal().rgb.ink; return `rgba(${r},${g},${b},${a})`; };
export const sig = (a = 1) => { const [r, g, b] = pal().rgb.signal; return `rgba(${r},${g},${b},${a})`; };

export function setTheme(t: ThemeName) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('orbit.theme', t);
  version++;
  palette = null;
  subs.forEach(f => f());
}
export function initTheme() {
  const t = (localStorage.getItem('orbit.theme') as ThemeName) || 'dark';
  document.documentElement.dataset.theme = t;
}
export const onTheme = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useTheme = () => useSyncExternalStore(onTheme, () => (document.documentElement.dataset.theme as ThemeName) || 'dark');
