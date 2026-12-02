import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { strToU8, zipSync } from 'fflate';
import {
  ACCEL_FS, ALTITUDES, BARO_RATES, C_PLATFORMS, DEFAULTS, FUSIONS, GYRO_FS, HELP, IIR, IMU_RATES, LANGUAGES,
  MAG_BW, MAG_RATES, OSR, PY_PLATFORMS, type BuildOptions, type Issue, validate,
} from '../codegen/options.ts';
import { generate, summary, type GenFile } from '../codegen/generate.ts';
import { TEMPLATES } from '../codegen/templates.ts';
import { highlight, langOf } from '../codegen/highlight.ts';
import { Icon, Label, Rule, Switch } from '../components/ui.tsx';
import { device, useDevice } from '../device/device.ts';
import { isTauri } from '../device/sources.ts';
import { saveBytes, saveFolder } from '../files.ts';
import { useLocal } from '../hooks.ts';
import './builder.css';

const PRESETS: { id: string; label: string; hint: string; o: Partial<BuildOptions> }[] = [
  { id: 'full', label: 'Full 10-DOF', hint: 'Orientation, compass, altitude, odometry', o: { imu: true, mag: true, baro: true, fusion: 'madgwick', fusionUseMag: true, altitude: 'kalman', pdr: true } },
  { id: 'ahrs', label: 'AHRS', hint: '9-DOF orientation with compass heading', o: { imu: true, mag: true, baro: false, fusion: 'madgwick', fusionUseMag: true, altitude: 'none', pdr: false } },
  { id: 'tilt', label: 'Tilt / 6-DOF', hint: 'Roll & pitch for robots, gimbals, levels', o: { imu: true, mag: false, baro: false, fusion: 'mahony', fusionGain: 1.0, fusionGainI: 0.02, fusionUseMag: false, altitude: 'none', pdr: false } },
  { id: 'alti', label: 'Altimeter', hint: 'Altitude & vertical speed for drones, rockets', o: { imu: true, mag: false, baro: true, fusion: 'mahony', fusionGain: 1.0, fusionUseMag: false, altitude: 'kalman', pdr: false, baroOsrP: 4, baroIir: 1, baroRateHz: 50 } },
  { id: 'walk', label: 'Pedometer', hint: 'Steps, distance, track & floors', o: { imu: true, mag: true, baro: true, fusion: 'madgwick', fusionUseMag: true, altitude: 'kalman', pdr: true, imuRateHz: 100 } },
  { id: 'raw', label: 'Raw data', hint: 'Drivers only — your own maths', o: { imu: true, mag: true, baro: true, fusion: 'none', fusionUseMag: false, altitude: 'baro', pdr: false } },
];

export function BuilderView() {
  const [o, setO] = useLocal<BuildOptions>('orbit.builder', DEFAULTS);
  const [sel, setSel] = useState<string>('');
  const lastMagCal = useDevice(s => s.lastMagCal);
  const set = (patch: Partial<BuildOptions>) => setO(p => ({ ...p, ...patch }));
  const issues = useMemo(() => validate(o), [o]);
  const errors = issues.filter(i => i.level === 'error');

  const files: GenFile[] = useMemo(() => {
    if (errors.length) return [];
    try { return generate(o, TEMPLATES); } catch (e) { console.error(e); return []; }
  }, [o, errors.length]);
  useEffect(() => {
    if (!files.find(f => f.path === sel)) setSel((files.find(f => f.role === 'example') ?? files.find(f => f.role === 'config') ?? files[0])?.path ?? '');
  }, [files, sel]);
  const file = files.find(f => f.path === sel);
  const lines = files.reduce((a, f) => a + f.content.split('\n').length, 0);
  const rootName = o.language === 'arduino' ? 'OrbitIMU' : `orbit-${o.language}${o.language === 'python' ? '' : '-' + o.platform}`;

  const useDeviceCal = () => {
    const c = lastMagCal;
    if (!c) return;
    set({ hardIron: c.off, softIron: c.scl, mmcMap: c.map, magFieldUt: Math.round(c.field * 10) / 10 });
    device.toast('Compass calibration baked into the build');
  };

  const exportZip = async () => {
    const z: Record<string, Uint8Array> = {};
    for (const f of files) z[`${rootName}/${f.path}`] = strToU8(f.content);
    const p = await saveBytes(`${rootName}.zip`, zipSync(z, { level: 6 }), [{ name: 'Zip', extensions: ['zip'] }]);
    if (p) device.toast(`Saved ${rootName}.zip`);
  };
  const exportFolder = async () => {
    try {
      const p = await saveFolder(files, rootName);
      if (p) device.toast(`Created ${files.length} files in ${p}`);
    } catch (e) { device.toast(String(e)); }
  };

  return (
    <div className="page builder">
      {/* ---- options ---- */}
      <div className="b-opts scroll-thin">
        <Group index="01" title="Target" note="Language and platform. The core is the same tested library in every flavour.">
          <Cards value={o.language} options={LANGUAGES} onChange={v => set({ language: v })} cols={2} />
          {(o.language === 'c' || o.language === 'cpp') && <Row label="Platform" help="Generates the I²C bus glue and a matching example."><Cards value={o.platform} options={C_PLATFORMS} onChange={v => set({ platform: v })} cols={2} /></Row>}
          {o.language === 'python' && <Row label="Runtime"><Cards value={o.pyPlatform} options={PY_PLATFORMS} onChange={v => set({ pyPlatform: v })} cols={1} /></Row>}
          <Toggle label="Example program" k="example" o={o} set={set} />
        </Group>

        <Group index="02" title="Start from a preset">
          <div className="b-presets">
            {PRESETS.map(p => <button key={p.id} className="b-preset" onClick={() => set(p.o)}><span>{p.label}</span><span className="faint">{p.hint}</span></button>)}
          </div>
        </Group>

        <Group index="03" title="Sensors" note="Leave a sensor out and its driver, code and RAM are not generated at all.">
          <Toggle label="ICM-45686 · accel + gyro" k="imu" o={o} set={set} issues={issues} />
          <Toggle label="MMC5983MA · magnetometer" k="mag" o={o} set={set} issues={issues} />
          <Toggle label="BMP581 · barometer" k="baro" o={o} set={set} issues={issues} />
        </Group>

        {o.imu && <Group index="04" title="IMU">
          <Select label="Accelerometer range" k="accelFs" o={o} set={set} options={ACCEL_FS} />
          <Select label="Gyroscope range" k="gyroFs" o={o} set={set} options={GYRO_FS} />
          <Select label="Update rate" k="imuRateHz" o={o} set={set} options={IMU_RATES.map(v => ({ value: v, label: `${v} Hz` }))} issues={issues} />
        </Group>}
        {o.mag && <Group index="05" title="Magnetometer">
          <Select label="Bandwidth" k="magBandwidth" o={o} set={set} options={MAG_BW} />
          <Select label="Update rate" k="magRateHz" o={o} set={set} options={MAG_RATES.map(v => ({ value: v, label: `${v} Hz` }))} />
        </Group>}
        {o.baro && <Group index="06" title="Barometer">
          <Select label="Pressure oversampling" k="baroOsrP" o={o} set={set} options={OSR} />
          <Select label="Temperature oversampling" k="baroOsrT" o={o} set={set} options={OSR} />
          <Select label="IIR filter" k="baroIir" o={o} set={set} options={IIR} />
          <Select label="Update rate" k="baroRateHz" o={o} set={set} options={BARO_RATES.map(v => ({ value: v, label: `${v} Hz` }))} />
        </Group>}

        {o.imu && <Group index="07" title="Orientation fusion" note="Turns raw sensor data into roll, pitch and heading.">
          <Cards value={o.fusion} options={FUSIONS} onChange={v => set({ fusion: v, fusionGain: v === 'madgwick' ? 0.08 : v === 'none' ? o.fusionGain : 1.0 })} cols={2} />
          {o.fusion !== 'none' && <>
            <Num label={o.fusion === 'madgwick' ? 'Gain β' : o.fusion === 'mahony' ? 'Proportional gain Kp' : 'Correction rate (1/s)'} k="fusionGain" o={o} set={set} step={o.fusion === 'madgwick' ? 0.01 : 0.1} issues={issues} />
            {o.fusion === 'mahony' && <Num label="Integral gain Ki" k="fusionGainI" o={o} set={set} step={0.005} />}
            <Toggle label="Use compass (9-DOF)" k="fusionUseMag" o={o} set={set} issues={issues} disabled={!o.mag} />
            {o.mag && o.fusionUseMag && <Num label="Local field strength (µT)" k="magFieldUt" o={o} set={set} step={0.5} />}
          </>}
        </Group>}

        <Group index="08" title="Filtering" note="Optional first-order low-pass filters. 0 = off. Each adds a little lag.">
          {o.imu && <Num label="Accelerometer low-pass (Hz)" k="accelLpfHz" o={o} set={set} step={1} />}
          {o.imu && <Num label="Gyroscope low-pass (Hz)" k="gyroLpfHz" o={o} set={set} step={1} />}
          {o.mag && <Num label="Compass low-pass (Hz)" k="magLpfHz" o={o} set={set} step={0.5} />}
          {o.baro && <Num label="Pressure low-pass (Hz)" k="baroLpfHz" o={o} set={set} step={0.5} />}
        </Group>

        <Group index="09" title="Calibration">
          {o.imu && <Toggle label="Gyro calibration at start-up" k="gyroCal" o={o} set={set} />}
          {o.imu && <Toggle label="Track gyro drift while still" k="gyroTrack" o={o} set={set} />}
          {o.mag && <>
            <Vec label="Compass offset (µT)" k="hardIron" o={o} set={set} issues={issues} />
            <Vec label="Compass scale" k="softIron" o={o} set={set} step={0.001} />
            <Vec label="Compass axis map (±1..3)" k="mmcMap" o={o} set={set} step={1} />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn sm" disabled={!lastMagCal} onClick={useDeviceCal} title={lastMagCal ? '' : 'Run Compass calibration in Device first'}>{Icon.wand} Use device calibration</button>
              <button className="btn sm ghost" onClick={() => set({ hardIron: [0, 0, 0], softIron: [1, 1, 1], mmcMap: [1, 2, 3] })}>Clear</button>
            </div>
            {lastMagCal && <span className="faint small mono">device: {lastMagCal.off.map(v => v.toFixed(1)).join(', ')} µT · {lastMagCal.mapText} · {lastMagCal.field.toFixed(1)} µT</span>}
          </>}
        </Group>

        {o.baro && <Group index="10" title="Altitude">
          <Cards value={o.altitude} options={ALTITUDES} onChange={v => set({ altitude: v })} cols={1} />
          {o.altitude !== 'none' && <Num label="Sea-level pressure (Pa)" k="seaLevelPa" o={o} set={set} step={10} />}
          {issues.filter(i => i.field === 'altitude').map((i, k) => <IssueLine key={k} i={i} set={set} />)}
          <span className="faint small">{HELP.altitude}</span>
        </Group>}

        {o.imu && <Group index="11" title="Walking odometry">
          <Toggle label="Step detection & dead reckoning" k="pdr" o={o} set={set} issues={issues} />
          {o.pdr && <Num label="Stride constant K" k="strideK" o={o} set={set} step={0.01} issues={issues} />}
        </Group>}

        <div style={{ display: 'flex', gap: 8, padding: '8px 0 40px' }}>
          <button className="btn sm ghost" onClick={() => setO(DEFAULTS)}>{Icon.reset} Reset all options</button>
        </div>
      </div>

      {/* ---- files ---- */}
      <div className="b-files scroll-thin">
        <div style={{ padding: '20px 18px 12px' }}>
          <Label>Your build</Label>
          <div className="small" style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {summary(o).map((l, i) => <div key={i} className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>{l.replace(/\s+/g, ' ')}</div>)}
          </div>
        </div>
        {issues.length > 0 && (
          <div style={{ padding: '0 18px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {issues.map((i, k) => <IssueLine key={k} i={i} set={set} />)}
          </div>
        )}
        <Rule style={{ padding: '0 18px' }} />
        <div style={{ padding: '12px 0' }}>
          <div style={{ padding: '0 18px 8px', display: 'flex', justifyContent: 'space-between' }}><Label>{rootName}/</Label><span className="faint mono" style={{ fontSize: 11 }}>{files.length} files · {lines} lines</span></div>
          <Tree files={files} sel={sel} onSel={setSel} />
        </div>
        <div style={{ padding: '8px 18px 24px', display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--rule)' }}>
          <Label style={{ margin: '8px 0 4px' }}>Export</Label>
          {isTauri() && <button className="btn primary" disabled={!files.length} onClick={exportFolder}>{Icon.folder} Save to folder…</button>}
          <button className={`btn${isTauri() ? '' : ' primary'}`} disabled={!files.length} onClick={exportZip}>{Icon.download} Download .zip</button>
        </div>
      </div>

      {/* ---- code ---- */}
      <div className="b-code">
        {file ? <CodeView file={file} /> : (
          <div className="empty"><div><Label>Nothing to generate</Label><div className="muted small">Fix the issues on the left.</div></div></div>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- option widgets */
function Group({ index, title, note, children }: { index: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="b-group">
      <div className="b-group-head"><Label>{index}</Label><span className="b-group-title">{title}</span></div>
      {note && <p className="faint small" style={{ margin: '-4px 0 4px' }}>{note}</p>}
      {children}
    </section>
  );
}

function Row({ label, help, children, issues }: { label: string; help?: string; children: ReactNode; issues?: Issue[] }) {
  return (
    <div className="b-row">
      <div className="b-row-label">{label}</div>
      {children}
      {help && <div className="b-help">{help}</div>}
      {issues?.map((i, k) => <IssueLine key={k} i={i} />)}
    </div>
  );
}

type K<T> = { [P in keyof BuildOptions]: BuildOptions[P] extends T ? P : never }[keyof BuildOptions];
const fieldIssues = (issues: Issue[] | undefined, k: keyof BuildOptions) => issues?.filter(i => i.field === k);

function Toggle({ label, k, o, set, issues, disabled }: { label: string; k: K<boolean>; o: BuildOptions; set: (p: Partial<BuildOptions>) => void; issues?: Issue[]; disabled?: boolean }) {
  return (
    <div className="b-row">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ flex: 1 }}>{label}</span>
        <Switch on={!!o[k] && !disabled} disabled={disabled} onChange={v => set({ [k]: v } as Partial<BuildOptions>)} />
      </div>
      {HELP[k] && <div className="b-help">{HELP[k]}</div>}
      {fieldIssues(issues, k)?.map((i, n) => <IssueLine key={n} i={i} set={set} />)}
    </div>
  );
}

function Select<T extends number>({ label, k, o, set, options, issues }: { label: string; k: K<number>; o: BuildOptions; set: (p: Partial<BuildOptions>) => void; options: { value: T; label: string; hint?: string }[]; issues?: Issue[] }) {
  const cur = options.find(x => x.value === o[k]);
  return (
    <Row label={label} help={HELP[k]} issues={fieldIssues(issues, k)}>
      <select className="input" value={o[k] as number} onChange={e => set({ [k]: Number(e.target.value) } as Partial<BuildOptions>)}>
        {options.map(x => <option key={x.value} value={x.value}>{x.label}{x.hint ? ` — ${x.hint}` : ''}</option>)}
      </select>
      {cur?.hint && <span className="faint mono" style={{ fontSize: 11 }}>{cur.hint}</span>}
    </Row>
  );
}

function Num({ label, k, o, set, step, issues }: { label: string; k: K<number>; o: BuildOptions; set: (p: Partial<BuildOptions>) => void; step: number; issues?: Issue[] }) {
  const [txt, setTxt] = useState(String(o[k]));
  useEffect(() => setTxt(String(o[k])), [o, k]);
  return (
    <Row label={label} help={HELP[k]} issues={fieldIssues(issues, k)}>
      <input className="input" type="number" step={step} value={txt}
        onChange={e => { setTxt(e.target.value); const v = parseFloat(e.target.value); if (Number.isFinite(v)) set({ [k]: v } as Partial<BuildOptions>); }} />
    </Row>
  );
}

function Vec({ label, k, o, set, step = 0.1, issues }: { label: string; k: 'hardIron' | 'softIron' | 'mmcMap'; o: BuildOptions; set: (p: Partial<BuildOptions>) => void; step?: number; issues?: Issue[] }) {
  const v = o[k];
  return (
    <Row label={label} help={HELP[k]} issues={fieldIssues(issues, k)?.filter(i => i.level === 'error')}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
        {[0, 1, 2].map(i => (
          <input key={i} className="input" type="number" step={step} value={v[i]} onChange={e => {
            const n = [...v] as [number, number, number];
            n[i] = parseFloat(e.target.value) || 0;
            if (k === 'mmcMap') n[i] = Math.max(-3, Math.min(3, Math.round(n[i]))) || 1;
            set({ [k]: n } as Partial<BuildOptions>);
          }} />
        ))}
      </div>
    </Row>
  );
}

function Cards<T extends string>({ value, options, onChange, cols }: { value: T; options: { value: T; label: string; hint?: string }[]; onChange: (v: T) => void; cols: number }) {
  return (
    <div className="b-cards" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {options.map(x => (
        <button key={x.value} className={`b-card${x.value === value ? ' on' : ''}`} onClick={() => onChange(x.value)}>
          <span className="b-card-title">{x.label}</span>
          {x.hint && <span className="b-card-hint">{x.hint}</span>}
        </button>
      ))}
    </div>
  );
}

function IssueLine({ i, set }: { i: Issue; set?: (p: Partial<BuildOptions>) => void }) {
  return (
    <div className={`b-issue ${i.level}`}>
      <span style={{ flex: 'none', display: 'flex' }}>{i.level === 'error' ? Icon.x : Icon.warn}</span>
      <span style={{ flex: 1 }}>{i.message}</span>
      {i.fix && set && <button className="btn sm" style={{ height: 22, padding: '0 8px', fontSize: 11 }} onClick={() => set(i.fix!)}>Fix</button>}
    </div>
  );
}

/* ---------------------------------------------------------------- file tree */
function Tree({ files, sel, onSel }: { files: GenFile[]; sel: string; onSel: (p: string) => void }) {
  // group by directory, keep generation order inside each
  const dirs = new Map<string, GenFile[]>();
  for (const f of files) { const d = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''; if (!dirs.has(d)) dirs.set(d, []); dirs.get(d)!.push(f); }
  const order = [...dirs.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  return (
    <div className="b-tree">
      {order.map(d => (
        <div key={d}>
          {d && <div className="b-dir">{Icon.dir}<span>{d}/</span></div>}
          {dirs.get(d)!.map(f => {
            const name = f.path.slice(f.path.lastIndexOf('/') + 1);
            return (
              <button key={f.path} className={`b-file${f.path === sel ? ' on' : ''}`} style={{ paddingLeft: d ? 34 : 18 }} onClick={() => onSel(f.path)}>
                <span className="mono">{name}</span>
                {f.role !== 'source' && f.role !== 'header' && <span className="b-role">{f.role}</span>}
                <span className="b-size">{fmtSize(f.content.length)}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
const fmtSize = (n: number) => n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;

/* ---------------------------------------------------------------- code view */
function CodeView({ file }: { file: GenFile }) {
  const html = useMemo(() => highlight(file.content, langOf(file.path)), [file]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo(0, 0); }, [file.path]);
  const copy = async () => { await navigator.clipboard.writeText(file.content); device.toast(`Copied ${file.path}`); };
  return (
    <>
      <div className="b-code-head">
        <span className="mono" style={{ fontSize: 12.5 }}>{file.path}</span>
        <span className="tag">{file.role}</span>
        <span className="faint mono" style={{ fontSize: 11 }}>{html.length} lines</span>
        <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={copy}>{Icon.copy} Copy</button>
      </div>
      <div ref={box} className="b-code-body scroll-thin">
        <table><tbody>
          {html.map((l, i) => <tr key={i}><td className="ln">{i + 1}</td><td className="lc" dangerouslySetInnerHTML={{ __html: l || ' ' }} /></tr>)}
        </tbody></table>
      </div>
    </>
  );
}
