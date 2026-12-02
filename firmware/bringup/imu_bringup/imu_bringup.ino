/*
 * 10DOF IMU breakout — bring-up test
 *
 * Target: STM32F407VET6 "STM32F4VE" board, Arduino STM32duino core
 *         (also builds on AVR / ESP32 for a quick cross-check).
 *
 * Wiring (breakout J1 → STM32F4VE):
 *   VCC → 3V3 (or 5V)     GND → GND
 *   SCL → PB6             SDA → PB7
 *   INT → PA1             (optional; set USE_INT_TEST to 0 to skip)
 *
 * No libraries needed — every sensor is driven by raw register access,
 * so a failure points at the hardware, not at a driver.
 *
 * Open the serial monitor at 115200 baud. setup() runs the pass/fail
 * checks once; loop() then streams live data (Serial Plotter friendly).
 * Serial commands: 'r' re-run checks, 'd' bus reliability test,
 *                  '1' / '2' / '4' set I2C clock to 20 / 100 / 400 kHz and re-run,
 *                  'm' / 'i' / 'b' scope loop: read MMC / ICM / BMP ID every 1 ms
 *                  (scope trigger on SCOPE_TRIG_PIN), any key stops it.
 */

#include <Wire.h>

// ---------------- user configuration ----------------
#if defined(ARDUINO_ARCH_STM32)
  #define I2C_SDA_PIN PB7
  #define I2C_SCL_PIN PB6
  #define INT_PIN     PA1
  #define USE_INT_TEST 1
  #define SCOPE_TRIG_PIN PA2     // goes high for each scope-loop transaction
  #define USE_SCOPE_TRIG 1
#else
  #define I2C_SDA_PIN SDA
  #define I2C_SCL_PIN SCL
  #define INT_PIN     -1
  #define USE_INT_TEST 0       // set to 1 and pick INT_PIN to test the INT line
  #define SCOPE_TRIG_PIN -1
  #define USE_SCOPE_TRIG 0
#endif
#define I2C_HZ        100000UL   // default; change at runtime with 1/2/4 over serial

// Declared up top so Arduino's auto-generated prototypes can see it.
struct ImuSample { float ax, ay, az, gx, gy, gz, t; bool valid; };

// ---------------- addresses (this board's straps) ----------------
static const uint8_t ADDR_MMC = 0x30;  // MMC5983MA (fixed)
static const uint8_t ADDR_BMP = 0x46;  // BMP581, SDO tied to GND
static const uint8_t ADDR_ICM = 0x68;  // ICM-45686, AP_AD0 tied to GND

// Last I2C error: 0 ok, 1 too long, 2 address NACK, 3 data NACK, 4 other, 5 timeout, 6 short read
static uint8_t lastErr = 0;
static uint32_t i2cHz = I2C_HZ;

// ---------------- result bookkeeping ----------------
static int nFail = 0, nWarn = 0;
static bool icmOk = false, mmcOk = false, bmpOk = false;

static void pass(const __FlashStringHelper *m) { Serial.print(F("  [PASS] ")); Serial.println(m); }
static void fail(const __FlashStringHelper *m) { Serial.print(F("  [FAIL] ")); Serial.println(m); nFail++; }
static void warn(const __FlashStringHelper *m) { Serial.print(F("  [WARN] ")); Serial.println(m); nWarn++; }
static void info(const __FlashStringHelper *k, float v, int d = 3, const __FlashStringHelper *unit = nullptr) {
  Serial.print(F("         ")); Serial.print(k); Serial.print(F(" = "));
  Serial.print(v, d); Serial.print(' ');
  if (unit) Serial.println(unit); else Serial.println();
}
static void hex8(const __FlashStringHelper *k, int v) {
  if (v < 0) {
    Serial.print(F("         ")); Serial.print(k);
    Serial.print(F(" = READ FAILED (err ")); Serial.print(lastErr); Serial.println(')');
    return;
  }
  Serial.print(F("         ")); Serial.print(k); Serial.print(F(" = 0x"));
  if (v < 0x10) Serial.print('0');
  Serial.println(v, HEX);
}

// ---------------- I2C helpers ----------------
static bool wr(uint8_t a, uint8_t reg, uint8_t v) {
  Wire.beginTransmission(a);
  Wire.write(reg);
  Wire.write(v);
  return Wire.endTransmission() == 0;
}


static bool rd(uint8_t a, uint8_t reg, uint8_t *buf, uint8_t n) {
  Wire.beginTransmission(a);
  Wire.write(reg);
  uint8_t e = Wire.endTransmission(false);
  if (e != 0) { lastErr = e; return false; }
  if (Wire.requestFrom(a, n) != n) { lastErr = 6; return false; }
  lastErr = 0;
  for (uint8_t i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}

static int rd8(uint8_t a, uint8_t reg) {
  uint8_t v;
  return rd(a, reg, &v, 1) ? v : -1;
}

static bool present(uint8_t a) {
  Wire.beginTransmission(a);
  return Wire.endTransmission() == 0;
}

// =====================================================================
// ICM-45686  (DS-000577 rev 1.0)
// =====================================================================
#define ICM_ACCEL_DATA_X1   0x00   // 14 bytes: AX AY AZ GX GY GZ T, big-endian
#define ICM_PWR_MGMT0       0x10
#define ICM_INT1_CONFIG0    0x16
#define ICM_INT1_CONFIG2    0x18
#define ICM_INT1_STATUS0    0x19
#define ICM_ACCEL_CONFIG0   0x1B
#define ICM_GYRO_CONFIG0    0x1C
#define ICM_WHO_AM_I        0x72
#define ICM_WHO_AM_I_VAL    0xE9

static const float ICM_ACC_LSB_PER_G   = 8192.0f;  // ±4 g
static const float ICM_GYR_LSB_PER_DPS = 65.5f;    // ±500 dps


static bool icmInit() {
  // INT1: disable sources, then push-pull / latched / active-high
  // (reset default is open-drain, which would never drive J1 INT high).
  if (!wr(ADDR_ICM, ICM_INT1_CONFIG0, 0x00)) return false;
  wr(ADDR_ICM, ICM_INT1_CONFIG2, 0x03);
  wr(ADDR_ICM, ICM_ACCEL_CONFIG0, (0x3 << 4) | 0x9);  // ±4 g, 100 Hz
  wr(ADDR_ICM, ICM_GYRO_CONFIG0,  (0x3 << 4) | 0x9);  // ±500 dps, 100 Hz
  wr(ADDR_ICM, ICM_PWR_MGMT0, 0x0F);                  // gyro LN + accel LN
  delay(100);                                         // gyro start-up 35 ms typ
  wr(ADDR_ICM, ICM_INT1_CONFIG0, 0x04);               // UI data-ready → INT1
  return true;
}

static ImuSample icmRead() {
  ImuSample s = {};
  uint8_t b[14];
  if (!rd(ADDR_ICM, ICM_ACCEL_DATA_X1, b, 14)) return s;
  int16_t r[7];
  // ICM-45686 data registers are little-endian (low byte first) by default
  for (int i = 0; i < 7; i++) r[i] = (int16_t)((b[2 * i + 1] << 8) | b[2 * i]);
  for (int i = 0; i < 6; i++) if (r[i] == (int16_t)0x8000) return s;  // "no data" marker
  s.ax = r[0] / ICM_ACC_LSB_PER_G;
  s.ay = r[1] / ICM_ACC_LSB_PER_G;
  s.az = r[2] / ICM_ACC_LSB_PER_G;
  s.gx = r[3] / ICM_GYR_LSB_PER_DPS;
  s.gy = r[4] / ICM_GYR_LSB_PER_DPS;
  s.gz = r[5] / ICM_GYR_LSB_PER_DPS;
  s.t  = r[6] / 128.0f + 25.0f;
  s.valid = true;
  return s;
}

static void testIcm() {
  Serial.println(F("\n[ICM-45686 accel/gyro @0x68]"));
  int id = rd8(ADDR_ICM, ICM_WHO_AM_I);
  if (id < 0) { fail(F("no ACK at 0x68 (check U2 pads, AP_CS=3V3, AP_AD0=GND)")); return; }
  hex8(F("WHO_AM_I"), id);
  if (id != ICM_WHO_AM_I_VAL) { fail(F("WHO_AM_I != 0xE9")); return; }
  pass(F("WHO_AM_I = 0xE9"));

  if (!icmInit()) { fail(F("config write failed")); return; }

  // Average 50 samples (board must be lying still, flat, component side up)
  float ax = 0, ay = 0, az = 0, gx = 0, gy = 0, gz = 0, t = 0;
  int n = 0;
  for (int i = 0; i < 50; i++) {
    ImuSample s = icmRead();
    if (s.valid) { ax += s.ax; ay += s.ay; az += s.az; gx += s.gx; gy += s.gy; gz += s.gz; t += s.t; n++; }
    delay(10);
  }
  if (n < 40) { fail(F("data registers not updating (0x8000 / read errors)")); return; }
  ax /= n; ay /= n; az /= n; gx /= n; gy /= n; gz /= n; t /= n;
  float amag = sqrtf(ax * ax + ay * ay + az * az);
  info(F("accel X"), ax, 3, F("g")); info(F("accel Y"), ay, 3, F("g")); info(F("accel Z"), az, 3, F("g"));
  info(F("|accel|"), amag, 3, F("g"));
  info(F("gyro X"), gx, 2, F("dps")); info(F("gyro Y"), gy, 2, F("dps")); info(F("gyro Z"), gz, 2, F("dps"));
  info(F("temp"), t, 1, F("C"));

  if (amag > 0.90f && amag < 1.10f) pass(F("|accel| ~ 1 g"));
  else fail(F("|accel| not ~1 g (axis dead or stuck?)"));
  if (fabsf(az) > 0.85f) pass(F("gravity on Z (board flat)"));
  else warn(F("gravity not mostly on Z - is the board lying flat?"));
  if (fabsf(gx) < 5 && fabsf(gy) < 5 && fabsf(gz) < 5) pass(F("gyro bias < 5 dps at rest"));
  else warn(F("gyro bias > 5 dps (board moving, or stressed by solder joint/board flex)"));
  if (t > 5 && t < 60) pass(F("die temperature plausible"));
  else warn(F("die temperature implausible"));
  icmOk = true;

#if USE_INT_TEST
  // INT1 test: latched data-ready should drive J1 INT high, reading
  // INT1_STATUS0 clears it low.
  pinMode(INT_PIN, INPUT);   // INT1 is push-pull, no pull needed
  bool sawHigh = false, sawLow = false;
  uint32_t t0 = millis();
  while (millis() - t0 < 100) { if (digitalRead(INT_PIN)) { sawHigh = true; break; } }
  if (sawHigh) {
    rd8(ADDR_ICM, ICM_INT1_STATUS0);       // clear latch
    sawLow = (digitalRead(INT_PIN) == LOW);
  }
  if (sawHigh && sawLow) pass(F("INT toggles (data-ready on J1 INT)"));
  else if (!sawHigh) fail(F("INT never went high (U2 pin 4 / J1 INT / wiring)"));
  else warn(F("INT stayed high after clearing status"));
#else
  Serial.println(F("  [SKIP] INT pin test (USE_INT_TEST = 0)"));
#endif
}

// =====================================================================
// MMC5983MA  (Rev A)
// =====================================================================
#define MMC_XOUT0   0x00   // 7 bytes: X0 X1 Y0 Y1 Z0 Z1 XYZ2
#define MMC_TOUT    0x07
#define MMC_STATUS  0x08
#define MMC_CTRL0   0x09
#define MMC_CTRL1   0x0A
#define MMC_PROD_ID 0x2F
#define MMC_PROD_ID_VAL 0x30

static const float MMC_NULL = 131072.0f;     // 18-bit null-field output
static const float MMC_LSB_PER_G = 16384.0f; // 18-bit sensitivity

static bool mmcWait(uint8_t bit, uint16_t ms) {
  uint32_t t0 = millis();
  while (millis() - t0 < ms) {
    int s = rd8(ADDR_MMC, MMC_STATUS);
    if (s >= 0 && (s & bit)) return true;
    delay(1);
  }
  return false;
}

static bool mmcRaw(uint32_t out[3]) {
  if (!wr(ADDR_MMC, MMC_CTRL0, 0x01)) return false;  // TM_M
  if (!mmcWait(0x01, 50)) return false;
  uint8_t b[7];
  if (!rd(ADDR_MMC, MMC_XOUT0, b, 7)) return false;
  out[0] = ((uint32_t)b[0] << 10) | ((uint32_t)b[1] << 2) | ((b[6] >> 6) & 3);
  out[1] = ((uint32_t)b[2] << 10) | ((uint32_t)b[3] << 2) | ((b[6] >> 4) & 3);
  out[2] = ((uint32_t)b[4] << 10) | ((uint32_t)b[5] << 2) | ((b[6] >> 2) & 3);
  return true;
}

// SET → measure, RESET → measure. Field = (set - reset)/2, offset = (set + reset)/2.
// SET/RESET pulses are powered from the CAP pin (C6, 22 µF) — if C6 is open,
// the two readings come out equal and the field reads ~0.
static bool mmcField(float g[3], float off[3]) {
  uint32_t s[3], r[3];
  wr(ADDR_MMC, MMC_CTRL0, 0x08); delay(1);   // SET
  if (!mmcRaw(s)) return false;
  wr(ADDR_MMC, MMC_CTRL0, 0x10); delay(1);   // RESET
  if (!mmcRaw(r)) return false;
  for (int i = 0; i < 3; i++) {
    g[i]   = ((float)s[i] - (float)r[i]) / 2.0f / MMC_LSB_PER_G;
    off[i] = ((float)s[i] + (float)r[i]) / 2.0f - MMC_NULL;
  }
  return true;
}

static void testMmc() {
  Serial.println(F("\n[MMC5983MA magnetometer @0x30]"));
  int id = rd8(ADDR_MMC, MMC_PROD_ID);
  if (id < 0) { fail(F("no ACK at 0x30 (check U4 pads, SPI_CS=3V3)")); return; }
  hex8(F("Product ID"), id);
  if (id != MMC_PROD_ID_VAL) { fail(F("Product ID != 0x30")); return; }
  pass(F("Product ID = 0x30"));

  wr(ADDR_MMC, MMC_CTRL1, 0x80);   // SW reset
  delay(15);
  int st = rd8(ADDR_MMC, MMC_STATUS);
  if (st < 0) fail(F("no ACK reading STATUS after reset"));
  else {
    hex8(F("STATUS after reset"), st);
    if (st & 0x10) pass(F("OTP read done after reset"));
    else warn(F("OTP_Rd_Done bit not set (informational - measurements below are the real test)"));
  }
  wr(ADDR_MMC, MMC_CTRL1, 0x00);   // 100 Hz BW, all axes on

  wr(ADDR_MMC, MMC_CTRL0, 0x02);   // TM_T
  if (mmcWait(0x02, 50)) {
    float t = rd8(ADDR_MMC, MMC_TOUT) * 0.8f - 75.0f;
    info(F("temp"), t, 1, F("C"));
    if (t > 5 && t < 60) pass(F("temperature plausible")); else warn(F("temperature implausible"));
  } else fail(F("temperature measurement timed out"));

  float g[3], off[3];
  if (!mmcField(g, off)) { fail(F("field measurement timed out")); return; }
  float mag = sqrtf(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
  info(F("field X"), g[0], 3, F("G")); info(F("field Y"), g[1], 3, F("G")); info(F("field Z"), g[2], 3, F("G"));
  info(F("|field|"), mag, 3, F("G"));
  info(F("offset X"), off[0], 0, F("counts")); info(F("offset Y"), off[1], 0, F("counts")); info(F("offset Z"), off[2], 0, F("counts"));

  if (mag < 0.05f) fail(F("|field| ~0: SET/RESET not working - check C6 (22uF) and U4 CAP pin 10"));
  else if (mag < 0.15f || mag > 1.0f) warn(F("|field| outside 0.15-1.0 G (Earth ~0.25-0.65 G; keep away from magnets/steel)"));
  else pass(F("|field| in Earth-field range"));
  mmcOk = true;
}

// =====================================================================
// BMP581  (BST-BMP581-DS004-13)
// =====================================================================
#define BMP_CHIP_ID    0x01
#define BMP_TEMP_XLSB  0x1D   // 6 bytes: T(xlsb,lsb,msb) P(xlsb,lsb,msb)
#define BMP_INT_STATUS 0x27
#define BMP_STATUS     0x28
#define BMP_OSR_CONFIG 0x36
#define BMP_ODR_CONFIG 0x37
#define BMP_CMD        0x7E
#define BMP_CHIP_ID_VAL 0x50

static bool bmpRead(float *pa, float *tc) {
  wr(ADDR_BMP, BMP_ODR_CONFIG, 0xF2);  // deep_dis=1, odr default, FORCED mode
  delay(20);
  uint8_t b[6];
  if (!rd(ADDR_BMP, BMP_TEMP_XLSB, b, 6)) return false;
  int32_t t = ((int32_t)b[2] << 16) | ((int32_t)b[1] << 8) | b[0];
  if (t & 0x800000) t |= 0xFF000000;   // sign-extend 24-bit
  uint32_t p = ((uint32_t)b[5] << 16) | ((uint32_t)b[4] << 8) | b[3];
  *tc = t / 65536.0f;
  *pa = p / 64.0f;
  return p != 0 && p != 0x7F7F7F;
}

static void testBmp() {
  Serial.println(F("\n[BMP581 barometer @0x46]"));
  int id = rd8(ADDR_BMP, BMP_CHIP_ID);
  if (id < 0) { fail(F("no ACK at 0x46 (check U1 pads, CSB=3V3, SDO=GND)")); return; }
  hex8(F("CHIP_ID"), id);
  if (id != BMP_CHIP_ID_VAL) { fail(F("CHIP_ID != 0x50")); return; }
  pass(F("CHIP_ID = 0x50"));

  wr(ADDR_BMP, BMP_CMD, 0xB6);        // soft reset
  delay(5);
  int st = rd8(ADDR_BMP, BMP_STATUS);
  int is = rd8(ADDR_BMP, BMP_INT_STATUS);
  hex8(F("STATUS"), st); hex8(F("INT_STATUS"), is);
  if (st >= 0 && (st & 0x02) && !(st & 0x04)) pass(F("NVM ready, no NVM error"));
  else fail(F("NVM not ready / NVM error"));
  if (is == 0x10) pass(F("POR flag set after reset"));
  else warn(F("INT_STATUS != 0x10 after reset"));

  wr(ADDR_BMP, BMP_OSR_CONFIG, 0x40 | (0x3 << 3) | 0x0);  // press_en, OSR_P x8, OSR_T x1
  float pa, tc;
  if (!bmpRead(&pa, &tc)) { fail(F("no conversion result (data still at reset value)")); return; }
  info(F("pressure"), pa / 100.0f, 2, F("hPa"));
  info(F("temp"), tc, 2, F("C"));
  if (pa > 30000 && pa < 110000) pass(F("pressure plausible (300-1100 hPa)"));
  else fail(F("pressure out of range"));
  if (tc > 5 && tc < 60) pass(F("temperature plausible"));
  else warn(F("temperature implausible"));
  bmpOk = true;
}


// Free a bus held low by a sensor that was cut off mid-byte (flaky wire, MCU reset
// mid-transfer): clock SCL up to 9 times until SDA is released, then send a STOP.
// Open-drain emulation that works on every core: drive low, or release to input.
static void odLow(int pin)  { digitalWrite(pin, LOW); pinMode(pin, OUTPUT); digitalWrite(pin, LOW); }
static void odHigh(int pin) { pinMode(pin, INPUT); }

static bool busRecover() {
  odHigh(I2C_SDA_PIN);
  odHigh(I2C_SCL_PIN);
  delayMicroseconds(10);
  int pulses = 0;
  while (!digitalRead(I2C_SDA_PIN) && pulses < 9) {
    odLow(I2C_SCL_PIN);  delayMicroseconds(10);
    odHigh(I2C_SCL_PIN); delayMicroseconds(10);
    pulses++;
  }
  // STOP: SDA low -> high while SCL high
  odLow(I2C_SCL_PIN);  delayMicroseconds(10);
  odLow(I2C_SDA_PIN);  delayMicroseconds(10);
  odHigh(I2C_SCL_PIN); delayMicroseconds(10);
  odHigh(I2C_SDA_PIN); delayMicroseconds(10);
  if (pulses > 0) {
    Serial.print(F("  [INFO] bus recovery: SDA released after "));
    Serial.print(pulses); Serial.println(F(" SCL pulses"));
  }
  return digitalRead(I2C_SDA_PIN) && digitalRead(I2C_SCL_PIN);
}

static void wireStart() {
#if defined(ARDUINO_ARCH_STM32)
  Wire.setSDA(I2C_SDA_PIN);
  Wire.setSCL(I2C_SCL_PIN);
  Wire.begin();
#elif defined(ARDUINO_ARCH_ESP32)
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
#else
  Wire.begin();
#endif
  Wire.setClock(i2cHz);
  delay(10);
}

// =====================================================================
// Bus-level checks
// =====================================================================
static void testBusIdle() {
  Serial.println(F("\n[I2C bus idle levels]"));
  busRecover();
  delay(5);
  bool sda = digitalRead(I2C_SDA_PIN), scl = digitalRead(I2C_SCL_PIN);
  if (sda) pass(F("SDA idles high")); else fail(F("SDA stuck LOW (short to GND / bridge / JP1 open / no VCC)"));
  if (scl) pass(F("SCL idles high")); else fail(F("SCL stuck LOW (short to GND / bridge / JP1 open / no VCC)"));
}

static void testScan() {
  Serial.println(F("\n[I2C scan]"));
  int found = 0;
  // 0x08-0x77 only: 0x00-0x07 and 0x78-0x7F are reserved, and 0x7E is the I3C
  // broadcast address - probing it can knock the ICM-45686 and BMP581 (both I3C-capable)
  // off the I2C bus until they are power-cycled.
  for (uint8_t a = 0x08; a <= 0x77; a++) {
    if (!present(a)) continue;
    found++;
    Serial.print(F("         found 0x"));
    if (a < 0x10) Serial.print('0');
    Serial.print(a, HEX);
    if (a == ADDR_MMC) Serial.print(F("  MMC5983MA"));
    else if (a == ADDR_BMP) Serial.print(F("  BMP581"));
    else if (a == ADDR_ICM) Serial.print(F("  ICM-45686"));
    else if (a == 0x47) Serial.print(F("  BMP581 at ALT address -> SDO pin open!"));
    else if (a == 0x69) Serial.print(F("  ICM-45686 at ALT address -> AP_AD0 pin open!"));
    else Serial.print(F("  (unexpected)"));
    Serial.println();
  }
  if (found == 0) fail(F("no devices respond (SDA/SCL swapped? no 3V3? Q1/Q2?)"));
  else if (present(ADDR_MMC) && present(ADDR_BMP) && present(ADDR_ICM)) pass(F("all 3 sensors ACK"));
  else fail(F("one or more sensors missing"));
}

// =====================================================================

// =====================================================================
// Bus reliability diagnostic ('d' over serial)
// =====================================================================
struct DiagDev { uint8_t addr, reg, expect; const char *name; };
static const DiagDev diagDevs[] = {
  { ADDR_ICM, 0x72, 0xE9, "ICM-45686 " },
  { ADDR_MMC, 0x2F, 0x30, "MMC5983MA " },
  { ADDR_BMP, 0x01, 0x50, "BMP581    " },
};

static void runDiag() {
  static const uint32_t clocks[] = { 20000UL, 100000UL, 400000UL };
  Wire.end();
  busRecover();
  wireStart();
  Serial.println(F("\n[I2C reliability: 100 tries per device per clock]"));
  Serial.println(F("  err codes: 2=addr NACK 3=data NACK 4=other 5=timeout 6=short read"));
  for (uint8_t c = 0; c < 3; c++) {
    Wire.setClock(clocks[c]);
    Serial.print(F("\n  @ ")); Serial.print(clocks[c] / 1000); Serial.println(F(" kHz"));
    for (uint8_t d = 0; d < 3; d++) {
      const DiagDev &dv = diagDevs[d];
      int ack = 0, ok = 0, good = 0;
      int err[7] = {0};
      int lastBad = -1;
      for (int i = 0; i < 100; i++) {
        if (present(dv.addr)) ack++;
        uint8_t v;
        if (rd(dv.addr, dv.reg, &v, 1)) {
          ok++;
          if (v == dv.expect) good++; else lastBad = v;
        } else if (lastErr < 7) err[lastErr]++;
        delayMicroseconds(500);
      }
      Serial.print(F("    ")); Serial.print(dv.name);
      Serial.print(F(" ack ")); Serial.print(ack);
      Serial.print(F("/100  read ok ")); Serial.print(ok);
      Serial.print(F("/100  correct ID ")); Serial.print(good);
      Serial.print(F("/100  errs["));
      for (int k = 2; k < 7; k++) { Serial.print(err[k]); if (k < 6) Serial.print(','); }
      Serial.print(']');
      if (lastBad >= 0) { Serial.print(F("  wrong ID seen 0x")); Serial.print(lastBad, HEX); }
      Serial.println();
    }
  }
  Wire.setClock(i2cHz);
  Serial.println(F("\n  Send 'r' for full tests, 'd' to repeat this.\n"));
}

// Repeats one ID read every 1 ms so a scope can trigger on it. Any key stops it.
static void scopeLoop(uint8_t addr, uint8_t reg, uint8_t expect, const __FlashStringHelper *name) {
#if USE_SCOPE_TRIG
  pinMode(SCOPE_TRIG_PIN, OUTPUT);
  digitalWrite(SCOPE_TRIG_PIN, LOW);
#endif
  Wire.end();
  busRecover();
  wireStart();
  Serial.print(F("\n[Scope loop] ")); Serial.print(name);
  Serial.print(F(" @ 0x")); Serial.print(addr, HEX);
  Serial.print(F(", ")); Serial.print(i2cHz / 1000); Serial.println(F(" kHz, 1 read/ms"));
#if USE_SCOPE_TRIG
  Serial.println(F("  Trigger: rising edge on PA2. Any key stops."));
#else
  Serial.println(F("  Trigger: falling edge on SDA. Any key stops."));
#endif
  uint32_t n = 0, good = 0, tPrint = millis();
  while (Serial.available()) Serial.read();
  while (!Serial.available()) {
#if USE_SCOPE_TRIG
    digitalWrite(SCOPE_TRIG_PIN, HIGH);
#endif
    uint8_t v;
    bool ok = rd(addr, reg, &v, 1) && v == expect;
#if USE_SCOPE_TRIG
    digitalWrite(SCOPE_TRIG_PIN, LOW);
#endif
    n++; if (ok) good++;
    if (millis() - tPrint >= 1000) {
      tPrint = millis();
      Serial.print(F("  ")); Serial.print(good); Serial.print('/'); Serial.print(n);
      Serial.print(F(" good, last err ")); Serial.println(lastErr);
      n = good = 0;
    }
    delay(1);
  }
  while (Serial.available()) Serial.read();
  Serial.println(F("  Scope loop stopped.\n"));
}

static void runAllTests() {
  nFail = nWarn = 0;
  icmOk = mmcOk = bmpOk = false;

  Serial.println(F("\n=============================================="));
  Serial.println(F(" 10DOF IMU breakout - bring-up test"));
  Serial.println(F(" Keep the board flat and still, away from magnets"));
  Serial.println(F("=============================================="));

  static bool wireStarted = false;
  if (wireStarted) Wire.end();   // release pins so the idle-level check reads the bus, not the peripheral
  testBusIdle();

  wireStart();
  wireStarted = true;
  Serial.print(F("  I2C clock: ")); Serial.print(i2cHz / 1000); Serial.println(F(" kHz"));

  testScan();
  testIcm();
  testMmc();
  testBmp();

  Serial.println(F("\n=============================================="));
  Serial.print(F(" RESULT: "));
  Serial.print(nFail == 0 ? F("PASS") : F("FAIL"));
  Serial.print(F("   (")); Serial.print(nFail); Serial.print(F(" fail, "));
  Serial.print(nWarn); Serial.println(F(" warn)"));
  Serial.println(F("=============================================="));
  Serial.println(F("Live data follows (Serial Plotter friendly). Send 'r' re-run, 'd' bus test, '1'/'2'/'4' = 20/100/400 kHz, 'm'/'i'/'b' scope loop.\n"));
  delay(1000);
}

void setup() {
  Serial.begin(115200);
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 15000) {}  // USB CDC: wait for the monitor to open
  delay(500);
  runAllTests();
}

static void kv(const char *k, float v, int d) {
  Serial.print(k); Serial.print(':'); Serial.print(v, d); Serial.print(' ');
}

void loop() {
  if (Serial.available()) {
    char c = Serial.read();
    if (c == 'r' || c == 'R') { runAllTests(); return; }
    if (c == 'd' || c == 'D') { runDiag(); return; }
    if (c == 'm' || c == 'M') { scopeLoop(ADDR_MMC, 0x2F, 0x30, F("MMC5983MA")); return; }
    if (c == 'i' || c == 'I') { scopeLoop(ADDR_ICM, 0x72, 0xE9, F("ICM-45686")); return; }
    if (c == 'b' || c == 'B') { scopeLoop(ADDR_BMP, 0x01, 0x50, F("BMP581")); return; }
    if (c == '1' || c == '2' || c == '4') {
      i2cHz = (c == '1') ? 20000UL : (c == '2') ? 100000UL : 400000UL;
      Serial.print(F("\nI2C clock set to ")); Serial.print(i2cHz / 1000);
      Serial.println(F(" kHz - re-running tests"));
      runAllTests();
      return;
    }
  }
  if (icmOk) {
    ImuSample s = icmRead();
    if (s.valid) {
      kv("ax", s.ax, 3); kv("ay", s.ay, 3); kv("az", s.az, 3);
      kv("gx", s.gx, 2); kv("gy", s.gy, 2); kv("gz", s.gz, 2);
    }
  }
  if (mmcOk) {
    float g[3], off[3];
    if (mmcField(g, off)) { kv("mx", g[0], 3); kv("my", g[1], 3); kv("mz", g[2], 3); }
  }
  if (bmpOk) {
    float pa, tc;
    if (bmpRead(&pa, &tc)) { kv("hPa", pa / 100.0f, 2); kv("T", tc, 2); }
  }
  if (icmOk || mmcOk || bmpOk) Serial.println();   // no sensors working: stay quiet
  delay(100);
}
