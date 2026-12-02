"""BMP581 barometer driver (normal / continuous mode)."""
_REG_CHIP, _REG_DATA, _REG_STATUS, _REG_DSP, _REG_IIR, _REG_OSR, _REG_ODR, _REG_CMD = \
    0x01, 0x1D, 0x28, 0x30, 0x31, 0x36, 0x37, 0x7E


class BMP581:
    def __init__(self, bus, addr=0x46):
        self.bus, self.addr = bus, addr

    def init(self, osr_p=3, osr_t=1, iir_p=2, odr=0x14):
        b, a = self.bus, self.addr
        if b.read8(a, _REG_CHIP) != 0x50:
            return -1
        b.write8(a, _REG_CMD, 0xB6)             # soft reset
        b.delay_ms(5)
        st = b.read8(a, _REG_STATUS)
        if st < 0 or not (st & 0x02) or (st & 0x04):
            return -1
        err = b.write8(a, _REG_IIR, ((iir_p & 7) << 3) | 0x1)
        err |= b.write8(a, _REG_DSP, 0x2B)
        err |= b.write8(a, _REG_OSR, 0x40 | ((osr_p & 7) << 3) | (osr_t & 7))
        err |= b.write8(a, _REG_ODR, 0x80 | ((odr & 0x1F) << 2) | 0x01)
        return -2 if err else 0

    def read(self):
        """Return (pressure_pa, temp_c), or None if no conversion yet."""
        d = self.bus.read(self.addr, _REG_DATA, 6)
        t = d[0] | (d[1] << 8) | (d[2] << 16)
        if t & 0x800000:
            t -= 0x1000000
        p = d[3] | (d[4] << 8) | (d[5] << 16)
        if p == 0 or p == 0x7F7F7F:
            return None
        return p / 64.0, t / 65536.0


def pressure_to_altitude(pa, sea_level_pa=101325.0):
    return 44330.0 * (1.0 - (pa / sea_level_pa) ** 0.190295)
