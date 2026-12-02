/*
 * Small vector / quaternion helpers shared by the fusion modules.
 * Quaternions are {w, x, y, z} and rotate vectors from the board frame to the
 * earth frame (earth: X = north, Y = west, Z = up).
 */
#ifndef ORBIT_MATH_H
#define ORBIT_MATH_H

#include <math.h>

#ifdef __cplusplus
extern "C" {
#endif

#define ORBIT_PI      3.14159265358979f
#define ORBIT_DEG2RAD 0.01745329252f
#define ORBIT_RAD2DEG 57.2957795131f
#define ORBIT_G       9.80665f

static inline float orbit_v3_norm(const float v[3]) { return sqrtf(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

static inline int orbit_v3_normalize(float v[3]) {
    float n = orbit_v3_norm(v);
    if (n < 1e-9f) return 0;
    v[0] /= n; v[1] /= n; v[2] /= n;
    return 1;
}

static inline void orbit_v3_cross(const float a[3], const float b[3], float out[3]) {
    float x = a[1] * b[2] - a[2] * b[1];
    float y = a[2] * b[0] - a[0] * b[2];
    float z = a[0] * b[1] - a[1] * b[0];
    out[0] = x; out[1] = y; out[2] = z;
}

static inline void orbit_q_normalize(float q[4]) {
    float n = sqrtf(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    if (n < 1e-9f) { q[0] = 1; q[1] = q[2] = q[3] = 0; return; }
    q[0] /= n; q[1] /= n; q[2] /= n; q[3] /= n;
}

/* out = a ⊗ b (may alias) */
static inline void orbit_q_mul(const float a[4], const float b[4], float out[4]) {
    float w = a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3];
    float x = a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2];
    float y = a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1];
    float z = a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0];
    out[0] = w; out[1] = x; out[2] = y; out[3] = z;
}

/* v_earth = R(q) v_board */
static inline void orbit_q_rotate(const float q[4], const float v[3], float out[3]) {
    float w = q[0], x = q[1], y = q[2], z = q[3];
    float r0 = (1 - 2 * (y * y + z * z)) * v[0] + 2 * (x * y - w * z) * v[1] + 2 * (x * z + w * y) * v[2];
    float r1 = 2 * (x * y + w * z) * v[0] + (1 - 2 * (x * x + z * z)) * v[1] + 2 * (y * z - w * x) * v[2];
    float r2 = 2 * (x * z - w * y) * v[0] + 2 * (y * z + w * x) * v[1] + (1 - 2 * (x * x + y * y)) * v[2];
    out[0] = r0; out[1] = r1; out[2] = r2;
}

/* v_board = R(q)ᵀ v_earth */
static inline void orbit_q_rotate_inv(const float q[4], const float v[3], float out[3]) {
    float qc[4] = { q[0], -q[1], -q[2], -q[3] };
    orbit_q_rotate(qc, v, out);
}

/* Rotation of `angle` rad about the unit `axis`. */
static inline void orbit_q_from_axis_angle(const float axis[3], float angle, float out[4]) {
    float s = sinf(0.5f * angle);
    out[0] = cosf(0.5f * angle); out[1] = axis[0] * s; out[2] = axis[1] * s; out[3] = axis[2] * s;
}

/* Integrate body rates (rad/s) over dt: q ← q ⊗ exp(½ ω dt) */
static inline void orbit_q_integrate(float q[4], const float w[3], float dt) {
    float th = sqrtf(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]) * dt;
    float d[4];
    if (th < 1e-8f) { d[0] = 1; d[1] = 0.5f * w[0] * dt; d[2] = 0.5f * w[1] * dt; d[3] = 0.5f * w[2] * dt; }
    else {
        float s = sinf(0.5f * th) / (th / dt);
        d[0] = cosf(0.5f * th); d[1] = w[0] * s; d[2] = w[1] * s; d[3] = w[2] * s;
    }
    orbit_q_mul(q, d, q);
    orbit_q_normalize(q);
}

/* Tait-Bryan Z-Y-X angles in degrees. yaw is counter-clockwise from north. */
static inline void orbit_q_to_euler(const float q[4], float *roll, float *pitch, float *yaw) {
    float w = q[0], x = q[1], y = q[2], z = q[3];
    float sp = 2 * (w * y - z * x);
    if (sp > 1) sp = 1; else if (sp < -1) sp = -1;
    *roll  = atan2f(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * ORBIT_RAD2DEG;
    *pitch = asinf(sp) * ORBIT_RAD2DEG;
    *yaw   = atan2f(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * ORBIT_RAD2DEG;
}

/* First-order low-pass, cutoff `fc` Hz, sample period `dt` s. fc <= 0 passes through. */
typedef struct { float y[3]; int primed; } orbit_lpf3_t;

static inline void orbit_lpf3_apply(orbit_lpf3_t *f, float v[3], float fc, float dt) {
    if (fc <= 0) return;
    if (!f->primed) { f->y[0] = v[0]; f->y[1] = v[1]; f->y[2] = v[2]; f->primed = 1; return; }
    float rc = 1.0f / (2 * ORBIT_PI * fc), a = dt / (rc + dt);
    for (int i = 0; i < 3; i++) { f->y[i] += a * (v[i] - f->y[i]); v[i] = f->y[i]; }
}

/* Remap package axes to board axes: map[i] = ±(1-based source axis). */
static inline void orbit_remap(const float in[3], float out[3], const signed char map[3]) {
    float t[3];
    for (int i = 0; i < 3; i++) {
        int s = map[i];
        t[i] = s > 0 ? in[s - 1] : -in[-s - 1];
    }
    out[0] = t[0]; out[1] = t[1]; out[2] = t[2];
}

#ifdef __cplusplus
}
#endif
#endif /* ORBIT_MATH_H */
