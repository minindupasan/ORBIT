/*
 * Bus interface.
 *
 * The library never touches hardware directly. It talks to the sensors through
 * this small table of function pointers, so it runs on any MCU, RTOS or Linux
 * board: fill in an orbit_bus_t (or use one of the ready-made ports) and pass it
 * to orbit_begin().
 */
#ifndef ORBIT_PORT_H
#define ORBIT_PORT_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    /* Write `len` bytes starting at register `reg` of the 7-bit address `addr`.
       Return 0 on success, non-zero on NACK / bus error. */
    int  (*write)(void *ctx, uint8_t addr, uint8_t reg, const uint8_t *data, uint16_t len);
    /* Read `len` bytes starting at register `reg` (write reg, repeated START, read). */
    int  (*read)(void *ctx, uint8_t addr, uint8_t reg, uint8_t *data, uint16_t len);
    /* Blocking delay, only used during initialisation. */
    void (*delay_ms)(void *ctx, uint32_t ms);
    /* Anything your callbacks need: an I2C handle, a file descriptor, ... */
    void *ctx;
} orbit_bus_t;

static inline int orbit_bus_write8(const orbit_bus_t *b, uint8_t addr, uint8_t reg, uint8_t v) {
    return b->write(b->ctx, addr, reg, &v, 1);
}

static inline int orbit_bus_read8(const orbit_bus_t *b, uint8_t addr, uint8_t reg) {
    uint8_t v;
    return b->read(b->ctx, addr, reg, &v, 1) == 0 ? (int)v : -1;
}

#ifdef __cplusplus
}
#endif
#endif /* ORBIT_PORT_H */
