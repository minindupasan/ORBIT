/*
 * Calibration helpers.
 *   Gyro bias  — averaged while the board is still (start-up and/or continuous).
 *   Compass    — hard-iron offset + soft-iron scale. Use values from ORBIT Studio's
 *                compass calibration, or collect them on the device with the
 *                min/max collector below.
 */
#ifndef ORBIT_CALIB_H
#define ORBIT_CALIB_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    float bias[3];          /* dps, subtract from the gyro           */
    float sum[3], sq[3];
    float still_dps;        /* stillness threshold (std dev)         */
    int   n, need, done;
} orbit_gyrocal_t;

void orbit_gyrocal_start(orbit_gyrocal_t *c, int samples, float still_dps);
/* Feed raw gyro (dps) and accel (g). Returns 1 the moment a bias is accepted. */
int  orbit_gyrocal_feed(orbit_gyrocal_t *c, const float gyr_dps[3], const float acc_g[3]);
/* Slowly track bias drift whenever the board is still (call after the first calibration). */
void orbit_gyrocal_track(orbit_gyrocal_t *c, const float gyr_dps[3], const float acc_g[3], float dt);

typedef struct {
    float hard[3];          /* µT, subtracted first   */
    float soft[3];          /* scale per axis, applied after */
} orbit_magcal_t;

void orbit_magcal_apply(const orbit_magcal_t *c, const float in[3], float out[3]);

typedef struct { float min[3], max[3]; int n; } orbit_magcal_collector_t;

void orbit_magcal_collect_start(orbit_magcal_collector_t *m);
void orbit_magcal_collect_add(orbit_magcal_collector_t *m, const float field_ut[3]);
/* Returns 0 and fills `out` when every axis was covered, -1 otherwise. */
int  orbit_magcal_collect_solve(const orbit_magcal_collector_t *m, orbit_magcal_t *out);

#ifdef __cplusplus
}
#endif
#endif
