/*
 * ORBIT bus port for STM32 HAL (any family).
 *
 *   #include "orbit_port_stm32hal.h"
 *   extern I2C_HandleTypeDef hi2c1;
 *   orbit_bus_t bus = orbit_port_stm32hal(&hi2c1);
 *   orbit_begin(&imu, &bus);
 *   ... orbit_update(&imu, orbit_port_micros());
 */
#ifndef ORBIT_PORT_STM32HAL_H
#define ORBIT_PORT_STM32HAL_H

#ifndef ORBIT_STM32_HAL_HEADER
#define ORBIT_STM32_HAL_HEADER "stm32f4xx_hal.h"   /* change for your family */
#endif
#include ORBIT_STM32_HAL_HEADER
#include "orbit_port.h"

#ifdef __cplusplus
extern "C" {
#endif

orbit_bus_t orbit_port_stm32hal(I2C_HandleTypeDef *hi2c);

/* Microsecond counter from the Cortex-M DWT cycle counter (M3/M4/M7/M33).
   On Cortex-M0 use a hardware timer instead. */
uint32_t orbit_port_micros(void);

#ifdef __cplusplus
}
#endif
#endif
