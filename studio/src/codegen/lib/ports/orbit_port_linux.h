/*
 * ORBIT bus port for Linux i2c-dev (Raspberry Pi, Jetson, BeagleBone, ...).
 *
 *   orbit_bus_t bus;
 *   if (orbit_port_linux_open(&bus, "/dev/i2c-1") != 0) { perror("i2c"); return 1; }
 *   orbit_begin(&imu, &bus);
 *   ... orbit_update(&imu, orbit_port_micros());
 *   orbit_port_linux_close(&bus);
 */
#ifndef ORBIT_PORT_LINUX_H
#define ORBIT_PORT_LINUX_H

#include "orbit_port.h"

#ifdef __cplusplus
extern "C" {
#endif

int  orbit_port_linux_open(orbit_bus_t *bus, const char *device);
void orbit_port_linux_close(orbit_bus_t *bus);
uint32_t orbit_port_micros(void);

#ifdef __cplusplus
}
#endif
#endif
