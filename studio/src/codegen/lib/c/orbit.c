#include "orbit.h"
#include <string.h>

#if ORBIT_USE_ICM45686
static const signed char ICM_MAP[3] = ORBIT_ICM_AXIS_MAP;
#endif
#if ORBIT_USE_MMC5983MA
static const signed char MMC_MAP[3] = ORBIT_MMC_AXIS_MAP;
#endif

int orbit_begin(orbit_t *o, const orbit_bus_t *bus) {
    memset(o, 0, sizeof *o);
    o->bus = *bus;
    o->data.q[0] = 1;
    const float hard[3] = ORBIT_MAG_HARD_IRON, soft[3] = ORBIT_MAG_SOFT_IRON;
    orbit_set_mag_calibration(o, hard, soft);

#if ORBIT_USE_ICM45686
    {
        orbit_icm_cfg_t c = { ORBIT_ICM_ACCEL_FS, ORBIT_ICM_GYRO_FS, ORBIT_ICM_ODR };
        if (orbit_icm_init(&o->icm, &o->bus, ORBIT_ICM_ADDR, &c) == 0) o->data.sensors |= ORBIT_HAS_IMU;
    }
#endif
#if ORBIT_USE_MMC5983MA
    {
        orbit_mmc_cfg_t c = { ORBIT_MMC_BANDWIDTH, 1000000UL / ORBIT_MMC_RATE_HZ };
        if (orbit_mmc_init(&o->mmc, &o->bus, ORBIT_MMC_ADDR, &c) == 0) o->data.sensors |= ORBIT_HAS_MAG;
    }
#endif
#if ORBIT_USE_BMP581
    {
        orbit_bmp_cfg_t c = { ORBIT_BMP_OSR_P, ORBIT_BMP_OSR_T, ORBIT_BMP_IIR, ORBIT_BMP_ODR };
        if (orbit_bmp_init(&o->bmp, &o->bus, ORBIT_BMP_ADDR, &c) == 0) o->data.sensors |= ORBIT_HAS_BARO;
    }
#endif
#if ORBIT_FUSION
    orbit_fusion_init(&o->fusion, ORBIT_FUSION, ORBIT_FUSION_GAIN, ORBIT_FUSION_GAIN_I);
#endif
#if ORBIT_ALTITUDE == ORBIT_ALT_KALMAN
    orbit_alt_init(&o->alt, 0.35f, 0.002f, 0.25f);
#endif
#if ORBIT_PDR
    orbit_pdr_init(&o->pdr, ORBIT_PDR_STRIDE_K);
#endif
#if ORBIT_GYRO_CAL
    orbit_gyrocal_start(&o->gcal, ORBIT_IMU_RATE_HZ * 2, 0.6f);
#else
    o->gcal.done = 1;
    o->data.gyro_calibrated = 1;
#endif
    return o->data.sensors;
}

void orbit_calibrate_gyro(orbit_t *o) {
    orbit_gyrocal_start(&o->gcal, ORBIT_IMU_RATE_HZ * 2, 0.6f);
    o->data.gyro_calibrated = 0;
}

void orbit_set_mag_calibration(orbit_t *o, const float hard[3], const float soft[3]) {
    for (int i = 0; i < 3; i++) { o->mcal.hard[i] = hard[i]; o->mcal.soft[i] = soft[i]; }
}

void orbit_reset(orbit_t *o) {
#if ORBIT_FUSION
    orbit_fusion_reset(&o->fusion, 1.5f);
#endif
#if ORBIT_ALTITUDE == ORBIT_ALT_KALMAN
    o->alt.ready = 0;
#endif
#if ORBIT_PDR
    orbit_pdr_reset(&o->pdr);
#endif
    o->data.q[0] = 1; o->data.q[1] = o->data.q[2] = o->data.q[3] = 0;
}

#if ORBIT_USE_ICM45686
static int imu_step(orbit_t *o, uint32_t now) {
    const uint32_t period = 1000000UL / ORBIT_IMU_RATE_HZ;
    if (o->started_imu && now - o->t_imu < period) return 0;
    float dt = o->started_imu ? (now - o->t_imu) * 1e-6f : period * 1e-6f;
    if (dt > 0.1f) dt = period * 1e-6f;          /* after a stall, don't integrate the gap */
    o->t_imu = now;
    o->started_imu = 1;

    float a[3], g[3], t;
    if (orbit_icm_read(&o->icm, a, g, &t) != 0) return 0;
    orbit_data_t *d = &o->data;
    orbit_remap(a, d->acc, ICM_MAP);
    orbit_remap(g, g, ICM_MAP);
    d->imu_temp = t;
    int flags = ORBIT_NEW_IMU;

    if (!o->gcal.done) {
        if (orbit_gyrocal_feed(&o->gcal, g, d->acc)) { d->gyro_calibrated = 1; flags |= ORBIT_GYRO_CALIBRATED;
#if ORBIT_FUSION
            o->fusion.boost_s = 1.0f;               /* re-level quickly with the corrected gyro */
#endif
        }
    }
#if ORBIT_GYRO_TRACK
    else orbit_gyrocal_track(&o->gcal, g, d->acc, dt);
#endif
    for (int i = 0; i < 3; i++) d->gyr[i] = g[i] - o->gcal.bias[i];
    orbit_lpf3_apply(&o->lpf_acc, d->acc, ORBIT_ACCEL_LPF_HZ, dt);
    orbit_lpf3_apply(&o->lpf_gyr, d->gyr, ORBIT_GYRO_LPF_HZ, dt);

#if ORBIT_FUSION
    {
        const float *m = 0;
#if ORBIT_FUSION_USE_MAG && ORBIT_USE_MMC5983MA
        d->mag_rejected = 0;
        if (o->mag_valid) {
            m = d->mag;
            if (ORBIT_MAG_FIELD_UT > 0) {
                float n = orbit_v3_norm(d->mag);
                if (n < 0.75f * ORBIT_MAG_FIELD_UT || n > 1.25f * ORBIT_MAG_FIELD_UT) { m = 0; d->mag_rejected = 1; }
            }
        }
#endif
        const float w[3] = { d->gyr[0] * ORBIT_DEG2RAD, d->gyr[1] * ORBIT_DEG2RAD, d->gyr[2] * ORBIT_DEG2RAD };
        orbit_fusion_update(&o->fusion, w, d->acc, m, dt);
        memcpy(d->q, o->fusion.q, sizeof d->q);
        orbit_q_to_euler(d->q, &d->roll, &d->pitch, &d->yaw);
        d->heading = 0.0f - d->yaw;
        if (d->heading < 0) d->heading += 360.0f;
    }
#if ORBIT_ALTITUDE == ORBIT_ALT_KALMAN || ORBIT_PDR
    {
        float up = orbit_vertical_accel(d->q, d->acc);
#if ORBIT_ALTITUDE == ORBIT_ALT_KALMAN
        if (o->fusion.boost_s <= 0) orbit_alt_predict(&o->alt, up, dt);
        if (o->alt.ready) { d->altitude = o->alt.x[0]; d->vspeed = o->alt.x[1]; }
#endif
#if ORBIT_PDR
        if (orbit_pdr_update(&o->pdr, up, d->heading * ORBIT_DEG2RAD, dt)) {
            flags |= ORBIT_NEW_STEP;
            d->east = o->pdr.east; d->north = o->pdr.north; d->distance = o->pdr.distance;
            d->steps = o->pdr.steps; d->cadence = o->pdr.cadence;
        }
#endif
    }
#endif
#endif /* ORBIT_FUSION */
    return flags;
}
#endif

int orbit_update(orbit_t *o, uint32_t now) {
    int flags = 0;
#if ORBIT_USE_MMC5983MA
    if (o->data.sensors & ORBIT_HAS_MAG) {
        float f[3];
        if (orbit_mmc_poll(&o->mmc, now, f) == 1) {
            float c[3];
            orbit_magcal_apply(&o->mcal, f, c);      /* calibration is in sensor axes */
            orbit_remap(c, o->data.mag, MMC_MAP);
            float dt = o->t_mag ? (now - o->t_mag) * 1e-6f : 1.0f / ORBIT_MMC_RATE_HZ;
            o->t_mag = now;
            orbit_lpf3_apply(&o->lpf_mag, o->data.mag, ORBIT_MAG_LPF_HZ, dt);
            o->mag_valid = 1;
            flags |= ORBIT_NEW_MAG;
        }
    }
#endif
#if ORBIT_USE_ICM45686
    if (o->data.sensors & ORBIT_HAS_IMU) flags |= imu_step(o, now);
#endif
#if ORBIT_USE_BMP581
    if ((o->data.sensors & ORBIT_HAS_BARO) && now - o->t_baro >= 1000000UL / ORBIT_BARO_RATE_HZ) {
        float pa, tc;
        float dt = (now - o->t_baro) * 1e-6f;
        o->t_baro = now;
        if (orbit_bmp_read(&o->bmp, &pa, &tc) == 0) {
            if (ORBIT_BARO_LPF_HZ > 0 && o->p_lp > 0 && dt < 1.0f) {
                float rc = 1.0f / (2 * ORBIT_PI * (ORBIT_BARO_LPF_HZ > 0 ? ORBIT_BARO_LPF_HZ : 1));
                o->p_lp += dt / (rc + dt) * (pa - o->p_lp);
            } else o->p_lp = pa;
            o->data.pressure = o->p_lp;
            o->data.baro_temp = tc;
            float h = orbit_pressure_to_altitude(o->p_lp, ORBIT_SEA_LEVEL_PA);
#if ORBIT_ALTITUDE == ORBIT_ALT_KALMAN
            if (o->fusion.boost_s <= 0 && o->data.gyro_calibrated) orbit_alt_correct(&o->alt, h);
            if (!o->alt.ready) o->data.altitude = h;
#elif ORBIT_ALTITUDE == ORBIT_ALT_BARO
            o->data.altitude = h;
#else
            (void)h;
#endif
            flags |= ORBIT_NEW_BARO;
        }
    }
#endif
    return flags;
}
