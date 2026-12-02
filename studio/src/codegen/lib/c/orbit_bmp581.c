#include "orbit_bmp581.h"
#include <math.h>

#define REG_CHIP_ID    0x01
#define REG_TEMP_XLSB  0x1D   /* 6 bytes: T xlsb lsb msb, P xlsb lsb msb */
#define REG_STATUS     0x28
#define REG_DSP_CONFIG 0x30
#define REG_DSP_IIR    0x31
#define REG_OSR_CONFIG 0x36
#define REG_ODR_CONFIG 0x37
#define REG_CMD        0x7E

int orbit_bmp_init(orbit_bmp_t *d, const orbit_bus_t *bus, uint8_t addr, const orbit_bmp_cfg_t *cfg) {
    d->bus = bus;
    d->addr = addr;
    if (orbit_bus_read8(bus, addr, REG_CHIP_ID) != 0x50) return -1;
    orbit_bus_write8(bus, addr, REG_CMD, 0xB6);            /* soft reset */
    bus->delay_ms(bus->ctx, 5);
    int st = orbit_bus_read8(bus, addr, REG_STATUS);
    if (st < 0 || !(st & 0x02) || (st & 0x04)) return -1;  /* NVM not ready / NVM error */

    int err = 0;
    err |= orbit_bus_write8(bus, addr, REG_DSP_IIR, (uint8_t)(((cfg->iir_p & 7) << 3) | 0x1));
    err |= orbit_bus_write8(bus, addr, REG_DSP_CONFIG, 0x2B);   /* data registers show IIR output */
    err |= orbit_bus_write8(bus, addr, REG_OSR_CONFIG, (uint8_t)(0x40 | ((cfg->osr_p & 7) << 3) | (cfg->osr_t & 7)));
    err |= orbit_bus_write8(bus, addr, REG_ODR_CONFIG, (uint8_t)(0x80 | ((cfg->odr & 0x1F) << 2) | 0x01));
    return err ? -2 : 0;
}

int orbit_bmp_read(orbit_bmp_t *d, float *pa, float *tc) {
    uint8_t b[6];
    if (d->bus->read(d->bus->ctx, d->addr, REG_TEMP_XLSB, b, 6) != 0) return -1;
    int32_t t = ((int32_t)b[2] << 16) | ((int32_t)b[1] << 8) | b[0];
    if (t & 0x800000) t -= 0x1000000;
    uint32_t p = ((uint32_t)b[5] << 16) | ((uint32_t)b[4] << 8) | b[3];
    if (p == 0 || p == 0x7F7F7Fu) return 1;
    if (tc) *tc = t / 65536.0f;
    if (pa) *pa = p / 64.0f;
    return 0;
}

float orbit_pressure_to_altitude(float pa, float sea_level_pa) {
    return 44330.0f * (1.0f - powf(pa / sea_level_pa, 0.190295f));
}
