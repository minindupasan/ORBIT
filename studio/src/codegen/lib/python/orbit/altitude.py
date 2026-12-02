"""Altitude Kalman filter: state [height m, vertical speed m/s, accel bias m/s^2].
Predicts with earth-frame vertical acceleration, corrects with barometric altitude."""
from .maths import q_rotate, G


class AltitudeFilter:
    def __init__(self, sigma_acc=0.35, sigma_bias=0.002, sigma_baro=0.25):
        self.sa, self.sb, self.sh = sigma_acc, sigma_bias, sigma_baro
        self.x = [0.0, 0.0, 0.0]
        self.P = [[0.0] * 3 for _ in range(3)]
        self.ready = False

    def _reset(self, h):
        self.x = [h, 0.0, 0.0]
        self.P = [[1.0, 0.0, 0.0], [0.0, 0.5, 0.0], [0.0, 0.0, 0.05]]
        self.ready = True

    def predict(self, a, dt):
        if not self.ready or dt <= 0 or dt > 0.5:
            return
        h2 = 0.5 * dt * dt
        u = a - self.x[2]
        self.x[0] += self.x[1] * dt + u * h2
        self.x[1] += u * dt
        F = [[1.0, dt, -h2], [0.0, 1.0, -dt], [0.0, 0.0, 1.0]]
        P = self.P
        FP = [[sum(F[i][m] * P[m][j] for m in range(3)) for j in range(3)] for i in range(3)]
        N = [[sum(FP[i][m] * F[j][m] for m in range(3)) for j in range(3)] for i in range(3)]
        g = (h2, dt)
        qa = self.sa * self.sa
        for i in range(2):
            for j in range(2):
                N[i][j] += g[i] * g[j] * qa
        N[2][2] += self.sb * self.sb * dt
        self.P = N

    def correct(self, h):
        if not self.ready:
            self._reset(h)
            return
        y = h - self.x[0]
        if y > 20.0 or y < -20.0:
            self._reset(h)
            return
        P = self.P
        S = P[0][0] + self.sh * self.sh
        K = [P[0][0] / S, P[1][0] / S, P[2][0] / S]
        row0 = list(P[0])
        for i in range(3):
            self.x[i] += K[i] * y
            for j in range(3):
                P[i][j] -= K[i] * row0[j]


def vertical_accel(q, acc_g):
    """Earth-frame vertical acceleration in m/s^2 (gravity removed, up positive)."""
    return (q_rotate(q, acc_g)[2] - 1.0) * G
