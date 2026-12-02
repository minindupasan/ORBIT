#include "orbit_pdr.h"
#include "orbit_math.h"

#define LPF_HZ 3.0f

void orbit_pdr_init(orbit_pdr_t *p, float stride_k) {
    p->stride_k = stride_k > 0 ? stride_k : 0.45f;
    p->thresh_hi = 1.0f;
    p->thresh_lo = -0.8f;
    p->min_step_s = 0.25f;
    p->max_step_s = 2.0f;
    orbit_pdr_reset(p);
}

void orbit_pdr_reset(orbit_pdr_t *p) {
    p->lp = p->t = p->t_last = 0;
    p->peak = p->valley = p->prev_valley = 0;
    p->hx = p->hy = 0;
    p->in_peak = 0;
    p->east = p->north = p->distance = p->last_stride = p->cadence = 0;
    p->steps = 0;
}

int orbit_pdr_update(orbit_pdr_t *p, float a, float heading, float dt) {
    if (dt <= 0 || dt > 0.5f) return 0;
    float rc = 1.0f / (2 * ORBIT_PI * LPF_HZ);
    p->lp += dt / (rc + dt) * (a - p->lp);
    p->t += dt;
    p->hx += sinf(heading); p->hy += cosf(heading);

    if (!p->in_peak) {
        if (p->lp < p->valley) p->valley = p->lp;
        if (p->lp > p->thresh_hi) { p->in_peak = 1; p->peak = p->lp; p->prev_valley = p->valley; }
        return 0;
    }
    if (p->lp > p->peak) p->peak = p->lp;
    if (p->lp > p->thresh_lo) return 0;

    /* peak → valley: one step */
    p->in_peak = 0;
    p->valley = p->lp;
    float since = p->t - p->t_last;
    if (since < p->min_step_s) return 0;
    p->t_last = p->t;

    float swing = p->peak - (p->prev_valley < p->lp ? p->prev_valley : p->lp);
    if (swing < 0) swing = 0;
    float L = p->stride_k * sqrtf(sqrtf(swing));
    float h = atan2f(p->hx, p->hy);
    p->hx = p->hy = 0;

    p->east += L * sinf(h);
    p->north += L * cosf(h);
    p->distance += L;
    p->last_stride = L;
    p->steps++;
    p->cadence = since < p->max_step_s ? 60.0f / since : 0;
    return 1;
}
