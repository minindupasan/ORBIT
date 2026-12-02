#define _POSIX_C_SOURCE 200809L
#include "orbit_port_linux.h"
#include <fcntl.h>
#include <linux/i2c.h>
#include <linux/i2c-dev.h>
#include <stdint.h>
#include <string.h>
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>

static int fd_of(void *ctx) { return (int)(intptr_t)ctx; }

static int wr(void *ctx, uint8_t addr, uint8_t reg, const uint8_t *d, uint16_t n) {
    uint8_t buf[33];
    if (n > 32) return -1;
    buf[0] = reg;
    memcpy(buf + 1, d, n);
    struct i2c_msg m = { addr, 0, (uint16_t)(n + 1), buf };
    struct i2c_rdwr_ioctl_data x = { &m, 1 };
    return ioctl(fd_of(ctx), I2C_RDWR, &x) == 1 ? 0 : -1;
}

static int rd(void *ctx, uint8_t addr, uint8_t reg, uint8_t *d, uint16_t n) {
    struct i2c_msg m[2] = { { addr, 0, 1, &reg }, { addr, I2C_M_RD, n, d } };
    struct i2c_rdwr_ioctl_data x = { m, 2 };
    return ioctl(fd_of(ctx), I2C_RDWR, &x) == 2 ? 0 : -1;
}

static void dly(void *ctx, uint32_t ms) {
    (void)ctx;
    struct timespec t = { (time_t)(ms / 1000), (long)(ms % 1000) * 1000000L };
    nanosleep(&t, 0);
}

int orbit_port_linux_open(orbit_bus_t *bus, const char *device) {
    int fd = open(device, O_RDWR);
    if (fd < 0) return -1;
    bus->write = wr; bus->read = rd; bus->delay_ms = dly;
    bus->ctx = (void *)(intptr_t)fd;
    return 0;
}

void orbit_port_linux_close(orbit_bus_t *bus) { close(fd_of(bus->ctx)); }

uint32_t orbit_port_micros(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (uint32_t)((uint64_t)t.tv_sec * 1000000u + (uint64_t)t.tv_nsec / 1000u);
}
