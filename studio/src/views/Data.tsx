import { useState } from 'react';
import { Chart, LegendSwatch, type Series } from '../components/Chart.tsx';
import { Icon, Label, Seg, fix } from '../components/ui.tsx';
import { device, useDevice } from '../device/device.ts';
import type { Channel } from '../device/history.ts';
import { useTicker } from '../hooks.ts';
import { saveText, stamp } from '../files.ts';

interface Panel { id: string; title: string; unit: string; series: Series[]; minSpan: number; decimals: number; range?: [number, number]; wrap?: number; note: string }

const xyz = (p: string): Series[] => [
  { ch: `${p}x` as Channel, label: 'X', style: 'solid' }, { ch: `${p}y` as Channel, label: 'Y', style: 'faded' }, { ch: `${p}z` as Channel, label: 'Z', style: 'dashed' }];

const PANELS: Panel[] = [
  { id: 'acc', title: 'Accelerometer', unit: 'g', series: [...xyz('a'), { ch: 'amag', label: '|a|', style: 'dotted' }], minSpan: 0.2, decimals: 3, note: 'Specific force in the board frame. At rest |a| = 1 g (gravity).' },
  { id: 'gyr', title: 'Gyroscope', unit: '°/s', series: xyz('g'), minSpan: 4, decimals: 2, note: 'Rotation rate, bias-corrected. At rest every axis sits near 0.' },
  { id: 'mag', title: 'Magnetometer', unit: 'µT', series: xyz('m'), minSpan: 10, decimals: 1, note: 'Earth field 25–65 µT. Large changes mean nearby steel, magnets or currents.' },
  { id: 'att', title: 'Orientation', unit: '°', series: [{ ch: 'roll', label: 'Roll', style: 'solid' }, { ch: 'pitch', label: 'Pitch', style: 'faded' }], minSpan: 10, decimals: 1, note: 'Roll and pitch from sensor fusion.' },
  { id: 'hdg', title: 'Heading', unit: '°', series: [{ ch: 'heading', label: 'Heading', style: 'solid' }], minSpan: 10, decimals: 1, range: [0, 360], wrap: 360, note: 'Clockwise from magnetic north (relative when the compass is off).' },
  { id: 'alt', title: 'Altitude', unit: 'm', series: [{ ch: 'alt', label: 'Alt', style: 'solid' }], minSpan: 0.5, decimals: 2, note: 'Barometric altitude fused with vertical acceleration.' },
  { id: 'vz', title: 'Vertical speed', unit: 'm/s', series: [{ ch: 'vz', label: 'Vz', style: 'solid' }], minSpan: 0.4, decimals: 2, note: 'From the altitude Kalman filter. Positive = rising.' },
  { id: 'baro', title: 'Pressure', unit: 'hPa', series: [{ ch: 'hPa', label: 'P', style: 'solid' }], minSpan: 0.1, decimals: 3, note: '~0.12 hPa per metre near sea level.' },
  { id: 'temp', title: 'Temperature', unit: '°C', series: [{ ch: 'imuC', label: 'IMU', style: 'solid' }, { ch: 'baroC', label: 'Baro', style: 'dashed' }], minSpan: 1, decimals: 2, note: 'Die temperatures. Gyro bias drifts with temperature.' },
];

const WINDOWS = [5, 10, 30, 60];

export function DataView() {
  const [seconds, setSeconds] = useState(10);
  const [paused, setPaused] = useState(false);
  const [cols, setCols] = useState<2 | 3>(3);
  const rec = useDevice(s => s.recording);
  const has = useDevice(s => s.hasFrame);

  const stopRec = async () => {
    const csv = device.stopRecording();
    if (!csv) { device.toast('Nothing recorded'); return; }
    const p = await saveText(`orbit-${stamp()}.csv`, csv, [{ name: 'CSV', extensions: ['csv'] }]);
    if (p) device.toast(`Saved ${csv.split('\n').length - 2} samples`);
  };

  return (
    <div className="page scroll-thin">
      <div className="page-pad">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 'var(--sp-5)', flexWrap: 'wrap' }}>
          <Label>Window</Label>
          <Seg size="sm" value={seconds} onChange={setSeconds} options={WINDOWS.map(w => ({ value: w, label: `${w} s` }))} />
          <button className={`btn sm${paused ? ' on' : ''}`} onClick={() => setPaused(p => !p)}>{paused ? Icon.play : Icon.pause}{paused ? 'Resume' : 'Pause'}</button>
          <Seg size="sm" value={cols} onChange={setCols} options={[{ value: 2, label: '2 col' }, { value: 3, label: '3 col' }]} />
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
            {rec && <span className="tag signal">REC · {rec.rows} rows · {Math.round((Date.now() - rec.startedAt) / 1000)} s</span>}
            {rec
              ? <button className="btn sm primary" onClick={stopRec}>{Icon.stop} Stop & save CSV</button>
              : <button className="btn sm" disabled={!has} onClick={() => device.startRecording()}>{Icon.rec} Record</button>}
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 16 }}>
          {PANELS.map(p => <PanelCard key={p.id} p={p} seconds={seconds} paused={paused} />)}
        </div>
      </div>
    </div>
  );
}

function PanelCard({ p, seconds, paused }: { p: Panel; seconds: number; paused: boolean }) {
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div className="card-head">
        <span style={{ fontWeight: 500 }}>{p.title}</span><span className="faint mono" style={{ fontSize: 11 }}>{p.unit}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 10 }}>
          {p.series.map(s => <span key={s.ch} style={{ display: 'flex', alignItems: 'center', gap: 5 }} className="faint"><LegendSwatch style={s.style} /><span className="mono" style={{ fontSize: 11 }}>{s.label}</span></span>)}
        </div>
      </div>
      <div style={{ padding: '6px 8px 0' }}>
        <Chart series={p.series} seconds={seconds} paused={paused} minSpan={p.minSpan} range={p.range} wrap={p.wrap} height={170} />
      </div>
      <Stats p={p} seconds={seconds} paused={paused} />
      <div className="faint small" style={{ padding: '0 14px 12px', fontSize: 12 }}>{p.note}</div>
    </div>
  );
}

function Stats({ p, seconds, paused }: { p: Panel; seconds: number; paused: boolean }) {
  useTicker(paused ? 0.0001 : 4);
  const H = device.history;
  const n = H.span(seconds);
  return (
    <table className="mono" style={{ width: 'calc(100% - 28px)', margin: '4px 14px 10px', borderCollapse: 'collapse', fontSize: 11.5 }}>
      <thead>
        <tr>{['', 'now', 'mean', 'σ', 'min', 'max'].map(h => <th key={h} style={{ textAlign: h ? 'right' : 'left', fontWeight: 500, color: 'var(--ink-faint)', padding: '4px 0', borderBottom: '1px solid var(--rule)', letterSpacing: '.06em' }}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {p.series.map(s => {
          const st = H.stats(s.ch, n);
          return (
            <tr key={s.ch}>
              <td style={{ padding: '3px 0', color: 'var(--ink-muted)' }}>{s.label}</td>
              {[st.last, st.mean, st.sd, st.min, st.max].map((v, i) => <td key={i} style={{ textAlign: 'right' }}>{n ? fix(v, p.decimals) : '—'}</td>)}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
