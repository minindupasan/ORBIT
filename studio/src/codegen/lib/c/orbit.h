/*
 * ORBIT 10-DOF sensor library — top-level API.
 *
 *   orbit_t imu;
 *   orbit_begin(&imu, &bus);                 // once
 *   for (;;) {
 *       if (orbit_update(&imu, micros()) & ORBIT_NEW_IMU) {
 *           const orbit_data_t *d = orbit_data(&imu);
 *           use(d->roll, d->pitch, d->heading, d->altitude, ...);
 *       }
 *   }
 *
 * Everything lives in the orbit_t you pass in: no globals, no malloc, any number
 * of instances. Call orbit_update() from your main loop, a timer or an RTOS task.
 * Features are switched on/off in orbit_config.h.
 */
#ifndef ORBIT_H
#define ORBIT_H

#include <stdint.h>
#include "orbit_config.h"

#if ORBIT_FUSION && !ORBIT_USE_ICM45686
#error "orientation fusion needs ORBIT_USE_ICM45686"
#endif
#if (ORBIT_ALTITUDE == ORBIT_ALT_KALMAN || ORBIT_PDR) && !ORBIT_FUSION
#error "ORBIT_ALT_KALMAN and ORBIT_PDR need ORBIT_FUSION"
#endif
#if ORBIT_ALTITUDE != ORBIT_ALT_NONE && !ORBIT_USE_BMP581
#error "altitude needs ORBIT_USE_BMP581"
#endif
#if ORBIT_FUSION_USE_MAG && ORBIT_FUSION && !ORBIT_USE_MMC5983MA
#error "ORBIT_FUSION_USE_MAG needs ORBIT_USE_MMC5983MA"
#endif
#include "orbit_port.h"
#include "orbit_math.h"
#include "orbit_calib.h"
#if ORBIT_USE_ICM45686
#include "orbit_icm45686.h"
#endif
#if ORBIT_USE_MMC5983MA
#include "orbit_mmc5983ma.h"
#endif
#if ORBIT_USE_BMP581
#include "orbit_bmp581.h"
#endif
#if ORBIT_FUSION
#include "orbit_fusion.h"
#endif
#if ORBIT_ALTITUDE == ORBIT_ALT_KALMAN || ORBIT_PDR
#include "orbit_altitude.h"
#endif
#if ORBIT_PDR
#include "orbit_pdr.h"
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* orbit_begin() result / orbit_data()->sensors */
#define ORBIT_HAS_IMU  0x01
#define ORBIT_HAS_MAG  0x02
#define ORBIT_HAS_BARO 0x04

/* orbit_update() result flags */
#define ORBIT_NEW_IMU  0x01
#define ORBIT_NEW_MAG  0x02
#define ORBIT_NEW_BARO 0x04
#define ORBIT_NEW_STEP 0x08
#define ORBIT_GYRO_CALIBRATED 0x10

typedef struct {
    uint8_t sensors;          /* ORBIT_HAS_* found at start-up                       */
    /* raw sensors, board frame (+X away from the header, +Y up, +Z out of the top) */
    float acc[3];             /* g                                                   */
    float gyr[3];             /* deg/s, bias removed                                 */
    float mag[3];             /* µT, calibrated                                      */
    float imu_temp;           /* °C                                                  */
    float pressure;           /* Pa                                                  */
    float baro_temp;          /* °C                                                  */
    /* orientation */
    float q[4];               /* w x y z, board → earth (X north, Y west, Z up)      */
    float roll, pitch, yaw;   /* degrees, yaw counter-clockwise from north           */
    float heading;            /* degrees clockwise from north, 0..360                 */
    /* vertical */
    float altitude;           /* m above sea level (ISA, see ORBIT_SEA_LEVEL_PA)      */
    float vspeed;             /* m/s, up positive                                     */
    /* walking odometry */
    float east, north;        /* m from the start                                     */
    float distance;           /* m                                                    */
    uint32_t steps;
    float cadence;            /* steps / min                                          */
    uint8_t gyro_calibrated;
    uint8_t mag_rejected;     /* field magnitude off → compass ignored this sample    */
} orbit_data_t;

typedef struct {
    orbit_bus_t bus;
    orbit_data_t data;
    orbit_gyrocal_t gcal;
    orbit_magcal_t mcal;
    uint32_t t_imu, t_baro;
    uint8_t started_imu, mag_valid;
#if ORBIT_USE_ICM45686
    orbit_icm_t icm;
    orbit_lpf3_t lpf_acc, lpf_gyr;
#endif
#if ORBIT_USE_MMC5983MA
    orbit_mmc_t mmc;
    orbit_lpf3_t lpf_mag;
    uint32_t t_mag;
#endif
#if ORBIT_USE_BMP581
    orbit_bmp_t bmp;
    float p_lp;
#endif
#if ORBIT_FUSION
    orbit_fusion_t fusion;
#endif
#if ORBIT_ALTITUDE == ORBIT_ALT_KALMAN
    orbit_alt_t alt;
#endif
#if ORBIT_PDR
    orbit_pdr_t pdr;
#endif
} orbit_t;

/* Probe and configure every enabled sensor. Returns ORBIT_HAS_* bits (0 = nothing found). */
int orbit_begin(orbit_t *o, const orbit_bus_t *bus);

/* Do whatever is due. `now_us` = free-running microsecond counter (wraps fine).
   Returns ORBIT_NEW_* flags describing what changed. */
int orbit_update(orbit_t *o, uint32_t now_us);

static inline const orbit_data_t *orbit_data(const orbit_t *o) { return &o->data; }

/* Re-run the gyro bias calibration (keep the board still ~2 s). */
void orbit_calibrate_gyro(orbit_t *o);

/* Install compass calibration (e.g. values from ORBIT Studio). Offsets and scales are
   in the magnetometer's own axes, applied before ORBIT_MMC_AXIS_MAP. */
void orbit_set_mag_calibration(orbit_t *o, const float hard_ut[3], const float soft[3]);

/* Restart the orientation / altitude / odometry estimates. */
void orbit_reset(orbit_t *o);

#ifdef __cplusplus
}
#endif
#endif /* ORBIT_H */
