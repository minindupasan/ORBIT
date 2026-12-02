#include "orbit_port_espidf.h"
#include <string.h>
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define ORBIT_I2C_TIMEOUT pdMS_TO_TICKS(10)

static int wr(void *ctx, uint8_t addr, uint8_t reg, const uint8_t *d, uint16_t n) {
    uint8_t buf[17];
    if (n > 16) return -1;
    buf[0] = reg;
    memcpy(buf + 1, d, n);
    return i2c_master_write_to_device((i2c_port_t)(intptr_t)ctx, addr, buf, n + 1, ORBIT_I2C_TIMEOUT) == ESP_OK ? 0 : -1;
}

static int rd(void *ctx, uint8_t addr, uint8_t reg, uint8_t *d, uint16_t n) {
    return i2c_master_write_read_device((i2c_port_t)(intptr_t)ctx, addr, &reg, 1, d, n, ORBIT_I2C_TIMEOUT) == ESP_OK ? 0 : -1;
}

static void dly(void *ctx, uint32_t ms) { (void)ctx; vTaskDelay(pdMS_TO_TICKS(ms) ? pdMS_TO_TICKS(ms) : 1); }

orbit_bus_t orbit_port_espidf(i2c_port_t port) {
    orbit_bus_t b = { wr, rd, dly, (void *)(intptr_t)port };
    return b;
}

uint32_t orbit_port_micros(void) { return (uint32_t)esp_timer_get_time(); }
