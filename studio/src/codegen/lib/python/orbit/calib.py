"""Calibration helpers: gyro bias and compass hard/soft iron."""
import math


class GyroCal:
    def __init__(self):
        self.bias = [0.0, 0.0, 0.0]
        self.done = False
        self.start(400)

    def start(self, samples=400, still_dps=0.6):
        self.need = max(10, samples)
        self.still = still_dps if still_dps > 0 else 0.6
        self.done = False
        self._clear()

    def _clear(self):
        self.n = 0
        self.sum = [0.0, 0.0, 0.0]
        self.sq = [0.0, 0.0, 0.0]

    def feed(self, g, a):
        """Raw gyro dps + accel g. Returns True the moment a bias is accepted."""
        if self.done:
            return False
        an = math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])
        if an < 0.9 or an > 1.1:
            self._clear()
            return False
        for i in range(3):
            self.sum[i] += g[i]
            self.sq[i] += g[i] * g[i]
        self.n += 1
        if self.n < self.need:
            return False
        worst = 0.0
        for i in range(3):
            m = self.sum[i] / self.n
            v = self.sq[i] / self.n - m * m
            worst = max(worst, math.sqrt(v) if v > 0 else 0.0)
        if worst > self.still:
            self._clear()
            return False
        self.bias = [s / self.n for s in self.sum]
        self.done = True
        return True

    def track(self, g, a, dt):
        an = math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])
        r = [g[i] - self.bias[i] for i in range(3)]
        if abs(an - 1.0) > 0.03 or max(abs(x) for x in r) > 1.5:
            return
        k = dt / 20.0
        for i in range(3):
            self.bias[i] += k * r[i]


class MagCal:
    def __init__(self, hard=(0.0, 0.0, 0.0), soft=(1.0, 1.0, 1.0)):
        self.hard, self.soft = list(hard), list(soft)

    def apply(self, v):
        return [(v[i] - self.hard[i]) * self.soft[i] for i in range(3)]


class MagCollector:
    """Rotate the board through every orientation, then solve()."""

    def __init__(self):
        self.min = [1e9] * 3
        self.max = [-1e9] * 3
        self.n = 0

    def add(self, f):
        for i in range(3):
            self.min[i] = min(self.min[i], f[i])
            self.max[i] = max(self.max[i], f[i])
        self.n += 1

    def solve(self):
        """Return a MagCal, or None if an axis was not covered."""
        r = [0.5 * (self.max[i] - self.min[i]) for i in range(3)]
        avg = sum(r) / 3
        if any(x < 8.0 or x < 0.4 * avg for x in r):
            return None
        return MagCal([0.5 * (self.max[i] + self.min[i]) for i in range(3)], [avg / x for x in r])
