/*
 * Odometry from the ORBIT stream.
 *
 * PDR (hand-held / chest / belt): steps are detected on the vertical
 * acceleration, each step's length comes from the Weinberg model
 * L = K·(a_max − a_min)^¼ and its direction from the fused heading.
 *
 * ZUPT (foot-mounted): strap-down inertial navigation. Earth-frame acceleration
 * is integrated to velocity and position while the foot swings; every time the
 * foot is flat on the ground (stance) the velocity is known to be zero, which
 * removes the drift of that stride. Accurate to ~1–2 % of distance on a shoe.
 */
import { type Frame, type Quat, rotate, heading as headingOf, D2R } from '../device/protocol.ts';

const G = 9.80665;

export type OdoMode = 'pdr' | 'zupt';

export interface TrackPoint { t: number; e: number; n: number; alt: number; heading: number; step: number }

export interface OdoSettings {
  mode: OdoMode;
  strideK: number;          // PDR Weinberg constant
  floorHeight: number;      // m per floor
  headingOffset: number;    // deg, added to the measured heading (aligns the map)
  stanceAccG: number;       // ZUPT: |‖a‖ − 1| below this (g)…
  stanceGyroDps: number;    // …and ‖ω‖ below this (°/s) → foot on the ground
}

export const DEFAULT_ODO: OdoSettings = {
  mode: 'pdr', strideK: 0.45, floorHeight: 3.0, headingOffset: 0, stanceAccG: 0.12, stanceGyroDps: 45,
};

export interface OdoState {
  running: boolean;
  e: number; n: number;     // m east / north of the start
  distance: number;
  steps: number;
  cadence: number;          // steps/min
  stride: number;           // m, last
  speed: number;            // m/s, recent
  heading: number;          // deg
  alt: number; alt0: number; floor: number; climb: number; descent: number;
  elapsed: number;          // s of running time
  stance: boolean;
}

export class Odometry {
  settings: OdoSettings;
  track: TrackPoint[] = [];
  s: OdoState = this.fresh();
  version = 0;

  // PDR state
  private lp = 0; private tAcc = 0; private tLast = 0;
  private peak = 0; private valley = 0; private prevValley = 0; private inPeak = false;
  private hx = 0; private hy = 0;
  // ZUPT state
  private v: [number, number, number] = [0, 0, 0];
  private p: [number, number, number] = [0, 0, 0];
  private swingT = 0; private stillN = 0; private swingStart: [number, number, number] = [0, 0, 0];
  // common
  private lastT: number | null = null;
  private altLp: number | null = null;
  private lastAltForClimb: number | null = null;
  private recent: { t: number; d: number }[] = [];

  constructor(settings: OdoSettings = DEFAULT_ODO) { this.settings = { ...settings }; }

  private fresh(): OdoState {
    return { running: false, e: 0, n: 0, distance: 0, steps: 0, cadence: 0, stride: 0, speed: 0, heading: 0,
      alt: 0, alt0: NaN, floor: 0, climb: 0, descent: 0, elapsed: 0, stance: true };
  }

  reset() {
    const running = this.s.running;
    this.s = this.fresh();
    this.s.running = running;
    this.track = [];
    this.lp = this.tAcc = this.tLast = this.peak = this.valley = this.prevValley = this.hx = this.hy = 0;
    this.inPeak = false;
    this.v = [0, 0, 0]; this.p = [0, 0, 0]; this.swingT = 0; this.stillN = 0;
    this.lastT = null; this.altLp = null; this.lastAltForClimb = null; this.recent = [];
    this.version++;
  }

  start() { this.s.running = true; this.lastT = null; this.version++; }
  pause() { this.s.running = false; this.version++; }

  /* scale stride so the measured distance matches a known one */
  calibrateStride(actualMeters: number) {
    if (this.s.distance < 1 || actualMeters <= 0) return false;
    const k = actualMeters / this.s.distance;
    this.settings.strideK = +(this.settings.strideK * k).toFixed(4);
    return true;
  }

  feed(f: Frame, tSec: number) {
    const q = f.q as Quat;
    const h = (headingOf(q) + this.settings.headingOffset + 360) % 360;
    this.s.heading = h;

    // altitude / floors (always tracked so the readout is live before Start)
    this.altLp = this.altLp === null ? f.alt : this.altLp + 0.05 * (f.alt - this.altLp);
    this.s.alt = this.altLp;

    if (!this.s.running) { this.lastT = tSec; return; }
    if (Number.isNaN(this.s.alt0)) this.s.alt0 = this.altLp;
    this.s.floor = Math.round((this.altLp - this.s.alt0) / this.settings.floorHeight);
    if (this.lastAltForClimb === null) this.lastAltForClimb = this.altLp;
    const dAlt = this.altLp - this.lastAltForClimb;
    if (Math.abs(dAlt) > 0.25) {                         // hysteresis so noise doesn't count
      if (dAlt > 0) this.s.climb += dAlt; else this.s.descent -= dAlt;
      this.lastAltForClimb = this.altLp;
    }

    const dt = this.lastT === null ? 0.01 : tSec - this.lastT;
    this.lastT = tSec;
    if (dt <= 0 || dt > 0.5) return;
    this.s.elapsed += dt;

    const stepped = this.settings.mode === 'pdr' ? this.pdr(f, q, h, dt) : this.zupt(f, q, dt);
    if (stepped) {
      this.track.push({ t: this.s.elapsed, e: this.s.e, n: this.s.n, alt: this.altLp - this.s.alt0, heading: h, step: this.s.steps });
      const now = this.s.elapsed;
      this.recent.push({ t: now, d: this.s.distance });
      while (this.recent.length > 2 && now - this.recent[0].t > 6) this.recent.shift();
      const r0 = this.recent[0];
      this.s.speed = now - r0.t > 0.5 ? (this.s.distance - r0.d) / (now - r0.t) : 0;
      this.version++;
    }
    if (this.s.elapsed - this.tLast > 2.5) { this.s.cadence = 0; this.s.speed = 0; }
  }

  /* ---------------------------------------------------------------- PDR */
  private pdr(f: Frame, q: Quat, hDeg: number, dt: number) {
    const up = (rotate(q, f.acc)[2] - 1) * G;               // m/s², gravity removed
    const rc = 1 / (2 * Math.PI * 3.0);
    this.lp += dt / (rc + dt) * (up - this.lp);
    this.tAcc += dt;
    this.hx += Math.sin(hDeg * D2R); this.hy += Math.cos(hDeg * D2R);
    if (!this.inPeak) {
      if (this.lp < this.valley) this.valley = this.lp;
      if (this.lp > 1.0) { this.inPeak = true; this.peak = this.lp; this.prevValley = this.valley; }
      return false;
    }
    if (this.lp > this.peak) this.peak = this.lp;
    if (this.lp > -0.8) return false;
    this.inPeak = false;
    this.valley = this.lp;
    const since = this.tAcc - this.tLast;
    if (since < 0.25) return false;
    this.tLast = this.tAcc;
    const swing = Math.max(0, this.peak - Math.min(this.prevValley, this.lp));
    const L = this.settings.strideK * Math.sqrt(Math.sqrt(swing));
    const hh = Math.atan2(this.hx, this.hy);
    this.hx = this.hy = 0;
    this.s.e += L * Math.sin(hh);
    this.s.n += L * Math.cos(hh);
    this.s.distance += L;
    this.s.stride = L;
    this.s.steps++;
    this.s.cadence = since < 2 ? 60 / since : 0;
    return true;
  }

  /* ---------------------------------------------------------------- ZUPT */
  private zupt(f: Frame, q: Quat, dt: number) {
    const an = Math.hypot(f.acc[0], f.acc[1], f.acc[2]);
    const wn = Math.hypot(f.gyr[0], f.gyr[1], f.gyr[2]);
    const still = Math.abs(an - 1) < this.settings.stanceAccG && wn < this.settings.stanceGyroDps;
    this.stillN = still ? this.stillN + 1 : 0;
    const stance = this.stillN >= 3;                         // ~30 ms of stillness at 100 Hz

    // earth-frame acceleration (X north, Y west, Z up), gravity removed, m/s²
    const ae = rotate(q, f.acc);
    const a: [number, number, number] = [ae[0] * G, ae[1] * G, (ae[2] - 1) * G];

    if (!stance) {
      if (this.s.stance) { this.swingT = 0; this.swingStart = [...this.p] as [number, number, number]; }
      for (let i = 0; i < 3; i++) { this.v[i] += a[i] * dt; this.p[i] += this.v[i] * dt; }
      this.swingT += dt;
      this.s.stance = false;
      if (this.swingT > 3) { this.v = [0, 0, 0]; this.swingT = 0; }   // not walking: stop runaway drift
      return false;
    }
    if (this.s.stance) return false;
    this.s.stance = true;

    // stance began: the velocity should be zero now; whatever is left is drift that grew
    // ~linearly during the swing, so remove its integral (v_err·T/2) from the position.
    const T = this.swingT;
    for (let i = 0; i < 3; i++) this.p[i] -= this.v[i] * T / 2;
    this.v = [0, 0, 0];
    const dE = -(this.p[1] - this.swingStart[1]), dN = this.p[0] - this.swingStart[0];
    const L = Math.hypot(dE, dN);
    if (T < 0.2 || L < 0.15 || L > 2.5) {                    // shuffle or glitch: ignore the stride
      this.p = [...this.swingStart] as [number, number, number];
      return false;
    }
    const since = this.tAcc ? this.s.elapsed - this.tAcc : 0;
    this.tAcc = this.s.elapsed;
    this.s.e += dE; this.s.n += dN;
    this.s.distance += L;
    this.s.stride = L;
    this.s.steps += 2;                                       // one foot-strike = two steps
    this.s.cadence = since > 0 && since < 3 ? 120 / since : 0;
    return true;
  }

  /* ---------------------------------------------------------------- export */
  toCSV() {
    return 'time_s,step,east_m,north_m,altitude_m,heading_deg\n' +
      this.track.map(p => [p.t.toFixed(2), p.step, p.e.toFixed(3), p.n.toFixed(3), p.alt.toFixed(2), p.heading.toFixed(1)].join(',')).join('\n') + '\n';
  }

  /* local metres → WGS84 around an origin (flat-earth, fine for walks of a few km) */
  toGeoJSON(lat0: number, lon0: number) {
    const mPerDegLat = 111132.92 - 559.82 * Math.cos(2 * lat0 * D2R);
    const mPerDegLon = 111412.84 * Math.cos(lat0 * D2R);
    const coords = [[lon0, lat0, 0], ...this.track.map(p => [lon0 + p.e / mPerDegLon, lat0 + p.n / mPerDegLat, +p.alt.toFixed(2)])];
    return JSON.stringify({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { name: 'ORBIT track', mode: this.settings.mode, distance_m: +this.s.distance.toFixed(2), steps: this.s.steps, duration_s: +this.s.elapsed.toFixed(1) },
        geometry: { type: 'LineString', coordinates: coords.map(c => c.map(v => +(+v).toFixed(8))) },
      }],
    }, null, 2);
  }
}
