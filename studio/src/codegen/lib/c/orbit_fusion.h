/*
 * Orientation fusion: gyro + accel (+ magnetometer) → quaternion.
 *
 *   ORBIT_FUSION_COMPLEMENTARY  gyro integration, nudged toward the gravity / north
 *                               measured by accel and mag. Cheapest, easy to tune.
 *   ORBIT_FUSION_MAHONY         PI feedback on the gravity/field error. Learns gyro
 *                               bias on the fly (integral term).
 *   ORBIT_FUSION_MADGWICK       gradient-descent correction. Good dynamic accuracy
 *                               with a single gain.
 *
 * Units: gyro rad/s, accel and mag any consistent unit (they are normalised).
 */
#ifndef ORBIT_FUSION_H
#define ORBIT_FUSION_H

#ifdef __cplusplus
extern "C" {
#endif

#define ORBIT_FUSION_NONE          0
#define ORBIT_FUSION_COMPLEMENTARY 1
#define ORBIT_FUSION_MAHONY        2
#define ORBIT_FUSION_MADGWICK      3

typedef struct {
    int   algorithm;
    float gain;        /* complementary: correction rate (1/s); Madgwick: beta; Mahony: Kp */
    float gain_i;      /* Mahony Ki (bias learning), others unused                         */
    float q[4];        /* board → earth (earth: X north, Y west, Z up)                     */
    float bias[3];     /* Mahony integral term, rad/s                                      */
    float boost_s;     /* seconds of high-gain convergence left                            */
} orbit_fusion_t;

void orbit_fusion_init(orbit_fusion_t *f, int algorithm, float gain, float gain_i);

/* Restart from level and converge fast for `seconds`. */
void orbit_fusion_reset(orbit_fusion_t *f, float seconds);

/* One step. `mag` may be NULL for 6-axis operation. */
void orbit_fusion_update(orbit_fusion_t *f, const float gyr_rads[3], const float acc[3],
                         const float *mag, float dt);

#ifdef __cplusplus
}
#endif
#endif
