import { useEffect, useState } from 'react';
import { Connect } from './components/Connect.tsx';
import { Label } from './components/ui.tsx';
import { useDevice } from './device/device.ts';
import { ST } from './device/protocol.ts';
import { setTheme, useTheme } from './theme.ts';
import { LiveView } from './views/Live.tsx';
import { DataView } from './views/Data.tsx';
import { OdometryView } from './views/Odometry.tsx';
import { BuilderView } from './views/Builder.tsx';
import { DeviceView } from './views/Device.tsx';

const VIEWS = [
  { id: 'live', label: 'Live', title: 'Live orientation' },
  { id: 'data', label: 'Data', title: 'Sensor data' },
  { id: 'odometry', label: 'Odometry', title: 'Walking odometry' },
  { id: 'builder', label: 'Code Builder', title: 'Code Builder' },
  { id: 'device', label: 'Device', title: 'Device & calibration' },
] as const;
type ViewId = typeof VIEWS[number]['id'];

export function App() {
  const [view, setView] = useState<ViewId>(() => (localStorage.getItem('orbit.view') as ViewId) || 'live');
  useEffect(() => { localStorage.setItem('orbit.view', view); }, [view]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const i = Number(e.key) - 1;
      if (i >= 0 && i < VIEWS.length) { e.preventDefault(); setView(VIEWS[i].id); }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  const toasts = useDevice(s => s.toasts);
  const theme = useTheme();
  const current = VIEWS.find(v => v.id === view)!;

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <span className="logo" role="img" aria-label="ORBIT" />
          <Label>Studio</Label>
        </div>
        <nav className="nav">
          {VIEWS.map((v, i) => (
            <button key={v.id} className={v.id === view ? 'active' : ''} onClick={() => setView(v.id)}>
              {v.label}<span className="k">⌘{i + 1}</span>
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <SensorList />
          <div className="seg sm" style={{ alignSelf: 'flex-start' }}>
            <button className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')}>Dark</button>
            <button className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')}>Light</button>
          </div>
        </div>
      </aside>
      <header className="top">
        <span className="title">{current.title}</span>
        <div className="spacer" />
        <Connect />
      </header>
      <main className="main">
        {view === 'live' && <LiveView />}
        {view === 'data' && <DataView />}
        {view === 'odometry' && <OdometryView />}
        {view === 'builder' && <BuilderView />}
        {view === 'device' && <DeviceView />}
      </main>
      <div className="toasts">{toasts.map(t => <div key={t.id} className="toast">{t.text}</div>)}</div>
    </div>
  );
}

function SensorList() {
  const st = useDevice(s => s.status);
  const has = useDevice(s => s.hasFrame);
  const items: [string, string, number][] = [['ICM-45686', 'IMU', ST.ICM], ['MMC5983MA', 'Compass', ST.MMC], ['BMP581', 'Barometer', ST.BMP]];
  return (
    <ul className="kv" style={{ borderTop: 0 }}>
      {items.map(([n, role, b]) => {
        const ok = has && !!(st & b);
        return (
          <li key={n} style={{ fontSize: 13, padding: '7px 0' }}>
            <span style={{ color: ok ? 'var(--ink)' : 'var(--ink-faint)' }}>{n}</span>
            <span className={ok ? 'faint' : 'faint'} style={{ opacity: ok ? 1 : 0.6 }}>{has ? (ok ? role : 'missing') : '—'}</span>
          </li>
        );
      })}
    </ul>
  );
}
