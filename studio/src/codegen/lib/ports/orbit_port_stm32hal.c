#include "orbit_port_stm32hal.h"

#define ORBIT_I2C_TIMEOUT_MS 10

static int wr(void *ctx, uint8_t addr, uint8_t reg, const uint8_t *d, uint16_t n) {
    return HAL_I2C_Mem_Write((I2C_HandleTypeDef *)ctx, (uint16_t)(addr << 1), reg, I2C_MEMADD_SIZE_8BIT,
                             (uint8_t *)d, n, ORBIT_I2C_TIMEOUT_MS) == HAL_OK ? 0 : -1;
}

static int rd(void *ctx, uint8_t addr, uint8_t reg, uint8_t *d, uint16_t n) {
    return HAL_I2C_Mem_Read((I2C_HandleTypeDef *)ctx, (uint16_t)(addr << 1), reg, I2C_MEMADD_SIZE_8BIT,
                            d, n, ORBIT_I2C_TIMEOUT_MS) == HAL_OK ? 0 : -1;
}

static void dly(void *ctx, uint32_t ms) { (void)ctx; HAL_Delay(ms); }

orbit_bus_t orbit_port_stm32hal(I2C_HandleTypeDef *hi2c) {
    orbit_bus_t b = { wr, rd, dly, hi2c };
    return b;
}

uint32_t orbit_port_micros(void) {
#if defined(DWT) && defined(CoreDebug_DEMCR_TRCENA_Msk)
    static uint8_t on;
    if (!on) {
        CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
        DWT->CYCCNT = 0;
        DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;
        on = 1;
    }
    static uint32_t last_cyc, us, rem;
    uint32_t cyc = DWT->CYCCNT, mhz = SystemCoreClock / 1000000U;
    uint32_t delta = cyc - last_cyc + rem;   /* call at least once per CYCCNT wrap (~25 s at 168 MHz) */
    last_cyc = cyc;
    us += delta / mhz;
    rem = delta % mhz;
    return us;
#else
    return HAL_GetTick() * 1000U;
#endif
}
