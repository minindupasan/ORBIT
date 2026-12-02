/*
 * ORBIT bus port for ESP-IDF (legacy i2c driver, IDF 4.4 / 5.x).
 *
 *   i2c_config_t c = { .mode = I2C_MODE_MASTER, .sda_io_num = 21, .scl_io_num = 22,
 *                      .sda_pullup_en = 1, .scl_pullup_en = 1, .master.clk_speed = 400000 };
 *   i2c_param_config(I2C_NUM_0, &c);
 *   i2c_driver_install(I2C_NUM_0, I2C_MODE_MASTER, 0, 0, 0);
 *   orbit_bus_t bus = orbit_port_espidf(I2C_NUM_0);
 *   orbit_begin(&imu, &bus);
 *   ... orbit_update(&imu, orbit_port_micros());
 */
#ifndef ORBIT_PORT_ESPIDF_H
#define ORBIT_PORT_ESPIDF_H

#include "driver/i2c.h"
#include "orbit_port.h"

#ifdef __cplusplus
extern "C" {
#endif

orbit_bus_t orbit_port_espidf(i2c_port_t port);
uint32_t orbit_port_micros(void);

#ifdef __cplusplus
}
#endif
#endif
