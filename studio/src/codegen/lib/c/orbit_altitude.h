/*
 * Altitude + vertical speed: Kalman filter fusing barometric altitude with
 * earth-frame vertical acceleration. State = [altitude m, speed m/s, accel bias m/s²].
 * Smooth like an accelerometer, drift-free like a barometer.
 */
#ifndef ORBIT_ALTITUDE_H
#define ORBIT_ALTITUDE_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    float x[3];
    float P[3][3];
    float sigma_acc;    /* m/s², accel noise + orientation error   */
    float sigma_bias;   /* m/s² per √s, bias random walk           */
    float sigma_baro;   /* m, barometer altitude noise              */
    int   ready;
} orbit_alt_t;

void orbit_alt_init(orbit_alt_t *k, float sigma_acc, float sigma_bias, float sigma_baro);

/* Every IMU sample: vertical acceleration (m/s², up positive, gravity removed). */
void orbit_alt_predict(orbit_alt_t *k, float acc_up, float dt);

/* Every barometer sample: altitude in metres. Starts the filter on first call. */
void orbit_alt_correct(orbit_alt_t *k, float baro_alt_m);

/* Vertical acceleration from a board-frame accel (g) and the orientation. */
float orbit_vertical_accel(const float q[4], const float acc_g[3]);

#ifdef __cplusplus
}
#endif
#endif
