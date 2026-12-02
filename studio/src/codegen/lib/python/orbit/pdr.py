"""Pedestrian dead reckoning: step detection on vertical acceleration,
Weinberg stride length L = K * (a_max - a_min)^(1/4), heading averaged over the step."""
import math
from .maths import PI


class PDR:
    LPF_HZ = 3.0

    def __init__(self, stride_k=0.45):
        self.stride_k = stride_k if stride_k > 0 else 0.45
        self.thresh_hi, self.thresh_lo = 1.0, -0.8       # m/s^2
        self.min_step_s, self.max_step_s = 0.25, 2.0
        self.reset()

    def reset(self):
        self.lp = self.t = self.t_last = 0.0
        self.peak = self.valley = self.prev_valley = 0.0
        self.hx = self.hy = 0.0
        self.in_peak = False
        self.east = self.north = self.distance = self.last_stride = self.cadence = 0.0
        self.steps = 0

    def update(self, a, heading_rad, dt):
        """a: vertical accel m/s^2, heading clockwise from north. Returns True on a step."""
        if dt <= 0 or dt > 0.5:
            return False
        rc = 1 / (2 * PI * self.LPF_HZ)
        self.lp += dt / (rc + dt) * (a - self.lp)
        self.t += dt
        self.hx += math.sin(heading_rad)
        self.hy += math.cos(heading_rad)
        if not self.in_peak:
            if self.lp < self.valley:
                self.valley = self.lp
            if self.lp > self.thresh_hi:
                self.in_peak, self.peak, self.prev_valley = True, self.lp, self.valley
            return False
        if self.lp > self.peak:
            self.peak = self.lp
        if self.lp > self.thresh_lo:
            return False
        self.in_peak = False
        self.valley = self.lp
        since = self.t - self.t_last
        if since < self.min_step_s:
            return False
        self.t_last = self.t
        swing = max(0.0, self.peak - min(self.prev_valley, self.lp))
        L = self.stride_k * math.sqrt(math.sqrt(swing))
        h = math.atan2(self.hx, self.hy)
        self.hx = self.hy = 0.0
        self.east += L * math.sin(h)
        self.north += L * math.cos(h)
        self.distance += L
        self.last_stride = L
        self.steps += 1
        self.cadence = 60.0 / since if since < self.max_step_s else 0.0
        return True
