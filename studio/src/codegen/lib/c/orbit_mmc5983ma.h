/*
 * MMC5983MA 3-axis magnetometer driver (I2C).
 *
 * Every reading is a SET/RESET pair, which cancels the sensor's own offset and
 * temperature drift. orbit_mmc_poll() runs the sequence without blocking; call it
 * as often as you like with a microsecond timestamp.
 */
#ifndef ORBIT_MMC5983MA_H
#define ORBIT_MMC5983MA_H

#include "orbit_port.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint8_t bandwidth;     /* 0=8 ms 1=4 ms 2=2 ms 3=0.5 ms per measurement (noise ↑ as time ↓) */
    uint32_t period_us;    /* time between readings (one SET/RESET pair)                       */
} orbit_mmc_cfg_t;

typedef struct {
    const orbit_bus_t *bus;
    uint8_t addr;
    orbit_mmc_cfg_t cfg;
    uint8_t phase, tries;
    uint32_t due_us, cycle_us, meas_us;
    uint32_t set_raw[3];
} orbit_mmc_t;

int orbit_mmc_init(orbit_mmc_t *dev, const orbit_bus_t *bus, uint8_t addr, const orbit_mmc_cfg_t *cfg);

/* Advances the measurement sequence. Returns 1 and fills field_ut (package frame,
   microtesla) when a new reading is ready, 0 when not, -1 on bus error. */
int orbit_mmc_poll(orbit_mmc_t *dev, uint32_t now_us, float field_ut[3]);

/* Simple blocking alternative (~10-20 ms). */
int orbit_mmc_read_blocking(orbit_mmc_t *dev, float field_ut[3]);

#ifdef __cplusplus
}
#endif
#endif
