import { useEffect, useRef, useState } from 'react';
import { Icon, Label, Range, Rule, Readout, Seg, fix, sgn } from '../components/ui.tsx';
import { device, useDevice } from '../device/device.ts';
import { cardinal } from '../device/protocol.ts';
import { DEFAULT_ODO, Odometry, type OdoMode, type OdoSettings } from '../odometry/engine.ts';
import { useTicker } from '../hooks.ts';
import { saveText, stamp } from '../files.ts';
import { ink, pal, sig } from '../theme.ts';

/* one engine for the whole app: it keeps tracking while you look at other views */
const saved = (() => { try { return JSON.parse(localStorage.getItem('orbit.odo') || '{}'); } catch { return {}; } })();
export const odo = new Odometry({ ...DEFAULT_ODO, ...saved });
device.onFrame((f, t) => odo.feed(f, t));
const persist = () => localStorage.setItem('orbit.odo', JSON.stringify(odo.settings));

export function OdometryView() {
  useTicker(10);
  const has = useDevice(s => s.hasFrame);
  const [, bump] = useState(0);
  const refresh = () => bump(n => n + 1);
  const [follow, setFollow] = useState(true);
  const [calOpen, setCalOpen] = useState(false);
  const [origin, setOrigin] = useState(() => localStorage.getItem('orbit.origin') || '');
  const s = odo.s;
  const set = (patch: Partial<OdoSettings>) => { Object.assign(odo.settings, patch); persist(); refresh(); };

  const exportCSV = async () => {
    if (!odo.track.length) return device.toast('No track yet');
    await saveText(`orbit-track-${stamp()}.csv`, odo.toCSV(), [{ name: 'CSV', extensions: ['csv'] }]);
  };
  const exportGeo = async () => {
    if (!odo.track.length) return device.toast('No track yet');
    const m = origin.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (!m) return device.toast('Enter the start point as "lat, lon" to export GeoJSON');
    localStorage.setItem('orbit.origin', origin);
    await saveText(`orbit-track-${stamp()}.geojson`, odo.toGeoJSON(+m[1], +m[2]), [{ name: 'GeoJSON', extensions: ['geojson', 'json'] }]);
  };

  const pace = s.speed > 0.2 ? 1000 / s.speed / 60 : 0;   // min/km

  return (
    <div className="page" style={{ overflow: 'hidden', display: 'grid', gridTemplateColumns: '1fr 340px' }}>
      <div style={{ position: 'relative', minWidth: 0, display: 'grid', gridTemplateRows: '1fr 150px' }}>
        <div style={{ position: 'relative', minHeight: 0 }}>
          <TrackMap follow={follow} />
          <div style={{ position: 'absolute', top: 20, left: 24, display: 'flex', gap: 8, alignItems: 'center' }}>
            <Seg value={odo.settings.mode} onChange={(m: OdoMode) => { set({ mode: m }); odo.reset(); }} options={[
              { value: 'pdr', label: 'Hand-held · PDR', title: 'Hold the board in front of you, or clip it to your chest/belt' },
              { value: 'zupt', label: 'Foot-mounted · ZUPT', title: 'Strap the board flat on top of your shoe' },
            ]} />
          </div>
          <div style={{ position: 'absolute', top: 20, right: 20, display: 'flex', gap: 8 }}>
            <button className={`btn sm${follow ? ' on' : ''}`} onClick={() => setFollow(f => !f)}>{Icon.target} Follow</button>
          </div>
          <div style={{ position: 'absolute', left: 24, bottom: 18, display: 'flex', gap: 8 }}>
            {s.running
              ? <button className="btn primary" onClick={() => { odo.pause(); refresh(); }}>{Icon.pause} Pause</button>
              : <button className="btn primary" disabled={!has} onClick={() => { odo.start(); refresh(); }}>{Icon.play} {s.elapsed > 0 ? 'Resume' : 'Start walking'}</button>}
            <button className="btn" onClick={() => { odo.reset(); refresh(); }}>{Icon.reset} Reset</button>
          </div>
          {!s.running && s.elapsed === 0 && (
            <div className="empty">
              <div style={{ maxWidth: 420 }}>
                <Label>{odo.settings.mode === 'pdr' ? 'Pedestrian dead reckoning' : 'Zero-velocity inertial navigation'}</Label>
                <div className="h3">{has ? 'Press Start, then walk' : 'Connect the board to begin'}</div>
                <div className="muted small">
                  {odo.settings.mode === 'pdr'
                    ? 'Hold the board steady in front of you with the header toward you (board +X forward). Each step is detected, sized and placed along your heading.'
                    : 'Strap the board flat on top of your shoe, +X pointing forward. Stand still for a second, then walk normally — every foot-fall resets the drift.'}
                </div>
              </div>
            </div>
          )}
        </div>
        <div style={{ borderTop: '1px solid var(--rule)', padding: '12px 24px 10px', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Label>Elevation profile</Label><span className="faint mono" style={{ fontSize: 11 }}>m vs distance</span></div>
          <Profile />
        </div>
      </div>

      <aside className="scroll-thin" style={{ borderLeft: '1px solid var(--rule)', overflow: 'auto', padding: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
          <Readout size="lg" label="Distance" value={s.distance < 1000 ? s.distance.toFixed(1) : (s.distance / 1000).toFixed(2)} unit={s.distance < 1000 ? 'm' : 'km'} />
          <Readout size="lg" label="Steps" value={s.steps} />
        </div>
        <Rule />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
          <Readout size="sm" label="Time" value={fmtTime(s.elapsed)} />
          <Readout size="sm" label="Cadence" value={Math.round(s.cadence)} unit="spm" />
          <Readout size="sm" label="Speed" value={s.speed.toFixed(2)} unit="m/s" />
          <Readout size="sm" label="Pace" value={pace ? `${Math.floor(pace)}:${String(Math.round((pace % 1) * 60)).padStart(2, '0')}` : '—'} unit="/km" />
          <Readout size="sm" label="Stride" value={s.stride.toFixed(2)} unit="m" />
          <Readout size="sm" label="Heading" value={Math.round(s.heading)} unit={`° ${cardinal(s.heading)}`} />
          <Readout size="sm" label="East" value={sgn(s.e, 1)} unit="m" />
          <Readout size="sm" label="North" value={sgn(s.n, 1)} unit="m" />
        </div>
        <Rule />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
          <Readout size="sm" label="Floor" value={sgn(s.floor, 0).replace('+0', '0')} sub={`${odo.settings.floorHeight} m / floor`} />
          <Readout size="sm" label="Altitude Δ" value={Number.isNaN(s.alt0) ? '—' : sgn(s.alt - s.alt0, 1)} unit="m" />
          <Readout size="sm" label="Climb" value={s.climb.toFixed(1)} unit="m" />
          <Readout size="sm" label="Descent" value={s.descent.toFixed(1)} unit="m" />
        </div>
        {odo.settings.mode === 'zupt' && <div className={`tag${s.stance ? " signal" : ""}`} style={{ alignSelf: "flex-start" }}>{s.stance ? 'Foot on ground' : 'Swing'}</div>}
        <Rule />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Label>Settings</Label>
          {odo.settings.mode === 'pdr' && (
            <Slider label="Stride constant K" value={odo.settings.strideK} min={0.25} max={0.7} step={0.005} fmt={v => v.toFixed(3)}
              hint="Step length = K × (accel swing)^¼. Tune with Calibrate." onChange={v => set({ strideK: v })} />
          )}
          {odo.settings.mode === 'zupt' && <>
            <Slider label="Stance accel window" value={odo.settings.stanceAccG} min={0.04} max={0.3} step={0.01} fmt={v => `±${v.toFixed(2)} g`} hint="How close to 1 g the foot must read to count as planted." onChange={v => set({ stanceAccG: v })} />
            <Slider label="Stance gyro limit" value={odo.settings.stanceGyroDps} min={10} max={120} step={1} fmt={v => `${v} °/s`} hint="Raise for brisk walking; lower if strides are missed while standing." onChange={v => set({ stanceGyroDps: v })} />
          </>}
          <Slider label="Map rotation" value={odo.settings.headingOffset} min={-180} max={180} step={1} fmt={v => `${sgn(v, 0)}°`} hint="Rotate headings — e.g. magnetic declination, or to align the track with a floor plan." onChange={v => set({ headingOffset: v })} />
          <Slider label="Floor height" value={odo.settings.floorHeight} min={2.4} max={5} step={0.1} fmt={v => `${v.toFixed(1)} m`} onChange={v => set({ floorHeight: v })} />
          {odo.settings.mode === 'pdr' && <button className="btn sm" disabled={odo.s.distance < 1} onClick={() => setCalOpen(true)}>{Icon.wand} Calibrate stride…</button>}
        </div>
        <Rule />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Label>Export</Label>
          <button className="btn sm" onClick={exportCSV}>{Icon.download} Track CSV</button>
          <div className="field">
            <input className="input" placeholder="start lat, lon  e.g. 51.5007, -0.1246" value={origin} onChange={e => setOrigin(e.target.value)} />
            <button className="btn sm" onClick={exportGeo}>{Icon.download} GeoJSON (for maps)</button>
          </div>
        </div>
      </aside>
      {calOpen && <StrideCal onClose={() => { setCalOpen(false); refresh(); }} />}
    </div>
  );
}

function StrideCal({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState('20');
  const measured = odo.s.distance;
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="modal" style={{ width: 440 }} onMouseDown={e => e.stopPropagation()}>
        <div className="card-head"><Label>Calibrate stride</Label></div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p className="muted small" style={{ margin: 0 }}>Walk a known distance (a track, a measured corridor) from Reset, then enter the real distance. K is scaled by real ÷ measured.</p>
          <div className="kv"><dt>Measured</dt><dd>{measured.toFixed(2)} m</dd><dt>Current K</dt><dd>{odo.settings.strideK.toFixed(3)}</dd></div>
          <div className="field"><Label>Real distance (m)</Label><input className="input" value={v} onChange={e => setV(e.target.value)} autoFocus /></div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn sm" onClick={onClose}>Cancel</button>
            <button className="btn sm primary" onClick={() => {
              const a = parseFloat(v);
              if (odo.calibrateStride(a)) { persist(); device.toast(`Stride K → ${odo.settings.strideK.toFixed(3)}`); }
              onClose();
            }}>Apply</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Slider({ label, value, min, max, step, fmt, hint, onChange }: { label: string; value: number; min: number; max: number; step: number; fmt: (v: number) => string; hint?: string; onChange: (v: number) => void }) {
  return (
    <div className="field">
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="small">{label}</span><span className="mono small">{fmt(value)}</span></div>
      <Range min={min} max={max} step={step} value={value} onChange={onChange} />
      {hint && <span className="faint" style={{ fontSize: 11.5, lineHeight: 1.45 }}>{hint}</span>}
    </div>
  );
}

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* ---------------------------------------------------------------- map */
function TrackMap({ follow }: { follow: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const view = useRef({ cx: 0, cy: 0, scale: 18, follow });   // px per metre
  view.current.follow = follow;

  useEffect(() => {
    const c = cv.current!, g = c.getContext('2d')!;
    let w = 0, h = 0, raf = 0;
    const resize = () => {
      const r = c.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio);
      w = r.width; h = r.height; c.width = w * dpr; c.height = h * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();

    // pan & zoom
    let drag: { x: number; y: number; cx: number; cy: number } | null = null;
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, cx: view.current.cx, cy: view.current.cy }; c.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const v = view.current;
      v.cx = drag.cx - (e.clientX - drag.x) / v.scale; v.cy = drag.cy + (e.clientY - drag.y) / v.scale;
    };
    const up = () => { drag = null; };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current, r = c.getBoundingClientRect();
      const mx = (e.clientX - r.left - w / 2) / v.scale + v.cx, my = -(e.clientY - r.top - h / 2) / v.scale + v.cy;
      const k = Math.exp(-e.deltaY * 0.0015);
      v.scale = Math.min(400, Math.max(1, v.scale * k));
      v.cx = mx - (e.clientX - r.left - w / 2) / v.scale; v.cy = my + (e.clientY - r.top - h / 2) / v.scale;
    };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up);
    c.addEventListener('wheel', wheel, { passive: false });

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const v = view.current, s = odo.s, tr = odo.track;
      if (v.follow && !drag) {
        // keep the walker in view and zoom out to fit the whole track
        let minE = Math.min(0, s.e), maxE = Math.max(0, s.e), minN = Math.min(0, s.n), maxN = Math.max(0, s.n);
        for (const p of tr) { if (p.e < minE) minE = p.e; if (p.e > maxE) maxE = p.e; if (p.n < minN) minN = p.n; if (p.n > maxN) maxN = p.n; }
        const fit = Math.min((w - 160) / Math.max(8, maxE - minE), (h - 160) / Math.max(8, maxN - minN));
        const tcx = (minE + maxE) / 2, tcy = (minN + maxN) / 2;
        v.scale += (Math.min(60, fit) - v.scale) * 0.08;
        v.cx += (tcx - v.cx) * 0.08; v.cy += (tcy - v.cy) * 0.08;
      }
      const X = (e: number) => w / 2 + (e - v.cx) * v.scale;
      const Y = (n: number) => h / 2 - (n - v.cy) * v.scale;
      g.clearRect(0, 0, w, h);

      // metric grid: pick a spacing that is ~60-140 px
      const steps = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
      const gs = steps.find(st => st * v.scale >= 60) ?? 500;
      g.lineWidth = 1;
      const e0 = Math.floor((v.cx - w / 2 / v.scale) / gs) * gs, e1 = v.cx + w / 2 / v.scale;
      const n0 = Math.floor((v.cy - h / 2 / v.scale) / gs) * gs, n1 = v.cy + h / 2 / v.scale;
      g.font = '11px "Hanken Grotesk", sans-serif'; g.fillStyle = ink(.3);
      for (let e = e0; e <= e1; e += gs) {
        const x = Math.round(X(e)) + 0.5;
        g.strokeStyle = Math.abs(e) < 1e-6 ? ink(.18) : ink(.06);
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
      }
      for (let n = n0; n <= n1; n += gs) {
        const y = Math.round(Y(n)) + 0.5;
        g.strokeStyle = Math.abs(n) < 1e-6 ? ink(.18) : ink(.06);
        g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
      }
      // scale bar
      const sbx = w - 40 - gs * v.scale, sby = h - 26;
      g.strokeStyle = ink(.7); g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(sbx, sby - 4); g.lineTo(sbx, sby); g.lineTo(w - 40, sby); g.lineTo(w - 40, sby - 4); g.stroke();
      g.fillStyle = ink(.6); g.textAlign = 'center'; g.fillText(`${gs} m`, (sbx + w - 40) / 2, sby - 10);
      // north arrow
      g.save(); g.translate(w - 44, 74);
      g.strokeStyle = pal().ink; g.lineWidth = 1; g.beginPath(); g.arc(0, 0, 16, 0, Math.PI * 2); g.globalAlpha = 0.15; g.stroke(); g.globalAlpha = 1;
      g.beginPath(); g.moveTo(0, -12); g.lineTo(5, 6); g.lineTo(0, 2); g.lineTo(-5, 6); g.closePath(); g.fillStyle = pal().signal; g.fill();
      g.font = '600 10px "Hanken Grotesk", sans-serif'; g.fillText('N', 0, -22);
      g.restore();

      // start marker
      g.strokeStyle = ink(.8); g.lineWidth = 1.5;
      g.beginPath(); g.arc(X(0), Y(0), 6, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(X(0), Y(0), 1.5, 0, Math.PI * 2); g.fillStyle = ink(.8); g.fill();

      // path (weight follows elevation: thicker when higher than the start)
      if (tr.length) {
        g.lineJoin = 'round'; g.lineCap = 'round';
        g.strokeStyle = pal().signal; g.lineWidth = 2;
        g.beginPath(); g.moveTo(X(0), Y(0));
        for (const p of tr) g.lineTo(X(p.e), Y(p.n));
        g.lineTo(X(s.e), Y(s.n));
        g.stroke();
        // step dots when zoomed in
        if (v.scale > 25) {
          g.fillStyle = pal().ground; g.lineWidth = 1;
          for (const p of tr) { g.beginPath(); g.arc(X(p.e), Y(p.n), 2.2, 0, Math.PI * 2); g.fill(); g.stroke(); }
        }
      }
      // walker: filled dot + heading wedge
      const hx = X(s.e), hy = Y(s.n), a = s.heading * Math.PI / 180;
      g.save(); g.translate(hx, hy); g.rotate(a);
      g.beginPath(); g.moveTo(0, -24); g.lineTo(9, -6); g.lineTo(-9, -6); g.closePath();
      g.fillStyle = sig(.22); g.fill();
      g.restore();
      g.beginPath(); g.arc(hx, hy, 7, 0, Math.PI * 2); g.fillStyle = pal().signal; g.fill();
      g.beginPath(); g.arc(hx, hy, 2.5, 0, Math.PI * 2); g.fillStyle = pal().ground; g.fill();
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('wheel', wheel);
    };
  }, []);
  return <canvas ref={cv} className="grid-free" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'grab', touchAction: 'none' }} />;
}

function Profile() {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current!, g = c.getContext('2d')!;
    let raf = 0, w = 0, h = 0, ver = -1;
    const resize = () => { const r = c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio); w = r.width; h = r.height; c.width = w * d; c.height = h * d; g.setTransform(d, 0, 0, d, 0, 0); ver = -1; };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (ver === odo.version + pal().version * 1e9) return;
      ver = odo.version + pal().version * 1e9;
      g.clearRect(0, 0, w, h);
      const tr = odo.track;
      const L = 40, T = 6, B = 16, pw = w - L - 8, ph = h - T - B;
      let lo = -1, hi = 1;
      for (const p of tr) { lo = Math.min(lo, p.alt); hi = Math.max(hi, p.alt); }
      const dist: number[] = []; let d = 0;
      for (let i = 0; i < tr.length; i++) { if (i) d += Math.hypot(tr[i].e - tr[i - 1].e, tr[i].n - tr[i - 1].n); else d = Math.hypot(tr[0].e, tr[0].n); dist.push(d); }
      const dmax = Math.max(10, d);
      const x = (v: number) => L + v / dmax * pw, y = (v: number) => T + ph - (v - lo) / (hi - lo) * ph;
      g.font = '11px "Hanken Grotesk", sans-serif'; g.fillStyle = ink(.4); g.textAlign = 'right'; g.textBaseline = 'middle';
      for (const v of [lo, 0, hi]) {
        const yy = Math.round(y(v)) + 0.5;
        g.strokeStyle = v === 0 ? ink(.2) : ink(.06); g.beginPath(); g.moveTo(L, yy); g.lineTo(L + pw, yy); g.stroke();
        g.fillText(fix(v, 1), L - 6, yy);
      }
      g.textAlign = 'right'; g.textBaseline = 'top'; g.fillText(`${dmax.toFixed(0)} m`, L + pw, T + ph + 3);
      if (!tr.length) return;
      g.beginPath(); g.moveTo(x(0), y(0));
      tr.forEach((p, i) => g.lineTo(x(dist[i]), y(p.alt)));
      g.lineTo(x(dist[dist.length - 1]), y(lo)); g.lineTo(x(0), y(lo)); g.closePath();
      g.fillStyle = sig(.12); g.fill();
      g.beginPath(); g.moveTo(x(0), y(0));
      tr.forEach((p, i) => g.lineTo(x(dist[i]), y(p.alt)));
      g.strokeStyle = pal().signal; g.lineWidth = 1.5; g.stroke();
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);
  return <canvas ref={cv} style={{ width: '100%', flex: 1, minHeight: 0, display: 'block' }} />;
}
