import { useEffect, useRef, useState } from 'react';
import { Icon, Label, Range, Rule, SectionHead, Switch, fix } from '../components/ui.tsx';
import { device, useDevice } from '../device/device.ts';
import { ink, sig } from '../theme.ts';
import { ST } from '../device/protocol.ts';
import { MAG_STAGES, binsDone } from '../device/magstages.ts';

export function DeviceView() {
  const link = useDevice(s => s.link);
  const info = useDevice(s => s.info);
  const status = useDevice(s => s.status);
  const gyro = useDevice(s => s.gyroCal);
  const mag = useDevice(s => s.magCal);
  const last = useDevice(s => s.lastMagCal);
  const on = link === 'live' || link === 'demo';
  const [beta, setBeta] = useState(0.04);
  const [rate, setRate] = useState(100);
  useEffect(() => { if (info?.beta) setBeta(+info.beta); if (info?.rate) setRate(+info.rate); }, [info]);

  return (
    <div className="page scroll-thin">
      <div className="page-pad" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 32, alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
          <section>
            <SectionHead index="01" title="Board" note="Firmware and sensor status reported by the ORBIT board." />
            <div className="card">
              <div className="card-body">
                <dl className="kv" style={{ margin: 0 }}>
                  <dt>Link</dt><dd>{link === 'off' ? 'not connected' : link}</dd>
                  <dt>Firmware</dt><dd>{info?.fw ?? '—'}</dd>
                  <dt>ICM-45686</dt><dd>{chip(info?.icm, status & ST.ICM)}</dd>
                  <dt>MMC5983MA</dt><dd>{chip(info?.mmc, status & ST.MMC)}</dd>
                  <dt>BMP581</dt><dd>{chip(info?.bmp, status & ST.BMP)}</dd>
                  <dt>Output rate</dt><dd>{info?.rate ? `${info.rate} Hz` : '—'}</dd>
                  <dt>Orientation</dt><dd>{status & ST.MAG_FUSION ? '9-DOF (compass)' : on ? '6-DOF' : '—'}</dd>
                  <dt>Altitude filter</dt><dd>{status & ST.ALT_FUSION ? 'Kalman, running' : on ? 'starting' : '—'}</dd>
                </dl>
              </div>
            </div>
          </section>

          <section>
            <SectionHead index="02" title="Calibration" note="Calibration is stored in the board's flash and survives power cycles." />
            <div className="card">
              <div className="card-head">{Icon.gyro}<span style={{ fontWeight: 500 }}>Gyroscope bias</span>
                <span className={`tag${status & ST.GYRO_CAL ? ' solid' : ''}`} style={{ marginLeft: 'auto' }}>{status & ST.GYRO_CAL ? 'calibrated' : 'not calibrated'}</span></div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p className="muted small" style={{ margin: 0 }}>Put the board on a table and don't touch it for ~2 seconds. Removes the small constant rotation every gyro reports at rest.</p>
                {gyro.phase === 'running' && <span className="tag signal" style={{ alignSelf: 'flex-start' }}>Measuring — keep still</span>}
                {gyro.phase === 'moving' && <span className="tag signal" style={{ alignSelf: 'flex-start' }}>Movement detected (σ {gyro.sd?.toFixed(2)} °/s) — hold still</span>}
                {gyro.phase === 'done' && gyro.bias && <span className="mono small">bias {gyro.bias.map(b => fix(b, 3)).join(', ')} °/s</span>}
                <div><button className="btn sm" disabled={!on} onClick={() => device.send('gcal')}>Calibrate gyro</button></div>
              </div>
            </div>
            <div className="card" style={{ marginTop: 16 }}>
              <div className="card-head">{Icon.compass}<span style={{ fontWeight: 500 }}>Compass</span>
                <span className={`tag${status & ST.MAG_CAL ? ' solid' : ''}`} style={{ marginLeft: 'auto' }}>{status & ST.MAG_CAL ? 'calibrated' : 'not calibrated'}</span></div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p className="muted small" style={{ margin: 0 }}>Away from laptops, steel desks and magnets, turn the board about one axis at a time in three guided stages, moving on when you're ready. Corrects hard- and soft-iron distortion and detects the sensor's axis orientation automatically.</p>
                {last && (
                  <dl className="kv" style={{ margin: 0 }}>
                    <dt>Offset</dt><dd>{last.off.map(v => fix(v, 2)).join(', ')} µT</dd>
                    <dt>Scale</dt><dd>{last.scl.map(v => v.toFixed(4)).join(', ')}</dd>
                    <dt>Axis map</dt><dd>{last.mapText}</dd>
                    <dt>Field · dip</dt><dd>{last.field.toFixed(1)} µT · {last.dip.toFixed(1)}°</dd>
                  </dl>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn sm" disabled={!on} onClick={() => device.send('mcal')}>Calibrate compass…</button>
                  <button className="btn sm ghost" disabled={!on} onClick={() => { if (confirm('Clear the calibration stored on the board?')) device.send('clearcal'); }}>Clear calibration</button>
                </div>
              </div>
            </div>
          </section>

          <section>
            <SectionHead index="03" title="Fusion" note="Applied on the board immediately." />
            <div className="card"><div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ flex: 1 }}><div>Use compass</div><div className="faint small">Absolute heading. Turn off near strong magnetic disturbances.</div></div>
                <Switch on={!!(status & ST.MAG_FUSION)} disabled={!on} onChange={v => device.send(`mag ${v ? 1 : 0}`)} />
              </div>
              <Rule />
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Filter gain β</span><span className="mono small">{beta.toFixed(3)}</span></div>
                <Range min={0.005} max={0.3} step={0.005} value={beta} disabled={!on} onChange={setBeta} onCommit={v => device.send(`beta ${v.toFixed(3)}`)} />
                <span className="faint" style={{ fontSize: 12 }}>Lower = smoother and steadier, slower to correct drift. Higher = snappier, more jitter while moving.</span>
              </div>
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Stream rate</span><span className="mono small">{rate} Hz</span></div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {[25, 50, 100].map(r => <button key={r} className={`btn sm${rate === r ? ' on' : ''}`} disabled={!on} onClick={() => { setRate(r); device.send(`rate ${r}`); }}>{r} Hz</button>)}
                </div>
              </div>
              <Rule />
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn sm" disabled={!on} onClick={() => device.send('reset')}>Reset orientation</button>
                <button className="btn sm" disabled={!on} onClick={() => device.send('init')}>Re-initialise sensors</button>
              </div>
            </div></div>
          </section>
        </div>

        <section style={{ position: 'sticky', top: 0 }}>
          <SectionHead index="04" title="Console" note="Every line from the board. Type a command, or 'help'." />
          <Console />
        </section>
      </div>
      {mag.phase !== 'idle' && <MagCalModal />}
    </div>
  );
}

const chip = (reported: string | undefined, live: number) => reported === '1' || live ? 'found' : reported === '0' ? 'missing' : '—';

function Console() {
  const lines = useDevice(s => s.console);
  const link = useDevice(s => s.link);
  const [cmd, setCmd] = useState('');
  const [hist, setHist] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { const b = body.current; if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 80) b.scrollTop = b.scrollHeight; }, [lines]);
  return (
    <div className="term" style={{ height: 'calc(100vh - 230px)', minHeight: 360 }}>
      <div className="term-head"><span>Serial console</span>
        <button className="btn xs" style={{ marginLeft: 'auto' }} onClick={() => device.send('help')} disabled={link === 'off'}>help</button></div>
      <div ref={body} className="term-body">
        {lines.length === 0 && <div className="l" style={{ color: 'var(--ink-faint)' }}>No messages yet.</div>}
        {lines.map((l, i) => <div key={i} className={`l ${l.cls}`}>{l.text}</div>)}
      </div>
      <form className="term-in" onSubmit={e => { e.preventDefault(); if (!cmd.trim()) return; device.send(cmd.trim()); setHist(h => [...h.slice(-50), cmd.trim()]); setHi(-1); setCmd(''); }}>
        <span className="pr">›</span>
        <input value={cmd} onChange={e => setCmd(e.target.value)} placeholder={link === 'off' ? 'not connected' : 'command'} disabled={link === 'off'} spellCheck={false}
          onKeyDown={e => {
            if (e.key === 'ArrowUp' && hist.length) { e.preventDefault(); const i = hi < 0 ? hist.length - 1 : Math.max(0, hi - 1); setHi(i); setCmd(hist[i]); }
            if (e.key === 'ArrowDown' && hi >= 0) { e.preventDefault(); const i = hi + 1; if (i >= hist.length) { setHi(-1); setCmd(''); } else { setHi(i); setCmd(hist[i]); } }
          }} />
      </form>
    </div>
  );
}

/* ---------------------------------------------------------------- compass calibration */
function MagCalModal() {
  const mag = useDevice(s => s.magCal);
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current!, g = c.getContext('2d')!;
    const dpr = Math.min(2, devicePixelRatio), W = 780, H = 260;
    c.width = W * dpr; c.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    let raf = 0;
    const views: [number, number, string][] = [[0, 1, 'X · Y'], [1, 2, 'Y · Z'], [0, 2, 'X · Z']];
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const pts = device.magCloud;
      g.clearRect(0, 0, W, H);
      let r = 30;
      for (const p of pts) r = Math.max(r, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
      views.forEach(([a, b, name], k) => {
        const cx = 130 + k * 260, cy = 125, s = 105 / (r * 1.1);
        g.strokeStyle = ink(.1); g.lineWidth = 1;
        g.beginPath(); g.moveTo(cx - 110, cy); g.lineTo(cx + 110, cy); g.moveTo(cx, cy - 110); g.lineTo(cx, cy + 110); g.stroke();
        g.beginPath(); g.arc(cx, cy, 105, 0, Math.PI * 2); g.stroke();
        g.fillStyle = ink(.5); g.font = '12px "Hanken Grotesk", sans-serif'; g.textAlign = 'left'; g.fillText(name, cx - 110, 250);
        g.fillStyle = sig(.7);
        for (let i = 0; i < pts.length; i++) g.fillRect(cx + pts[i][a] * s - 1, cy - pts[i][b] * s - 1, 2, 2);
      });
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const r = mag.result;
  return (
    <div className="scrim">
      <div className="modal">
        <div className="card-head"><Label>Compass calibration</Label>
          <span className="tag" style={{ marginLeft: 'auto' }}>{mag.phase === 'running' ? `${mag.n} samples` : mag.phase}</span></div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {mag.phase === 'running' && <StagePanel />}
          <canvas ref={cv} style={{ width: 780, height: 260, maxWidth: '100%', alignSelf: 'center' }} />
          {mag.phase === 'done' && r && (
            <dl className="kv" style={{ margin: 0 }}>
              <dt>Offset</dt><dd>{r.off.map(v => fix(v, 2)).join(', ')} µT</dd>
              <dt>Scale</dt><dd>{r.scl.map(v => v.toFixed(4)).join(', ')}</dd>
              <dt>Axis map</dt><dd>{r.mapText}</dd>
              <dt>Field strength</dt><dd>{r.field.toFixed(1)} µT</dd>
              <dt>Dip angle</dt><dd>{r.dip.toFixed(1)}°</dd>
              <dt>Confidence</dt><dd>{r.confidence.toFixed(1)}{r.confidence < 3 ? ' — low, repeat with more varied orientations' : ''}</dd>
            </dl>
          )}
          {mag.phase === 'fail' && <div className="tag signal" style={{ alignSelf: 'flex-start' }}>Failed: {mag.reason}</div>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            {mag.phase === 'running' && <>
              <button className="btn sm" onClick={() => device.send('mcancel')}>Cancel</button>
              <StageButtons />
            </>}
            {mag.phase !== 'running' && <button className="btn sm primary" onClick={() => device.closeMagCal()}>Close</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function StagePanel() {
  const mag = useDevice(s => s.magCal);
  const i = mag.stage ?? 0, st = MAG_STAGES[i], bins = mag.bins ?? [];
  const got = bins.filter(Boolean).length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        {MAG_STAGES.map((m, k) => <span key={k} className={`tag${k === i ? ' signal' : k < i ? ' solid' : ''}`}>{k + 1} · {m.title}</span>)}
        <span className="tag" style={{ marginLeft: 'auto' }}>{mag.n} samples</span>
      </div>
      <p className="muted small" style={{ margin: 0 }}>{st.hint}</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <Ring bins={bins} active={!!mag.active} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="mono small">{Math.round(got / bins.length * 100 || 0)}% of the turn</span>
          <span className="faint small">{mag.active ? mag.paused ? 'Paused — nothing is being recorded.' : `Turning about ${'XYZ'[st.axis]} — keep going slowly.` : `Waiting for a steady turn about the ${'XYZ'[st.axis]} axis…`}</span>
          <span className="faint small">{binsDone(bins) ? 'Full turn recorded — switch to the next stage.' : 'Move on whenever you have turned a full circle.'}</span>
        </div>
      </div>
    </div>
  );
}

function StageButtons() {
  const mag = useDevice(s => s.magCal);
  const i = mag.stage ?? 0, last = i === MAG_STAGES.length - 1, ok = binsDone(mag.bins);  // the ring is a guide only: you decide when to move on
  return <>
    <button className="btn sm ghost" onClick={() => device.magResetStage()} title="Clear what was recorded for this axis only">Reset {'XYZ'[MAG_STAGES[i].axis]}</button>
    <button className="btn sm" onClick={() => device.magPause(!mag.paused)}>{mag.paused ? 'Resume' : 'Pause'}</button>
    {i > 0 && <button className="btn sm ghost" onClick={() => device.magStage(-1)}>Back</button>}
    {last
      ? <button className="btn sm primary" onClick={() => device.send('mstop')}>Finish</button>
      : <button className={`btn sm${ok ? ' primary' : ''}`} onClick={() => device.magStage(1)}>Next stage →</button>}
  </>;
}

function Ring({ bins, active }: { bins: boolean[]; active: boolean }) {
  const n = bins.length || 24, R = 40, r = 28;
  return (
    <svg width={96} height={96} viewBox="-48 -48 96 96" style={{ flex: 'none', opacity: active ? 1 : .55 }}>
      {Array.from({ length: n }, (_, k) => {
        const a0 = (k / n) * Math.PI * 2 - Math.PI / 2 + .03, a1 = ((k + 1) / n) * Math.PI * 2 - Math.PI / 2 - .03;
        const p = (rad: number, a: number) => `${(Math.cos(a) * rad).toFixed(2)},${(Math.sin(a) * rad).toFixed(2)}`;
        return <path key={k} d={`M${p(r, a0)} L${p(R, a0)} A${R},${R} 0 0 1 ${p(R, a1)} L${p(r, a1)} A${r},${r} 0 0 0 ${p(r, a0)}Z`}
          fill={bins[k] ? 'var(--signal)' : 'var(--rule)'} />;
      })}
    </svg>
  );
}
