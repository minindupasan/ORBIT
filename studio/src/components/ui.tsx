import type { ReactNode, CSSProperties } from 'react';

export const Label = ({ children, style }: { children: ReactNode; style?: CSSProperties }) =>
  <span className="label" style={style}>{children}</span>;

export const Rule = ({ signal, style }: { signal?: boolean; style?: CSSProperties }) =>
  <hr className={`rule${signal ? ' signal' : ''}`} style={style} />;

export const SectionHead = ({ index, title, note, right }: { index?: string; title: string; note?: ReactNode; right?: ReactNode }) => (
  <div style={{ marginBottom: 'var(--sp-5)' }}>
    <div className="section-head">
      {index && <span className="idx">{index}</span>}
      <h2 className="h2">{title}</h2>
      {right && <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>{right}</div>}
    </div>
    {note && <p className="muted small" style={{ margin: 0, maxWidth: 640 }}>{note}</p>}
  </div>
);

/* range input with the orange fill up to the thumb */
export const Range = ({ value, min, max, step, onChange, onCommit, disabled }: {
  value: number; min: number; max: number; step: number; onChange: (v: number) => void; onCommit?: (v: number) => void; disabled?: boolean;
}) => (
  <input type="range" min={min} max={max} step={step} value={value} disabled={disabled}
    style={{ ['--fill' as string]: `${((value - min) / (max - min)) * 100}%` }}
    onChange={e => onChange(+e.target.value)}
    onPointerUp={e => onCommit?.(+e.currentTarget.value)} onKeyUp={e => onCommit?.(+e.currentTarget.value)} />
);

export const Switch = ({ on, onChange, disabled, title }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; title?: string }) => (
  <div role="switch" aria-checked={on} title={title} tabIndex={0}
    className={`switch${on ? ' on' : ''}${disabled ? ' disabled' : ''}`}
    onClick={() => onChange(!on)} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onChange(!on); } }} />
);

export function Seg<T extends string | number>({ value, options, onChange, size }: {
  value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; size?: 'sm';
}) {
  return (
    <div className={`seg${size ? ' ' + size : ''}`}>
      {options.map(o => (
        <button key={String(o.value)} className={o.value === value ? 'on' : ''} title={o.title} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export const Readout = ({ label, value, unit, size, sub }: { label: ReactNode; value: ReactNode; unit?: string; size?: 'lg' | 'sm'; sub?: ReactNode }) => (
  <div className={`readout${size ? ' ' + size : ''}`}>
    <Label>{label}</Label>
    <div className="v">{value}{unit && <small>{unit}</small>}</div>
    {sub && <div className="faint small mono">{sub}</div>}
  </div>
);

/* signed fixed with a real minus sign */
export const sgn = (v: number, d = 1) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(d);
export const fix = (v: number, d = 1) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(d);

/* ---- line icons, 1.5 px, currentColor ---- */
const I = ({ d, size = 16 }: { d: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
export const Icon = {
  plug: <I d={<><path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0z" /><path d="M12 18v4" /></>} />,
  play: <I d={<path d="M7 4l13 8-13 8z" />} />,
  pause: <I d={<><path d="M8 4v16M16 4v16" /></>} />,
  stop: <I d={<rect x="6" y="6" width="12" height="12" />} />,
  rec: <I d={<circle cx="12" cy="12" r="6" fill="currentColor" />} />,
  reset: <I d={<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>} />,
  download: <I d={<><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 21h16" /></>} />,
  folder: <I d={<path d="M3 6h6l2 2h10v11H3z" />} />,
  copy: <I d={<><rect x="8" y="8" width="13" height="13" /><path d="M16 8V3H3v13h5" /></>} />,
  target: <I d={<><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2" /></>} />,
  compass: <I d={<><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /></>} />,
  gyro: <I d={<><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="9" ry="3.5" /></>} />,
  fit: <I d={<><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></>} />,
  check: <I d={<path d="M5 12l5 5 9-10" />} />,
  warn: <I d={<><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.5" /></>} />,
  x: <I d={<path d="M6 6l12 12M18 6L6 18" />} />,
  chip: <I d={<><rect x="6" y="6" width="12" height="12" /><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" /></>} />,
  file: <I d={<><path d="M6 2h8l4 4v16H6z" /><path d="M14 2v4h4" /></>} />,
  dir: <I d={<path d="M3 6h6l2 2h10v11H3z" />} />,
  wand: <I d={<><path d="M4 20L16 8M14 4v2M18 6h2M18 10v.5M20 2l-2 2" /></>} />,
};
