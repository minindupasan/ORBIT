#ifndef ORBIT_PORT_CUSTOM_H
#define ORBIT_PORT_CUSTOM_H
#include "orbit_port.h"
#ifdef __cplusplus
extern "C" {
#endif
/* Implemented in orbit_port_custom.c — edit the three callbacks there. */
orbit_bus_t orbit_port_custom(void *ctx);
#ifdef __cplusplus
}
#endif
#endif
