#include "orbit_fusion.h"
#include "orbit_math.h"

#define BOOST_FACTOR 25.0f   /* gain multiplier while converging after a reset */

void orbit_fusion_init(orbit_fusion_t *f, int algorithm, float gain, float gain_i) {
    f->algorithm = algorithm;
    f->gain = gain;
    f->gain_i = gain_i;
    orbit_fusion_reset(f, 1.5f);
}

void orbit_fusion_reset(orbit_fusion_t *f, float seconds) {
    f->q[0] = 1; f->q[1] = f->q[2] = f->q[3] = 0;
    f->bias[0] = f->bias[1] = f->bias[2] = 0;
    f->boost_s = seconds;
}

/* Horizontal-north reference for a measured field: b = (|h_xy|, 0, h_z), h = R(q) m. */
static void field_reference(const float q[4], const float m[3], float *bx, float *bz) {
    float h[3];
    orbit_q_rotate(q, m, h);
    *bx = sqrtf(h[0] * h[0] + h[1] * h[1]);
    *bz = h[2];
}

/* ---------------------------------------------------------------- complementary */
static void complementary(orbit_fusion_t *f, const float w[3], const float acc[3], const float *mag, float k, float dt) {
    orbit_q_integrate(f->q, w, dt);

    /* tilt: rotate the measured gravity (in earth frame) back onto +Z */
    float a[3] = { acc[0], acc[1], acc[2] }, ae[3], axis[3], dq[4];
    if (orbit_v3_normalize(a)) {
        orbit_q_rotate(f->q, a, ae);
        const float z[3] = { 0, 0, 1 };
        orbit_v3_cross(ae, z, axis);
        float s = orbit_v3_norm(axis);
        if (s > 1e-6f) {
            float ang = atan2f(s, ae[2]);
            float step = ang * fminf(1.0f, k * dt);
            axis[0] /= s; axis[1] /= s; axis[2] /= s;
            orbit_q_from_axis_angle(axis, step, dq);
            orbit_q_mul(dq, f->q, f->q);          /* correction in the earth frame */
        }
    }
    /* heading: turn about earth Z until the horizontal field points to +X (north) */
    if (mag) {
        float me[3];
        orbit_q_rotate(f->q, mag, me);
        if (me[0] * me[0] + me[1] * me[1] > 1e-12f) {
            float err = atan2f(me[1], me[0]);
            const float z[3] = { 0, 0, 1 };
            orbit_q_from_axis_angle(z, -err * fminf(1.0f, k * dt), dq);
            orbit_q_mul(dq, f->q, f->q);
        }
    }
    orbit_q_normalize(f->q);
}

/* ---------------------------------------------------------------- Mahony */
static void mahony(orbit_fusion_t *f, const float gyr[3], const float acc[3], const float *mag, float kp, float dt) {
    float e[3] = { 0, 0, 0 }, a[3] = { acc[0], acc[1], acc[2] };
    const float *q = f->q;
    if (orbit_v3_normalize(a)) {
        /* estimated gravity direction in the board frame = third row of R(q) */
        float v[3] = { 2 * (q[1] * q[3] - q[0] * q[2]), 2 * (q[0] * q[1] + q[2] * q[3]), 1 - 2 * (q[1] * q[1] + q[2] * q[2]) };
        orbit_v3_cross(a, v, e);
        if (mag) {
            float m[3] = { mag[0], mag[1], mag[2] };
            if (orbit_v3_normalize(m)) {
                float bx, bz, b[3], em[3];
                field_reference(q, m, &bx, &bz);
                const float be[3] = { bx, 0, bz };
                orbit_q_rotate_inv(q, be, b);   /* expected field direction in the board frame */
                orbit_v3_cross(m, b, em);
                e[0] += em[0]; e[1] += em[1]; e[2] += em[2];
            }
        }
    }
    float w[3];
    for (int i = 0; i < 3; i++) {
        if (f->gain_i > 0) f->bias[i] += f->gain_i * e[i] * dt;
        w[i] = gyr[i] + kp * e[i] + f->bias[i];
    }
    orbit_q_integrate(f->q, w, dt);
}

/* ---------------------------------------------------------------- Madgwick */
/* Gradient of ½|f|² where f = predicted − measured direction(s); grad = Jᵀ f. */
static void madgwick(orbit_fusion_t *f, const float gyr[3], const float acc[3], const float *mag, float beta, float dt) {
    float *q = f->q;
    float qd[4];
    {   /* rate of change from the gyro: ½ q ⊗ (0, ω) */
        float wq[4] = { 0, gyr[0], gyr[1], gyr[2] };
        orbit_q_mul(q, wq, qd);
        for (int i = 0; i < 4; i++) qd[i] *= 0.5f;
    }
    float a[3] = { acc[0], acc[1], acc[2] };
    if (orbit_v3_normalize(a)) {
        float q0 = q[0], q1 = q[1], q2 = q[2], q3 = q[3];
        float g[4] = { 0, 0, 0, 0 };

        float fg[3] = { 2 * (q1 * q3 - q0 * q2) - a[0],
                        2 * (q0 * q1 + q2 * q3) - a[1],
                        2 * (0.5f - q1 * q1 - q2 * q2) - a[2] };
        float Jg[3][4] = { { -2 * q2, 2 * q3, -2 * q0, 2 * q1 },
                           {  2 * q1, 2 * q0,  2 * q3, 2 * q2 },
                           {  0, -4 * q1, -4 * q2, 0 } };
        for (int r = 0; r < 3; r++) for (int c = 0; c < 4; c++) g[c] += Jg[r][c] * fg[r];

        float m[3];
        if (mag && (m[0] = mag[0], m[1] = mag[1], m[2] = mag[2], orbit_v3_normalize(m))) {
            float bx, bz;
            field_reference(q, m, &bx, &bz);
            float fb[3] = { 2 * bx * (0.5f - q2 * q2 - q3 * q3) + 2 * bz * (q1 * q3 - q0 * q2) - m[0],
                            2 * bx * (q1 * q2 - q0 * q3) + 2 * bz * (q0 * q1 + q2 * q3) - m[1],
                            2 * bx * (q0 * q2 + q1 * q3) + 2 * bz * (0.5f - q1 * q1 - q2 * q2) - m[2] };
            float Jb[3][4] = {
                { -2 * bz * q2, 2 * bz * q3, -4 * bx * q2 - 2 * bz * q0, -4 * bx * q3 + 2 * bz * q1 },
                { -2 * bx * q3 + 2 * bz * q1, 2 * bx * q2 + 2 * bz * q0, 2 * bx * q1 + 2 * bz * q3, -2 * bx * q0 + 2 * bz * q2 },
                { 2 * bx * q2, 2 * bx * q3 - 4 * bz * q1, 2 * bx * q0 - 4 * bz * q2, 2 * bx * q1 } };
            for (int r = 0; r < 3; r++) for (int c = 0; c < 4; c++) g[c] += Jb[r][c] * fb[r];
        }
        float n = sqrtf(g[0] * g[0] + g[1] * g[1] + g[2] * g[2] + g[3] * g[3]);
        if (n > 1e-9f) for (int i = 0; i < 4; i++) qd[i] -= beta * g[i] / n;
    }
    for (int i = 0; i < 4; i++) q[i] += qd[i] * dt;
    orbit_q_normalize(q);
}

void orbit_fusion_update(orbit_fusion_t *f, const float gyr[3], const float acc[3], const float *mag, float dt) {
    if (dt <= 0 || dt > 0.5f) return;
    float k = f->gain;
    if (f->boost_s > 0) { k *= BOOST_FACTOR; f->boost_s -= dt; }
    switch (f->algorithm) {
    case ORBIT_FUSION_COMPLEMENTARY: complementary(f, gyr, acc, mag, k, dt); break;
    case ORBIT_FUSION_MAHONY:        mahony(f, gyr, acc, mag, k, dt); break;
    case ORBIT_FUSION_MADGWICK:      madgwick(f, gyr, acc, mag, k, dt); break;
    default:                         orbit_q_integrate(f->q, gyr, dt); break;
    }
}
