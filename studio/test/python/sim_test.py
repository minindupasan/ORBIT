"""Host-side test of the ORBIT Python library against simulated sensors.
   python3 sim_test.py [path-to-package-parent]"""
import math
import struct
import sys

sys.path.insert(0, sys.argv[1] if len(sys.argv) > 1 else "../../src/codegen/lib/python")
from orbit import Orbit                      # noqa: E402
from orbit.bus import Bus                    # noqa: E402

W = {"heading": 0.0, "up": 0.0, "gz": 0.0, "p": 101205.0}
B_N, B_D = 20.0, 40.0


class SimBus(Bus):
    def __init__(self):
        self.mmc_set = True
        self.bmp_ready = False

    def delay_ms(self, ms):
        pass

    def read(self, addr, reg, n):
        if addr == 0x68:
            if reg == 0x72:
                return bytes([0xE9])
            ab, gb = (0, 0, 1 + W["up"]), (0, 0, W["gz"])
            ap, gp = (ab[1], -ab[0], ab[2]), (gb[1], -gb[0], gb[2])
            v = [round(x * 4096) for x in ap] + [round(x * 16.4) for x in gp] + [5 * 128]
            return struct.pack("<7h", *v)
        if addr == 0x30:
            if reg == 0x2F:
                return bytes([0x30])
            if reg == 0x08:
                return bytes([1])
            h = math.radians(W["heading"])
            b = (B_N * math.cos(h), B_N * math.sin(h), -B_D)
            out = bytearray(7)
            for i in range(3):
                c = int(131072 + (1 if self.mmc_set else -1) * b[i] * 163.84 + 300 * (i + 1))
                out[2 * i], out[2 * i + 1] = (c >> 10) & 0xFF, (c >> 2) & 0xFF
                out[6] |= (c & 3) << (6 - 2 * i)
            return bytes(out)
        if addr == 0x46:
            if reg == 0x01:
                return bytes([0x50])
            if reg == 0x28:
                return bytes([0x02])
            if not self.bmp_ready:
                return bytes(6)
            t, p = int(22 * 65536), int(W["p"] * 64)
            return bytes([t & 255, (t >> 8) & 255, (t >> 16) & 255, p & 255, (p >> 8) & 255, (p >> 16) & 255])
        raise OSError("NACK")

    def write(self, addr, reg, data):
        if addr == 0x30 and reg == 0x09:
            if data[0] & 0x08:
                self.mmc_set = True
            if data[0] & 0x10:
                self.mmc_set = False
        if addr == 0x46 and reg == 0x37:
            self.bmp_ready = True
        if addr not in (0x68, 0x30, 0x46):
            raise OSError("NACK")


fails = 0


def check(ok, msg):
    global fails
    print("  ok  " if ok else "  FAIL", msg)
    fails += 0 if ok else 1


def angdiff(a, b):
    return abs((a - b + 540) % 360 - 180)


imu = Orbit(SimBus())
t = 0
STEP = 1000
found = imu.begin()
check(found == 7, "all three sensors detected")
d = imu.data
for _ in range(4000):
    t += STEP
    imu.update(t)
print("  still:", d, "|B| %.1f" % math.sqrt(sum(x * x for x in d.mag)))
check(d.gyro_calibrated, "gyro calibrated")
check(abs(d.roll) < 0.5 and abs(d.pitch) < 0.5, "level")
check(angdiff(d.heading, 0) < 1, "heading north")
check(abs(d.altitude - 10) < 0.6, "altitude ~10 m")

W["gz"] = -45.0
for _ in range(2000):
    t += STEP
    W["heading"] += 45 * STEP * 1e-6
    imu.update(t)
W["gz"], W["heading"] = 0.0, 90.0
for _ in range(2000):
    t += STEP
    imu.update(t)
check(angdiff(d.heading, 90) < 2, "heading east after turn (%.2f)" % d.heading)

s0, tt = d.steps, 0.0
for _ in range(10000):
    t += STEP
    tt += STEP * 1e-6
    W["up"] = 0.3 * math.sin(2 * math.pi * 2 * tt)
    imu.update(t)
W["up"] = 0.0
print("  walked: steps %d dist %.2f east %.2f north %.2f cadence %.1f" % (d.steps - s0, d.distance, d.east, d.north, d.cadence))
check(18 <= d.steps - s0 <= 21, "~20 steps")
check(d.east > 5 and abs(d.north) < 0.1 * d.east, "track heads east")

a0 = d.altitude
W["p"] -= 36
for _ in range(6000):
    t += STEP
    imu.update(t)
check(abs(d.altitude - a0 - 3) < 0.4, "altitude +3 m (%.2f -> %.2f)" % (a0, d.altitude))
print("all passed" if not fails else "%d FAILED" % fails)
sys.exit(1 if fails else 0)
