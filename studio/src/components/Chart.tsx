/*
 * Scrolling time-series chart drawn straight from the History ring buffer.
 * First series is the orange signal; the rest are ink, told apart by weight and dash.
 */
import { useEffect, useRef } from 'react';
import { device } from '../device/device.ts';
import type { Channel } from '../device/history.ts';
import { ink, onTheme, sig } from '../theme.ts';

export type LineStyle = 'solid' | 'faded' | 'dashed' | 'dotted';
export interface Series { ch: Channel; label: string; style: LineStyle; transform?: (v: number) => number }

export const STYLE_DASH: Record<LineStyle, number[]> = { solid: [], faded: [], dashed: [5, 3], dotted: [1.5, 2.5] };
export const STYLE_ALPHA: Record<LineStyle, number> = { solid: 1, faded: 0.85, dashed: 0.55, dotted: 0.5 };
/* canvas colour of a series */
const strokeFor = (st: LineStyle) => st === 'solid' ? sig(1) : ink(STYLE_ALPHA[st]);

export function LegendSwatch({ style }: { style: LineStyle }) {
  return (
    <svg width="18" height="6" style={{ flex: 'none' }}>
      <line x1="0" y1="3" x2="18" y2="3" style={{ stroke: style === 'solid' ? 'var(--signal)' : 'var(--ink)' }} strokeOpacity={style === 'solid' ? 1 : STYLE_ALPHA[style]} strokeWidth={2} strokeDasharray={STYLE_DASH[style].join(' ')} />
    </svg>
  );
}

export function Chart({ series, seconds, range, minSpan = 0.1, paused, height = 160, decimals = 1, wrap }: {
  series: Series[]; seconds: number; range?: [number, number]; minSpan?: number; paused?: boolean; height?: number | string; decimals?: number;
  wrap?: number;   // e.g. 360 for heading: don't draw the jump across the wrap
}) {
  const cv = useRef<HTMLCanvasElement>(null);
  const props = useRef({ series, seconds, range, minSpan, paused, decimals, wrap });
  props.current = { series, seconds, range, minSpan, paused, decimals, wrap };

  useEffect(() => {
    const c = cv.current!;
    const g = c.getContext('2d')!;
    let raf = 0, drawnVersion = -1, lo = 0, hi = 0, inited = false, w = 0, h = 0;
    const H = device.history;

    const resize = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, devicePixelRatio);
      w = r.width; h = r.height;
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawnVersion = -1;
    };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();
    const offTheme = onTheme(() => { drawnVersion = -1; });

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const p = props.current;
      if (p.paused || (drawnVersion === H.version && inited)) return;
      drawnVersion = H.version;
      const n = H.span(p.seconds);
      const L = 44, R = 8, T = 8, B = 18;
      const pw = w - L - R, ph = h - T - B;
      g.clearRect(0, 0, w, h);
      if (pw <= 0 || ph <= 0) return;

      // range: fixed, or auto with smoothing (expand fast, shrink slowly)
      let mn = Infinity, mx = -Infinity;
      if (p.range) { [mn, mx] = p.range; }
      else {
        for (const s of p.series) {
          const a = H.ch[s.ch];
          for (let k = 0; k < n; k++) { let v = a[H.idx(k)]; if (s.transform) v = s.transform(v); if (v < mn) mn = v; if (v > mx) mx = v; }
        }
        if (!Number.isFinite(mn)) { mn = -1; mx = 1; }
        const span = Math.max(p.minSpan, mx - mn), mid = (mx + mn) / 2;
        mn = mid - span * 0.6; mx = mid + span * 0.6;
        if (!inited) { lo = mn; hi = mx; inited = true; }
        lo = mn < lo ? mn : lo + (mn - lo) * 0.04;
        hi = mx > hi ? mx : hi + (mx - hi) * 0.04;
        mn = lo; mx = hi;
      }
      const y = (v: number) => T + ph - (v - mn) / (mx - mn) * ph;

      // grid
      g.font = '11px "Hanken Grotesk", sans-serif';
      g.textBaseline = 'middle'; g.textAlign = 'right';
      const step = niceStep((mx - mn) / 4);
      for (let v = Math.ceil(mn / step) * step; v <= mx + 1e-9; v += step) {
        const yy = Math.round(y(v)) + 0.5;
        g.strokeStyle = Math.abs(v) < step / 1e3 ? ink(.28) : ink(.08);
        g.lineWidth = 1; g.beginPath(); g.moveTo(L, yy); g.lineTo(L + pw, yy); g.stroke();
        g.fillStyle = ink(.45);
        g.fillText(fmtTick(v, step), L - 8, yy);
      }
      // time ticks
      g.textAlign = 'center'; g.textBaseline = 'top';
      const tStep = p.seconds <= 10 ? 1 : p.seconds <= 30 ? 5 : 10;
      for (let s = 0; s <= p.seconds; s += tStep) {
        const xx = Math.round(L + pw - s / p.seconds * pw) + 0.5;
        g.strokeStyle = ink(.05); g.beginPath(); g.moveTo(xx, T); g.lineTo(xx, T + ph); g.stroke();
        g.fillStyle = ink(.38);
        if (s > 0) g.fillText(`−${s}s`, xx, T + ph + 5);
      }
      if (n < 2) return;

      // series
      const tEnd = H.latestT();
      g.save();
      g.beginPath(); g.rect(L, T - 1, pw, ph + 2); g.clip();
      for (const s of p.series) {
        const a = H.ch[s.ch];
        g.setLineDash(STYLE_DASH[s.style]);
        g.strokeStyle = strokeFor(s.style);
        g.lineWidth = s.style === 'solid' ? 1.6 : 1.3;
        g.lineJoin = 'round';
        g.beginPath();
        // decimate to ~1 point per pixel column using min/max buckets
        const perPx = n / pw;
        let prev: number | null = null;
        if (perPx <= 1.5) {
          for (let k = n - 1; k >= 0; k--) {
            const i = H.idx(k);
            let v = a[i]; if (s.transform) v = s.transform(v);
            const xx = L + pw - (tEnd - H.t[i]) / p.seconds * pw;
            if (prev === null || (p.wrap && Math.abs(v - prev) > p.wrap / 2)) g.moveTo(xx, y(v)); else g.lineTo(xx, y(v));
            prev = v;
          }
        } else {
          let k = n - 1;
          for (let px = 0; px < pw && k >= 0; px++) {
            const xEnd = L + px + 1;
            let bmin = Infinity, bmax = -Infinity, first = NaN, lastV = NaN;
            while (k >= 0) {
              const i = H.idx(k);
              const xx = L + pw - (tEnd - H.t[i]) / p.seconds * pw;
              if (xx > xEnd) break;
              let v = a[i]; if (s.transform) v = s.transform(v);
              if (Number.isNaN(first)) first = v;
              lastV = v;
              if (v < bmin) bmin = v; if (v > bmax) bmax = v;
              k--;
            }
            if (Number.isNaN(first)) continue;
            const xx = L + px + 0.5;
            if (prev === null || (p.wrap && Math.abs(first - prev) > p.wrap / 2)) g.moveTo(xx, y(first)); else g.lineTo(xx, y(first));
            if (bmax - bmin > 0 && !(p.wrap && bmax - bmin > p.wrap / 2)) { g.lineTo(xx, y(bmin)); g.lineTo(xx, y(bmax)); }
            if (p.wrap && Math.abs(lastV - first) > p.wrap / 2) g.moveTo(xx, y(lastV)); else g.lineTo(xx, y(lastV));
            prev = lastV;
          }
        }
        g.stroke();
      }
      g.restore();
      g.setLineDash([]);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); offTheme(); };
  }, []);

  return <canvas ref={cv} style={{ width: '100%', height, display: 'block' }} />;
}

function niceStep(x: number) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, x))));
  const m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
function fmtTick(v: number, step: number) {
  const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const s = Math.abs(v) < step / 1e3 ? '0' : v.toFixed(Math.min(3, d));
  return s.replace('-', '−');
}
