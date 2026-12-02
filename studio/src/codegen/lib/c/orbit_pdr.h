/*
 * Pedestrian dead reckoning (walking odometry).
 *
 * Detects steps from the vertical acceleration, estimates each stride with the
 * Weinberg model  L = K · (a_max − a_min)^¼  and advances an east/north position
 * along the current heading. Hold or mount the board with +X pointing forward.
 */
#ifndef ORBIT_PDR_H
#define ORBIT_PDR_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    /* tuning */
    float stride_k;       /* Weinberg constant, ≈0.45 (calibrate: walk a known distance) */
    float thresh_hi;      /* m/s², peak must exceed this                                 */
    float thresh_lo;      /* m/s², valley must drop below this                           */
    float min_step_s;     /* fastest cadence accepted                                    */
    float max_step_s;     /* slower than this = standing still                           */
    /* state */
    float lp, t, t_last;
    float peak, valley, prev_valley;
    float hx, hy;         /* heading accumulator over the current step */
    int   in_peak;
    /* output */
    float east, north;    /* metres from the start                     */
    float distance;       /* metres walked                             */
    float last_stride;    /* metres                                    */
    float cadence;        /* steps per minute                          */
    uint32_t steps;
} orbit_pdr_t;

void orbit_pdr_init(orbit_pdr_t *p, float stride_k);
void orbit_pdr_reset(orbit_pdr_t *p);

/* acc_up: vertical acceleration m/s² (see orbit_vertical_accel)
   heading_rad: direction of travel, clockwise from north. Returns 1 when a step completes. */
int orbit_pdr_update(orbit_pdr_t *p, float acc_up, float heading_rad, float dt);

#ifdef __cplusplus
}
#endif
#endif
