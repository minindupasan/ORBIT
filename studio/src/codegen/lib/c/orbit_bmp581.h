/*
 * BMP581 barometric pressure sensor driver (I2C), normal (continuous) mode.
 */
#ifndef ORBIT_BMP581_H
#define ORBIT_BMP581_H

#include "orbit_port.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint8_t osr_p;   /* pressure oversampling 0=x1 1=x2 2=x4 3=x8 4=x16 5=x32 6=x64 7=x128 */
    uint8_t osr_t;   /* temperature oversampling, same coding                             */
    uint8_t iir_p;   /* pressure IIR 0=off 1..7 = coefficient 1,3,7,15,31,63,127          */
    uint8_t odr;     /* 0x0A=100Hz 0x0F=50Hz 0x14=25Hz 0x17=10Hz 0x18=5Hz 0x1C=1Hz         */
} orbit_bmp_cfg_t;

typedef struct {
    const orbit_bus_t *bus;
    uint8_t addr;
} orbit_bmp_t;

int orbit_bmp_init(orbit_bmp_t *dev, const orbit_bus_t *bus, uint8_t addr, const orbit_bmp_cfg_t *cfg);

/* Returns 0 with new values, 1 if no conversion has finished yet, -1 bus error. */
int orbit_bmp_read(orbit_bmp_t *dev, float *pressure_pa, float *temp_c);

/* International Standard Atmosphere altitude (m) for a pressure, relative to sea_level_pa. */
float orbit_pressure_to_altitude(float pressure_pa, float sea_level_pa);

#ifdef __cplusplus
}
#endif
#endif
