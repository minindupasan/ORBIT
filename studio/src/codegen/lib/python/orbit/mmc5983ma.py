"""MMC5983MA magnetometer driver. Each sample is a SET/RESET pair, which cancels
the sensor's own offset and temperature drift."""
_REG_OUT, _REG_STATUS, _REG_CTRL0, _REG_CTRL1, _REG_CTRL2, _REG_PROD = 0x00, 0x08, 0x09, 0x0A, 0x0B, 0x2F
_TM_M, _SET, _RESET = 0x01, 0x08, 0x10
_MEAS_US = (8500, 4500, 2500, 1000)
COUNTS_PER_UT = 163.84
_IDLE, _MEAS_SET, _WAIT_SET, _MEAS_RESET, _WAIT_RESET = range(5)


class MMC5983MA:
    def __init__(self, bus, addr=0x30):
        self.bus, self.addr = bus, addr
        self.period_us = 20000
        self.meas_us = _MEAS_US[1]
        self.phase, self.due, self.cycle, self.tries = _IDLE, 0, 0, 0
        self._set = None

    def init(self, bandwidth=1, period_us=20000):
        b, a = self.bus, self.addr
        bw = bandwidth if 0 <= bandwidth <= 3 else 1
        self.meas_us, self.period_us = _MEAS_US[bw], period_us
        if b.read8(a, _REG_PROD) != 0x30:
            return -1
        b.write8(a, _REG_CTRL1, 0x80)           # software reset
        b.delay_ms(15)
        err = b.write8(a, _REG_CTRL1, bw) | b.write8(a, _REG_CTRL2, 0x00)
        return -2 if err else 0

    def _raw(self):
        d = self.bus.read(self.addr, _REG_OUT, 7)
        return [(d[0] << 10) | (d[1] << 2) | ((d[6] >> 6) & 3),
                (d[2] << 10) | (d[3] << 2) | ((d[6] >> 4) & 3),
                (d[4] << 10) | (d[5] << 2) | ((d[6] >> 2) & 3)]

    def poll(self, now_us, elapsed):
        """Non-blocking. `elapsed(a, b)` = microseconds from b to a (wrap-safe).
        Returns field_ut[3] when a new sample completed, else None."""
        if elapsed(now_us, self.due) < 0:
            return None
        b, a = self.bus, self.addr
        if self.phase == _IDLE:
            self.cycle = now_us
            if b.write8(a, _REG_CTRL0, _SET):
                self.due = now_us + self.period_us
                return None
            self.phase, self.due = _MEAS_SET, now_us + 1000
            return None
        if self.phase in (_MEAS_SET, _MEAS_RESET):
            b.write8(a, _REG_CTRL0, _TM_M)
            self.phase = _WAIT_SET if self.phase == _MEAS_SET else _WAIT_RESET
            self.due, self.tries = now_us + self.meas_us, 0
            return None
        st = b.read8(a, _REG_STATUS)
        if st < 0 or not (st & 0x01):
            self.tries += 1
            if self.tries > 20:
                self.phase, self.due = _IDLE, now_us + self.period_us
            else:
                self.due = now_us + 500
            return None
        try:
            r = self._raw()
        except OSError:
            self.phase, self.due = _IDLE, now_us + self.period_us
            return None
        if self.phase == _WAIT_SET:
            self._set = r
            b.write8(a, _REG_CTRL0, _RESET)
            self.phase, self.due = _MEAS_RESET, now_us + 1000
            return None
        self.phase, self.due = _IDLE, self.cycle + self.period_us
        return [(self._set[i] - r[i]) * 0.5 / COUNTS_PER_UT for i in range(3)]

    def read_blocking(self):
        b, a = self.bus, self.addr
        wait = self.meas_us // 1000 + 1
        b.write8(a, _REG_CTRL0, _SET); b.delay_ms(1)
        b.write8(a, _REG_CTRL0, _TM_M); b.delay_ms(wait)
        s = self._raw()
        b.write8(a, _REG_CTRL0, _RESET); b.delay_ms(1)
        b.write8(a, _REG_CTRL0, _TM_M); b.delay_ms(wait)
        r = self._raw()
        return [(s[i] - r[i]) * 0.5 / COUNTS_PER_UT for i in range(3)]
