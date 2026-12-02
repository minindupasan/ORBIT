#include "orbit_mmc5983ma.h"

#define REG_XOUT0   0x00   /* 7 bytes: X[17:10] X[9:2] Y.. Y.. Z.. Z.. XYZ[1:0] */
#define REG_STATUS  0x08
#define REG_CTRL0   0x09
#define REG_CTRL1   0x0A
#define REG_CTRL2   0x0B
#define REG_PROD_ID 0x2F

#define CTRL0_TM_M  0x01
#define CTRL0_SET   0x08
#define CTRL0_RESET 0x10

#define COUNTS_PER_UT 163.84f   /* 16384 counts/gauss, 1 G = 100 µT */

enum { PH_IDLE, PH_MEAS_SET, PH_WAIT_SET, PH_MEAS_RESET, PH_WAIT_RESET };

static const uint32_t MEAS_US[4] = { 8500, 4500, 2500, 1000 };

static int raw(orbit_mmc_t *d, uint32_t o[3]) {
    uint8_t b[7];
    if (d->bus->read(d->bus->ctx, d->addr, REG_XOUT0, b, 7) != 0) return -1;
    o[0] = ((uint32_t)b[0] << 10) | ((uint32_t)b[1] << 2) | ((b[6] >> 6) & 3u);
    o[1] = ((uint32_t)b[2] << 10) | ((uint32_t)b[3] << 2) | ((b[6] >> 4) & 3u);
    o[2] = ((uint32_t)b[4] << 10) | ((uint32_t)b[5] << 2) | ((b[6] >> 2) & 3u);
    return 0;
}

int orbit_mmc_init(orbit_mmc_t *d, const orbit_bus_t *bus, uint8_t addr, const orbit_mmc_cfg_t *cfg) {
    d->bus = bus;
    d->addr = addr;
    d->cfg = *cfg;
    if (d->cfg.bandwidth > 3) d->cfg.bandwidth = 1;
    d->meas_us = MEAS_US[d->cfg.bandwidth];
    d->phase = PH_IDLE;
    d->due_us = 0;
    if (orbit_bus_read8(bus, addr, REG_PROD_ID) != 0x30) return -1;
    orbit_bus_write8(bus, addr, REG_CTRL1, 0x80);          /* software reset */
    bus->delay_ms(bus->ctx, 15);
    int err = orbit_bus_write8(bus, addr, REG_CTRL1, d->cfg.bandwidth);
    err |= orbit_bus_write8(bus, addr, REG_CTRL2, 0x00);  /* we trigger every measurement */
    return err ? -2 : 0;
}

int orbit_mmc_poll(orbit_mmc_t *d, uint32_t now, float out[3]) {
    if ((int32_t)(now - d->due_us) < 0) return 0;
    const orbit_bus_t *b = d->bus;
    uint32_t r[3];
    switch (d->phase) {
    case PH_IDLE:
        d->cycle_us = now;
        if (orbit_bus_write8(b, d->addr, REG_CTRL0, CTRL0_SET)) { d->due_us = now + d->cfg.period_us; return -1; }
        d->phase = PH_MEAS_SET; d->due_us = now + 1000;
        return 0;
    case PH_MEAS_SET:
    case PH_MEAS_RESET:
        orbit_bus_write8(b, d->addr, REG_CTRL0, CTRL0_TM_M);
        d->phase = (d->phase == PH_MEAS_SET) ? PH_WAIT_SET : PH_WAIT_RESET;
        d->due_us = now + d->meas_us; d->tries = 0;
        return 0;
    default: {
        int st = orbit_bus_read8(b, d->addr, REG_STATUS);
        if (st < 0 || !(st & 0x01)) {
            if (++d->tries > 20) { d->phase = PH_IDLE; d->due_us = now + d->cfg.period_us; return -1; }
            d->due_us = now + 500;
            return 0;
        }
        if (raw(d, r)) { d->phase = PH_IDLE; d->due_us = now + d->cfg.period_us; return -1; }
        if (d->phase == PH_WAIT_SET) {
            d->set_raw[0] = r[0]; d->set_raw[1] = r[1]; d->set_raw[2] = r[2];
            orbit_bus_write8(b, d->addr, REG_CTRL0, CTRL0_RESET);
            d->phase = PH_MEAS_RESET; d->due_us = now + 1000;
            return 0;
        }
        for (int i = 0; i < 3; i++)
            out[i] = ((float)d->set_raw[i] - (float)r[i]) * 0.5f / COUNTS_PER_UT;
        d->phase = PH_IDLE;
        d->due_us = d->cycle_us + d->cfg.period_us;
        return 1;
    }
    }
}

int orbit_mmc_read_blocking(orbit_mmc_t *d, float out[3]) {
    const orbit_bus_t *b = d->bus;
    uint32_t s[3], r[3];
    uint32_t wait_ms = d->meas_us / 1000 + 1;
    if (orbit_bus_write8(b, d->addr, REG_CTRL0, CTRL0_SET)) return -1;
    b->delay_ms(b->ctx, 1);
    orbit_bus_write8(b, d->addr, REG_CTRL0, CTRL0_TM_M);
    b->delay_ms(b->ctx, wait_ms);
    if (raw(d, s)) return -1;
    orbit_bus_write8(b, d->addr, REG_CTRL0, CTRL0_RESET);
    b->delay_ms(b->ctx, 1);
    orbit_bus_write8(b, d->addr, REG_CTRL0, CTRL0_TM_M);
    b->delay_ms(b->ctx, wait_ms);
    if (raw(d, r)) return -1;
    for (int i = 0; i < 3; i++) out[i] = ((float)s[i] - (float)r[i]) * 0.5f / COUNTS_PER_UT;
    return 0;
}
