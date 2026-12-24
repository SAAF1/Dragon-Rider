"""Bodies as smooth-blended signed distance fields on a grid, turned into one continuous mesh.

Every shape is written for the left half (x >= 0) and mirrored, so a creature is symmetric until it is posed.
"""
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy.ndimage import map_coordinates
from skimage.measure import marching_cubes

FAR = 1.0
POOL = ThreadPoolExecutor(4)


def lookup(volume, at, mode):
    """map_coordinates on all cores. at: (3, n)."""
    if at.shape[1] < 100000:
        return map_coordinates(volume, at, order=1, mode=mode)
    return np.concatenate(list(POOL.map(lambda c: map_coordinates(volume, c, order=1, mode=mode), np.array_split(at, 8, axis=1))))


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def rot_x(deg):
    a = np.radians(deg)
    return np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])


def rot_y(deg):
    a = np.radians(deg)
    return np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])


def rot_z(deg):
    a = np.radians(deg)
    return np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])


def catmull(points, per=8):
    """Smooth curve through the rows of points (any number of columns)."""
    p = np.asarray(points, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for i in range(1, len(p) - 2):
        t = np.linspace(0, 1, per, endpoint=False)[:, None]
        a, b, c, d = p[i - 1:i + 3]
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3))
    return np.vstack([*out, p[-2][None]])


class Field:
    """Signed distance samples on a grid over lo..hi. Negative is inside."""

    def __init__(self, lo, hi, step):
        self.lo, self.step = np.array(lo, float), step
        self.n = np.ceil((np.array(hi) - self.lo) / step).astype(int) + 1
        self.d = np.full(self.n, FAR, np.float32)
        self.axes = [self.lo[i] + np.arange(self.n[i]) * step for i in range(3)]

    def _box(self, lo, hi):
        a = np.clip(np.floor((np.asarray(lo) - self.lo) / self.step).astype(int), 0, self.n)
        b = np.clip(np.ceil((np.asarray(hi) - self.lo) / self.step).astype(int) + 1, 0, self.n)
        s = tuple(slice(i, j) for i, j in zip(a, b))
        x, y, z = np.meshgrid(*(self.axes[i][s[i]] for i in range(3)), indexing="ij", sparse=True)
        return s, x.astype(np.float32), y.astype(np.float32), z.astype(np.float32)

    def _blend(self, s, d, k, cut):
        a = self.d[s]
        if a.size == 0:
            return
        d = np.broadcast_to(d, a.shape).astype(np.float32)
        if cut:  # smooth subtraction
            h = np.maximum(k - np.abs(-d - a), 0) / k
            self.d[s] = np.maximum(a, -d) + h * h * k / 4
        else:
            h = np.maximum(k - np.abs(a - d), 0) / k
            self.d[s] = np.minimum(a, d) - h * h * k / 4

    def cone(self, a, b, ra, rb, k=0.02, squash=None, cut=False):
        """Limb segment with round ends. squash=(axis vector, factor) flattens it along that axis."""
        a, b = np.asarray(a, float), np.asarray(b, float)
        pad = max(ra, rb) * (1 / min(1, squash[1]) if squash else 1) + k * 1.5 + 2 * self.step
        s, x, y, z = self._box(np.minimum(a, b) - pad, np.maximum(a, b) + pad)
        ab = b - a
        px, py, pz = x - a[0], y - a[1], z - a[2]
        t = np.clip((px * ab[0] + py * ab[1] + pz * ab[2]) / max(ab @ ab, 1e-9), 0, 1)
        qx, qy, qz = px - t * ab[0], py - t * ab[1], pz - t * ab[2]
        q2 = qx * qx + qy * qy + qz * qz
        if squash:
            ax = unit(squash[0])
            along = qx * ax[0] + qy * ax[1] + qz * ax[2]
            q2 = q2 + along * along * (1 / squash[1] ** 2 - 1)
        t = t * t * (3 - 2 * t) if squash is None else t
        self._blend(s, np.sqrt(q2) - (ra + (rb - ra) * t), k, cut)
        return self

    def chain(self, points, k=0.02, per=5, squash=None, cut=False):
        """Smooth limb through rows of (x, y, z, radius)."""
        c = catmull(points, per)
        for p, q in zip(c[:-1], c[1:]):
            self.cone(p[:3], q[:3], p[3], q[3], k if p is c[0] else min(k, 0.004), squash, cut)
        return self

    def group(self, other, k=0.02, cut=False):
        """Blend another field of the same grid into this one."""
        self._blend(tuple(slice(None) for _ in range(3)), other.d, k, cut)
        return self

    def blank(self):
        f = object.__new__(Field)
        f.lo, f.step, f.n, f.axes = self.lo, self.step, self.n, self.axes
        f.d = np.full(self.n, FAR, np.float32)
        return f

    def blob(self, centre, radii, turn=None, k=0.02, cut=False):
        """Ellipsoid. turn is a 3x3 rotation from local to world."""
        c, r = np.asarray(centre, float), np.asarray(radii, float)
        pad = r.max() + k * 1.5 + 2 * self.step
        s, x, y, z = self._box(c - pad, c + pad)
        m = np.eye(3) if turn is None else np.asarray(turn).T
        px, py, pz = x - c[0], y - c[1], z - c[2]
        q = [m[i, 0] * px + m[i, 1] * py + m[i, 2] * pz for i in range(3)]
        k0 = np.sqrt(sum((q[i] / r[i]) ** 2 for i in range(3)))
        k1 = np.sqrt(sum((q[i] / r[i] ** 2) ** 2 for i in range(3)))
        self._blend(s, k0 * (k0 - 1) / np.maximum(k1, 1e-6), k, cut)
        return self

    def loft(self, stations, k=0.02, power=2.2):
        """Trunk along y from rows of (y, top z, bottom z, half width, height of the widest point 0..1)."""
        c = catmull(np.asarray(stations, float), 10)
        c = c[np.argsort(c[:, 0])]
        lo, hi = c.min(0), c.max(0)
        w = c[:, 3].max()
        pad = 0.06
        s, x, y, z = self._box((-w - pad, lo[0] - pad, lo[2] - pad), (w + pad, hi[0] + pad, hi[1] + pad))
        yy = np.clip(y, lo[0], hi[0])
        top, bottom, half, mid = (np.interp(yy, c[:, 0], c[:, i]).astype(np.float32) for i in range(1, 5))
        centre = bottom + (top - bottom) * mid
        up = z > centre
        hz = np.where(up, top - centre, centre - bottom)
        rx, rz = np.abs(x) / half, np.abs(z - centre) / np.maximum(hz, 1e-4)
        r = (rx ** power + rz ** power) ** (1 / power)
        # Dividing by the gradient turns the implicit value into a usable distance.
        gx = (rx / np.maximum(r, 1e-4)) ** (power - 1) / half
        gz = (rz / np.maximum(r, 1e-4)) ** (power - 1) / np.maximum(hz, 1e-4)
        d = (r - 1) / np.maximum(np.sqrt(gx * gx + gz * gz), 1e-3)
        d = np.maximum(d, -np.minimum(half, hz))
        over = np.abs(y - yy)
        self._blend(s, np.where(over > 0, np.sqrt(np.maximum(d, 0) ** 2 + over ** 2), d), k, False)
        return self

    def displace(self, fn):
        """Add fn(points) where the surface is near. fn takes (n, 3) and returns metres outward."""
        near = np.abs(self.d) < 0.05
        i = np.argwhere(near)
        self.d[near] -= fn(self.lo + i * self.step).astype(np.float32)
        return self

    def __call__(self, p):
        """Interpolated distance at (n, 3) points; x is mirrored."""
        q = np.array(p, float)
        q[:, 0] = np.abs(q[:, 0])
        q = (q - self.lo) / self.step
        return lookup(self.d, q.T, "nearest")

    def normal(self, p, e=None):
        e = e or self.step
        g = np.stack([self(p + np.eye(3)[i] * e) - self(p - np.eye(3)[i] * e) for i in range(3)], 1)
        return unit(g)

    def snap(self, p, rounds=4):
        """Move points onto the surface along the gradient."""
        p = np.array(p, float)
        for _ in range(rounds):
            p -= self.normal(p) * self(p)[:, None] * 0.9
        return p

    def cast(self, origin, direction, reach=0.6):
        """First surface points hit by rays that start outside."""
        o, d = np.atleast_2d(origin).astype(float), unit(np.atleast_2d(direction))
        o, d = np.broadcast_arrays(o, d)
        t = np.zeros(len(o))
        for _ in range(80):
            t = np.minimum(t + np.clip(self(o + d * t[:, None]), 0.0, 0.05) * 0.7, reach)
        return self.snap(o + d * t[:, None], 2)

    def occlusion(self, p, n, reach=0.12, seed=1):
        """0 (buried) to 1 (open), from short cones over the hemisphere."""
        rng = np.random.default_rng(seed)
        dirs = unit(rng.normal(size=(12, 3)))
        total, weight = np.zeros(len(p)), np.zeros(len(p))
        for d in dirs:
            v = np.where((n @ d)[:, None] < 0, -d, d)
            cos = (n * v).sum(1)
            open_ = np.ones(len(p))
            for t in np.geomspace(0.06, 1, 5) * reach:
                open_ = np.minimum(open_, np.clip(self(p + n * self.step + v * t) / (t * 0.5) + 0.25, 0, 1))
            total += open_ * cos
            weight += cos
        return total / weight

    def mesh(self):
        """(vertices, triangles) for both halves, welded on the centre line. The grid must start at x < 0."""
        d = self.d
        v, f, _, _ = marching_cubes(d, 0, spacing=(self.step,) * 3)
        return v + self.lo, f


def mirrored_grid(half_width, y, z, step):
    """Field whose x = 0 plane falls on a sample, so evaluating at |x| is exact on both halves."""
    cells = int(np.ceil(half_width / step))
    return Field((-cells * step, y[0], z[0]), (cells * step, y[1], z[1]), step)


def finish(field):
    """Copy the left half over the right."""
    c = (field.n[0] - 1) // 2
    field.d[:c] = field.d[:c:-1]
    return field
