import { useRef } from 'react';
import { Board3D, type Board3DHandle } from '../components/Board3D.tsx';
import { Compass } from '../components/Compass.tsx';
import { Chart, LegendSwatch, type Series } from '../components/Chart.tsx';
import { Label, Rule, Readout, fix, sgn, Icon } from '../components/ui.tsx';
import { device, useDevice } from '../device/device.ts';
import { ST, cardinal, euler, heading, norm3 } from '../device/protocol.ts';
import { useTicker } from '../hooks.ts';

const ACC: Series[] = [{ ch: 'ax', label: 'X', style: 'solid' }, { ch: 'ay', label: 'Y', style: 'faded' }, { ch: 'az', label: 'Z', style: 'dashed' }];
const GYR: Series[] = [{ ch: 'gx', label: 'X', style: 'solid' }, { ch: 'gy', label: 'Y', style: 'faded' }, { ch: 'gz', label: 'Z', style: 'dashed' }];
const MAG: Series[] = [{ ch: 'mx', label: 'X', style: 'solid' }, { ch: 'my', label: 'Y', style: 'faded' }, { ch: 'mz', label: 'Z', style: 'dashed' }];

export function LiveView() {
  const hasFrame = useDevice(s => s.hasFrame);
  const link = useDevice(s => s.link);
  const board = useRef<Board3DHandle | null>(null);
  useTicker(12);
  const f = device.latest;
  const e = f ? euler(f.q) : { roll: 0, pitch: 0, yaw: 0 };
  const h = f ? heading(f.q) : 0;
  const st = f?.status ?? 0;
  const alt0 = useRef<number | null>(null);
  if (!f) alt0.current = null; else if (alt0.current === null && f.alt) alt0.current = f.alt;

  return (
    <div className="page" style={{ overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, right: 300, bottom: 190 }}>
        <Board3D handle={hdl => (board.current = hdl)} />
        {/* attitude */}
        <div style={{ position: 'absolute', top: 28, left: 32, display: 'flex', flexDirection: 'column', gap: 22, pointerEvents: 'none' }}>
          <Readout size="lg" label="Roll" value={sgn(e.roll, 1)} unit="°" />
          <Readout size="lg" label="Pitch" value={sgn(e.pitch, 1)} unit="°" />
          <Readout size="lg" label="Heading" value={(h.toFixed(1) === '360.0' ? '0.0' : h.toFixed(1)).padStart(5, '0')} unit={`° ${cardinal(h)}`} />
        </div>
        <div style={{ position: 'absolute', top: 24, right: 24, display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: 360 }}>
          <StatusTag on={!!(st & ST.MAG_FUSION)} text={st & ST.MAG_FUSION ? '9-DOF · compass' : '6-DOF · relative'} />
          {!!(st & ST.CONVERGING) && <span className="tag signal">Converging</span>}
          {!!(st & ST.CAL_GYRO) && <span className="tag signal">Gyro calibrating — keep still</span>}
          {!!(st & ST.MAG_REJECT) && <span className="tag signal">Magnetic disturbance</span>}
          {f && !(st & ST.MAG_CAL) && !!(st & ST.MMC) && <span className="tag">Compass not calibrated</span>}
        </div>
        <div style={{ position: 'absolute', left: 32, bottom: 20, display: 'flex', gap: 8 }}>
          <button className="btn sm" onClick={() => board.current?.zeroHeading()} title="Turn the scene so the board faces right">{Icon.target} Zero heading</button>
          <button className="btn sm" onClick={() => board.current?.home()}>{Icon.fit} Reset view</button>
        </div>
        {!hasFrame && (
          <div className="empty">
            <div>
              <Label>{link === 'off' ? 'No device' : 'Waiting for data'}</Label>
              <div className="h3">{link === 'off' ? 'Connect the ORBIT board over USB-C' : 'Listening…'}</div>
              <div className="muted small">or press <b>Demo</b> in the top bar to explore with a simulated board</div>
            </div>
          </div>
        )}
      </div>

      {/* right column */}
      <aside style={{ position: 'absolute', top: 0, right: 0, bottom: 190, width: 300, borderLeft: '1px solid var(--rule)', padding: '24px 24px', display: 'flex', flexDirection: 'column', gap: 20, overflow: 'auto' }} className="scroll-thin">
        <div style={{ display: 'flex', justifyContent: 'center' }}><Compass size={210} /></div>
        <Rule />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
          <Readout size="sm" label="Altitude" value={f ? fix(f.alt, 2) : '—'} unit="m" />
          <Readout size="sm" label="Relative" value={f && alt0.current !== null ? sgn(f.alt - alt0.current, 2) : '—'} unit="m" />
          <Readout size="sm" label="V-speed" value={f ? sgn(f.vz, 2) : '—'} unit="m/s" />
          <Readout size="sm" label="Pressure" value={f ? f.hPa.toFixed(2) : '—'} unit="hPa" />
          <Readout size="sm" label="|Accel|" value={f ? norm3(f.acc).toFixed(3) : '—'} unit="g" />
          <Readout size="sm" label="|Field|" value={f ? norm3(f.mag).toFixed(1) : '—'} unit="µT" />
          <Readout size="sm" label="IMU temp" value={f ? f.imuC.toFixed(1) : '—'} unit="°C" />
          <Readout size="sm" label="Baro temp" value={f ? f.baroC.toFixed(1) : '—'} unit="°C" />
        </div>
        <Rule />
        <div>
          <Label>Quaternion · w x y z</Label>
          <div className="mono small" style={{ marginTop: 8, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
            {(f?.q ?? [1, 0, 0, 0]).map((v, i) => <span key={i}>{sgn(v, 3)}</span>)}
          </div>
        </div>
      </aside>

      {/* bottom sparklines */}
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 190, borderTop: '1px solid var(--rule)', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <Mini title="Acceleration" unit="g" series={ACC} minSpan={0.2} border />
        <Mini title="Rotation rate" unit="°/s" series={GYR} minSpan={10} border />
        <Mini title="Magnetic field" unit="µT" series={MAG} minSpan={10} />
      </div>
    </div>
  );
}

function StatusTag({ on, text }: { on: boolean; text: string }) {
  return <span className={`tag${on ? ' solid' : ''}`}>{text}</span>;
}

function Mini({ title, unit, series, minSpan, border }: { title: string; unit: string; series: Series[]; minSpan: number; border?: boolean }) {
  return (
    <div style={{ padding: '14px 16px 8px', borderRight: border ? '1px solid var(--rule)' : undefined, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Label>{title}</Label><span className="faint mono" style={{ fontSize: 11 }}>{unit}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 10 }}>
          {series.map(s => <span key={s.ch} style={{ display: 'flex', alignItems: 'center', gap: 5 }} className="mono faint"><LegendSwatch style={s.style} /><span style={{ fontSize: 11 }}>{s.label}</span></span>)}
        </div>
      </div>
      <div style={{ flex: 1, minHeight: 0 }}><Chart series={series} seconds={10} minSpan={minSpan} height="100%" /></div>
    </div>
  );
}
