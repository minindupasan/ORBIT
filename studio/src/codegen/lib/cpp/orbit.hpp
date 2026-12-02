/*
 * ORBIT 10-DOF sensor library — C++ interface (header only, wraps the C core).
 *
 *   orbit::Sensor imu;
 *   if (!imu.begin(bus)) { ... }
 *   while (true) {
 *       if (imu.update(micros_now()) & orbit::NewImu) {
 *           auto &d = imu.data();
 *           printf("%.1f %.1f %.1f\n", d.roll, d.pitch, d.heading);
 *       }
 *   }
 */
#ifndef ORBIT_HPP
#define ORBIT_HPP

#include "orbit.h"

namespace orbit {

using Data = orbit_data_t;
using Bus = orbit_bus_t;

enum : int {
    HasImu = ORBIT_HAS_IMU, HasMag = ORBIT_HAS_MAG, HasBaro = ORBIT_HAS_BARO,
    NewImu = ORBIT_NEW_IMU, NewMag = ORBIT_NEW_MAG, NewBaro = ORBIT_NEW_BARO,
    NewStep = ORBIT_NEW_STEP, GyroCalibrated = ORBIT_GYRO_CALIBRATED,
};

class Sensor {
public:
    Sensor() = default;
    Sensor(const Sensor &) = delete;             // drivers keep a pointer to the bus inside
    Sensor &operator=(const Sensor &) = delete;

    /* Returns the HasImu/HasMag/HasBaro bits found; false if none. */
    int begin(const Bus &bus) { return orbit_begin(&s_, &bus); }

    /* Returns NewImu/NewMag/NewBaro/NewStep flags. */
    int update(uint32_t now_us) { return orbit_update(&s_, now_us); }

    const Data &data() const { return s_.data; }
    bool has(int sensor) const { return (s_.data.sensors & sensor) != 0; }

    void calibrateGyro() { orbit_calibrate_gyro(&s_); }
    void setMagCalibration(const float hard_ut[3], const float soft[3]) { orbit_set_mag_calibration(&s_, hard_ut, soft); }
    void reset() { orbit_reset(&s_); }

    orbit_t *raw() { return &s_; }               // escape hatch to the C API

private:
    orbit_t s_{};
};

} // namespace orbit
#endif
