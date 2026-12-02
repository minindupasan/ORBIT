"""Bus adapters. Every adapter offers read(addr, reg, n) -> bytes,
write(addr, reg, data) and delay_ms(ms). Raise OSError on bus errors."""
import time


class Bus:
    def read(self, addr, reg, n):
        raise NotImplementedError

    def write(self, addr, reg, data):
        raise NotImplementedError

    def delay_ms(self, ms):
        time.sleep(ms / 1000)

    def read8(self, addr, reg):
        try:
            return self.read(addr, reg, 1)[0]
        except OSError:
            return -1

    def write8(self, addr, reg, value):
        try:
            self.write(addr, reg, bytes([value & 0xFF]))
            return 0
        except OSError:
            return -1


class SMBusBus(Bus):
    """Linux i2c-dev via smbus2 (pip install smbus2). bus = 1 on a Raspberry Pi."""

    def __init__(self, bus=1):
        from smbus2 import SMBus, i2c_msg
        self._i2c = SMBus(bus) if isinstance(bus, int) else bus
        self._msg = i2c_msg

    def read(self, addr, reg, n):
        w = self._msg.write(addr, [reg])
        r = self._msg.read(addr, n)
        self._i2c.i2c_rdwr(w, r)
        return bytes(r)

    def write(self, addr, reg, data):
        self._i2c.i2c_rdwr(self._msg.write(addr, [reg] + list(data)))

    def close(self):
        self._i2c.close()


class MicroPythonBus(Bus):
    """MicroPython machine.I2C / SoftI2C, e.g. MicroPythonBus(I2C(0, scl=Pin(22), sda=Pin(21), freq=400000))."""

    def __init__(self, i2c):
        self._i2c = i2c

    def read(self, addr, reg, n):
        return self._i2c.readfrom_mem(addr, reg, n)

    def write(self, addr, reg, data):
        self._i2c.writeto_mem(addr, reg, bytes(data))

    def delay_ms(self, ms):
        time.sleep_ms(ms)


class CircuitPythonBus(Bus):
    """CircuitPython busio.I2C."""

    def __init__(self, i2c):
        self._i2c = i2c

    def _lock(self):
        while not self._i2c.try_lock():
            pass

    def read(self, addr, reg, n):
        buf = bytearray(n)
        self._lock()
        try:
            self._i2c.writeto_then_readfrom(addr, bytes([reg]), buf)
        finally:
            self._i2c.unlock()
        return bytes(buf)

    def write(self, addr, reg, data):
        self._lock()
        try:
            self._i2c.writeto(addr, bytes([reg]) + bytes(data))
        finally:
            self._i2c.unlock()
