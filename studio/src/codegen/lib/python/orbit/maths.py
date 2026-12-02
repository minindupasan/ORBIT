"""Small vector / quaternion helpers. q = [w, x, y, z], board -> earth (X north, Y west, Z up)."""
import math

PI = math.pi
DEG2RAD = PI / 180
RAD2DEG = 180 / PI
G = 9.80665


def norm(v):
    return math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])


def normalized(v):
    n = norm(v)
    if n < 1e-12:
        return None
    return [v[0] / n, v[1] / n, v[2] / n]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def q_normalize(q):
    n = math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3])
    if n > 1e-12:
        for i in range(4):
            q[i] /= n
    return q


def q_mul(a, b):
    return [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
            a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
            a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
            a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]]


def q_rotate(q, v):
    w, x, y, z = q
    return [(1 - 2 * (y * y + z * z)) * v[0] + 2 * (x * y - w * z) * v[1] + 2 * (x * z + w * y) * v[2],
            2 * (x * y + w * z) * v[0] + (1 - 2 * (x * x + z * z)) * v[1] + 2 * (y * z - w * x) * v[2],
            2 * (x * z - w * y) * v[0] + 2 * (y * z + w * x) * v[1] + (1 - 2 * (x * x + y * y)) * v[2]]


def q_rotate_inv(q, v):
    return q_rotate([q[0], -q[1], -q[2], -q[3]], v)


def q_from_axis_angle(axis, angle):
    s = math.sin(0.5 * angle)
    return [math.cos(0.5 * angle), axis[0] * s, axis[1] * s, axis[2] * s]


def q_integrate(q, w, dt):
    th = norm(w) * dt
    if th < 1e-8:
        d = [1.0, 0.5 * w[0] * dt, 0.5 * w[1] * dt, 0.5 * w[2] * dt]
    else:
        s = math.sin(0.5 * th) / (th / dt)
        d = [math.cos(0.5 * th), w[0] * s, w[1] * s, w[2] * s]
    r = q_normalize(q_mul(q, d))
    q[0], q[1], q[2], q[3] = r


def q_to_euler(q):
    """(roll, pitch, yaw) in degrees; yaw counter-clockwise from north."""
    w, x, y, z = q
    sp = max(-1.0, min(1.0, 2 * (w * y - z * x)))
    return (math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * RAD2DEG,
            math.asin(sp) * RAD2DEG,
            math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * RAD2DEG)


def remap(v, m):
    """Axis remap: m = (+-1..3, ...), out[i] = sign * v[|m[i]|-1]."""
    return [(1 if m[i] > 0 else -1) * v[abs(m[i]) - 1] for i in range(3)]


class LowPass3:
    """First-order low-pass on a 3-vector. fc <= 0 passes through."""

    def __init__(self, fc):
        self.fc = fc
        self.y = None

    def apply(self, v, dt):
        if self.fc <= 0:
            return v
        if self.y is None:
            self.y = list(v)
            return v
        rc = 1 / (2 * PI * self.fc)
        a = dt / (rc + dt)
        for i in range(3):
            self.y[i] += a * (v[i] - self.y[i])
        return list(self.y)
