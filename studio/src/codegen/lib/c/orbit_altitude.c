#include "orbit_altitude.h"
#include "orbit_math.h"
#include <string.h>

static void reset(orbit_alt_t *k, float h) {
    k->x[0] = h; k->x[1] = 0; k->x[2] = 0;
    memset(k->P, 0, sizeof k->P);
    k->P[0][0] = 1.0f; k->P[1][1] = 0.5f; k->P[2][2] = 0.05f;
    k->ready = 1;
}

void orbit_alt_init(orbit_alt_t *k, float sa, float sb, float sh) {
    memset(k, 0, sizeof *k);
    k->sigma_acc = sa; k->sigma_bias = sb; k->sigma_baro = sh;
}

void orbit_alt_predict(orbit_alt_t *k, float a, float dt) {
    if (!k->ready || dt <= 0 || dt > 0.5f) return;
    float h2 = 0.5f * dt * dt, u = a - k->x[2];
    k->x[0] += k->x[1] * dt + u * h2;
    k->x[1] += u * dt;
    /* P ← F P Fᵀ + Q,  F = [[1, dt, −dt²/2], [0, 1, −dt], [0, 0, 1]] */
    const float F[3][3] = { { 1, dt, -h2 }, { 0, 1, -dt }, { 0, 0, 1 } };
    float FP[3][3], N[3][3];
    for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) {
        FP[i][j] = 0;
        for (int m = 0; m < 3; m++) FP[i][j] += F[i][m] * k->P[m][j];
    }
    for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) {
        N[i][j] = 0;
        for (int m = 0; m < 3; m++) N[i][j] += FP[i][m] * F[j][m];
    }
    const float g[2] = { h2, dt };
    float qa = k->sigma_acc * k->sigma_acc;
    for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) N[i][j] += g[i] * g[j] * qa;
    N[2][2] += k->sigma_bias * k->sigma_bias * dt;
    memcpy(k->P, N, sizeof N);
}

void orbit_alt_correct(orbit_alt_t *k, float h) {
    if (!k->ready) { reset(k, h); return; }
    float y = h - k->x[0];
    if (y > 20.0f || y < -20.0f) { reset(k, h); return; }   /* glitch / big jump */
    float S = k->P[0][0] + k->sigma_baro * k->sigma_baro;
    float K[3] = { k->P[0][0] / S, k->P[1][0] / S, k->P[2][0] / S };
    float row0[3] = { k->P[0][0], k->P[0][1], k->P[0][2] };
    for (int i = 0; i < 3; i++) {
        k->x[i] += K[i] * y;
        for (int j = 0; j < 3; j++) k->P[i][j] -= K[i] * row0[j];
    }
}

float orbit_vertical_accel(const float q[4], const float acc_g[3]) {
    float e[3];
    orbit_q_rotate(q, acc_g, e);
    return (e[2] - 1.0f) * ORBIT_G;
}
