/*
 * ORBIT firmware serial protocol.
 *   D,t_ms,qw,qx,qy,qz,ax,ay,az,gx,gy,gz,mx,my,mz,hPa,baroC,imuC,alt,vz,status
 *   #ORBIT,fw=..,icm=..   #GYROCAL,...   #MAGCAL,...   #OK / #ERR / #WARN / #INFO
 */

export const ST = {
  ICM: 1, MMC: 2, BMP: 4, MAG_FUSION: 8, GYRO_CAL: 16, MAG_CAL: 32,
  CAL_GYRO: 64, CAL_MAG: 128, MAG_REJECT: 256, CONVERGING: 512, ALT_FUSION: 1024,
} as const;

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];   // w x y z, board → earth (X north, Y west, Z up)

export interface Frame {
  t: number;          // ms, device clock
  q: Quat;
  acc: Vec3;          // g
  gyr: Vec3;          // °/s
  mag: Vec3;          // µT
  hPa: number;
  baroC: number;
  imuC: number;
  alt: number;        // m
  vz: number;         // m/s
  status: number;
  raw: string;        // the CSV payload, for recording
}

export interface MagCalResult {
  off: Vec3; scl: Vec3; map: Vec3; mapText: string;
  field: number; dip: number; confidence: number; spread: number;
}

export type Message =
  | { kind: 'frame'; frame: Frame }
  | { kind: 'info'; info: Record<string, string> }
  | { kind: 'gyrocal'; phase: 'start' | 'moving' | 'done'; sd?: number; bias?: Vec3 }
  | { kind: 'magcal'; phase: 'start' | 'progress' | 'done' | 'fail' | 'cancelled'; n?: number; cov?: number; result?: MagCalResult; reason?: string }
  | { kind: 'text'; level: 'ok' | 'err' | 'warn' | 'info'; text: string }
  | { kind: 'other'; text: string };

export function parseMap(s: string): Vec3 | null {
  if (!/^([+-][XYZ]){3}$/.test(s)) return null;
  const m = [0, 1, 2].map(i => (s[2 * i] === '-' ? -1 : 1) * ('XYZ'.indexOf(s[2 * i + 1]) + 1));
  return m as Vec3;
}

export function parseLine(line: string): Message | null {
  if (line.startsWith('D,')) {
    const p = line.split(',');
    if (p.length < 21) return null;
    const n = p.map(Number);
    if (n.slice(1, 21).some(v => !Number.isFinite(v))) return null;
    return {
      kind: 'frame',
      frame: {
        t: n[1], q: [n[2], n[3], n[4], n[5]], acc: [n[6], n[7], n[8]], gyr: [n[9], n[10], n[11]], mag: [n[12], n[13], n[14]],
        hPa: n[15], baroC: n[16], imuC: n[17], alt: n[18], vz: n[19], status: n[20], raw: line.slice(2),
      },
    };
  }
  if (!line.startsWith('#')) return { kind: 'other', text: line };
  const p = line.slice(1).split(',');
  switch (p[0]) {
    case 'ORBIT':
      return { kind: 'info', info: Object.fromEntries(p.slice(1).map(s => { const i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)]; })) };
    case 'GYROCAL':
      if (p[1] === 'START') return { kind: 'gyrocal', phase: 'start' };
      if (p[1] === 'MOVING') return { kind: 'gyrocal', phase: 'moving', sd: +p[2] };
      if (p[1] === 'DONE') return { kind: 'gyrocal', phase: 'done', bias: [+p[2], +p[3], +p[4]] };
      break;
    case 'MAGCAL':
      if (p[1] === 'START') return { kind: 'magcal', phase: 'start' };
      if (p[1] === 'PROGRESS') return { kind: 'magcal', phase: 'progress', n: +p[2], cov: +p[3] };
      if (p[1] === 'CANCELLED') return { kind: 'magcal', phase: 'cancelled' };
      if (p[1] === 'FAIL') return { kind: 'magcal', phase: 'fail', reason: p.slice(2).join(',') };
      if (p[1] === 'DONE') {
        const map = parseMap(p[8]) ?? [1, 2, 3];
        return {
          kind: 'magcal', phase: 'done',
          result: { off: [+p[2], +p[3], +p[4]], scl: [+p[5], +p[6], +p[7]], map, mapText: p[8], field: +p[9], dip: +p[10], confidence: +p[11], spread: +p[12] },
        };
      }
      break;
    case 'OK': return { kind: 'text', level: 'ok', text: p.slice(1).join(',') };
    case 'ERR': return { kind: 'text', level: 'err', text: p.slice(1).join(',') };
    case 'WARN': return { kind: 'text', level: 'warn', text: p.slice(1).join(',') };
  }
  return { kind: 'text', level: 'info', text: line.slice(1) };
}

/* ---------------------------------------------------------------- math */
export const R2D = 180 / Math.PI;
export const D2R = Math.PI / 180;

export function euler(q: Quat) {
  const [w, x, y, z] = q;
  return {
    roll: Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * R2D,
    pitch: Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x)))) * R2D,
    yaw: Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * R2D,
  };
}

/* rotate a board-frame vector into the earth frame */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const [w, x, y, z] = q;
  return [
    (1 - 2 * (y * y + z * z)) * v[0] + 2 * (x * y - w * z) * v[1] + 2 * (x * z + w * y) * v[2],
    2 * (x * y + w * z) * v[0] + (1 - 2 * (x * x + z * z)) * v[1] + 2 * (y * z - w * x) * v[2],
    2 * (x * z - w * y) * v[0] + 2 * (y * z + w * x) * v[1] + (1 - 2 * (x * x + y * y)) * v[2],
  ];
}

/* compass heading of the board +X axis, degrees clockwise from north */
export function heading(q: Quat): number {
  const v = rotate(q, [1, 0, 0]);
  return ((Math.atan2(-v[1], v[0]) * R2D) + 360) % 360;
}

export const cardinal = (h: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(h / 45) % 8];
export const norm3 = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
