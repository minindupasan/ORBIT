/*
 * ORBIT bus port — fill in the three functions for your platform.
 * Addresses are 7-bit. Return 0 on success, non-zero on error.
 */
#include "orbit_port_custom.h"

static int my_write(void *ctx, uint8_t addr, uint8_t reg, const uint8_t *data, uint16_t len) {
    (void)ctx; (void)addr; (void)reg; (void)data; (void)len;
    /* START, addr+W, reg, data[0..len-1], STOP */
    return -1;
}

static int my_read(void *ctx, uint8_t addr, uint8_t reg, uint8_t *data, uint16_t len) {
    (void)ctx; (void)addr; (void)reg; (void)data; (void)len;
    /* START, addr+W, reg, repeated START, addr+R, read len bytes (NACK last), STOP */
    return -1;
}

static void my_delay_ms(void *ctx, uint32_t ms) {
    (void)ctx; (void)ms;
}

orbit_bus_t orbit_port_custom(void *ctx) {
    orbit_bus_t b = { my_write, my_read, my_delay_ms, ctx };
    return b;
}
