#include "orbit_calib.h"
#include <math.h>
#include <string.h>

void orbit_gyrocal_start(orbit_gyrocal_t *c, int samples, float still_dps) {
    float keep[3] = { c->bias[0], c->bias[1], c->bias[2] };
    memset(c, 0, sizeof *c);
    memcpy(c->bias, keep, sizeof keep);
    c->need = samples > 10 ? samples : 10;
    c->still_dps = still_dps > 0 ? still_dps : 0.6f;
}

int orbit_gyrocal_feed(orbit_gyrocal_t *c, const float g[3], const float a[3]) {
    if (c->done) return 0;
    float an = sqrtf(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    if (an < 0.9f || an > 1.1f) { c->n = 0; memset(c->sum, 0, sizeof c->sum); memset(c->sq, 0, sizeof c->sq); return 0; }
    for (int i = 0; i < 3; i++) { c->sum[i] += g[i]; c->sq[i] += g[i] * g[i]; }
    if (++c->n < c->need) return 0;
    float worst = 0;
    for (int i = 0; i < 3; i++) {
        float m = c->sum[i] / c->n, v = c->sq[i] / c->n - m * m;
        float sd = v > 0 ? sqrtf(v) : 0;
        if (sd > worst) worst = sd;
    }
    if (worst > c->still_dps) {        /* moving: start over */
        c->n = 0; memset(c->sum, 0, sizeof c->sum); memset(c->sq, 0, sizeof c->sq);
        return 0;
    }
    for (int i = 0; i < 3; i++) c->bias[i] = c->sum[i] / c->n;
    c->done = 1;
    return 1;
}

void orbit_gyrocal_track(orbit_gyrocal_t *c, const float g[3], const float a[3], float dt) {
    float an = sqrtf(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    float r[3] = { g[0] - c->bias[0], g[1] - c->bias[1], g[2] - c->bias[2] };
    if (fabsf(an - 1.0f) > 0.03f) return;
    if (fabsf(r[0]) > 1.5f || fabsf(r[1]) > 1.5f || fabsf(r[2]) > 1.5f) return;
    float k = dt / 20.0f;   /* ~20 s time constant */
    for (int i = 0; i < 3; i++) c->bias[i] += k * r[i];
}

void orbit_magcal_apply(const orbit_magcal_t *c, const float in[3], float out[3]) {
    for (int i = 0; i < 3; i++) out[i] = (in[i] - c->hard[i]) * c->soft[i];
}

void orbit_magcal_collect_start(orbit_magcal_collector_t *m) {
    for (int i = 0; i < 3; i++) { m->min[i] = 1e9f; m->max[i] = -1e9f; }
    m->n = 0;
}

void orbit_magcal_collect_add(orbit_magcal_collector_t *m, const float f[3]) {
    for (int i = 0; i < 3; i++) {
        if (f[i] < m->min[i]) m->min[i] = f[i];
        if (f[i] > m->max[i]) m->max[i] = f[i];
    }
    m->n++;
}

int orbit_magcal_collect_solve(const orbit_magcal_collector_t *m, orbit_magcal_t *out) {
    float r[3], avg = 0;
    for (int i = 0; i < 3; i++) { r[i] = 0.5f * (m->max[i] - m->min[i]); avg += r[i] / 3; }
    for (int i = 0; i < 3; i++) if (r[i] < 8.0f || r[i] < 0.4f * avg) return -1;
    for (int i = 0; i < 3; i++) {
        out->hard[i] = 0.5f * (m->max[i] + m->min[i]);
        out->soft[i] = avg / r[i];
    }
    return 0;
}
