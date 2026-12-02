/*
 * Host-side test of the ORBIT C library against simulated sensors.
 * The simulator answers the real register protocol of ICM-45686, MMC5983MA
 * and BMP581, so the drivers, axis maps, fusion, altitude and PDR all run as on
 * hardware.
 *
 *   cc -std=c99 -I../../src/codegen/lib/c sim_test.c ../../src/codegen/lib/c/orbit*.c -lm
 */
#include "orbit.h"
#include <math.h>
#include <stdio.h>
#include <string.h>

/* ---- world state ---- */
static float W_heading_deg;            /* board X direction, clockwise from north */
static float W_up_acc_g;               /* extra vertical acceleration (walking)    */
static float W_gyro_z_dps;             /* board Z rate                             */
static float W_pressure = 101205.0f;   /* ~10 m                                    */
static const float B_N = 20.0f, B_D = 40.0f;   /* µT north, down                 */
static int mmc_set = 1;
static int bmp_ready = 0;

static void board_field(float b[3]) {
    /* board flat, X at heading h (cw from north). Board Y is 90° CCW of X. */
    float h = W_heading_deg * ORBIT_DEG2RAD;
    b[0] = B_N * cosf(h);
    b[1] = B_N * sinf(h);     /* north lies to the left when facing east */
    b[2] = -B_D;
}

static void put16(uint8_t *p, float v) { int16_t s = (int16_t)lrintf(v); p[0] = (uint8_t)s; p[1] = (uint8_t)((uint16_t)s >> 8); }

static int sim_read(void *ctx, uint8_t addr, uint8_t reg, uint8_t *d, uint16_t n) {
    (void)ctx;
    memset(d, 0, n);
    if (addr == 0x68) {
        if (reg == 0x72) { d[0] = 0xE9; return 0; }
        if (reg == 0x00 && n == 14) {
            /* board = (-pkgY, pkgX, pkgZ)  →  pkg = (boardY, -boardX, boardZ) */
            float ab[3] = { 0, 0, 1.0f + W_up_acc_g }, gb[3] = { 0, 0, W_gyro_z_dps };
            float ap[3] = { ab[1], -ab[0], ab[2] }, gp[3] = { gb[1], -gb[0], gb[2] };
            for (int i = 0; i < 3; i++) { put16(d + 2 * i, ap[i] * 4096); put16(d + 6 + 2 * i, gp[i] * 16.4f); }
            put16(d + 12, (30.0f - 25.0f) * 128);
            return 0;
        }
        return 0;
    }
    if (addr == 0x30) {
        if (reg == 0x2F) { d[0] = 0x30; return 0; }
        if (reg == 0x08) { d[0] = 0x01; return 0; }
        if (reg == 0x00 && n == 7) {
            float b[3]; board_field(b);
            for (int i = 0; i < 3; i++) {
                uint32_t c = (uint32_t)(131072 + (mmc_set ? 1 : -1) * b[i] * 163.84f + 300 * (i + 1)); /* + offset */
                d[2 * i] = (uint8_t)(c >> 10); d[2 * i + 1] = (uint8_t)(c >> 2);
                d[6] |= (uint8_t)((c & 3) << (6 - 2 * i));
            }
            return 0;
        }
        return 0;
    }
    if (addr == 0x46) {
        if (reg == 0x01) { d[0] = 0x50; return 0; }
        if (reg == 0x28) { d[0] = 0x02; return 0; }
        if (reg == 0x1D && n == 6) {
            if (!bmp_ready) return 0;          /* zeros → "not ready" */
            uint32_t t = (uint32_t)(22.0f * 65536), p = (uint32_t)(W_pressure * 64);
            d[0] = (uint8_t)t; d[1] = (uint8_t)(t >> 8); d[2] = (uint8_t)(t >> 16);
            d[3] = (uint8_t)p; d[4] = (uint8_t)(p >> 8); d[5] = (uint8_t)(p >> 16);
            return 0;
        }
        return 0;
    }
    return -1;   /* NACK */
}

static int sim_write(void *ctx, uint8_t addr, uint8_t reg, const uint8_t *d, uint16_t n) {
    (void)ctx; (void)n;
    if (addr == 0x30 && reg == 0x09) { if (d[0] & 0x08) mmc_set = 1; if (d[0] & 0x10) mmc_set = 0; }
    if (addr == 0x46 && reg == 0x37) bmp_ready = 1;
    return (addr == 0x68 || addr == 0x30 || addr == 0x46) ? 0 : -1;
}
static void sim_delay(void *ctx, uint32_t ms) { (void)ctx; (void)ms; }

static int fails;
#define CHECK(cond, ...) do { if (cond) printf("  ok   "); else { printf("  FAIL "); fails++; } printf(__VA_ARGS__); printf("\n"); } while (0)

static float angdiff(float a, float b) { float d = fmodf(a - b + 540.0f, 360.0f) - 180.0f; return fabsf(d); }

int main(void) {
    orbit_bus_t bus = { sim_write, sim_read, sim_delay, 0 };
    orbit_t o;
    uint32_t t = 0;
    int found = orbit_begin(&o, &bus);
    printf("sensors found: 0x%x\n", found);
    CHECK(found == 7, "all three sensors detected");

    /* hard-iron offset the sim adds: 300,600,900 counts /2 cancels in SET-RESET? no: it is common-mode → cancels */
    W_heading_deg = 0;
    int calibrated = 0;
    for (int i = 0; i < 4000000; i += 250) { t += 250; if (orbit_update(&o, t) & ORBIT_GYRO_CALIBRATED) calibrated = 1; }
    const orbit_data_t *d = orbit_data(&o);
    printf("still, facing north: roll %.2f pitch %.2f heading %.2f |B| %.1f alt %.2f\n",
           d->roll, d->pitch, d->heading, orbit_v3_norm(d->mag), d->altitude);
    CHECK(calibrated && d->gyro_calibrated, "gyro calibrated at start-up");
    CHECK(fabsf(d->roll) < 0.5f && fabsf(d->pitch) < 0.5f, "level");
    CHECK(angdiff(d->heading, 0) < 1.0f, "heading north");
    CHECK(fabsf(orbit_v3_norm(d->mag) - 44.72f) < 0.5f, "field magnitude 44.7 uT (offset cancelled by SET/RESET)");
    CHECK(fabsf(d->altitude - 9.99f) < 0.6f, "altitude ~10 m");

    /* turn to face east at 45 dps, sim world follows the integrated rate */
    W_gyro_z_dps = -45.0f;   /* clockwise seen from above = negative about +Z(up) */
    for (int i = 0; i < 2000000; i += 250) { t += 250; W_heading_deg += 45.0f * 250e-6f; orbit_update(&o, t); }
    W_gyro_z_dps = 0; W_heading_deg = 90.0f;
    for (int i = 0; i < 2000000; i += 250) { t += 250; orbit_update(&o, t); }
    printf("after turning: heading %.2f yaw %.2f\n", d->heading, d->yaw);
    CHECK(angdiff(d->heading, 90) < 2.0f, "heading east (90 deg, clockwise)");

    /* walk east: 2 steps/s vertical bounce */
    uint32_t steps0 = d->steps;
    float tt = 0;
    for (int i = 0; i < 10000000; i += 250) {
        t += 250; tt += 250e-6f;
        W_up_acc_g = 0.3f * sinf(2 * ORBIT_PI * 2.0f * tt);
        orbit_update(&o, t);
    }
    W_up_acc_g = 0;
    printf("walked: steps %u distance %.2f east %.2f north %.2f cadence %.1f\n",
           (unsigned)(d->steps - steps0), d->distance, d->east, d->north, d->cadence);
    CHECK(d->steps - steps0 >= 18 && d->steps - steps0 <= 21, "~20 steps in 10 s");
    CHECK(fabsf(d->cadence - 120) < 8, "cadence ~120/min");
    CHECK(d->east > 5 && fabsf(d->north) < 0.1f * d->east, "track heads east");

    /* climb 3 m */
    float a0 = d->altitude;
    W_pressure -= 36.0f;
    for (int i = 0; i < 6000000; i += 250) { t += 250; orbit_update(&o, t); }
    printf("climb: %.2f m -> %.2f m (vz %.3f)\n", a0, d->altitude, d->vspeed);
    CHECK(fabsf(d->altitude - a0 - 3.0f) < 0.4f, "altitude follows +3 m");

    printf(fails ? "\n%d FAILED\n" : "\nall passed\n", fails);
    return fails != 0;
}
