/*
 * Code Builder options: the single source of truth for what can be customised,
 * the defaults, the human explanations shown in the UI, and the dependency rules.
 */

export type Language = 'c' | 'cpp' | 'arduino' | 'python';
export type CPlatform = 'stm32hal' | 'espidf' | 'linux' | 'custom';
export type PyPlatform = 'linux' | 'micropython' | 'circuitpython';
export type FusionAlg = 'none' | 'complementary' | 'mahony' | 'madgwick';
export type AltitudeMode = 'none' | 'baro' | 'kalman';

export interface BuildOptions {
  language: Language;
  platform: CPlatform;
  pyPlatform: PyPlatform;
  example: boolean;

  imu: boolean;
  mag: boolean;
  baro: boolean;
  icmAddr: number;
  mmcAddr: number;
  bmpAddr: number;

  accelFs: number;   // ICM code 0..4
  gyroFs: number;    // ICM code 0..5
  imuRateHz: number;
  magBandwidth: number;
  magRateHz: number;
  baroOsrP: number;
  baroOsrT: number;
  baroIir: number;
  baroRateHz: number;

  accelLpfHz: number;
  gyroLpfHz: number;
  magLpfHz: number;
  baroLpfHz: number;

  fusion: FusionAlg;
  fusionGain: number;
  fusionGainI: number;
  fusionUseMag: boolean;
  magFieldUt: number;

  gyroCal: boolean;
  gyroTrack: boolean;
  hardIron: [number, number, number];
  softIron: [number, number, number];
  mmcMap: [number, number, number];

  altitude: AltitudeMode;
  seaLevelPa: number;
  pdr: boolean;
  strideK: number;
}

export const DEFAULTS: BuildOptions = {
  language: 'c',
  platform: 'stm32hal',
  pyPlatform: 'linux',
  example: true,

  imu: true, mag: true, baro: true,
  icmAddr: 0x68, mmcAddr: 0x30, bmpAddr: 0x46,

  accelFs: 2, gyroFs: 1, imuRateHz: 200,
  magBandwidth: 1, magRateHz: 50,
  baroOsrP: 3, baroOsrT: 1, baroIir: 2, baroRateHz: 25,

  accelLpfHz: 0, gyroLpfHz: 0, magLpfHz: 0, baroLpfHz: 2,

  fusion: 'madgwick', fusionGain: 0.08, fusionGainI: 0, fusionUseMag: true, magFieldUt: 0,

  gyroCal: true, gyroTrack: true,
  hardIron: [0, 0, 0], softIron: [1, 1, 1], mmcMap: [1, 2, 3],

  altitude: 'kalman', seaLevelPa: 101325, pdr: true, strideK: 0.45,
};

/* ------------------------------------------------------------------ choices */

export interface Choice<T> { value: T; label: string; hint?: string }

export const LANGUAGES: Choice<Language>[] = [
  { value: 'c', label: 'C', hint: 'C99 · any MCU or OS · no heap, no globals' },
  { value: 'cpp', label: 'C++', hint: 'C core + orbit::Sensor class' },
  { value: 'arduino', label: 'Arduino', hint: 'Library folder · drop into ~/Arduino/libraries' },
  { value: 'python', label: 'Python', hint: 'CPython · MicroPython · CircuitPython' },
];

export const C_PLATFORMS: Choice<CPlatform>[] = [
  { value: 'stm32hal', label: 'STM32 HAL', hint: 'HAL_I2C_Mem_Read/Write + DWT µs timer' },
  { value: 'espidf', label: 'ESP-IDF', hint: 'driver/i2c.h + esp_timer' },
  { value: 'linux', label: 'Linux i2c-dev', hint: 'Raspberry Pi, Jetson, BeagleBone' },
  { value: 'custom', label: 'Custom', hint: 'Fill in three functions for your bus' },
];

export const PY_PLATFORMS: Choice<PyPlatform>[] = [
  { value: 'linux', label: 'Linux (smbus2)', hint: 'Raspberry Pi etc. · pip install smbus2' },
  { value: 'micropython', label: 'MicroPython', hint: 'machine.I2C · ESP32, RP2040, STM32' },
  { value: 'circuitpython', label: 'CircuitPython', hint: 'busio.I2C' },
];

export const FUSIONS: Choice<FusionAlg>[] = [
  { value: 'madgwick', label: 'Madgwick', hint: 'Gradient-descent. Accurate when moving, one gain (β).' },
  { value: 'mahony', label: 'Mahony', hint: 'PI controller. Integral term learns gyro drift on the fly.' },
  { value: 'complementary', label: 'Complementary', hint: 'Lightest. Gyro integration nudged to gravity/north.' },
  { value: 'none', label: 'None', hint: 'Raw sensor data only — do your own maths.' },
];

export const ALTITUDES: Choice<AltitudeMode>[] = [
  { value: 'kalman', label: 'Kalman (baro + accel)', hint: 'Smooth, responsive altitude and vertical speed.' },
  { value: 'baro', label: 'Barometer only', hint: 'Pressure → altitude, low-pass filtered.' },
  { value: 'none', label: 'Off', hint: 'Pressure and temperature only.' },
];

export const ACCEL_FS: Choice<number>[] = [
  { value: 4, label: '±2 g' }, { value: 3, label: '±4 g' }, { value: 2, label: '±8 g' },
  { value: 1, label: '±16 g' }, { value: 0, label: '±32 g' },
];
export const GYRO_FS: Choice<number>[] = [
  { value: 5, label: '±125 °/s' }, { value: 4, label: '±250 °/s' }, { value: 3, label: '±500 °/s' },
  { value: 2, label: '±1000 °/s' }, { value: 1, label: '±2000 °/s' }, { value: 0, label: '±4000 °/s' },
];
export const IMU_RATES = [50, 100, 200, 400, 800];
export const MAG_RATES = [10, 25, 50, 100];
export const BARO_RATES = [5, 10, 25, 50];
export const OSR: Choice<number>[] = [0, 1, 2, 3, 4, 5, 6, 7].map(v => ({ value: v, label: `×${1 << v}` }));
export const IIR: Choice<number>[] = [0, 1, 2, 3, 4, 5, 6, 7].map(v => ({ value: v, label: v ? `${[1, 3, 7, 15, 31, 63, 127][v - 1]}` : 'off' }));
export const MAG_BW: Choice<number>[] = [
  { value: 0, label: '100 Hz', hint: '8 ms per sample, lowest noise' },
  { value: 1, label: '200 Hz', hint: '4 ms' },
  { value: 2, label: '400 Hz', hint: '2 ms' },
  { value: 3, label: '800 Hz', hint: '0.5 ms, noisiest' },
];

/* sensor ODR must be ≥ the rate we read at: pick the smallest ICM ODR code that is ≥ 2× rate */
export function icmOdrCode(rateHz: number): number {
  const table: [number, number][] = [[10, 100], [9, 200], [8, 400], [7, 800], [6, 1600]];
  for (const [code, hz] of table) if (hz >= rateHz * 2) return code;
  return 6;
}
/* BMP581 ODR codes */
export function bmpOdrCode(rateHz: number): number {
  const table: [number, number][] = [[0x1c, 1], [0x18, 5], [0x17, 10], [0x14, 25], [0x0f, 50], [0x0a, 100]];
  for (const [code, hz] of table) if (hz >= rateHz) return code;
  return 0x0a;
}

/* ------------------------------------------------------------------ rules */

export interface Issue { level: 'error' | 'warn'; field: keyof BuildOptions; message: string; fix?: Partial<BuildOptions> }

export function validate(o: BuildOptions): Issue[] {
  const out: Issue[] = [];
  if (!o.imu && !o.mag && !o.baro) out.push({ level: 'error', field: 'imu', message: 'Select at least one sensor.', fix: { imu: true } });
  if (o.fusion !== 'none' && !o.imu)
    out.push({ level: 'error', field: 'fusion', message: 'Orientation fusion needs the IMU (gyro + accel).', fix: { imu: true } });
  if (o.fusion !== 'none' && o.fusionUseMag && !o.mag)
    out.push({ level: 'error', field: 'fusionUseMag', message: 'Absolute heading needs the magnetometer.', fix: { mag: true } });
  if (o.altitude !== 'none' && !o.baro)
    out.push({ level: 'error', field: 'altitude', message: 'Altitude needs the barometer.', fix: { baro: true } });
  if (o.altitude === 'kalman' && o.fusion === 'none')
    out.push({ level: 'error', field: 'altitude', message: 'The altitude Kalman filter needs orientation fusion to know which way is up.', fix: { fusion: 'madgwick' } });
  if (o.pdr && o.fusion === 'none')
    out.push({ level: 'error', field: 'pdr', message: 'Walking odometry needs orientation fusion.', fix: { fusion: 'madgwick' } });
  if (o.pdr && o.fusion !== 'none' && !(o.fusionUseMag && o.mag))
    out.push({ level: 'warn', field: 'pdr', message: 'Without the compass, the walking track drifts in direction over time.', fix: { mag: true, fusionUseMag: true } });
  if (o.fusion !== 'none' && o.imuRateHz < 100)
    out.push({ level: 'warn', field: 'imuRateHz', message: 'Fusion below 100 Hz loses accuracy during fast motion.' });
  if (o.language === 'python' && o.imuRateHz > 200)
    out.push({ level: 'warn', field: 'imuRateHz', message: 'Python rarely keeps up above 200 Hz — consider C on the MCU.', fix: { imuRateHz: 100 } });
  if (o.language === 'python' && o.pyPlatform !== 'linux' && o.fusion !== 'none' && o.imuRateHz > 100)
    out.push({ level: 'warn', field: 'imuRateHz', message: 'MicroPython fusion typically manages ~100 Hz.', fix: { imuRateHz: 100 } });
  if (o.mag && o.fusionUseMag && o.hardIron.every(v => v === 0) && o.softIron.every(v => v === 1))
    out.push({ level: 'warn', field: 'hardIron', message: 'Compass is uncalibrated — run Compass calibration in Device, then "Use device calibration".' });
  if (o.fusionGain <= 0) out.push({ level: 'error', field: 'fusionGain', message: 'Gain must be positive.' });
  if (o.pdr && (o.strideK < 0.2 || o.strideK > 0.8)) out.push({ level: 'warn', field: 'strideK', message: 'Stride constant is usually 0.35–0.55.' });
  return out;
}

/* ------------------------------------------------------------------ explanations */

export const HELP: Partial<Record<keyof BuildOptions, string>> = {
  imu: 'ICM-45686 — 3-axis accelerometer + 3-axis gyroscope. Needed for orientation, steps and motion.',
  mag: 'MMC5983MA — 3-axis magnetometer. Gives absolute heading (compass). Sampled with SET/RESET so its own offset cancels.',
  baro: 'BMP581 — pressure and temperature. ~2 cm altitude resolution; tracks floors and climbs.',
  accelFs: 'Largest acceleration measured before clipping. Smaller range = finer resolution. ±8 g suits handheld and walking.',
  gyroFs: 'Largest rotation rate measured. ±2000 °/s covers fast hand motion; ±500 °/s is finer for slow platforms.',
  imuRateHz: 'How often the library reads the IMU and runs fusion. Higher = smoother under fast motion, more CPU.',
  magRateHz: 'Compass update rate. 25–50 Hz is plenty — heading changes slowly compared to the gyro.',
  baroRateHz: 'Pressure update rate. Higher rates are averaged by the IIR filter and Kalman filter anyway.',
  baroOsrP: 'Pressure oversampling. More = less noise, longer conversion. ×8 gives ~4 cm noise at 25 Hz.',
  baroIir: 'On-chip IIR filter on pressure. Smooths noise, adds lag. Use 1–3 when the Kalman filter is on.',
  accelLpfHz: 'Extra first-order low-pass on the accelerometer (0 = off). Removes vibration; adds lag.',
  gyroLpfHz: 'Extra low-pass on the gyro (0 = off). Rarely needed — fusion integrates the gyro anyway.',
  magLpfHz: 'Low-pass on the compass (0 = off). Steadies heading near motors or speakers.',
  baroLpfHz: 'Low-pass on pressure before altitude (0 = off). 1–2 Hz removes breath and door draughts.',
  fusion: 'Combines gyro, accelerometer and compass into one orientation (quaternion, roll/pitch/yaw, heading).',
  fusionGain: 'How strongly gravity and north correct the gyro. Higher = less drift but more jitter during motion. Madgwick β 0.04–0.15; Mahony Kp 0.5–2; complementary 0.5–2 /s.',
  fusionGainI: 'Mahony integral gain. Learns remaining gyro bias; 0 disables. Try 0.01–0.05.',
  fusionUseMag: 'On: 9-DOF, heading locked to magnetic north. Off: 6-DOF, heading is relative and drifts slowly.',
  magFieldUt: 'Your local field strength (µT). When set, samples more than 25 % off are ignored — protects heading near steel and magnets. 0 = always use the compass.',
  gyroCal: 'Measures gyro bias at start-up while the board is still (~2 s). Strongly recommended.',
  gyroTrack: 'Keeps re-estimating gyro bias whenever the board rests, following temperature drift.',
  hardIron: 'Compass offset (µT, sensor axes) caused by nearby magnetised parts. Get it from Compass calibration.',
  softIron: 'Per-axis compass scale correcting distortion from nearby metal.',
  mmcMap: 'Which board axis each magnetometer axis maps to. Found automatically by the compass calibration.',
  altitude: 'Barometric altitude. The Kalman filter blends in vertical acceleration for fast, smooth response and vertical speed.',
  seaLevelPa: 'Pressure at sea level for absolute altitude. Set today\'s local QNH for accurate absolute height; relative changes are unaffected.',
  pdr: 'Pedestrian dead reckoning: detects steps, estimates stride length and heading, and tracks your position while walking.',
  strideK: 'Weinberg stride constant. Walk a known distance, then scale K by real/measured distance.',
  example: 'Include a ready-to-run example program.',
};
