/* Fixed-size ring buffers of every channel, written at the frame rate and read by charts. */
import { type Frame, euler, heading } from './protocol.ts';

export const CHANNELS = [
  'ax', 'ay', 'az', 'gx', 'gy', 'gz', 'mx', 'my', 'mz',
  'roll', 'pitch', 'yaw', 'heading', 'alt', 'vz', 'hPa', 'baroC', 'imuC', 'amag',
] as const;
export type Channel = typeof CHANNELS[number];

export class History {
  readonly size: number;
  readonly t: Float64Array;                       // seconds, host clock
  readonly ch: Record<Channel, Float32Array>;
  head = 0;     // next write index
  count = 0;
  version = 0;  // bumps on every push

  constructor(size = 12000) {
    this.size = size;
    this.t = new Float64Array(size);
    this.ch = Object.fromEntries(CHANNELS.map(c => [c, new Float32Array(size)])) as Record<Channel, Float32Array>;
  }

  clear() { this.head = 0; this.count = 0; this.version++; }

  push(f: Frame, tSec: number) {
    const i = this.head, c = this.ch;
    const e = euler(f.q);
    this.t[i] = tSec;
    c.ax[i] = f.acc[0]; c.ay[i] = f.acc[1]; c.az[i] = f.acc[2];
    c.gx[i] = f.gyr[0]; c.gy[i] = f.gyr[1]; c.gz[i] = f.gyr[2];
    c.mx[i] = f.mag[0]; c.my[i] = f.mag[1]; c.mz[i] = f.mag[2];
    c.roll[i] = e.roll; c.pitch[i] = e.pitch; c.yaw[i] = e.yaw; c.heading[i] = heading(f.q);
    c.alt[i] = f.alt; c.vz[i] = f.vz; c.hPa[i] = f.hPa; c.baroC[i] = f.baroC; c.imuC[i] = f.imuC;
    c.amag[i] = Math.hypot(f.acc[0], f.acc[1], f.acc[2]);
    this.head = (i + 1) % this.size;
    if (this.count < this.size) this.count++;
    this.version++;
  }

  /* index of the k-th most recent sample (0 = newest) */
  idx(k: number) { return (this.head - 1 - k + this.size * 2) % this.size; }
  latestT() { return this.count ? this.t[this.idx(0)] : 0; }

  /* number of samples within the last `seconds` */
  span(seconds: number) {
    if (!this.count) return 0;
    const t0 = this.latestT() - seconds;
    let lo = 0, hi = this.count - 1;
    while (lo < hi) {                     // binary search on the ring (time is monotonic)
      const mid = (lo + hi + 1) >> 1;
      if (this.t[this.idx(mid)] >= t0) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  }

  stats(c: Channel, n: number) {
    const a = this.ch[c];
    let min = Infinity, max = -Infinity, sum = 0, sq = 0;
    for (let k = 0; k < n; k++) { const v = a[this.idx(k)]; if (v < min) min = v; if (v > max) max = v; sum += v; sq += v * v; }
    const mean = n ? sum / n : 0;
    return { min: n ? min : 0, max: n ? max : 0, mean, sd: n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) : 0, last: n ? a[this.idx(0)] : 0 };
  }
}
