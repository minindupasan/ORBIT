#include "orbit_icm45686.h"

#define REG_ACCEL_DATA_X1 0x00   /* 14 bytes, little-endian by default */
#define REG_PWR_MGMT0     0x10
#define REG_ACCEL_CONFIG0 0x1B
#define REG_GYRO_CONFIG0  0x1C
#define REG_WHO_AM_I      0x72
#define REG_MISC2         0x7F

static const float ACC_LSB[5] = { 1024.0f, 2048.0f, 4096.0f, 8192.0f, 16384.0f };
static const float GYR_LSB[6] = { 8.2f, 16.4f, 32.8f, 65.5f, 131.0f, 262.0f };

int orbit_icm_init(orbit_icm_t *dev, const orbit_bus_t *bus, uint8_t addr, const orbit_icm_cfg_t *cfg) {
    dev->bus = bus;
    dev->addr = addr;
    if (orbit_bus_read8(bus, addr, REG_WHO_AM_I) != ORBIT_ICM_WHO_AM_I_VALUE) return -1;

    orbit_bus_write8(bus, addr, REG_MISC2, 0x02);            /* soft reset */
    bus->delay_ms(bus->ctx, 5);
    if (orbit_bus_read8(bus, addr, REG_WHO_AM_I) != ORBIT_ICM_WHO_AM_I_VALUE) return -1;

    uint8_t afs = cfg->accel_fs > 4 ? 2 : cfg->accel_fs;
    uint8_t gfs = cfg->gyro_fs > 5 ? 1 : cfg->gyro_fs;
    dev->acc_lsb_per_g = ACC_LSB[afs];
    dev->gyr_lsb_per_dps = GYR_LSB[gfs];

    int err = 0;
    err |= orbit_bus_write8(bus, addr, REG_ACCEL_CONFIG0, (uint8_t)((afs << 4) | (cfg->odr & 0x0F)));
    err |= orbit_bus_write8(bus, addr, REG_GYRO_CONFIG0, (uint8_t)((gfs << 4) | (cfg->odr & 0x0F)));
    err |= orbit_bus_write8(bus, addr, REG_PWR_MGMT0, 0x0F);  /* accel + gyro low-noise mode */
    bus->delay_ms(bus->ctx, 60);                               /* gyro start-up */
    return err ? -2 : 0;
}

int orbit_icm_read(orbit_icm_t *dev, float acc_g[3], float gyr_dps[3], float *temp_c) {
    uint8_t b[14];
    if (dev->bus->read(dev->bus->ctx, dev->addr, REG_ACCEL_DATA_X1, b, 14) != 0) return -1;
    int16_t r[7];
    for (int i = 0; i < 7; i++) r[i] = (int16_t)((uint16_t)b[2 * i] | ((uint16_t)b[2 * i + 1] << 8));
    for (int i = 0; i < 6; i++) if (r[i] == (int16_t)0x8000) return 1;   /* "no data" marker */
    for (int i = 0; i < 3; i++) {
        acc_g[i] = r[i] / dev->acc_lsb_per_g;
        gyr_dps[i] = r[3 + i] / dev->gyr_lsb_per_dps;
    }
    if (temp_c) *temp_c = r[6] / 128.0f + 25.0f;
    return 0;
}
