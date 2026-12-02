/*
 * ORBIT — 10-DOF IMU firmware
 * ---------------------------------------------------------------------------
 * Breakout: ICM-45686 (accel/gyro, 0x68) + MMC5983MA (mag, 0x30) + BMP581 (baro, 0x46)
 * Host MCU: STM32F407 (Black F407VE), Arduino STM32duino core, USB CDC serial
 *
 * Wiring (J1 → STM32):  VCC→3V3   GND→GND   SCL→PB6   SDA→PB7   (INT unused)
 *
 * Build (from firmware/):
 *   arduino-cli compile -b "STMicroelectronics:stm32:GenF4:pnum=BLACK_F407VE,usb=CDCgen" --output-dir build orbit
 * Flash (BOOT0=1, reset):
 *   dfu-util -a 0 -s 0x08000000:leave -D build/orbit.ino.bin
 *
 * What it does
 *   - ICM-45686 at 200 Hz (±8 g, ±2000 dps), gyro bias calibrated at boot (keep still ~2 s)
 *   - MMC5983MA at ~50 Hz, every reading is a SET/RESET pair so the sensor offset cancels
 *   - BMP581 at 25 Hz, normal mode, on-chip IIR on pressure
 *   - Madgwick AHRS on the MCU (6-axis until the compass is calibrated, then 9-axis
 *     with magnetic-disturbance rejection)
 *   - 10th axis: Kalman filter fusing barometric altitude with earth-frame vertical
 *     acceleration → smooth altitude + vertical speed, with accel-bias estimation
 *   - Compass calibration (hard/soft iron) that also finds the magnetometer's axis
 *     mapping automatically, saved to flash so it survives resets and re-flashing
 *
 * Board frame (all vectors and the quaternion use it). Looking at the component side
 * with J1 on the left:   +X right (away from J1)   +Y up   +Z out of the component side
 *
 * Serial protocol: one line per message, '\n' terminated.
 *   D,t_ms,qw,qx,qy,qz,ax,ay,az,gx,gy,gz,mx,my,mz,hPa,baroC,imuC,alt,vz,status
 *       q  board→earth quaternion (earth: Z up, X = magnetic north when the compass is on)
 *       a  g      g  dps (bias removed)      m  µT (calibrated)
 *       alt  m (ISA altitude, baro+accel Kalman)   vz  m/s vertical speed, up positive
 *       status bits: see ST_* below
 *   #...  replies and events (human readable; the visualizer parses the #TAG,... ones)
 * Commands: send "help".
 */

#include <Wire.h>
#include <math.h>
#include <string.h>
#include <stdlib.h>

#if defined(ARDUINO_ARCH_STM32)
  #include <EEPROM.h>
  #define HAVE_STORE 1
  #define I2C_SDA_PIN PB7
  #define I2C_SCL_PIN PB6
#else
  #define HAVE_STORE 0
  #define I2C_SDA_PIN SDA
  #define I2C_SCL_PIN SCL
#endif

#define FW_VERSION "1.0.0"

// ---------------- configuration ----------------
static const uint32_t I2C_HZ          = 100000;  // 400k works only with short wires (BSS138 + 10k pull-ups)
static const uint32_t IMU_PERIOD_US   = 5000;    // 200 Hz
static const uint32_t MAG_PERIOD_US   = 20000;   //  50 Hz (SET/RESET pair)
static const uint32_t BARO_PERIOD_US  = 40000;   //  25 Hz
static const uint16_t OUT_HZ_DEFAULT  = 100;
static const float    BETA_DEFAULT    = 0.04f;   // Madgwick gain once converged
static const float    BETA_CONVERGE   = 1.5f;    // gain right after (re)start
static const uint32_t CONVERGE_MS     = 1500;

#define ADDR_ICM 0x68
#define ADDR_MMC 0x30
#define ADDR_BMP 0x46

// Package axes → board axes. Entry i = ±(1-based package axis) feeding board axis i.
// ICM-45686 (U2) is placed rotated 90° CCW: package +X points to board +Y,
// package +Y points to board −X  →  board = (−pkgY, +pkgX, +pkgZ).
static const int8_t ICM_MAP[3] = { -2, +1, +3 };
// MMC5983MA (U4) mapping is found by the compass calibration (identity until then).

// status bits in the D frame
enum {
  ST_ICM = 1 << 0, ST_MMC = 1 << 1, ST_BMP = 1 << 2, ST_MAG_FUSION = 1 << 3,
  ST_GYRO_CAL = 1 << 4, ST_MAG_CAL = 1 << 5, ST_CAL_GYRO_RUN = 1 << 6,
  ST_CAL_MAG_RUN = 1 << 7, ST_MAG_REJECT = 1 << 8, ST_CONVERGING = 1 << 9,
  ST_ALT_FUSION = 1 << 10,
};

// ---------------- state ----------------
static bool icmOk, mmcOk, bmpOk;
static float acc[3], gyr[3], gyroBias[3], imuTempC;     // board frame, g / dps
static float accLP[3] = { 0, 0, 1 };                    // low-passed accel (for compass cal)
static float magPkg[3], mag[3];                         // µT: raw package frame / calibrated board frame
static bool  magFresh;
static float pressPa, baroC;
static bool baroFresh;
static uint32_t tImu, tMagCycle, tBaro, tOut, tProbe;
static uint16_t outHz = OUT_HZ_DEFAULT;
static bool streamOn = true;
static uint16_t icmErrs, bmpErrs;

// compass calibration (persisted)
struct MagCal {
  float off[3] = { 0, 0, 0 };     // package frame, µT
  float scl[3] = { 1, 1, 1 };
  int8_t map[3] = { +1, +2, +3 };
  float fieldUT = 0;              // calibrated field strength (0 = not calibrated)
  bool valid = false;
  bool useMag = true;             // user switch, only effective when valid
} mc;

// Madgwick
static float q0 = 1, q1 = 0, q2 = 0, q3 = 0;
static float beta = BETA_DEFAULT;
static uint32_t convergeUntil;
static bool magRejected;

// =====================================================================
// I2C
// =====================================================================
static bool wr(uint8_t a, uint8_t reg, uint8_t v) {
  Wire.beginTransmission(a);
  Wire.write(reg);
  Wire.write(v);
  return Wire.endTransmission() == 0;
}

static bool rd(uint8_t a, uint8_t reg, uint8_t *buf, uint8_t n) {
  Wire.beginTransmission(a);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(a, n) != n) return false;
  for (uint8_t i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}

static int rd8(uint8_t a, uint8_t reg) {
  uint8_t v;
  return rd(a, reg, &v, 1) ? v : -1;
}

// Clock out a sensor that was cut off mid-byte, then send a STOP.
static void busRecover() {
  pinMode(I2C_SDA_PIN, INPUT);
  pinMode(I2C_SCL_PIN, INPUT);
  delayMicroseconds(10);
  for (int i = 0; i < 9 && !digitalRead(I2C_SDA_PIN); i++) {
    digitalWrite(I2C_SCL_PIN, LOW); pinMode(I2C_SCL_PIN, OUTPUT); delayMicroseconds(10);
    pinMode(I2C_SCL_PIN, INPUT); delayMicroseconds(10);
  }
  digitalWrite(I2C_SCL_PIN, LOW); pinMode(I2C_SCL_PIN, OUTPUT); delayMicroseconds(10);
  digitalWrite(I2C_SDA_PIN, LOW); pinMode(I2C_SDA_PIN, OUTPUT); delayMicroseconds(10);
  pinMode(I2C_SCL_PIN, INPUT); delayMicroseconds(10);
  pinMode(I2C_SDA_PIN, INPUT); delayMicroseconds(10);
}

static void wireStart() {
#if defined(ARDUINO_ARCH_STM32)
  Wire.setSDA(I2C_SDA_PIN);
  Wire.setSCL(I2C_SCL_PIN);
#endif
  Wire.begin();
  Wire.setClock(I2C_HZ);
}

static void remap(const float in[3], float out[3], const int8_t m[3]) {
  for (int i = 0; i < 3; i++) {
    int8_t s = m[i];
    out[i] = s > 0 ? in[s - 1] : -in[-s - 1];
  }
}

// =====================================================================
// ICM-45686  (DS-000577)
// =====================================================================
#define ICM_ACCEL_DATA   0x00   // 14 bytes, little-endian: AX AY AZ GX GY GZ T
#define ICM_PWR_MGMT0    0x10
#define ICM_ACCEL_CONFIG0 0x1B
#define ICM_GYRO_CONFIG0 0x1C
#define ICM_WHO_AM_I     0x72
#define ICM_REG_MISC2    0x7F
static const float ICM_ACC_LSB = 4096.0f;   // ±8 g
static const float ICM_GYR_LSB = 16.4f;     // ±2000 dps

static bool icmInit() {
  if (rd8(ADDR_ICM, ICM_WHO_AM_I) != 0xE9) return false;
  wr(ADDR_ICM, ICM_REG_MISC2, 0x02);                 // soft reset
  delay(5);
  if (rd8(ADDR_ICM, ICM_WHO_AM_I) != 0xE9) return false;
  bool ok = wr(ADDR_ICM, ICM_ACCEL_CONFIG0, (0x2 << 4) | 0x8);  // ±8 g, 200 Hz
  ok &= wr(ADDR_ICM, ICM_GYRO_CONFIG0, (0x1 << 4) | 0x8);       // ±2000 dps, 200 Hz
  ok &= wr(ADDR_ICM, ICM_PWR_MGMT0, 0x0F);                      // gyro LN + accel LN
  delay(60);                                                    // gyro start-up
  return ok;
}

static bool icmRead() {
  uint8_t b[14];
  if (!rd(ADDR_ICM, ICM_ACCEL_DATA, b, 14)) return false;
  int16_t r[7];
  for (int i = 0; i < 7; i++) r[i] = (int16_t)((b[2 * i + 1] << 8) | b[2 * i]);
  for (int i = 0; i < 6; i++) if (r[i] == (int16_t)0x8000) return false;   // "no data yet"
  float a[3] = { r[0] / ICM_ACC_LSB, r[1] / ICM_ACC_LSB, r[2] / ICM_ACC_LSB };
  float g[3] = { r[3] / ICM_GYR_LSB, r[4] / ICM_GYR_LSB, r[5] / ICM_GYR_LSB };
  remap(a, acc, ICM_MAP);
  remap(g, gyr, ICM_MAP);
  imuTempC = r[6] / 128.0f + 25.0f;
  return true;
}

// =====================================================================
// MMC5983MA  (Rev A)
// =====================================================================
#define MMC_XOUT0   0x00   // 7 bytes: X[17:10] X[9:2] Y.. Y.. Z.. Z.. XYZ[1:0]
#define MMC_STATUS  0x08
#define MMC_CTRL0   0x09
#define MMC_CTRL1   0x0A
#define MMC_CTRL2   0x0B
#define MMC_PROD_ID 0x2F
static const float MMC_COUNTS_PER_UT = 163.84f;   // 16384 counts/G, 1 G = 100 µT

enum { MP_IDLE, MP_MEAS_SET, MP_WAIT_SET, MP_MEAS_RESET, MP_WAIT_RESET };
static uint8_t mPhase = MP_IDLE;
static uint32_t mDue, mSet[3];
static uint8_t mTries, mFails;

static bool mmcInit() {
  if (rd8(ADDR_MMC, MMC_PROD_ID) != 0x30) return false;
  wr(ADDR_MMC, MMC_CTRL1, 0x80);     // software reset
  delay(15);
  bool ok = wr(ADDR_MMC, MMC_CTRL1, 0x01);   // BW = 01: 4 ms per measurement
  ok &= wr(ADDR_MMC, MMC_CTRL2, 0x00);       // continuous mode off, we trigger
  mPhase = MP_IDLE;
  mFails = 0;
  return ok && rd8(ADDR_MMC, MMC_PROD_ID) == 0x30;
}

static bool mmcRaw(uint32_t o[3]) {
  uint8_t b[7];
  if (!rd(ADDR_MMC, MMC_XOUT0, b, 7)) return false;
  o[0] = ((uint32_t)b[0] << 10) | ((uint32_t)b[1] << 2) | ((b[6] >> 6) & 3);
  o[1] = ((uint32_t)b[2] << 10) | ((uint32_t)b[3] << 2) | ((b[6] >> 4) & 3);
  o[2] = ((uint32_t)b[4] << 10) | ((uint32_t)b[5] << 2) | ((b[6] >> 2) & 3);
  return true;
}

static void applyMagCal() {
  float c[3];
  for (int i = 0; i < 3; i++) c[i] = (magPkg[i] - mc.off[i]) * mc.scl[i];
  remap(c, mag, mc.map);
}

static void mmcFault() {
  mPhase = MP_IDLE;
  if (++mFails >= 5) { mmcOk = false; Serial.println(F("#WARN,mmc lost, retrying")); }
}

// Non-blocking SET → measure → RESET → measure. field = (set − reset) / 2.
static void mmcStep(uint32_t now) {
  if ((int32_t)(now - mDue) < 0) return;
  uint32_t r[3];
  switch (mPhase) {
    case MP_IDLE:
      tMagCycle = now;
      if (!wr(ADDR_MMC, MMC_CTRL0, 0x08)) { mmcFault(); mDue = now + MAG_PERIOD_US; return; }  // SET
      mPhase = MP_MEAS_SET; mDue = now + 1000;
      break;
    case MP_MEAS_SET:
      wr(ADDR_MMC, MMC_CTRL0, 0x01);   // TM_M
      mPhase = MP_WAIT_SET; mDue = now + 4500; mTries = 0;
      break;
    case MP_WAIT_SET:
    case MP_WAIT_RESET: {
      int st = rd8(ADDR_MMC, MMC_STATUS);
      if (st < 0 || !(st & 0x01)) {
        if (++mTries > 20) { mmcFault(); mDue = now + MAG_PERIOD_US; }
        else mDue = now + 500;
        return;
      }
      if (!mmcRaw(r)) { mmcFault(); mDue = now + MAG_PERIOD_US; return; }
      if (mPhase == MP_WAIT_SET) {
        memcpy(mSet, r, sizeof mSet);
        wr(ADDR_MMC, MMC_CTRL0, 0x10);   // RESET
        mPhase = MP_MEAS_RESET; mDue = now + 1000;
      } else {
        for (int i = 0; i < 3; i++)
          magPkg[i] = ((float)mSet[i] - (float)r[i]) * 0.5f / MMC_COUNTS_PER_UT;
        applyMagCal();
        magFresh = true;
        mFails = 0;
        mPhase = MP_IDLE;
        mDue = tMagCycle + MAG_PERIOD_US;
      }
      break;
    }
    case MP_MEAS_RESET:
      wr(ADDR_MMC, MMC_CTRL0, 0x01);   // TM_M
      mPhase = MP_WAIT_RESET; mDue = now + 4500; mTries = 0;
      break;
  }
}

// =====================================================================
// BMP581  (BST-BMP581-DS004)
// =====================================================================
#define BMP_CHIP_ID    0x01
#define BMP_TEMP_XLSB  0x1D
#define BMP_STATUS     0x28
#define BMP_DSP_CONFIG 0x30
#define BMP_DSP_IIR    0x31
#define BMP_OSR_CONFIG 0x36
#define BMP_ODR_CONFIG 0x37
#define BMP_CMD        0x7E

static bool bmpInit() {
  if (rd8(ADDR_BMP, BMP_CHIP_ID) != 0x50) return false;
  wr(ADDR_BMP, BMP_CMD, 0xB6);            // soft reset
  delay(5);
  int st = rd8(ADDR_BMP, BMP_STATUS);
  if (st < 0 || !(st & 0x02) || (st & 0x04)) return false;    // NVM not ready / error
  bool ok = wr(ADDR_BMP, BMP_DSP_IIR, (0x3 << 3) | 0x1);     // IIR: press coef 7, temp coef 1
  ok &= wr(ADDR_BMP, BMP_DSP_CONFIG, 0x2B);                   // data regs show IIR output
  ok &= wr(ADDR_BMP, BMP_OSR_CONFIG, 0x40 | (0x3 << 3));      // press on, OSR_P x8, OSR_T x1
  ok &= wr(ADDR_BMP, BMP_ODR_CONFIG, 0x80 | (0x14 << 2) | 0x1); // deep_dis, 25 Hz, NORMAL
  return ok;
}

static bool bmpRead() {
  uint8_t b[6];
  if (!rd(ADDR_BMP, BMP_TEMP_XLSB, b, 6)) return false;
  int32_t t = ((int32_t)b[2] << 16) | ((int32_t)b[1] << 8) | b[0];
  if (t & 0x800000) t |= 0xFF000000;
  uint32_t p = ((uint32_t)b[5] << 16) | ((uint32_t)b[4] << 8) | b[3];
  if (p == 0 || p == 0x7F7F7F) return true;     // no conversion yet, not an error
  baroC = t / 65536.0f;
  pressPa = p / 64.0f;
  baroFresh = true;
  return true;
}

// =====================================================================
// Madgwick AHRS (S. Madgwick, 2010) — gyro rad/s, accel/mag any unit
// =====================================================================
static float invSqrt(float x) { return 1.0f / sqrtf(x); }

static void ahrsReset() {
  q0 = 1; q1 = q2 = q3 = 0;
  convergeUntil = millis() + CONVERGE_MS;
}

static void ahrsImu(float gx, float gy, float gz, float ax, float ay, float az, float b, float dt) {
  float qd0 = 0.5f * (-q1 * gx - q2 * gy - q3 * gz);
  float qd1 = 0.5f * (q0 * gx + q2 * gz - q3 * gy);
  float qd2 = 0.5f * (q0 * gy - q1 * gz + q3 * gx);
  float qd3 = 0.5f * (q0 * gz + q1 * gy - q2 * gx);
  if (!((ax == 0.0f) && (ay == 0.0f) && (az == 0.0f))) {
    float n = invSqrt(ax * ax + ay * ay + az * az);
    ax *= n; ay *= n; az *= n;
    float _2q0 = 2 * q0, _2q1 = 2 * q1, _2q2 = 2 * q2, _2q3 = 2 * q3;
    float _4q0 = 4 * q0, _4q1 = 4 * q1, _4q2 = 4 * q2, _8q1 = 8 * q1, _8q2 = 8 * q2;
    float q0q0 = q0 * q0, q1q1 = q1 * q1, q2q2 = q2 * q2, q3q3 = q3 * q3;
    float s0 = _4q0 * q2q2 + _2q2 * ax + _4q0 * q1q1 - _2q1 * ay;
    float s1 = _4q1 * q3q3 - _2q3 * ax + 4.0f * q0q0 * q1 - _2q0 * ay - _4q1 + _8q1 * q1q1 + _8q1 * q2q2 + _4q1 * az;
    float s2 = 4.0f * q0q0 * q2 + _2q0 * ax + _4q2 * q3q3 - _2q3 * ay - _4q2 + _8q2 * q1q1 + _8q2 * q2q2 + _4q2 * az;
    float s3 = 4.0f * q1q1 * q3 - _2q1 * ax + 4.0f * q2q2 * q3 - _2q2 * ay;
    float sn = s0 * s0 + s1 * s1 + s2 * s2 + s3 * s3;
    if (sn > 0) {
      sn = invSqrt(sn);
      qd0 -= b * s0 * sn; qd1 -= b * s1 * sn; qd2 -= b * s2 * sn; qd3 -= b * s3 * sn;
    }
  }
  q0 += qd0 * dt; q1 += qd1 * dt; q2 += qd2 * dt; q3 += qd3 * dt;
  float n = invSqrt(q0 * q0 + q1 * q1 + q2 * q2 + q3 * q3);
  q0 *= n; q1 *= n; q2 *= n; q3 *= n;
}

static void ahrsMarg(float gx, float gy, float gz, float ax, float ay, float az,
                     float mx, float my, float mz, float b, float dt) {
  if ((mx == 0.0f) && (my == 0.0f) && (mz == 0.0f)) { ahrsImu(gx, gy, gz, ax, ay, az, b, dt); return; }
  float qd0 = 0.5f * (-q1 * gx - q2 * gy - q3 * gz);
  float qd1 = 0.5f * (q0 * gx + q2 * gz - q3 * gy);
  float qd2 = 0.5f * (q0 * gy - q1 * gz + q3 * gx);
  float qd3 = 0.5f * (q0 * gz + q1 * gy - q2 * gx);
  if (!((ax == 0.0f) && (ay == 0.0f) && (az == 0.0f))) {
    float n = invSqrt(ax * ax + ay * ay + az * az);
    ax *= n; ay *= n; az *= n;
    n = invSqrt(mx * mx + my * my + mz * mz);
    mx *= n; my *= n; mz *= n;
    float _2q0mx = 2 * q0 * mx, _2q0my = 2 * q0 * my, _2q0mz = 2 * q0 * mz, _2q1mx = 2 * q1 * mx;
    float _2q0 = 2 * q0, _2q1 = 2 * q1, _2q2 = 2 * q2, _2q3 = 2 * q3;
    float _2q0q2 = 2 * q0 * q2, _2q2q3 = 2 * q2 * q3;
    float q0q0 = q0 * q0, q0q1 = q0 * q1, q0q2 = q0 * q2, q0q3 = q0 * q3;
    float q1q1 = q1 * q1, q1q2 = q1 * q2, q1q3 = q1 * q3, q2q2 = q2 * q2, q2q3 = q2 * q3, q3q3 = q3 * q3;
    float hx = mx * q0q0 - _2q0my * q3 + _2q0mz * q2 + mx * q1q1 + _2q1 * my * q2 + _2q1 * mz * q3 - mx * q2q2 - mx * q3q3;
    float hy = _2q0mx * q3 + my * q0q0 - _2q0mz * q1 + _2q1mx * q2 - my * q1q1 + my * q2q2 + _2q2 * mz * q3 - my * q3q3;
    float _2bx = sqrtf(hx * hx + hy * hy);
    float _2bz = -_2q0mx * q2 + _2q0my * q1 + mz * q0q0 + _2q1mx * q3 - mz * q1q1 + _2q2 * my * q3 - mz * q2q2 + mz * q3q3;
    float _4bx = 2 * _2bx, _4bz = 2 * _2bz;
    float s0 = -_2q2 * (2 * q1q3 - _2q0q2 - ax) + _2q1 * (2 * q0q1 + _2q2q3 - ay) - _2bz * q2 * (_2bx * (0.5f - q2q2 - q3q3) + _2bz * (q1q3 - q0q2) - mx) + (-_2bx * q3 + _2bz * q1) * (_2bx * (q1q2 - q0q3) + _2bz * (q0q1 + q2q3) - my) + _2bx * q2 * (_2bx * (q0q2 + q1q3) + _2bz * (0.5f - q1q1 - q2q2) - mz);
    float s1 = _2q3 * (2 * q1q3 - _2q0q2 - ax) + _2q0 * (2 * q0q1 + _2q2q3 - ay) - 4 * q1 * (1 - 2 * q1q1 - 2 * q2q2 - az) + _2bz * q3 * (_2bx * (0.5f - q2q2 - q3q3) + _2bz * (q1q3 - q0q2) - mx) + (_2bx * q2 + _2bz * q0) * (_2bx * (q1q2 - q0q3) + _2bz * (q0q1 + q2q3) - my) + (_2bx * q3 - _4bz * q1) * (_2bx * (q0q2 + q1q3) + _2bz * (0.5f - q1q1 - q2q2) - mz);
    float s2 = -_2q0 * (2 * q1q3 - _2q0q2 - ax) + _2q3 * (2 * q0q1 + _2q2q3 - ay) - 4 * q2 * (1 - 2 * q1q1 - 2 * q2q2 - az) + (-_4bx * q2 - _2bz * q0) * (_2bx * (0.5f - q2q2 - q3q3) + _2bz * (q1q3 - q0q2) - mx) + (_2bx * q1 + _2bz * q3) * (_2bx * (q1q2 - q0q3) + _2bz * (q0q1 + q2q3) - my) + (_2bx * q0 - _4bz * q2) * (_2bx * (q0q2 + q1q3) + _2bz * (0.5f - q1q1 - q2q2) - mz);
    float s3 = _2q1 * (2 * q1q3 - _2q0q2 - ax) + _2q2 * (2 * q0q1 + _2q2q3 - ay) + (-_4bx * q3 + _2bz * q1) * (_2bx * (0.5f - q2q2 - q3q3) + _2bz * (q1q3 - q0q2) - mx) + (-_2bx * q0 + _2bz * q2) * (_2bx * (q1q2 - q0q3) + _2bz * (q0q1 + q2q3) - my) + _2bx * q1 * (_2bx * (q0q2 + q1q3) + _2bz * (0.5f - q1q1 - q2q2) - mz);
    float sn = s0 * s0 + s1 * s1 + s2 * s2 + s3 * s3;
    if (sn > 0) {
      sn = invSqrt(sn);
      qd0 -= b * s0 * sn; qd1 -= b * s1 * sn; qd2 -= b * s2 * sn; qd3 -= b * s3 * sn;
    }
  }
  q0 += qd0 * dt; q1 += qd1 * dt; q2 += qd2 * dt; q3 += qd3 * dt;
  float n = invSqrt(q0 * q0 + q1 * q1 + q2 * q2 + q3 * q3);
  q0 *= n; q1 *= n; q2 *= n; q3 *= n;
}

static bool magFusionActive() { return mmcOk && mc.valid && mc.useMag; }

// =====================================================================
// Vertical channel: barometer + accelerometer Kalman filter (the 10th DOF)
// =====================================================================
// State x = [altitude m, vertical speed m/s, accel bias m/s²]. The prediction runs at
// 200 Hz from the earth-frame vertical acceleration (accel rotated by the AHRS
// quaternion, gravity removed); every barometer sample corrects it. Result: altitude
// that is smooth like the accelerometer and doesn't drift like the barometer.
static const float KF_SIGMA_ACC  = 0.35f;    // m/s², accel noise + orientation error
static const float KF_SIGMA_BIAS = 0.002f;   // m/s² per √s, bias random walk
static const float KF_SIGMA_BARO = 0.25f;    // m, BMP581 altitude noise with IIR
static float kx[3], kP[3][3];
static bool kfOn;
static float baroAlt, accUp;                 // inputs: ISA altitude (m), vertical accel (m/s²)

static float pressToAlt(float pa) { return 44330.0f * (1.0f - powf(pa / 101325.0f, 0.190295f)); }

static void kfInit(float h) {
  kx[0] = h; kx[1] = 0; kx[2] = 0;
  memset(kP, 0, sizeof kP);
  kP[0][0] = 1.0f; kP[1][1] = 0.5f; kP[2][2] = 0.05f;
  kfOn = true;
}

static void kfPredict(float a, float dt) {
  float u = a - kx[2], dt2 = 0.5f * dt * dt;
  kx[0] += kx[1] * dt + u * dt2;
  kx[1] += u * dt;
  // P = F P Fᵀ + Q,  F = [[1, dt, −dt²/2], [0, 1, −dt], [0, 0, 1]]
  float F[3][3] = { { 1, dt, -dt2 }, { 0, 1, -dt }, { 0, 0, 1 } };
  float FP[3][3], N[3][3];
  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) {
    FP[i][j] = 0;
    for (int k = 0; k < 3; k++) FP[i][j] += F[i][k] * kP[k][j];
  }
  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) {
    N[i][j] = 0;
    for (int k = 0; k < 3; k++) N[i][j] += FP[i][k] * F[j][k];
  }
  float g[2] = { dt2, dt }, qa = KF_SIGMA_ACC * KF_SIGMA_ACC;
  for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) N[i][j] += g[i] * g[j] * qa;
  N[2][2] += KF_SIGMA_BIAS * KF_SIGMA_BIAS * dt;
  memcpy(kP, N, sizeof kP);
}

static void kfUpdate(float h) {
  float y = h - kx[0];
  float S = kP[0][0] + KF_SIGMA_BARO * KF_SIGMA_BARO;
  if (fabsf(y) > 20.0f) { kfInit(h); return; }       // wild jump (re-plugged, glitch): restart
  float K[3] = { kP[0][0] / S, kP[1][0] / S, kP[2][0] / S };
  for (int i = 0; i < 3; i++) kx[i] += K[i] * y;
  float P0[3] = { kP[0][0], kP[0][1], kP[0][2] };
  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) kP[i][j] -= K[i] * P0[j];
}

// Earth-frame vertical acceleration (m/s², up positive) from the body accel and q.
static float verticalAccel() {
  float zx = 2 * (q1 * q3 - q0 * q2), zy = 2 * (q2 * q3 + q0 * q1), zz = 1 - 2 * (q1 * q1 + q2 * q2);
  return (zx * acc[0] + zy * acc[1] + zz * acc[2] - 1.0f) * 9.80665f;
}

// =====================================================================
// Persistent storage (flash-emulated EEPROM, last flash sector)
// =====================================================================
struct Store {
  uint32_t magic;
  uint16_t version;
  uint8_t useMag, valid;
  int8_t map[3], pad;
  float off[3], scl[3], fieldUT;
  uint32_t crc;
};
static const uint32_t STORE_MAGIC = 0x4F524254;   // "ORBT"

static uint32_t fnv(const uint8_t *p, size_t n) {
  uint32_t h = 2166136261u;
  while (n--) { h ^= *p++; h *= 16777619u; }
  return h;
}

static void storeSave() {
#if HAVE_STORE
  Store s;
  memset(&s, 0, sizeof s);
  s.magic = STORE_MAGIC; s.version = 1;
  s.useMag = mc.useMag; s.valid = mc.valid;
  memcpy(s.map, mc.map, 3); memcpy(s.off, mc.off, sizeof s.off); memcpy(s.scl, mc.scl, sizeof s.scl);
  s.fieldUT = mc.fieldUT;
  s.crc = fnv((const uint8_t *)&s, offsetof(Store, crc));
  eeprom_buffer_fill();
  const uint8_t *p = (const uint8_t *)&s;
  for (size_t i = 0; i < sizeof s; i++) eeprom_buffered_write_byte(i, p[i]);
  eeprom_buffer_flush();          // erases + writes one flash sector (~1 s)
  Serial.println(F("#OK,saved"));
#else
  Serial.println(F("#ERR,no storage on this MCU"));
#endif
}

static void storeLoad() {
#if HAVE_STORE
  Store s;
  eeprom_buffer_fill();
  uint8_t *p = (uint8_t *)&s;
  for (size_t i = 0; i < sizeof s; i++) p[i] = eeprom_buffered_read_byte(i);
  if (s.magic != STORE_MAGIC || s.version != 1 ||
      s.crc != fnv((const uint8_t *)&s, offsetof(Store, crc))) return;
  mc.useMag = s.useMag; mc.valid = s.valid;
  memcpy(mc.map, s.map, 3); memcpy(mc.off, s.off, sizeof s.off); memcpy(mc.scl, s.scl, sizeof s.scl);
  mc.fieldUT = s.fieldUT;
#endif
}

// =====================================================================
// Gyro bias calibration (board must be still)
// =====================================================================
static const uint16_t GCAL_N = 400;   // 2 s at 200 Hz
static bool gCalRun, gCalDone;
static uint16_t gCalCount;
static float gSum[3], gSq[3], aSq, aSum;

static void gyroCalStart() {
  gCalRun = true; gCalCount = 0;
  memset(gSum, 0, sizeof gSum); memset(gSq, 0, sizeof gSq); aSum = aSq = 0;
  Serial.println(F("#GYROCAL,START"));
}

// gyr here is already bias-corrected, so the mean is the residual bias.
static void gyroCalFeed() {
  float an = sqrtf(acc[0] * acc[0] + acc[1] * acc[1] + acc[2] * acc[2]);
  for (int i = 0; i < 3; i++) { gSum[i] += gyr[i]; gSq[i] += gyr[i] * gyr[i]; }
  aSum += an; aSq += an * an;
  if (++gCalCount < GCAL_N) return;
  float n = GCAL_N, worst = 0;
  for (int i = 0; i < 3; i++) {
    float m = gSum[i] / n, sd = sqrtf(fmaxf(gSq[i] / n - m * m, 0));
    worst = fmaxf(worst, sd);
  }
  float am = aSum / n, asd = sqrtf(fmaxf(aSq / n - am * am, 0));
  if (worst > 0.6f || asd > 0.02f) {          // moving: try again
    Serial.print(F("#GYROCAL,MOVING,")); Serial.println(worst, 2);
    gyroCalStart();
    return;
  }
  for (int i = 0; i < 3; i++) gyroBias[i] += gSum[i] / n;
  gCalRun = false; gCalDone = true;
  convergeUntil = millis() + CONVERGE_MS;     // re-level quickly with the corrected gyro
  Serial.print(F("#GYROCAL,DONE,"));
  Serial.print(gyroBias[0], 3); Serial.print(','); Serial.print(gyroBias[1], 3); Serial.print(',');
  Serial.println(gyroBias[2], 3);
}

// =====================================================================
// Compass calibration: hard/soft iron + automatic axis mapping
// =====================================================================
// While the user turns the board through every orientation we store (mag, gravity) pairs.
// Offsets/scales come from the min/max envelope. The axis mapping is the proper rotation
// (one of 24) that makes the angle between gravity and the field constant — that angle
// is the local magnetic dip and doesn't depend on how the board is held.
static const uint16_t MCAL_N = 1500;
static float calM[MCAL_N][3], calA[MCAL_N][3];
static uint8_t calTag[MCAL_N];      // which guided stage (axis) each sample belongs to
static uint16_t mCalCount;
static bool mCalRun, mCalPause;
static uint8_t mCalStage;
static float mMin[3], mMax[3];
static uint32_t mCalReport;
static int8_t rots[24][3];

static void buildRotations() {
  static const int8_t perms[6][3] = { {1,2,3},{1,3,2},{2,1,3},{2,3,1},{3,1,2},{3,2,1} };
  static const int8_t permSign[6] = { +1, -1, -1, +1, +1, -1 };
  int k = 0;
  for (int p = 0; p < 6; p++)
    for (int s = 0; s < 8; s++) {
      int8_t sx = (s & 1) ? -1 : 1, sy = (s & 2) ? -1 : 1, sz = (s & 4) ? -1 : 1;
      if (permSign[p] * sx * sy * sz != 1) continue;   // det must be +1
      rots[k][0] = sx * perms[p][0]; rots[k][1] = sy * perms[p][1]; rots[k][2] = sz * perms[p][2];
      k++;
    }
  // identity first so ties favour it
  for (int i = 0; i < 24; i++)
    if (rots[i][0] == 1 && rots[i][1] == 2 && rots[i][2] == 3) {
      int8_t t[3]; memcpy(t, rots[0], 3); memcpy(rots[0], rots[i], 3); memcpy(rots[i], t, 3);
    }
}

static void printMap(const int8_t m[3]) {
  for (int i = 0; i < 3; i++) {
    Serial.print(m[i] > 0 ? '+' : '-');
    Serial.print((char)('X' + abs(m[i]) - 1));
  }
}

static bool parseMap(const char *s, int8_t m[3]) {
  for (int i = 0; i < 3; i++) {
    char sg = s[2 * i], ax = s[2 * i + 1];
    if ((sg != '+' && sg != '-') || ax < 'X' || ax > 'Z') return false;
    m[i] = (int8_t)((ax - 'X' + 1) * (sg == '-' ? -1 : 1));
  }
  return true;
}

static int magCoverage() {
  float c[3];
  for (int i = 0; i < 3; i++) c[i] = 0.5f * (mMin[i] + mMax[i]);
  uint32_t bins = 0;
  for (uint16_t k = 0; k < mCalCount; k++) {
    float d[3], n = 0;
    for (int i = 0; i < 3; i++) { d[i] = calM[k][i] - c[i]; n += d[i] * d[i]; }
    if (n < 1e-6f) continue;
    n = 1.0f / sqrtf(n);
    int idx = 0;
    for (int i = 0; i < 3; i++) {
      float u = d[i] * n;
      idx = idx * 3 + (u > 0.45f ? 2 : (u < -0.45f ? 0 : 1));
    }
    if (idx != 13) bins |= 1UL << (idx > 13 ? idx - 1 : idx);
  }
  int cnt = 0;
  while (bins) { cnt += bins & 1; bins >>= 1; }
  return (cnt * 100) / 26;
}

static void magCalStart() {
  if (!mmcOk) { Serial.println(F("#MAGCAL,FAIL,magnetometer not responding")); return; }
  mCalRun = true; mCalPause = false; mCalStage = 0; mCalCount = 0; mCalReport = millis();
  for (int i = 0; i < 3; i++) { mMin[i] = 1e9f; mMax[i] = -1e9f; }
  Serial.println(F("#MAGCAL,START"));
}

static void magCalFeed() {
  if (mCalPause || mCalCount >= MCAL_N) return;
  if (mCalCount > 0) {                       // skip near-duplicates (board held still)
    const float *l = calM[mCalCount - 1];
    float d = fabsf(l[0] - magPkg[0]) + fabsf(l[1] - magPkg[1]) + fabsf(l[2] - magPkg[2]);
    if (d < 1.5f) return;
  }
  float an = sqrtf(accLP[0] * accLP[0] + accLP[1] * accLP[1] + accLP[2] * accLP[2]);
  if (an < 0.8f || an > 1.2f) return;        // being swung around: gravity unreliable
  for (int i = 0; i < 3; i++) {
    calM[mCalCount][i] = magPkg[i];
    calA[mCalCount][i] = accLP[i] / an;
    calTag[mCalCount] = mCalStage;
    mMin[i] = fminf(mMin[i], magPkg[i]);
    mMax[i] = fmaxf(mMax[i], magPkg[i]);
  }
  mCalCount++;
}

// Drop every sample recorded in one stage (axis) and rebuild the envelope from the rest.
static void magCalResetStage(uint8_t st) {
  uint16_t w = 0;
  for (int i = 0; i < 3; i++) { mMin[i] = 1e9f; mMax[i] = -1e9f; }
  for (uint16_t k = 0; k < mCalCount; k++) {
    if (calTag[k] == st) continue;
    if (w != k) { memcpy(calM[w], calM[k], sizeof calM[0]); memcpy(calA[w], calA[k], sizeof calA[0]); calTag[w] = calTag[k]; }
    for (int i = 0; i < 3; i++) { mMin[i] = fminf(mMin[i], calM[w][i]); mMax[i] = fmaxf(mMax[i], calM[w][i]); }
    w++;
  }
  mCalCount = w;
}

static void magCalSolve() {
  mCalRun = false;
  if (mCalCount < 150) { Serial.println(F("#MAGCAL,FAIL,not enough samples - keep turning the board")); return; }
  float off[3], rad[3], avg = 0;
  for (int i = 0; i < 3; i++) {
    off[i] = 0.5f * (mMax[i] + mMin[i]);
    rad[i] = 0.5f * (mMax[i] - mMin[i]);
    avg += rad[i] / 3;
  }
  for (int i = 0; i < 3; i++)
    if (rad[i] < 0.4f * avg || rad[i] < 8.0f) {
      Serial.println(F("#MAGCAL,FAIL,not all axes covered - turn the board through every orientation"));
      return;
    }
  float scl[3] = { avg / rad[0], avg / rad[1], avg / rad[2] };

  // pick the axis mapping with the most constant gravity/field angle
  float best = 1e9f, second = 1e9f, bestMean = 0;
  int bestIdx = 0;
  for (int r = 0; r < 24; r++) {
    float sum = 0, sq = 0;
    for (uint16_t k = 0; k < mCalCount; k++) {
      float c[3], b[3];
      for (int i = 0; i < 3; i++) c[i] = (calM[k][i] - off[i]) * scl[i];
      remap(c, b, rots[r]);
      float n = sqrtf(b[0] * b[0] + b[1] * b[1] + b[2] * b[2]);
      if (n < 1e-3f) continue;
      float d = (calA[k][0] * b[0] + calA[k][1] * b[1] + calA[k][2] * b[2]) / n;
      sum += d; sq += d * d;
    }
    float m = sum / mCalCount, var = sq / mCalCount - m * m;
    if (var < best) { second = best; best = var; bestIdx = r; bestMean = m; }
    else if (var < second) second = var;
  }
  float confidence = second / fmaxf(best, 1e-6f);

  memcpy(mc.off, off, sizeof off);
  memcpy(mc.scl, scl, sizeof scl);
  memcpy(mc.map, rots[bestIdx], 3);
  mc.fieldUT = avg;
  mc.valid = true;
  applyMagCal();
  ahrsReset();

  // accel points up when still, the field points down in the northern hemisphere
  float dip = asinf(fmaxf(-1, fminf(1, -bestMean))) * 57.29578f;
  Serial.print(F("#MAGCAL,DONE,"));
  for (int i = 0; i < 3; i++) { Serial.print(off[i], 2); Serial.print(','); }
  for (int i = 0; i < 3; i++) { Serial.print(scl[i], 4); Serial.print(','); }
  printMap(mc.map); Serial.print(',');
  Serial.print(avg, 1); Serial.print(',');
  Serial.print(dip, 1); Serial.print(',');
  Serial.print(confidence, 1); Serial.print(',');
  Serial.print(sqrtf(fmaxf(best, 0)) * 57.29578f, 2);   // angle spread, ~degrees
  Serial.println();
  if (confidence < 3) Serial.println(F("#WARN,axis mapping uncertain - repeat with more varied orientations"));
  storeSave();
}

// =====================================================================
// Output
// =====================================================================
static char *putFixed(char *p, float v, uint8_t dec) {
  if (isnan(v) || isinf(v)) { *p++ = '0'; return p; }
  static const float pw[] = { 1, 10, 100, 1000, 10000, 100000 };
  if (v < 0) { *p++ = '-'; v = -v; }
  uint32_t scaled = (uint32_t)(v * pw[dec] + 0.5f);
  uint32_t ip = scaled / (uint32_t)pw[dec], fp = scaled % (uint32_t)pw[dec];
  char tmp[12]; int n = 0;
  do { tmp[n++] = '0' + ip % 10; ip /= 10; } while (ip);
  while (n) *p++ = tmp[--n];
  if (dec) {
    *p++ = '.';
    for (int i = dec - 1; i >= 0; i--) { p[i] = '0' + fp % 10; fp /= 10; }
    p += dec;
  }
  return p;
}

static uint16_t statusBits() {
  uint16_t s = 0;
  if (icmOk) s |= ST_ICM;
  if (mmcOk) s |= ST_MMC;
  if (bmpOk) s |= ST_BMP;
  if (magFusionActive()) s |= ST_MAG_FUSION;
  if (gCalDone) s |= ST_GYRO_CAL;
  if (mc.valid) s |= ST_MAG_CAL;
  if (gCalRun) s |= ST_CAL_GYRO_RUN;
  if (mCalRun) s |= ST_CAL_MAG_RUN;
  if (magRejected) s |= ST_MAG_REJECT;
  if ((int32_t)(millis() - convergeUntil) < 0) s |= ST_CONVERGING;
  if (kfOn) s |= ST_ALT_FUSION;
  return s;
}

static void sendFrame() {
  char buf[256], *p = buf;
  *p++ = 'D'; *p++ = ',';
  utoa(millis(), p, 10); p += strlen(p); *p++ = ',';
  float qs[4] = { q0, q1, q2, q3 };
  for (int i = 0; i < 4; i++) { p = putFixed(p, qs[i], 5); *p++ = ','; }
  for (int i = 0; i < 3; i++) { p = putFixed(p, acc[i], 4); *p++ = ','; }
  for (int i = 0; i < 3; i++) { p = putFixed(p, gyr[i], 2); *p++ = ','; }
  for (int i = 0; i < 3; i++) { p = putFixed(p, mag[i], 2); *p++ = ','; }
  p = putFixed(p, pressPa / 100.0f, 3); *p++ = ',';
  p = putFixed(p, baroC, 2); *p++ = ',';
  p = putFixed(p, imuTempC, 2); *p++ = ',';
  p = putFixed(p, kfOn ? kx[0] : baroAlt, 3); *p++ = ',';
  p = putFixed(p, kfOn ? kx[1] : 0.0f, 3); *p++ = ',';
  p = putFixed(p, statusBits(), 0);
  *p++ = '\n';
  size_t len = p - buf;
  // The STM32 USB CDC transmit queue is only 128 bytes (smaller than one frame), so we
  // can't test for room up front. Send whenever a host has the port open (DTR set).
  if (Serial) Serial.write((const uint8_t *)buf, len);
}

static void printInfo() {
  Serial.print(F("#ORBIT,fw=" FW_VERSION ",icm=")); Serial.print(icmOk);
  Serial.print(F(",mmc=")); Serial.print(mmcOk);
  Serial.print(F(",bmp=")); Serial.print(bmpOk);
  Serial.print(F(",rate=")); Serial.print(outHz);
  Serial.print(F(",mag=")); Serial.print(mc.useMag ? F("on") : F("off"));
  Serial.print(F(",magcal=")); Serial.print(mc.valid);
  Serial.print(F(",map=")); printMap(mc.map);
  Serial.print(F(",field=")); Serial.print(mc.fieldUT, 1);
  Serial.print(F(",beta=")); Serial.println(beta, 3);
}

static void printHelp() {
  Serial.println(F("#HELP commands:"));
  Serial.println(F("#  info            sensors, calibration, settings"));
  Serial.println(F("#  gcal            gyro bias calibration (keep still ~2 s)"));
  Serial.println(F("#  mcal | mstop    start / finish compass calibration (turn the board every way)"));
  Serial.println(F("#  mpause | mresume | mstage N | mreset N   pause, switch axis stage, clear one stage"));
  Serial.println(F("#  mcancel         abandon compass calibration"));
  Serial.println(F("#  mag 0|1         compass in the fusion off / on"));
  Serial.println(F("#  magcal ox oy oz sx sy sz MAP   set compass calibration, e.g. ... +X+Y+Z"));
  Serial.println(F("#  clearcal        forget the saved compass calibration"));
  Serial.println(F("#  reset           restart the orientation filter"));
  Serial.println(F("#  beta <0.005..2> filter gain (default 0.04)"));
  Serial.println(F("#  rate <1..200>   output rate, Hz"));
  Serial.println(F("#  stream 0|1      data frames off / on"));
  Serial.println(F("#  init            re-detect sensors"));
}

static void initSensors() {
  Wire.end();
  busRecover();
  wireStart();
  icmOk = icmInit();
  mmcOk = mmcInit();
  bmpOk = bmpInit();
  icmErrs = bmpErrs = 0;
}

// =====================================================================
// Commands
// =====================================================================
static char line[96];
static uint8_t lineLen;

static void handleCommand(char *s) {
  while (*s == ' ') s++;
  char *arg = strchr(s, ' ');
  if (arg) { *arg++ = 0; while (*arg == ' ') arg++; }

  if (!strcmp(s, "help") || !strcmp(s, "?")) printHelp();
  else if (!strcmp(s, "info") || !strcmp(s, "i")) printInfo();
  else if (!strcmp(s, "gcal")) gyroCalStart();
  else if (!strcmp(s, "mcal")) magCalStart();
  else if (!strcmp(s, "mstop")) { if (mCalRun) magCalSolve(); else Serial.println(F("#ERR,mcal not running")); }
  else if (!strcmp(s, "mpause")) { if (mCalRun) { mCalPause = true; Serial.println(F("#OK,mcal paused")); } }
  else if (!strcmp(s, "mresume")) { if (mCalRun) { mCalPause = false; Serial.println(F("#OK,mcal recording")); } }
  else if (!strcmp(s, "mstage") && arg) { if (mCalRun) { mCalStage = (uint8_t)atoi(arg); Serial.print(F("#OK,mcal stage=")); Serial.println(mCalStage); } }
  else if (!strcmp(s, "mreset") && arg) { if (mCalRun) { magCalResetStage((uint8_t)atoi(arg)); Serial.print(F("#OK,mcal stage cleared, samples=")); Serial.println(mCalCount); } }
  else if (!strcmp(s, "mcancel")) { mCalRun = false; Serial.println(F("#MAGCAL,CANCELLED")); }
  else if (!strcmp(s, "mag") && arg) {
    mc.useMag = atoi(arg) != 0;
    ahrsReset();
    Serial.print(F("#OK,mag=")); Serial.println(mc.useMag ? F("on") : F("off"));
    if (mc.useMag && !mc.valid) Serial.println(F("#WARN,compass not calibrated yet - run mcal"));
    storeSave();
  }
  else if (!strcmp(s, "magcal") && arg) {
    float v[6]; char *e = arg;
    for (int i = 0; i < 6; i++) v[i] = strtof(e, &e);
    while (*e == ' ') e++;
    int8_t m[3];
    if (!parseMap(e, m)) { Serial.println(F("#ERR,usage: magcal ox oy oz sx sy sz +X+Y+Z")); return; }
    for (int i = 0; i < 3; i++) { mc.off[i] = v[i]; mc.scl[i] = v[3 + i]; }
    memcpy(mc.map, m, 3);
    mc.fieldUT = 0; mc.valid = true;
    applyMagCal();
    ahrsReset();
    storeSave();
  }
  else if (!strcmp(s, "clearcal")) {
    mc = MagCal();
    applyMagCal();
    ahrsReset();
    storeSave();
  }
  else if (!strcmp(s, "reset")) { ahrsReset(); Serial.println(F("#OK,reset")); }
  else if (!strcmp(s, "beta") && arg) {
    float b = atof(arg);
    if (b >= 0.005f && b <= 2.0f) { beta = b; Serial.print(F("#OK,beta=")); Serial.println(beta, 3); }
    else Serial.println(F("#ERR,beta out of range"));
  }
  else if (!strcmp(s, "rate") && arg) {
    int r = atoi(arg);
    if (r >= 1 && r <= 200) { outHz = r; Serial.print(F("#OK,rate=")); Serial.println(outHz); }
    else Serial.println(F("#ERR,rate out of range"));
  }
  else if (!strcmp(s, "stream") && arg) { streamOn = atoi(arg) != 0; Serial.println(F("#OK")); }
  else if (!strcmp(s, "init")) { initSensors(); ahrsReset(); gyroCalStart(); printInfo(); }
  else { Serial.print(F("#ERR,unknown command: ")); Serial.println(s); }
}

static void pollSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (lineLen) { line[lineLen] = 0; handleCommand(line); lineLen = 0; }
    } else if (lineLen < sizeof line - 1) line[lineLen++] = c;
  }
}

// =====================================================================
void setup() {
  Serial.begin(115200);
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 1500) {}
  buildRotations();
  storeLoad();
  initSensors();
  applyMagCal();
  ahrsReset();
  printInfo();
  if (!icmOk) Serial.println(F("#WARN,ICM-45686 not found"));
  if (!mmcOk) Serial.println(F("#WARN,MMC5983MA not found"));
  if (!bmpOk) Serial.println(F("#WARN,BMP581 not found"));
  gyroCalStart();
  uint32_t now = micros();
  tImu = tOut = tBaro = now;
  mDue = now;
  tProbe = millis();
}

void loop() {
  pollSerial();
  uint32_t now = micros();

  // ---- IMU + fusion, 200 Hz ----
  if (icmOk && now - tImu >= IMU_PERIOD_US) {
    float dt = (now - tImu) * 1e-6f;
    if (dt > 0.05f) dt = IMU_PERIOD_US * 1e-6f;   // after a stall, don't integrate the gap
    tImu = now;
    if (icmRead()) {
      icmErrs = 0;
      for (int i = 0; i < 3; i++) {
        gyr[i] -= gyroBias[i];
        accLP[i] += 0.05f * (acc[i] - accLP[i]);
      }
      if (gCalRun) gyroCalFeed();

      const float D2R = 0.01745329f;
      float b = (int32_t)(millis() - convergeUntil) < 0 ? BETA_CONVERGE : beta;
      bool useMag = magFusionActive();
      if (useMag && mc.fieldUT > 0) {
        float n = sqrtf(mag[0] * mag[0] + mag[1] * mag[1] + mag[2] * mag[2]);
        magRejected = fabsf(n - mc.fieldUT) > 0.25f * mc.fieldUT;   // magnet / steel nearby
        useMag = !magRejected;
      } else magRejected = false;
      if (useMag)
        ahrsMarg(gyr[0] * D2R, gyr[1] * D2R, gyr[2] * D2R, acc[0], acc[1], acc[2], mag[0], mag[1], mag[2], b, dt);
      else
        ahrsImu(gyr[0] * D2R, gyr[1] * D2R, gyr[2] * D2R, acc[0], acc[1], acc[2], b, dt);

      accUp = verticalAccel();
      if (kfOn) kfPredict(accUp, dt);
    } else if (++icmErrs > 50) {
      icmOk = false;
      Serial.println(F("#WARN,icm lost, retrying"));
    }
  }

  // ---- magnetometer ----
  if (mmcOk) {
    mmcStep(now);
    if (magFresh) { magFresh = false; if (mCalRun) magCalFeed(); }
  }
  if (mCalRun && millis() - mCalReport >= 400) {
    mCalReport = millis();
    Serial.print(F("#MAGCAL,PROGRESS,")); Serial.print(mCalCount);
    Serial.print(','); Serial.println(magCoverage());
    if (mCalCount >= MCAL_N) magCalSolve();
  }

  // ---- barometer, 25 Hz ----
  if (bmpOk && now - tBaro >= BARO_PERIOD_US) {
    tBaro = now;
    if (bmpRead()) {
      bmpErrs = 0;
      if (baroFresh) {
        baroFresh = false;
        baroAlt = pressToAlt(pressPa);
        bool converging = (int32_t)(millis() - convergeUntil) < 0;
        if (!icmOk || converging || gCalRun) kfOn = false;        // orientation not trustworthy yet
        else if (!kfOn) kfInit(baroAlt);
        else kfUpdate(baroAlt);
      }
    }
    else if (++bmpErrs > 20) { bmpOk = false; kfOn = false; Serial.println(F("#WARN,bmp lost, retrying")); }
  }

  // ---- re-probe lost sensors every 2 s ----
  if (millis() - tProbe > 2000) {
    tProbe = millis();
    if (!icmOk && (icmOk = icmInit())) { Serial.println(F("#INFO,icm back")); ahrsReset(); }
    if (!mmcOk && (mmcOk = mmcInit())) Serial.println(F("#INFO,mmc back"));
    if (!bmpOk && (bmpOk = bmpInit())) Serial.println(F("#INFO,bmp back"));
  }

  // ---- output ----
  if (streamOn && now - tOut >= 1000000UL / outHz) {
    tOut += 1000000UL / outHz;
    if (now - tOut > 100000UL) tOut = now;   // fell behind: resync
    sendFrame();
  }
}
