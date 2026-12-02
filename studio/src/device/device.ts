/*
 * The connected ORBIT board as seen by the UI.
 * High-rate data (frames) goes to History and frame listeners; low-rate UI state
 * is an immutable snapshot that React subscribes to (throttled to ~8 Hz).
 */
import { useSyncExternalStore } from 'react';
import { BINS, SPIN_MIN, SPIN_SHARE, MAG_STAGES, emptyBins } from './magstages.ts';
import { type Frame, type MagCalResult, type Vec3, parseLine } from './protocol.ts';
import { History } from './history.ts';
import { type LineSource } from './sources.ts';

export type LinkState = 'off' | 'connecting' | 'live' | 'demo';

export interface ConsoleLine { t: number; text: string; cls: '' | 'ok' | 'err' | 'warn' | 'out' }
export interface Toast { id: number; text: string; sticky?: boolean }

export interface DeviceState {
  link: LinkState;
  sourceLabel: string;
  info: Record<string, string> | null;
  rateHz: number;
  status: number;
  hasFrame: boolean;
  gyroCal: { phase: 'idle' | 'running' | 'moving' | 'done'; sd?: number; bias?: Vec3 };
  magCal: { phase: 'idle' | 'running' | 'done' | 'fail'; n: number; cov: number; result?: MagCalResult; reason?: string; stage?: number; bins?: boolean[]; active?: boolean; paused?: boolean };
  lastMagCal: MagCalResult | null;   // persisted, used by the Code Builder
  console: ConsoleLine[];
  toasts: Toast[];
  recording: { on: boolean; rows: number; startedAt: number } | null;
}

const MAGCAL_KEY = 'orbit.lastMagCal';

function loadMagCal(): MagCalResult | null {
  try { const s = localStorage.getItem(MAGCAL_KEY); return s ? JSON.parse(s) : null; } catch { return null; }
}

class Device {
  readonly history = new History(12000);   // ~2 min at 100 Hz
  latest: Frame | null = null;
  magCloud: Vec3[] = [];                   // raw field samples during compass calibration
  magTags: number[] = [];                  // stage (axis) each sample was recorded in
  private mAng = 0;                         // angle turned about the stage axis (deg)
  private mT = 0;

  private state: DeviceState = {
    link: 'off', sourceLabel: '', info: null, rateHz: 0, status: 0, hasFrame: false,
    gyroCal: { phase: 'idle' }, magCal: { phase: 'idle', n: 0, cov: 0 }, lastMagCal: loadMagCal(),
    console: [], toasts: [], recording: null,
  };
  private subs = new Set<() => void>();
  private frameSubs = new Set<(f: Frame, tSec: number) => void>();
  private source: LineSource | null = null;
  private dirty = false;
  private frames = 0;
  private rateT = performance.now();
  private toastId = 0;
  private rec: string[] | null = null;

  constructor() {
    setInterval(() => this.tick(), 125);
  }

  /* ---- React glue ---- */
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  getState = () => this.state;
  onFrame(fn: (f: Frame, tSec: number) => void) { this.frameSubs.add(fn); return () => { this.frameSubs.delete(fn); }; }

  private set(patch: Partial<DeviceState>, now = false) {
    this.state = { ...this.state, ...patch };
    if (now) this.subs.forEach(s => s()); else this.dirty = true;
  }
  private tick() {
    const now = performance.now();
    if (now - this.rateT >= 1000) {
      const rate = Math.round(this.frames * 1000 / (now - this.rateT));
      this.frames = 0; this.rateT = now;
      if (rate !== this.state.rateHz) this.set({ rateHz: rate });
    }
    if (this.rec && this.state.recording && this.rec.length !== this.state.recording.rows)
      this.set({ recording: { ...this.state.recording, rows: this.rec.length } });
    if (this.dirty) { this.dirty = false; this.subs.forEach(s => s()); }
  }

  /* ---- connection ---- */
  async connect(src: LineSource) {
    await this.disconnect();
    this.set({ link: 'connecting', sourceLabel: src.label }, true);
    this.history.clear();
    this.latest = null;
    try {
      await src.open(lines => this.lines(lines), reason => this.closed(reason));
    } catch (e) {
      this.set({ link: 'off', sourceLabel: '' }, true);
      const msg = String((e as Error)?.message ?? e);
      if (!/No port selected|cancel/i.test(msg)) this.toast(`Could not connect: ${msg}`);
      return false;
    }
    this.source = src;
    this.set({ link: src.kind === 'demo' ? 'demo' : 'live', hasFrame: false, info: null, gyroCal: { phase: 'idle' }, magCal: { phase: 'idle', n: 0, cov: 0 } }, true);
    if (src.kind !== 'demo') setTimeout(() => this.send('info'), 300);
    return true;
  }

  async disconnect() {
    const s = this.source;
    this.source = null;
    if (s) await s.close().catch(() => {});
    if (this.state.link !== 'off') this.set({ link: 'off', sourceLabel: '', rateHz: 0 }, true);
  }

  private closed(reason: string) {
    this.source = null;
    this.set({ link: 'off', sourceLabel: '', rateHz: 0 }, true);
    this.toast(`Device disconnected${reason && reason !== 'closed' ? ` — ${reason}` : ''}`);
  }

  async send(cmd: string) {
    if (!this.source) return;
    this.log('› ' + cmd, 'out');
    try { await this.source.send(cmd); } catch (e) { this.log(String(e), 'err'); }
  }

  /* ---- incoming ---- */
  private lines(lines: string[]) {
    const tNow = performance.now() / 1000;
    for (const line of lines) {
      const m = parseLine(line);
      if (!m) continue;
      switch (m.kind) {
        case 'frame': {
          const f = m.frame;
          this.latest = f;
          this.frames++;
          this.history.push(f, tNow);
          if (this.state.magCal.phase === 'running' && !this.state.magCal.paused) { this.keepMagPoint(f.mag); this.magStageFrame(f); }
          if (this.rec) this.rec.push(f.raw);
          this.frameSubs.forEach(fn => fn(f, tNow));
          if (!this.state.hasFrame) this.set({ hasFrame: true }, true);
          if (f.status !== this.state.status) this.set({ status: f.status });
          break;
        }
        case 'info':
          this.log(line, '');
          this.set({ info: m.info }, true);
          break;
        case 'gyrocal':
          this.log(line, m.phase === 'done' ? 'ok' : '');
          if (m.phase === 'start') this.set({ gyroCal: { phase: 'running' } }, true);
          else if (m.phase === 'moving') this.set({ gyroCal: { phase: 'moving', sd: m.sd } }, true);
          else { this.set({ gyroCal: { phase: 'done', bias: m.bias } }, true); this.toast('Gyro calibrated'); }
          break;
        case 'magcal':
          if (m.phase !== 'progress') this.log(line, m.phase === 'done' ? 'ok' : m.phase === 'fail' ? 'err' : '');
          if (m.phase === 'start') { this.magCloud = []; this.magTags = []; this.mAng = 0; this.mT = 0; this.set({ magCal: { phase: 'running', n: 0, cov: 0, stage: 0, bins: emptyBins(), active: false } }, true); }
          else if (m.phase === 'progress') this.set({ magCal: { ...this.state.magCal, n: m.n ?? 0, cov: m.cov ?? 0 } });
          else if (m.phase === 'done' && m.result) {
            try { localStorage.setItem(MAGCAL_KEY, JSON.stringify(m.result)); } catch { /* private mode */ }
            this.set({ magCal: { phase: 'done', n: this.state.magCal.n, cov: 100, result: m.result }, lastMagCal: m.result }, true);
          } else if (m.phase === 'fail') this.set({ magCal: { ...this.state.magCal, phase: 'fail', reason: m.reason } }, true);
          else this.set({ magCal: { phase: 'idle', n: 0, cov: 0 } }, true);
          break;
        case 'text':
          this.log(line, m.level === 'info' ? '' : m.level);
          if (m.level === 'warn' || m.level === 'err') this.toast(m.text);
          break;
        case 'other':
          this.log(line, '');
      }
    }
  }

  /* ---- console / toasts ---- */
  log(text: string, cls: ConsoleLine['cls']) {
    const c = this.state.console;
    const next = c.length > 600 ? c.slice(-500) : c.slice();
    next.push({ t: Date.now(), text, cls });
    this.set({ console: next });
  }
  toast(text: string, ms = 3200) {
    const id = ++this.toastId;
    this.set({ toasts: [...this.state.toasts, { id, text }] }, true);
    setTimeout(() => this.set({ toasts: this.state.toasts.filter(t => t.id !== id) }, true), ms);
  }

  /* ---- recording ---- */
  startRecording() {
    this.rec = [];
    this.set({ recording: { on: true, rows: 0, startedAt: Date.now() } }, true);
  }
  stopRecording(): string | null {
    const rows = this.rec;
    this.rec = null;
    this.set({ recording: null }, true);
    if (!rows?.length) return null;
    return 't_ms,qw,qx,qy,qz,ax_g,ay_g,az_g,gx_dps,gy_dps,gz_dps,mx_uT,my_uT,mz_uT,pressure_hPa,baro_C,imu_C,alt_m,vz_ms,status\n' + rows.join('\n') + '\n';
  }

  /** Keep the whole cloud for the session; skip near-duplicates so it stays small. */
  private keepMagPoint(m: Vec3) {
    const c = this.magCloud, l = c[c.length - 1];
    if (l && Math.hypot(m[0] - l[0], m[1] - l[1], m[2] - l[2]) < 0.6) return;
    c.push([m[0], m[1], m[2]]);
    this.magTags.push(this.state.magCal.stage ?? 0);
    if (c.length > 40000) { c.splice(0, 8000); this.magTags.splice(0, 8000); }
  }

  private magStageFrame(f: Frame) {
    const mc = this.state.magCal;
    const st = MAG_STAGES[mc.stage ?? 0];
    const dt = this.mT ? Math.min(0.1, Math.max(0, (f.t - this.mT) / 1000)) : 0;
    this.mT = f.t;
    // counts while the board is turning mostly about the stage axis (any orientation, no gravity needed)
    const g = f.gyr, mag = Math.hypot(g[0], g[1], g[2]);
    const active = mag > SPIN_MIN && Math.abs(g[st.axis]) > SPIN_SHARE * mag;
    let bins = mc.bins ?? emptyBins();
    if (active) {
      this.mAng += g[st.axis] * dt;
      const i = ((Math.floor((this.mAng % 360 + 360) % 360 / (360 / BINS))) % BINS + BINS) % BINS;
      if (!bins[i]) { bins = bins.slice(); bins[i] = true; }
    }
    if (bins !== mc.bins || active !== mc.active) this.set({ magCal: { ...mc, bins, active } });
  }

  /** Move to another calibration stage (manual). */
  magStage(delta: number) {
    const mc = this.state.magCal;
    const stage = Math.min(MAG_STAGES.length - 1, Math.max(0, (mc.stage ?? 0) + delta));
    this.mAng = 0; this.mT = 0;
    this.send(`mstage ${stage}`);
    this.set({ magCal: { ...mc, stage, bins: emptyBins(), active: false } }, true);
  }

  /** Pause / resume recording (the board stops adding samples too). */
  magPause(on: boolean) {
    this.send(on ? 'mpause' : 'mresume');
    this.mT = 0;
    this.set({ magCal: { ...this.state.magCal, paused: on, active: false } }, true);
  }

  /** Throw away everything recorded for the current axis stage and start that stage again. */
  magResetStage() {
    const mc = this.state.magCal, st = mc.stage ?? 0;
    this.send(`mreset ${st}`);
    const keep = this.magTags.map(t => t !== st);
    this.magCloud = this.magCloud.filter((_, i) => keep[i]);
    this.magTags = this.magTags.filter((_, i) => keep[i]);
    this.mAng = 0; this.mT = 0;
    this.set({ magCal: { ...mc, bins: emptyBins(), active: false } }, true);
  }

  closeMagCal() { this.set({ magCal: { phase: 'idle', n: 0, cov: 0 } }, true); }

  forgetMagCal() {
    try { localStorage.removeItem(MAGCAL_KEY); } catch { /* ignore */ }
    this.set({ lastMagCal: null }, true);
  }
}

export const device = new Device();

export function useDevice<T>(sel: (s: DeviceState) => T): T {
  return useSyncExternalStore(device.subscribe, () => sel(device.getState()));
}
