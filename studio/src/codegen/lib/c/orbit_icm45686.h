/*
 * ICM-45686 6-axis accelerometer + gyroscope driver (I2C).
 * Usable on its own: init, then call orbit_icm_read() at (or below) the ODR.
 */
#ifndef ORBIT_ICM45686_H
#define ORBIT_ICM45686_H

#include "orbit_port.h"

#ifdef __cplusplus
extern "C" {
#endif

#define ORBIT_ICM_WHO_AM_I_VALUE 0xE9

typedef struct {
    uint8_t accel_fs;   /* 0=±32g 1=±16g 2=±8g 3=±4g 4=±2g                     */
    uint8_t gyro_fs;    /* 0=±4000 1=±2000 2=±1000 3=±500 4=±250 5=±125 dps     */
    uint8_t odr;        /* 6=800Hz 7=400Hz 8=200Hz 9=100Hz 10=50Hz 11=25Hz      */
} orbit_icm_cfg_t;

typedef struct {
    const orbit_bus_t *bus;
    uint8_t addr;
    float acc_lsb_per_g;
    float gyr_lsb_per_dps;
} orbit_icm_t;

/* Returns 0 on success, -1 no device, -2 configuration write failed. */
int orbit_icm_init(orbit_icm_t *dev, const orbit_bus_t *bus, uint8_t addr, const orbit_icm_cfg_t *cfg);

/* Reads one sample in the package frame. Returns 0, -1 bus error, 1 no data yet. */
int orbit_icm_read(orbit_icm_t *dev, float acc_g[3], float gyr_dps[3], float *temp_c);

#ifdef __cplusplus
}
#endif
#endif
