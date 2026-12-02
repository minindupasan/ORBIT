/* Top-bar connection control: port picker (desktop), Web Serial (browser), demo. */
import { useEffect, useRef, useState } from 'react';
import { device, useDevice } from '../device/device.ts';
import { DemoSource, TauriSource, WebSerialSource, hasWebSerial, isTauri, listPorts, type PortInfo } from '../device/sources.ts';
import { Icon } from './ui.tsx';

export function Connect() {
  const link = useDevice(s => s.link);
  const label = useDevice(s => s.sourceLabel);
  const rate = useDevice(s => s.rateHz);
  const [open, setOpen] = useState(false);
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const refresh = async () => { try { setPorts(await listPorts()); } catch (e) { device.toast(String(e)); } };
  useEffect(() => {
    if (!open) return;
    refresh();
    const t = setInterval(refresh, 1500);
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('mousedown', close);
    return () => { clearInterval(t); removeEventListener('mousedown', close); };
  }, [open]);

  const go = async (fn: () => Promise<unknown>) => { setBusy(true); setOpen(false); try { await fn(); } finally { setBusy(false); } };
  const connected = link === 'live' || link === 'demo';

  return (
    <div ref={ref} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 10 }}>
      <span className={`tag${link === 'live' ? ' signal' : link === 'demo' ? ' on' : ''}`}>
        {link === 'off' ? 'Not connected' : link === 'connecting' ? 'Connecting…' : label}
        {connected && <span style={{ opacity: .7 }}>{rate} Hz</span>}
      </span>
      {connected
        ? <button className="btn sm" onClick={() => go(() => device.disconnect())}>Disconnect</button>
        : <>
            <button className="btn sm signal" disabled={busy} onClick={() => {
              if (isTauri()) setOpen(o => !o);
              else if (hasWebSerial()) go(() => device.connect(new WebSerialSource()));
              else device.toast('Serial needs the ORBIT Studio desktop app (or Chrome/Edge in a browser). Try Demo.');
            }}>{Icon.plug} Connect</button>
            <button className="btn sm" disabled={busy} onClick={() => go(() => device.connect(new DemoSource()))} title="Simulated board — no hardware needed">Demo</button>
          </>}

      {open && (
        <div className="card" style={{ position: 'absolute', top: 44, right: 0, width: 360, zIndex: 30, background: 'var(--surface-raised)' }}>
          <div className="card-head" style={{ borderBottom: '1px solid var(--rule)' }}><span>Serial ports</span><button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={refresh}>{Icon.reset}</button></div>
          <div style={{ maxHeight: 280, overflow: 'auto' }} className="scroll-thin">
            {ports.length === 0 && <div className="card-body faint small">No serial devices found. Plug the board in over USB-C.</div>}
            {ports.map(p => (
              <button key={p.name} onClick={() => go(() => device.connect(new TauriSource(p.name)))}
                style={{ display: 'flex', width: '100%', textAlign: 'left', gap: 10, alignItems: 'center', padding: '10px 14px', border: 0, borderBottom: '1px solid var(--rule)', background: 'none', color: 'var(--ink)', cursor: 'pointer' }}
                onMouseEnter={e => (e.currentTarget.style.background = 'var(--signal-wash)')} onMouseLeave={e => (e.currentTarget.style.background = 'none')}>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                  <span style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name.replace('/dev/', '')}</span>
                  <span className="faint small">{p.description}{p.vid != null ? ` · ${p.vid.toString(16).padStart(4, '0')}:${(p.pid ?? 0).toString(16).padStart(4, '0')}` : ''}</span>
                </span>
                {p.likely_orbit && <span className="tag signal">likely ORBIT</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
