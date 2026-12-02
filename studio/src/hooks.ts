import { useEffect, useState } from 'react';

/* re-render at a fixed rate (for numeric readouts that follow a 100 Hz stream) */
export function useTicker(hz = 12) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set(n => n + 1), 1000 / hz);
    return () => clearInterval(t);
  }, [hz]);
}

export function useLocal<T>(key: string, init: T): [T, (v: T | ((p: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    try { const s = localStorage.getItem(key); return s ? { ...init, ...JSON.parse(s) } as T : init; } catch { return init; }
  });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* ignore */ } }, [key, v]);
  return [v, setV];
}
