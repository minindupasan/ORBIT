"""Orientation fusion: gyro (rad/s) + accel (+ mag) -> quaternion board -> earth.

COMPLEMENTARY  gyro integration nudged toward measured gravity / north.
MAHONY         PI feedback on the direction error; the I term learns gyro bias.
MADGWICK       gradient-descent correction with a single gain (beta).
"""
import math
from .maths import (norm, normalized, cross, q_normalize, q_mul, q_rotate, q_rotate_inv,
                    q_from_axis_angle, q_integrate)

NONE, COMPLEMENTARY, MAHONY, MADGWICK = 0, 1, 2, 3
_BOOST = 25.0


def _field_reference(q, m):
    h = q_rotate(q, m)
    return math.sqrt(h[0] * h[0] + h[1] * h[1]), h[2]


class Fusion:
    def __init__(self, algorithm=MADGWICK, gain=0.08, gain_i=0.0):
        self.algorithm, self.gain, self.gain_i = algorithm, gain, gain_i
        self.reset(1.5)

    def reset(self, seconds=1.5):
        self.q = [1.0, 0.0, 0.0, 0.0]
        self.bias = [0.0, 0.0, 0.0]
        self.boost_s = seconds

    def update(self, gyr, acc, mag, dt):
        if dt <= 0 or dt > 0.5:
            return
        k = self.gain
        if self.boost_s > 0:
            k *= _BOOST
            self.boost_s -= dt
        alg = self.algorithm
        if alg == COMPLEMENTARY:
            self._complementary(gyr, acc, mag, k, dt)
        elif alg == MAHONY:
            self._mahony(gyr, acc, mag, k, dt)
        elif alg == MADGWICK:
            self._madgwick(gyr, acc, mag, k, dt)
        else:
            q_integrate(self.q, gyr, dt)

    def _complementary(self, w, acc, mag, k, dt):
        q = self.q
        q_integrate(q, w, dt)
        a = normalized(acc)
        if a:
            ae = q_rotate(q, a)
            axis = cross(ae, [0.0, 0.0, 1.0])
            s = norm(axis)
            if s > 1e-6:
                step = math.atan2(s, ae[2]) * min(1.0, k * dt)
                self.q = q = q_mul(q_from_axis_angle([axis[0] / s, axis[1] / s, axis[2] / s], step), q)
        if mag:
            me = q_rotate(q, mag)
            if me[0] * me[0] + me[1] * me[1] > 1e-12:
                err = math.atan2(me[1], me[0])
                self.q = q = q_mul(q_from_axis_angle([0.0, 0.0, 1.0], -err * min(1.0, k * dt)), q)
        q_normalize(self.q)

    def _mahony(self, gyr, acc, mag, kp, dt):
        q = self.q
        e = [0.0, 0.0, 0.0]
        a = normalized(acc)
        if a:
            v = [2 * (q[1] * q[3] - q[0] * q[2]), 2 * (q[0] * q[1] + q[2] * q[3]), 1 - 2 * (q[1] * q[1] + q[2] * q[2])]
            e = cross(a, v)
            m = normalized(mag) if mag else None
            if m:
                bx, bz = _field_reference(q, m)
                em = cross(m, q_rotate_inv(q, [bx, 0.0, bz]))
                e = [e[i] + em[i] for i in range(3)]
        w = [0.0, 0.0, 0.0]
        for i in range(3):
            if self.gain_i > 0:
                self.bias[i] += self.gain_i * e[i] * dt
            w[i] = gyr[i] + kp * e[i] + self.bias[i]
        q_integrate(q, w, dt)

    def _madgwick(self, gyr, acc, mag, beta, dt):
        q = self.q
        qd = [0.5 * c for c in q_mul(q, [0.0, gyr[0], gyr[1], gyr[2]])]
        a = normalized(acc)
        if a:
            q0, q1, q2, q3 = q
            fg = [2 * (q1 * q3 - q0 * q2) - a[0],
                  2 * (q0 * q1 + q2 * q3) - a[1],
                  2 * (0.5 - q1 * q1 - q2 * q2) - a[2]]
            J = [[-2 * q2, 2 * q3, -2 * q0, 2 * q1],
                 [2 * q1, 2 * q0, 2 * q3, 2 * q2],
                 [0.0, -4 * q1, -4 * q2, 0.0]]
            g = [sum(J[r][c] * fg[r] for r in range(3)) for c in range(4)]
            m = normalized(mag) if mag else None
            if m:
                bx, bz = _field_reference(q, m)
                fb = [2 * bx * (0.5 - q2 * q2 - q3 * q3) + 2 * bz * (q1 * q3 - q0 * q2) - m[0],
                      2 * bx * (q1 * q2 - q0 * q3) + 2 * bz * (q0 * q1 + q2 * q3) - m[1],
                      2 * bx * (q0 * q2 + q1 * q3) + 2 * bz * (0.5 - q1 * q1 - q2 * q2) - m[2]]
                Jb = [[-2 * bz * q2, 2 * bz * q3, -4 * bx * q2 - 2 * bz * q0, -4 * bx * q3 + 2 * bz * q1],
                      [-2 * bx * q3 + 2 * bz * q1, 2 * bx * q2 + 2 * bz * q0, 2 * bx * q1 + 2 * bz * q3, -2 * bx * q0 + 2 * bz * q2],
                      [2 * bx * q2, 2 * bx * q3 - 4 * bz * q1, 2 * bx * q0 - 4 * bz * q2, 2 * bx * q1]]
                for c in range(4):
                    g[c] += sum(Jb[r][c] * fb[r] for r in range(3))
            n = math.sqrt(sum(x * x for x in g))
            if n > 1e-9:
                qd = [qd[i] - beta * g[i] / n for i in range(4)]
        for i in range(4):
            q[i] += qd[i] * dt
        q_normalize(q)
