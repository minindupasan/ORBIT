/* Library sources bundled into the app as text (Vite ?raw imports). */
import type { Templates } from './generate.ts';

const raw = import.meta.glob('./lib/**/*.{c,h,hpp,py}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export const TEMPLATES: Templates = Object.fromEntries(
  Object.entries(raw).map(([k, v]) => [k.replace('./lib/', ''), v]),
);
