"""Top-level API: one object that owns the sensors and every estimator."""
import time
from . import config as C
from .maths import remap, norm, q_to_euler, LowPass3, DEG2RAD
from .calib import GyroCal, MagCal

if C.USE_ICM45686:
    from .icm45686 import ICM45686
if C.USE_MMC5983MA:
    from .mmc5983ma import MMC5983MA
if C.USE_BMP581:
    from .bmp581 import BMP581, pressure_to_altitude
if C.FUSION:
    from .fusion import Fusion
if C.ALTITUDE == C.ALT_KALMAN:
    from .altitude import AltitudeFilter
if C.ALTITUDE == C.ALT_KALMAN or C.PDR:
    from .altitude import vertical_accel
if C.PDR:
    from .pdr import PDR

try:                                     # MicroPython
    _ticks_us, _ticks_diff = time.ticks_us, time.ticks_diff
except AttributeError:                   # CPython
    def _ticks_us():
        return time.monotonic_ns() // 1000

    def _ticks_diff(a, b):
        return a - b


class Data:
    """Latest values. Board frame: +X away from the header, +Y up (PCB view), +Z out of the top."""

    def __init__(self):
        self.sensors = 0
        self.acc = [0.0, 0.0, 0.0]      # g
        self.gyr = [0.0, 0.0, 0.0]      # deg/s, bias removed
        self.mag = [0.0, 0.0, 0.0]      # uT, calibrated
        self.imu_temp = self.pressure = self.baro_temp = 0.0
        self.q = [1.0, 0.0, 0.0, 0.0]   # board -> earth (X north, Y west, Z up)
        self.roll = self.pitch = self.yaw = 0.0
        self.heading = 0.0              # deg clockwise from north
        self.altitude = self.vspeed = 0.0
        self.east = self.north = self.distance = self.cadence = 0.0
        self.steps = 0
        self.gyro_calibrated = False
        self.mag_rejected = False

    def __repr__(self):
        return "Data(roll=%.1f pitch=%.1f heading=%.1f alt=%.2f steps=%d)" % (
            self.roll, self.pitch, self.heading, self.altitude, self.steps)


class Orbit:
    HAS_IMU, HAS_MAG, HAS_BARO = 1, 2, 4
    NEW_IMU, NEW_MAG, NEW_BARO, NEW_STEP, GYRO_CALIBRATED = 1, 2, 4, 8, 16

    def __init__(self, bus):
        self.bus = bus
        self.data = Data()
        self.gcal = GyroCal()
        self.mcal = MagCal(C.MAG_HARD_IRON, C.MAG_SOFT_IRON)
        self._t_imu = self._t_mag = self._t_baro = None
        self._mag_valid = False
        self._p_lp = None
        self._lpf_acc = LowPass3(C.ACCEL_LPF_HZ)
        self._lpf_gyr = LowPass3(C.GYRO_LPF_HZ)
        self._lpf_mag = LowPass3(C.MAG_LPF_HZ)

    def begin(self):
        """Probe and configure every enabled sensor. Returns HAS_* bits."""
        d = self.data
        d.sensors = 0
        if C.USE_ICM45686:
            self.icm = ICM45686(self.bus, C.ICM_ADDR)
            if self._safe(lambda: self.icm.init(C.ICM_ACCEL_FS, C.ICM_GYRO_FS, C.ICM_ODR)) == 0:
                d.sensors |= self.HAS_IMU
        if C.USE_MMC5983MA:
            self.mmc = MMC5983MA(self.bus, C.MMC_ADDR)
            if self._safe(lambda: self.mmc.init(C.MMC_BANDWIDTH, 1000000 // C.MMC_RATE_HZ)) == 0:
                d.sensors |= self.HAS_MAG
        if C.USE_BMP581:
            self.bmp = BMP581(self.bus, C.BMP_ADDR)
            if self._safe(lambda: self.bmp.init(C.BMP_OSR_P, C.BMP_OSR_T, C.BMP_IIR, C.BMP_ODR)) == 0:
                d.sensors |= self.HAS_BARO
        if C.FUSION:
            self.fusion = Fusion(C.FUSION, C.FUSION_GAIN, C.FUSION_GAIN_I)
        if C.ALTITUDE == C.ALT_KALMAN:
            self.alt = AltitudeFilter()
        if C.PDR:
            self.pdr = PDR(C.PDR_STRIDE_K)
        if C.GYRO_CAL:
            self.gcal.start(C.IMU_RATE_HZ * 2)
        else:
            self.gcal.done = True
            d.gyro_calibrated = True
        return d.sensors

    @staticmethod
    def _safe(fn):
        try:
            return fn()
        except OSError:
            return -1

    def calibrate_gyro(self):
        self.gcal.start(C.IMU_RATE_HZ * 2)
        self.data.gyro_calibrated = False

    def set_mag_calibration(self, hard_ut, soft):
        self.mcal = MagCal(hard_ut, soft)

    def reset(self):
        if C.FUSION:
            self.fusion.reset(1.5)
        if C.ALTITUDE == C.ALT_KALMAN:
            self.alt.ready = False
        if C.PDR:
            self.pdr.reset()
        self.data.q = [1.0, 0.0, 0.0, 0.0]

    def update(self, now_us=None):
        """Do whatever is due. Call as often as you can. Returns NEW_* flags."""
        now = _ticks_us() if now_us is None else now_us
        flags = 0
        d = self.data
        if C.USE_MMC5983MA and d.sensors & self.HAS_MAG:
            f = self._safe_poll(now)
            if f:
                m = remap(self.mcal.apply(f), C.MMC_AXIS_MAP)   # calibration is in sensor axes
                dt = _ticks_diff(now, self._t_mag) * 1e-6 if self._t_mag is not None else 1.0 / C.MMC_RATE_HZ
                self._t_mag = now
                d.mag = self._lpf_mag.apply(m, dt)
                self._mag_valid = True
                flags |= self.NEW_MAG
        if C.USE_ICM45686 and d.sensors & self.HAS_IMU:
            flags |= self._imu_step(now)
        if C.USE_BMP581 and d.sensors & self.HAS_BARO:
            flags |= self._baro_step(now)
        return flags

    def _safe_poll(self, now):
        try:
            return self.mmc.poll(now, _ticks_diff)
        except OSError:
            return None

    def _imu_step(self, now):
        period = 1000000 // C.IMU_RATE_HZ
        if self._t_imu is not None and _ticks_diff(now, self._t_imu) < period:
            return 0
        dt = _ticks_diff(now, self._t_imu) * 1e-6 if self._t_imu is not None else period * 1e-6
        if dt > 0.1:
            dt = period * 1e-6
        self._t_imu = now
        try:
            r = self.icm.read()
        except OSError:
            return 0
        if r is None:
            return 0
        d = self.data
        d.acc = remap(r[0], C.ICM_AXIS_MAP)
        g = remap(r[1], C.ICM_AXIS_MAP)
        d.imu_temp = r[2]
        flags = self.NEW_IMU
        if not self.gcal.done:
            if self.gcal.feed(g, d.acc):
                d.gyro_calibrated = True
                flags |= self.GYRO_CALIBRATED
                if C.FUSION:
                    self.fusion.boost_s = 1.0
        elif C.GYRO_TRACK:
            self.gcal.track(g, d.acc, dt)
        d.gyr = [g[i] - self.gcal.bias[i] for i in range(3)]
        d.acc = self._lpf_acc.apply(d.acc, dt)
        d.gyr = self._lpf_gyr.apply(d.gyr, dt)
        if not C.FUSION:
            return flags

        m = None
        if C.FUSION_USE_MAG and C.USE_MMC5983MA and self._mag_valid:
            m = d.mag
            d.mag_rejected = False
            if C.MAG_FIELD_UT > 0:
                n = norm(d.mag)
                if n < 0.75 * C.MAG_FIELD_UT or n > 1.25 * C.MAG_FIELD_UT:
                    m, d.mag_rejected = None, True
        self.fusion.update([x * DEG2RAD for x in d.gyr], d.acc, m, dt)
        d.q = list(self.fusion.q)
        d.roll, d.pitch, d.yaw = q_to_euler(d.q)
        d.heading = (0.0 - d.yaw) % 360.0

        if C.ALTITUDE == C.ALT_KALMAN or C.PDR:
            up = vertical_accel(d.q, d.acc)
            if C.ALTITUDE == C.ALT_KALMAN:
                if self.fusion.boost_s <= 0:
                    self.alt.predict(up, dt)
                if self.alt.ready:
                    d.altitude, d.vspeed = self.alt.x[0], self.alt.x[1]
            if C.PDR and self.pdr.update(up, d.heading * DEG2RAD, dt):
                p = self.pdr
                d.east, d.north, d.distance, d.steps, d.cadence = p.east, p.north, p.distance, p.steps, p.cadence
                flags |= self.NEW_STEP
        return flags

    def _baro_step(self, now):
        period = 1000000 // C.BARO_RATE_HZ
        if self._t_baro is not None and _ticks_diff(now, self._t_baro) < period:
            return 0
        dt = _ticks_diff(now, self._t_baro) * 1e-6 if self._t_baro is not None else 1.0
        self._t_baro = now
        try:
            r = self.bmp.read()
        except OSError:
            return 0
        if r is None:
            return 0
        pa, tc = r
        if C.BARO_LPF_HZ > 0 and self._p_lp is not None and dt < 1.0:
            rc = 1 / (2 * 3.141592653589793 * C.BARO_LPF_HZ)
            self._p_lp += dt / (rc + dt) * (pa - self._p_lp)
        else:
            self._p_lp = pa
        d = self.data
        d.pressure, d.baro_temp = self._p_lp, tc
        h = pressure_to_altitude(self._p_lp, C.SEA_LEVEL_PA)
        if C.ALTITUDE == C.ALT_KALMAN:
            if self.fusion.boost_s <= 0 and d.gyro_calibrated:
                self.alt.correct(h)
            if not self.alt.ready:
                d.altitude = h
        elif C.ALTITUDE == C.ALT_BARO:
            d.altitude = h
        return self.NEW_BARO
