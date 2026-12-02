/*
 * ORBIT 10-DOF sensor library — Arduino interface.
 *
 *   #include <OrbitIMU.h>
 *   OrbitIMU imu;
 *   void setup() { Wire.begin(); Wire.setClock(400000); imu.begin(Wire); }
 *   void loop()  { if (imu.update() & ORBIT_NEW_IMU) Serial.println(imu.data().heading); }
 */
#ifndef ORBIT_IMU_ARDUINO_H
#define ORBIT_IMU_ARDUINO_H

#include <Arduino.h>
#include <Wire.h>
#include "orbit.h"

class OrbitIMU {
public:
    /* Returns ORBIT_HAS_* bits of the sensors found (0 = none). */
    int begin(TwoWire &wire = Wire) {
        bus_.write = wr; bus_.read = rd; bus_.delay_ms = dly; bus_.ctx = &wire;
        return orbit_begin(&s_, &bus_);
    }
    /* Call as often as possible from loop(). Returns ORBIT_NEW_* flags. */
    int update() { return orbit_update(&s_, micros()); }

    const orbit_data_t &data() const { return s_.data; }
    void calibrateGyro() { orbit_calibrate_gyro(&s_); }
    void setMagCalibration(const float hard_ut[3], const float soft[3]) { orbit_set_mag_calibration(&s_, hard_ut, soft); }
    void reset() { orbit_reset(&s_); }

private:
    static int wr(void *ctx, uint8_t addr, uint8_t reg, const uint8_t *d, uint16_t n) {
        TwoWire *w = (TwoWire *)ctx;
        w->beginTransmission(addr);
        w->write(reg);
        w->write(d, n);
        return w->endTransmission() == 0 ? 0 : -1;
    }
    static int rd(void *ctx, uint8_t addr, uint8_t reg, uint8_t *d, uint16_t n) {
        TwoWire *w = (TwoWire *)ctx;
        w->beginTransmission(addr);
        w->write(reg);
        if (w->endTransmission(false) != 0) return -1;
        if (w->requestFrom(addr, (uint8_t)n) != n) return -1;
        for (uint16_t i = 0; i < n; i++) d[i] = (uint8_t)w->read();
        return 0;
    }
    static void dly(void *, uint32_t ms) { delay(ms); }

    orbit_bus_t bus_{};
    orbit_t s_{};
};
#endif
