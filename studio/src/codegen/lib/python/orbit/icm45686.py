"""ICM-45686 6-axis IMU driver."""
import struct

WHO_AM_I_VALUE = 0xE9
_REG_DATA, _REG_PWR, _REG_ACFG, _REG_GCFG, _REG_WHO, _REG_MISC2 = 0x00, 0x10, 0x1B, 0x1C, 0x72, 0x7F
_ACC_LSB = (1024.0, 2048.0, 4096.0, 8192.0, 16384.0)        # FS 0=+-32g .. 4=+-2g
_GYR_LSB = (8.2, 16.4, 32.8, 65.5, 131.0, 262.0)            # FS 0=+-4000 .. 5=+-125 dps


class ICM45686:
    def __init__(self, bus, addr=0x68):
        self.bus, self.addr = bus, addr
        self.acc_lsb, self.gyr_lsb = 4096.0, 16.4

    def init(self, accel_fs=2, gyro_fs=1, odr=8):
        """Return 0 ok, -1 not found, -2 configuration failed."""
        b, a = self.bus, self.addr
        if b.read8(a, _REG_WHO) != WHO_AM_I_VALUE:
            return -1
        b.write8(a, _REG_MISC2, 0x02)           # soft reset
        b.delay_ms(5)
        if b.read8(a, _REG_WHO) != WHO_AM_I_VALUE:
            return -1
        afs = accel_fs if 0 <= accel_fs <= 4 else 2
        gfs = gyro_fs if 0 <= gyro_fs <= 5 else 1
        self.acc_lsb, self.gyr_lsb = _ACC_LSB[afs], _GYR_LSB[gfs]
        err = b.write8(a, _REG_ACFG, (afs << 4) | (odr & 0x0F))
        err |= b.write8(a, _REG_GCFG, (gfs << 4) | (odr & 0x0F))
        err |= b.write8(a, _REG_PWR, 0x0F)       # accel + gyro low-noise
        return -2 if err else 0

    def read(self):
        """Return (acc_g[3], gyr_dps[3], temp_c), or None if no new data."""
        r = struct.unpack("<7h", self.bus.read(self.addr, _REG_DATA, 14))
        if -32768 in r[:6]:
            return None
        acc = [r[i] / self.acc_lsb for i in range(3)]
        gyr = [r[3 + i] / self.gyr_lsb for i in range(3)]
        return acc, gyr, r[6] / 128.0 + 25.0
