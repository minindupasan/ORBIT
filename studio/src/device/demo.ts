/*
 * Simulated ORBIT board: a person walking a loop around a block, holding the
 * board in front of them, with a flight of stairs on one side. Emits the real
 * firmware protocol so every view works without hardware.
 */
import { type Quat, type Vec3, R2D } from './protocol.ts';


/* path: rounded rectangle 24 × 14 m, walked clockwise starting heading north */
const LEG = [24, 14, 24, 14];
const SPEED = 1.25;          // m/s
const CADENCE = 1.85;        // steps/s
const PAUSE_EVERY = 52;      // s
const PAUSE_FOR = 4;         // s

function qFromEuler(roll: number, pitch: number, yaw: number): Quat {   // ZYX, board → earth
  const cr = Math.cos(roll / 2), sr = Math.sin(roll / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2), cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  return [cr * cp * cy + sr * sp * sy, sr * cp * cy - cr * sp * sy, cr * sp * cy + sr * cp * sy, cr * cp * sy - sr * sp * cy];
}
function rotInv(q: Quat, v: Vec3): Vec3 {   // earth → board
  const [w, x, y, z] = q;
  return [
    (1 - 2 * (y * y + z * z)) * v[0] + 2 * (x * y + w * z) * v[1] + 2 * (x * z - w * y) * v[2],
    2 * (x * y - w * z) * v[0] + (1 - 2 * (x * x + z * z)) * v[1] + 2 * (y * z + w * x) * v[2],
    2 * (x * z + w * y) * v[0] + 2 * (y * z - w * x) * v[1] + (1 - 2 * (x * x + y * y)) * v[2],
  ];
}
const nz = (k: number) => (Math.random() - 0.5) * k;

export class DemoDevice {
  private timer: ReturnType<typeof setInterval> | null = null;
  private t0 = 0;
  private last = 0;
  private s = 0;                 // distance along the path
  private yawPrev = 0;
  private mcal: { n: number; last: number } | null = null;
  private walkT = 0;             // time spent walking (drives the step phase)

  constructor(private emit: (lines: string[]) => void) {}

  start() {
    this.t0 = performance.now();
    this.last = 0;
    this.timer = setInterval(() => this.step(), 10);
    this.emit(['#ORBIT,fw=demo,icm=1,mmc=1,bmp=1,rate=100,mag=on,magcal=1,map=+X+Y+Z,field=44.7,beta=0.040']);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  command(cmd: string) {
    const c = cmd.split(' ')[0];
    const out = (l: string) => this.emit([l]);
    if (c === 'gcal') { out('#GYROCAL,START'); setTimeout(() => out('#GYROCAL,DONE,0.412,-0.188,0.061'), 2000); }
    else if (c === 'mcal') { this.mcal = { n: 0, last: 0 }; out('#MAGCAL,START'); }
    else if (c === 'mstop') { this.mcal = null; out('#MAGCAL,DONE,-6.12,24.80,-13.40,1.0214,0.9872,0.9921,+X+Y+Z,44.7,63.4,8.6,0.84'); }
    else if (c === 'mcancel') { this.mcal = null; out('#MAGCAL,CANCELLED'); }
    else if (c === 'info') out('#ORBIT,fw=demo,icm=1,mmc=1,bmp=1,rate=100,mag=on,magcal=1,map=+X+Y+Z,field=44.7,beta=0.040');
    else if (c === 'help') out('#INFO,demo mode simulates the board — connect hardware for the full command set');
    else out('#OK,' + cmd);
  }

  /* position along the loop → (east, north, path heading cw from north) */
  private where(s: number) {
    const total = LEG.reduce((a, b) => a + b, 0);
    let d = ((s % total) + total) % total;
    let e = 0, n = 0;
    const dirs = [0, 90, 180, 270];   // N, E, S, W
    for (let i = 0; i < 4; i++) {
      const L = LEG[i];
      const h = dirs[i] * Math.PI / 180;
      if (d <= L) {
        // round the corners over the last/first 2 m
        let hh = h;
        const r = 2;
        if (d > L - r) hh = h + (Math.PI / 2) * ((d - (L - r)) / (2 * r));
        else if (d < r && s > r) hh = h - (Math.PI / 2) * ((r - d) / (2 * r));
        return { e: e + d * Math.sin(h), n: n + d * Math.cos(h), h: hh, leg: i, d };
      }
      e += L * Math.sin(h); n += L * Math.cos(h); d -= L;
    }
    return { e, n, h: 0, leg: 0, d: 0 };
  }

  private step() {
    const t = (performance.now() - this.t0) / 1000;
    const dt = this.last ? Math.min(0.05, t - this.last) : 0.01;
    this.last = t;
    const ease = Math.min(1, t / 2);
    const walking = t > 3 && (t % PAUSE_EVERY) < PAUSE_EVERY - PAUSE_FOR;
    if (walking) { this.s += SPEED * dt; this.walkT += dt; }
    const pos = this.where(this.s);

    // stairs on the east leg: climb 3 m over its middle 8 m, back down on the west leg
    let alt = 18.2;
    if (pos.leg === 1) alt += 3 * Math.min(1, Math.max(0, (pos.d - 3) / 8));
    else if (pos.leg === 2) alt += 3;
    else if (pos.leg === 3) alt += 3 * (1 - Math.min(1, Math.max(0, (pos.d - 3) / 8)));

    // board held in front: slight sway with each step, heading follows the path
    const ph = 2 * Math.PI * CADENCE * this.walkT;
    const sway = walking ? 1 : 0.15;
    const roll = ease * (0.06 * Math.sin(ph / 2) * sway + 0.05 * Math.sin(t * 0.7));
    const pitch = ease * (0.08 + 0.04 * Math.sin(ph) * sway + 0.04 * Math.sin(t * 0.43));
    const yaw = -pos.h + 0.05 * Math.sin(ph / 2) * sway;            // CCW-positive yaw
    const q = qFromEuler(roll, pitch, yaw);

    const bounce = walking ? 0.28 * Math.sin(ph) : 0;                 // vertical accel, g
    const a = rotInv(q, [0, 0, 1 + bounce]);
    const field: Vec3 = [20, 0, -40];                                   // north + down, µT
    const m = rotInv(q, field);
    const dyaw = ((yaw - this.yawPrev + Math.PI) % (2 * Math.PI)) - Math.PI;
    this.yawPrev = yaw;
    const gz = t > 0.02 ? (dyaw / dt) * R2D : 0;
    const g: Vec3 = [nz(0.4) + (walking ? 6 * Math.cos(ph / 2) : 0), nz(0.4) + (walking ? 8 * Math.cos(ph) : 0), gz + nz(0.3)];

    const vz = walking && (pos.leg === 1 || pos.leg === 3) && pos.d > 3 && pos.d < 11 ? (pos.leg === 1 ? 1 : -1) * 3 / 8 * SPEED : 0;
    const hPa = 1013.25 * Math.pow(1 - alt / 44330, 5.255) + nz(0.004);
    const status = 1 | 2 | 4 | 8 | 16 | 32 | 1024 | (this.mcal ? 128 : 0);
    const f = [Math.round(t * 1000), ...q.map(v => v.toFixed(5)), ...a.map(v => (v + nz(0.01)).toFixed(4)),
      ...g.map(v => v.toFixed(3)), ...m.map(v => (v + nz(0.4)).toFixed(2)), hPa.toFixed(3), '24.31', '26.80',
      (alt + nz(0.03)).toFixed(3), vz.toFixed(3), status];
    const lines = ['D,' + f.join(',')];

    if (this.mcal) {
      this.mcal.n += 2;
      if (performance.now() - this.mcal.last > 400) {
        this.mcal.last = performance.now();
        lines.push(`#MAGCAL,PROGRESS,${Math.min(1000, this.mcal.n)},${Math.min(100, Math.round(this.mcal.n / 9))}`);
      }
    }
    this.emit(lines);
  }
}
