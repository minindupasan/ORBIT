/* Compass dial (SVG). The card rotates; the lubber line at the top is the board +X heading. */
import { useEffect, useRef } from 'react';
import { device } from '../device/device.ts';
import { heading } from '../device/protocol.ts';

export function Compass({ size = 200 }: { size?: number }) {
  const card = useRef<SVGGElement>(null);
  const txt = useRef<SVGTextElement>(null);
  useEffect(() => {
    let raf = 0, shown = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const f = device.latest;
      if (!f) return;
      const h = heading(f.q);
      let d = h - shown; d = ((d + 540) % 360) - 180;
      shown = (shown + d * 0.25 + 360) % 360;
      card.current?.setAttribute('transform', `rotate(${-shown} 100 100)`);
      if (txt.current) txt.current.textContent = `${Math.round(h) % 360}°`;
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const ticks = [];
  for (let d = 0; d < 360; d += 5) {
    const major = d % 30 === 0, card4 = d % 90 === 0;
    const r1 = 88, r0 = card4 ? 74 : major ? 78 : 83;
    const a = d * Math.PI / 180;
    ticks.push(<line key={d} x1={100 + Math.sin(a) * r0} y1={100 - Math.cos(a) * r0} x2={100 + Math.sin(a) * r1} y2={100 - Math.cos(a) * r1}
      style={{ stroke: 'var(--ink)' }} strokeOpacity={card4 ? 0.9 : major ? 0.5 : 0.18} strokeWidth={card4 ? 1.5 : 1} />);
  }
  const labels = (['N', 'E', 'S', 'W'] as const).map((l, i) => {
    const a = i * Math.PI / 2;
    return <text key={l} x={100 + Math.sin(a) * 62} y={100 - Math.cos(a) * 62} textAnchor="middle" dominantBaseline="central"
      fontFamily="Hanken Grotesk" fontSize={l === 'N' ? 15 : 12} fontWeight={l === 'N' ? 600 : 400} style={{ fill: l === 'N' ? 'var(--signal)' : 'var(--ink)' }} fillOpacity={l === 'N' ? 1 : 0.5}
      transform={`rotate(${i * 90} ${100 + Math.sin(a) * 62} ${100 - Math.cos(a) * 62})`}>{l}</text>;
  });
  const nums = [30, 60, 120, 150, 210, 240, 300, 330].map(d => {
    const a = d * Math.PI / 180;
    return <text key={d} x={100 + Math.sin(a) * 64} y={100 - Math.cos(a) * 64} textAnchor="middle" dominantBaseline="central"
      fontFamily="Hanken Grotesk" fontSize={8.5} style={{ fill: 'var(--ink)' }} fillOpacity={0.35}>{d}</text>;
  });

  return (
    <svg width={size} height={size} viewBox="0 0 200 200">
      <circle cx="100" cy="100" r="92" fill="none" style={{ stroke: 'var(--rule)' }} />
      <g ref={card}>{ticks}{labels}{nums}</g>
      <path d="M100 4 L95 15 L105 15 Z" style={{ fill: 'var(--signal)' }} />
      <line x1="100" y1="20" x2="100" y2="40" style={{ stroke: 'var(--signal)' }} strokeWidth="1.5" />
      <circle cx="100" cy="100" r="2" style={{ fill: 'var(--ink-faint)' }} />
      <text ref={txt} x="100" y="112" textAnchor="middle" fontFamily="Hanken Grotesk" fontWeight={400} fontSize={24} letterSpacing="-0.02em" style={{ fill: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>—</text>
    </svg>
  );
}
