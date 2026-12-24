"""Skarhold kit (plate 10). Every function adds one asset to a Kit at the level of detail the Kit was made for.

Buildings stand on z = 0 with the front gable towards -Y. Decks have their walking surface at z = 0, the cliff on +Y.
"""
import math

import numpy as np
from mathutils import Vector

PI = math.pi


# --- roofs ----------------------------------------------------------------------------------------------------------
class Roof:
    """The shape of a two-sided roof: a sagging ridge with ends that rise and push outwards like a ship's prow."""

    def __init__(self, width, length, wall, rise, eave=0.9, gable=1.0, sag=0.35, prow=0.5):
        self.half, self.length, self.wall, self.rise = width / 2 + eave, length, wall, rise
        self.width, self.gable, self.sag, self.prow = width, gable, sag, prow
        self.slope = math.hypot(self.half, rise)
        self.top = wall + rise

    def ridge(self, s):
        """Ridge height at s from -1 (front) to 1 (back)."""
        return self.top - self.sag * (1 - s * s)

    def point(self, side, t, s, lift=0.0):
        """t runs from 0 at the ridge to 1 at the eave. lift is measured out of the roof surface."""
        z = self.ridge(s) - t * self.rise * (self.half / (self.width / 2)) * 0.92 - math.sin(PI * t) * 0.18
        y = s * (self.length / 2 + self.gable + self.prow * (1 - t) * abs(s) ** 6)
        n = Vector((side * self.rise, 0, self.half)).normalized()
        return Vector((side * t * self.half, y, z)) + n * lift

    def under(self, x, s=0.0):
        """Height of the underside above a point x across the building."""
        return self.point(1, min(abs(x) / self.half, 1), s).z - 0.12


def courses(kit, roof, strip, r, exposure, column, thick, rows_in_strip=1, u_scale=1.0, moss=0.5, holes=()):
    """Overlapping roof courses, each a real step with a ragged lower edge."""
    lod = kit.lod
    n = max(3, round(roof.slope / exposure))
    if lod == 1:
        n = max(3, n // 2) if rows_in_strip > 1 else n
    if lod == 2:
        n = max(2, round(n / rows_in_strip)) if rows_in_strip > 1 else 2
    cols = {0: max(4, round(roof.length / column)), 1: 6, 2: 4}[lod]
    v0, v1 = kit.bands[strip]
    ss = np.linspace(-1, 1, cols + 1)
    ys = [roof.point(1, 0.5, s).y for s in ss]
    for side in (-1, 1):
        for c in range(n):
            t0, t1 = c / n, (c + 1) / n
            if lod < 2 and rows_in_strip > 1:
                k = int(r.integers(rows_in_strip)) if lod == 0 else 0
                rows = 1 if lod == 0 else 2
                h = (v1 - v0) / rows_in_strip
                band = (v0 + h * k, v0 + h * (k + rows))
            else:
                band = (v0, v1)
            if lod == 0 and rows_in_strip > 1:
                shingles(kit, roof, side, t0, t1, n, band, column * 0.6, thick, u_scale, moss, r, last=c == n - 1)
                continue
            u = [y / u_scale + c * 1.37 for y in ys]
            wild = 1.0 if lod == 0 else 0.0
            edge = [t1 + (0.35 + r.uniform(-0.8, 1.0) * wild) * 0.28 / n for _ in ss] if c < n - 1 else [t1 + r.uniform(-0.06, 0.1) / n * wild for _ in ss]
            lift = [thick * (1 + r.uniform(-0.3, 0.3) * wild) for _ in ss]
            tint = [[0.5 + r.uniform(-0.13, 0.13) * (wild or 0.4) for _ in ss] for _ in range(3)]
            grid = [[roof.point(side, t0, s, 0.02) for s in ss]]
            v = [1.0]
            grid.append([roof.point(side, e, s, l) for e, s, l in zip(edge, ss, lift)])
            v.append(0.06)
            kit.sheet_grid(grid, band, u, v, moss=moss, tint=tint, smooth=rows_in_strip == 1, flip=side > 0)
            if kit.sheet == "house" and rows_in_strip == 1:
                fringe(kit, roof, side, ss, edge, lift, r, thick=c == n - 1)
            if lod < 2:
                lip = [grid[-1], [roof.point(side, e - 0.01, s, -0.04) for e, s in zip(edge, ss)]]
                kit.sheet_grid(lip, band, u, [0.2, 0.02], moss=0, tint=0.32, smooth=False, flip=side > 0)
    # Closed ends: the thickness of the roof seen on the gable.
    if lod < 2:
        for side in (-1, 1):
            for s in (-1, 1):
                a, b = roof.point(side, 0, s, thick), roof.point(side, 1, s, thick)
                c_, d = roof.point(side, 1, s, -0.1), roof.point(side, 0, s, -0.1)
                order = (a, b, c_, d) if side * s > 0 else (b, a, d, c_)
                kit.quad(order, strip, r, tint=0.35)
    if rows_in_strip > 1 and lod == 0:  # Boards under the shingles, which show where one is missing.
        some = np.linspace(-1, 1, 5)
        for side in (-1, 1):
            grid = [[roof.point(side, t, s, 0.0) for s in some] for t in (0, 0.33, 0.67, 1)]
            kit.sheet_grid(grid, kit.lane("wood", r), [roof.point(1, 0.5, s).y for s in some], [1, 0.67, 0.33, 0], tint=0.24, smooth=False, flip=side > 0)
    # The underside, so nobody sees through the eaves.
    for side in (-1, 1):
        ts, some = (0, 0.33, 0.67, 1) if lod < 2 else (0, 1), np.linspace(-1, 1, (5, 4, 2)[lod])
        low = [[roof.point(side, t, s, -0.09) for s in some] for t in ts]
        kit.sheet_grid(low, kit.lane("wood", r), [roof.point(1, 0.5, s).y for s in some], [1 - t for t in ts], tint=0.2, smooth=False, flip=side < 0)


def fringe(kit, roof, side, ss, edge, lift, r, thick):
    """Loose stalks along the lower edge of a course of thatch, which would otherwise end like cut card."""
    v0, v1 = kit.bands["thatch"]
    s = -0.995
    while s < 0.995:
        s += r.uniform(0.6, 1.4) * (0.05 if thick else 0.11) * 2 / roof.length
        t, h = float(np.interp(s, ss, edge)), float(np.interp(s, ss, lift))
        long, wide, lean = r.uniform(0.05, 0.17), r.uniform(0.006, 0.02), r.uniform(-0.05, 0.05)
        up = r.uniform(-0.5, 0.15) * h
        a = roof.point(side, t - 0.03, s, h * r.uniform(0.35, 1.0))
        d = (roof.point(side, t + 0.05, s, h * 0.4 + up) - a).normalized()
        b = a + d * (long + 0.05) + Vector((0, lean, -0.25 * long))
        w = Vector((0, wide / 2, 0))
        u = r.uniform(0, 1)
        f = (0, 1, 2) if side < 0 else (2, 1, 0)
        q = [(u, v0 + (v1 - v0) * 0.9), (u, v0 + (v1 - v0) * 0.8), (u + wide / kit.metres, v0 + (v1 - v0) * 0.9)]
        kit.add([a - w, b, a + w], [f], [[q[i] for i in f]], False, 0.0, 0.5 + r.uniform(-0.16, 0.24))


def shingles(kit, roof, side, t0, t1, n, band, width, thick, u_scale, moss, r, last):
    """One course laid in separate pieces of two or three shingles, each with its own length, lift and tint."""
    s = -1.0
    while s < 1 - 1e-3:
        step = width * r.uniform(0.6, 1.3) * 2 / roof.length
        e = 1.0 if s + step * 1.4 > 1 else s + step
        if r.random() < 0.012:
            s = e
            continue
        low = t1 + r.uniform(0.04, 0.3) / n * (0.4 if last else 1)
        lift, twist = thick * r.uniform(0.75, 1.5), thick * r.uniform(-0.35, 0.35)
        gap = 0.012 / roof.length
        a, b = roof.point(side, t0, s + gap, 0.015), roof.point(side, t0, e - gap, 0.015)
        c, d = roof.point(side, low, e - gap, lift + twist), roof.point(side, low, s + gap, lift - twist)
        c2, d2 = roof.point(side, low, e - gap, -0.03), roof.point(side, low, s + gap, -0.03)
        u0 = r.uniform(0, 1)
        u1 = u0 + (b - a).length / u_scale / kit.metres
        v0, v1 = band
        tint = 0.52 + r.normal() * 0.09
        quads = [((a, b, c, d), [(u0, v1), (u1, v1), (u1, v0), (u0, v0)], tint), ((d, c, c2, d2), [(u0, v0 + 0.004), (u1, v0 + 0.004), (u1, v0), (u0, v0)], 0.3)]
        for corners, uv, shade in quads:
            order = [3, 2, 1, 0] if side > 0 else [0, 1, 2, 3]
            kit.add([corners[i] for i in order], [(0, 1, 2, 3)], [[uv[i] for i in order]], False, moss, shade)
        s = e


def ridge_cap(kit, roof, r, strip, sticks=True, moss=0.6, pitch=1.5, stick=0.12):
    """A rolled ridge held down by pairs of crossed poles, as on every roof in the plate."""
    lod = kit.lod
    n = {0: 12, 1: 5, 2: 3}[lod]
    pts = [roof.point(1, 0, s, 0) + Vector((0, 0, 0.12)) for s in np.linspace(-1, 1, n)]
    kit.tube(pts, [0.3 + r.uniform(-0.04, 0.04) for _ in pts], strip, sides=6 if lod == 0 else 4, r=r, moss=moss, tint=0.45, caps=lod == 0)
    if not sticks or lod == 2:
        return
    count = round(roof.length / pitch) if lod == 0 else round(roof.length / pitch / 2)
    for s in np.linspace(-0.93, 0.93, count):
        for side in (-1, 1):
            low = roof.point(side, 0.11, s, 0.24)
            high = roof.point(-side, 0, s, 0) + Vector((-side * 0.42, r.uniform(-0.08, 0.08), 0.75 + r.uniform(-0.12, 0.12)))
            low.y += side * 0.06
            high.y += side * 0.06
            kit.beam(low, high, stick, stick, r, up=(0, 1, 0), taper=0.75, ends=lod == 0, bevel=0.2)


def bargeboards(kit, roof, r, crossed=1.5, wide=0.42):
    """Carved gable boards that follow the roof edge and cross above the ridge."""
    lod = kit.lod
    for s in (-1, 1):
        for side in (-1, 1):
            ts = [1.04, 0.55, 0.0] if lod == 0 else [1.02, 0.0]
            pts = [roof.point(side, t, s, 0.14) + Vector((0, s * (0.1 + 0.05 * side), 0)) for t in ts]
            d = (pts[-1] - pts[0]).normalized()
            tip = pts[-1] + d * crossed
            for a, b in zip(pts[:-1], pts[1:]):
                kit.beam(a, b + d * 0.05, 0.12, wide, r, up=(0, 0, 1), strip="carved", tint=0.55, ends=lod == 0)
            kit.beam(pts[-1], tip, 0.12, wide, r, strip="carved", taper=0.8, tint=0.55, ends=lod == 0)
            if lod < 2:
                curl(kit, tip, d, side, r, wide)


def curl(kit, tip, d, side, r, wide):
    """The carved beast-tail hook on the end of a crossed gable board."""
    steps = 6 if kit.lod == 0 else 3
    pts, angle, p = [Vector(tip)], math.atan2(d.z, d.x), Vector(tip)
    for i in range(steps):
        angle += side * 1.9 / steps
        p = p + Vector((math.cos(angle), 0, math.sin(angle))) * (0.95 / steps)
        pts.append(p)
    kit.tube(pts, np.linspace(wide * 0.42, 0.06, len(pts)), "wood", sides=6 if kit.lod == 0 else 4, r=r, tint=0.6, squash=0.45, up=(0, 1, 0))


def prow_head(kit, base, r, size=1.0):
    """A carved dragon's neck and head, facing -Y."""
    lod = kit.lod
    with kit.at(base, scale=size):
        neck = [(0, 1.0, -0.35), (0, 0.2, -0.05), (0, -0.55, 0.45), (0, -0.98, 1.15), (0, -0.95, 1.9), (0, -0.72, 2.5), (0, -0.85, 2.98)]
        radii = [0.34, 0.40, 0.42, 0.37, 0.32, 0.29, 0.31]
        if lod == 2:
            neck, radii = neck[1::2], radii[1::2]
        sides = {0: 12, 1: 7, 2: 4}[lod]
        kit.tube(neck, radii, "carved", sides=sides, r=r, tint=0.6, squash=0.62, up=(1, 0, 0), around=2, uv_scale=1.6)
        skull = [(0, -0.62, 2.95), (0, -1.0, 3.12), (0, -1.4, 3.1), (0, -1.85, 2.98), (0, -2.25, 2.95), (0, -2.42, 2.9)]
        width = [0.22, 0.37, 0.34, 0.23, 0.22, 0.09]
        if lod == 2:
            skull, width = skull[::2] + skull[-1:], width[::2] + width[-1:]
        kit.tube(skull, width, "wood", sides=sides, r=r, tint=0.62, squash=0.85, up=(1, 0, 0))
        if lod == 2:
            return
        kit.tube([(0, -0.95, 2.86), (0, -1.45, 2.66), (0, -1.95, 2.55), (0, -2.22, 2.6)], [0.2, 0.16, 0.13, 0.05], "wood", sides=sides, r=r, tint=0.55, squash=1.1, up=(1, 0, 0))
        for x in (-1, 1):
            kit.tube([(x * 0.2, -0.85, 3.3), (x * 0.34, -0.45, 3.55), (x * 0.38, 0.05, 3.62), (x * 0.3, 0.4, 3.85)], [0.11, 0.09, 0.06, 0.02], "wood", sides=6, r=r, tint=0.7)
            kit.tube([(x * 0.28, -0.7, 3.0), (x * 0.52, -0.42, 3.02), (x * 0.62, -0.1, 3.2)], [0.13, 0.1, 0.02], "wood", sides=5, r=r, tint=0.6, squash=0.4)
            if lod == 0:
                kit.tube([(x * 0.26, -1.15, 3.27), (x * 0.32, -1.32, 3.29), (x * 0.24, -1.52, 3.2)], [0.05, 0.1, 0.04], "wood", sides=6, r=r, tint=0.75)
                kit.rock((x * 0.3, -1.33, 3.16), (0.1, 0.13, 0.12), r, "iron", tint=0.3, moss=0)
                kit.tube([(x * 0.13, -2.2, 3.08), (x * 0.17, -2.32, 3.13), (x * 0.1, -2.42, 3.02)], [0.03, 0.07, 0.03], "wood", sides=5, r=r, tint=0.7)
                for i in range(5):
                    y = -1.45 - i * 0.18
                    kit.beam((x * (0.19 - i * 0.012), y, 2.95), (x * (0.18 - i * 0.012), y - 0.02, 2.74), 0.05, 0.07, r, taper=0.15, strip="end", tint=0.95)
        if lod == 0:
            spine = [(0.42, 0.1), (0.1, 0.75), (-0.42, 1.3), (-0.55, 1.95), (-0.35, 2.55), (-0.45, 3.1), (-0.8, 3.42)]
            for (y0, z0), (y1, z1) in zip(spine[:-1], spine[1:]):
                d = Vector((0, y1 - y0, z1 - z0))
                out = Vector((0, d.z, -d.y)).normalized()
                a = Vector((0, y0, z0)) + d * 0.5
                kit.beam(a - out * 0.42, a + out * 0.2 + d * 0.3, 0.08, 0.36, r, up=d, taper=0.2, strip="wood", tint=0.6)


# --- walls ----------------------------------------------------------------------------------------------------------
def plank_wall(kit, a, b, z0, tops, r, strip="wood", skip=(), tint=0.55):
    """Upright planks from a to b (ground points, seen from the left-hand side of a->b). tops(x) is the height at x metres."""
    a, b = Vector((*a, 0)), Vector((*b, 0))
    along = b - a
    length = along.length
    along /= length
    out = Vector((along.y, -along.x, 0))
    if kit.lod == 2 or (kit.lod == 1 and length < 3):
        cuts = [0, length / 2, length]
        kit_quads = zip(cuts[:-1], cuts[1:])
        for x0, x1 in kit_quads:
            kit.quad([a + along * x0 + Vector((0, 0, z0)), a + along * x1 + Vector((0, 0, z0)), a + along * x1 + Vector((0, 0, tops(x1))), a + along * x0 + Vector((0, 0, tops(x0)))], strip, r, tint=tint, turn=True)
        return
    # A dark backing, so no daylight shows between the planks.
    cuts = np.linspace(0, length, 5 if tops(0) != tops(length / 2) else 2)
    for x0, x1 in zip(cuts[:-1], cuts[1:]):
        back = lambda x, z: a + along * x + Vector((0, 0, z)) - out * 0.06
        kit.quad([back(x0, z0), back(x1, z0), back(x1, tops(x1) - 0.05), back(x0, tops(x0) - 0.05)], strip, r, tint=0.0, turn=True)
    x = 0.0
    wide = (0.24, 0.42) if kit.lod == 0 else (0.7, 0.9)
    while x < length - 0.05:
        w = min(r.uniform(*wide), length - x)
        mid = x + w / 2
        z1 = tops(mid)
        p = a + along * mid + out * (0.03 + r.uniform(-0.025, 0.03))
        gaps = [(s0, s1) for s0, s1, lo, hi in skip if s0 < mid < s1]
        spans = [(z0, z1)]
        for s0, s1, lo, hi in skip:
            if s0 < mid < s1:
                spans = [(z0, lo), (hi, z1)]
        for lo, hi in spans:
            if hi - lo > 0.15:
                foot = r.uniform(0, 0.06) if kit.lod == 0 else 0
                kit.beam(p + Vector((0, 0, lo + foot)), p + Vector((0, 0, hi)), w - 0.02, 0.07, r, up=out, strip=strip, tint=tint + r.uniform(-0.2, 0.24), ends=False, sides=(1, 1, 0, 1), bevel=0.25)
        x += w


def window(kit, centre, turn, r, w=0.8, h=0.9, lit=True):
    """A small shuttered opening with firelight inside, facing -Y before the turn."""
    with kit.at(centre, turn):
        kit.quad([(-w / 2, 0.0, 0), (w / 2, 0.0, 0), (w / 2, 0.0, h), (-w / 2, 0.0, h)], "glow" if lit else "iron", r, tint=0.6)
        if kit.lod == 2:
            return
        for x in (-1, 1):
            kit.beam((x * w / 2, -0.1, -0.1), (x * w / 2, -0.1, h + 0.1), 0.13, 0.2, r, up=(0, 1, 0), tint=0.6)
        for z in (0, h):
            kit.beam((-w / 2 - 0.15, -0.1, z), (w / 2 + 0.15, -0.1, z), 0.24, 0.13, r, tint=0.6)
        if kit.lod == 0:
            kit.beam((0, -0.05, 0), (0, -0.05, h), 0.07, 0.07, r, up=(0, 1, 0))
            kit.beam((-w / 2, -0.05, h / 2), (w / 2, -0.05, h / 2), 0.07, 0.07, r)
            for x in (-1, 1):
                with kit.at((x * (w / 2 + 0.08), -0.14, 0), -x * r.uniform(0.1, 0.5)):
                    for i in range(2):
                        c = x * (0.13 + i * 0.24)
                        kit.beam((c, 0, 0.02), (c, 0, h - 0.02), 0.22, 0.05, r, up=(0, 1, 0))
                    kit.beam((x * 0.02, -0.05, h * 0.75), (x * 0.46, -0.05, h * 0.75), 0.04, 0.08, r)


def door(kit, y, r, w=1.5, h=2.4, z=0.3):
    """A plank door with iron straps, a ring and carved posts, in the front gable at y."""
    lod = kit.lod
    kit.quad([(-w / 2, y - 0.02, z), (w / 2, y - 0.02, z), (w / 2, y - 0.02, z + h), (-w / 2, y - 0.02, z + h)], "wood", r, tint=0.2, turn=True)
    if lod == 2:
        return
    n = 5 if lod == 0 else 2
    for i in range(n):
        x = -w / 2 + (i + 0.5) * w / n
        kit.beam((x, y - 0.08, z + 0.03), (x, y - 0.08, z + h), w / n - 0.02, 0.08, r, up=(0, -1, 0), strip="deck", tint=0.42 + r.uniform(-0.1, 0.1), ends=False)
    for x in (-1, 1):
        kit.beam((x * (w / 2 + 0.17), y - 0.16, z - 0.2), (x * (w / 2 + 0.17), y - 0.16, z + h + 0.35), 0.34, 0.24, r, up=(0, -1, 0), strip="carved", tint=0.62)
    kit.beam((-w / 2 - 0.55, y - 0.18, z + h + 0.2), (w / 2 + 0.55, y - 0.18, z + h + 0.2), 0.3, 0.36, r, strip="carved", tint=0.62)
    if lod == 0:
        for k in (0.2, 0.78):
            kit.beam((-w / 2 + 0.05, y - 0.135, z + h * k), (w / 2 - 0.25, y - 0.135, z + h * k), 0.03, 0.1, r, strip="iron", tint=0.6)
        kit.tube([(w / 2 - 0.3 + 0.1 * math.sin(a), y - 0.16, z + 1.1 + 0.1 * math.cos(a)) for a in np.linspace(0, 2 * PI, 9)], 0.018, "iron", sides=4, r=r, caps=False)


def footing(kit, w, l, h, r, stones=True):
    """A dry-stone base."""
    x, y = w / 2 + 0.18, l / 2 + 0.18
    corners = [(-x, -y), (x, -y), (x, y), (-x, y)]
    for i in range(4):
        (ax, ay), (bx, by) = corners[i], corners[(i + 1) % 4]
        kit.quad([(ax, ay, -0.4), (bx, by, -0.4), (bx, by, h), (ax, ay, h)], "fieldstone", r, tint=0.5, moss=0.35)
        kit.quad([(ax, ay, h), (bx, by, h), (bx * 0.93, by * 0.93, h + 0.02), (ax * 0.93, ay * 0.93, h + 0.02)], "fieldstone", r, tint=0.45, moss=0.5)
        if kit.lod == 0 and stones:
            d = Vector((bx - ax, by - ay, 0))
            n = round(d.length / 0.95)
            for k in range(n + 1):
                p = Vector((ax, ay, 0)) + d * (k / n)
                size = (r.uniform(0.7, 1.15), r.uniform(0.3, 0.5), r.uniform(0.3, 0.55))
                kit.rock((p.x, p.y, r.uniform(0.02, h - 0.12)), size, r, turn=math.atan2(d.y, d.x) + r.uniform(-0.12, 0.12), moss=0.45)


def frame(kit, w, l, base, wall, roof, r, bays, front_door=True):
    """Posts, sills and plates around the plank infill."""
    lod = kit.lod
    if lod == 2:
        return
    x, y = w / 2 + 0.05, l / 2 + 0.05
    for sx in (-1, 1):
        kit.beam((sx * x, -y - 0.3, base + 0.12), (sx * x, y + 0.3, base + 0.12), 0.34, 0.34, r)
        kit.beam((sx * x, -y - 0.75, wall - 0.5), (sx * x, y + 0.75, wall - 0.5), 0.34, 0.34, r, bow=0.02)
        for k in range(bays + 1):
            py = -y + 2 * y * k / bays
            kit.post(sx * (x + 0.04), py, base, wall, 0.5 if k in (0, bays) else 0.4, r, tint=0.6)
            if lod == 0 and 0 < k < bays:
                kit.beam((sx * (x + 0.04), py, wall - 1.0), (sx * roof.half * 0.86, py, roof.point(1, 0.86, 0).z - 0.45), 0.16, 0.18, r, up=(0, 1, 0))
        if lod == 0:
            kit.beam((sx * (x + 0.08), -y, base + (wall - base) * 0.55), (sx * (x + 0.08), y, base + (wall - base) * 0.55), 0.12, 0.2, r)
    for sy in (-1, 1):
        kit.beam((-x - 0.1, sy * (y + 0.1), wall), (x + 0.1, sy * (y + 0.1), wall), 0.44, 0.5, r, tint=0.6)  # no longer, or it comes out through the thatch
        for sx in (-1, 1):
            kit.post(sx * w * 0.27, sy * (y + 0.05), base, wall, 0.36, r, tint=0.58)
        kit.beam((-x, sy * y, base + 0.12), (x, sy * y, base + 0.12), 0.34, 0.3, r)
        # A king post, braces and a collar in the gable.
        h = wall + (roof.top - wall) * 0.46
        kit.post(0, sy * (y + 0.06), h, roof.ridge(sy) - 0.3, 0.28, r)
        half = roof.half * (roof.ridge(sy) - h) / (roof.ridge(sy) - roof.point(1, 1, sy).z)
        half = half * 0.93 - 0.2
        kit.beam((-half, sy * (y + 0.08), h), (half, sy * (y + 0.08), h), 0.32, 0.36, r, tint=0.6)
        if lod == 0:  # Oak pegs where the timbers cross.
            for px, pz in [(sx * k, pz) for sx in (-1, 1) for k, pz in ((w * 0.27, wall), (x - 0.1, wall), (half * 0.55, h))] + [(0, h)]:
                kit.beam((px, sy * (y + 0.2), pz), (px, sy * (y + 0.42), pz), 0.1, 0.1, r, strip="end", tint=0.6, bevel=0.3)
        if lod == 0:
            for sx in (-1, 1):
                kit.beam((sx * x * 0.72, sy * (y + 0.09), wall + 0.1), (sx * 0.1, sy * (y + 0.09), h + 0.9), 0.26, 0.26, r, up=(0, 1, 0), tint=0.58)
    if lod == 0:
        # Rafter tails under the eaves.
        for s in np.linspace(-0.95, 0.95, round(l / 1.1)):
            for side in (-1, 1):
                kit.beam(roof.point(side, 0.72, s, -0.2), roof.point(side, 0.98, s, -0.2), 0.12, 0.16, r)


def chimney(kit, at, h, r, w=1.1, roof=None):
    """A rubble stack through the roof, with a stone skirt where it meets the slope and a capping slab."""
    lod = kit.lod
    k = w / 2
    with kit.at(at):
        for ax, ay, bx, by in ((-1, -1, 1, -1), (1, -1, 1, 1), (1, 1, -1, 1), (-1, 1, -1, -1)):
            kit.quad([(ax * k, ay * k, 0), (bx * k, by * k, 0), (bx * k * 0.9, by * k * 0.9, h), (ax * k * 0.9, ay * k * 0.9, h)], "fieldstone", r, moss=0.2, tint=0.45)
        kit.beam((0, -k * 1.15, h), (0, k * 1.15, h), w * 1.15, 0.16, r, strip="fieldstone", tint=0.4, bevel=0.3)
        kit.quad([(-k * .6, -k * .6, h + 0.09), (k * .6, -k * .6, h + 0.09), (k * .6, k * .6, h + 0.09), (-k * .6, k * .6, h + 0.09)], "iron", r, tint=0.0)
        if lod == 0:
            for a in range(4):
                c, s_ = math.cos(a * PI / 2), math.sin(a * PI / 2)
                z = r.uniform(0, 0.3)
                while z < h - 0.2:
                    tall = r.uniform(0.26, 0.5)
                    o = r.uniform(-0.55, 0.55) * k
                    d = k * (1 - 0.1 * z / h) - 0.03
                    kit.rock((c * d - s_ * o, s_ * d + c * o, z + tall / 2), (r.uniform(0.16, 0.24), r.uniform(0.5, 0.85) * w * 0.8, tall), r, turn=a * PI / 2 + r.uniform(-0.06, 0.06), moss=0.15, tint=0.5 + r.uniform(-0.12, 0.12))
                    z += tall * r.uniform(0.85, 1.15)
    if roof and lod < 2:  # The skirt.
        x0, y0, _ = at
        s = 2 * y0 / roof.length
        n = 5 if lod == 0 else 2
        for i in range(n):
            t = (i + 0.5) / n * 2 - 1
            for x, y, size in ((x0 + t * (k + 0.15), y0 - k - 0.12, 0.5), (x0 + t * (k + 0.15), y0 + k + 0.12, 0.5), (x0 + k + 0.12, y0 + t * k, 0.5), (x0 - k - 0.12, y0 + t * k, 0.45)):
                z = roof.point(1, max(x, 0) / roof.half, s).z
                kit.rock((x, y, z + 0.12), (size * 1.1, size, 0.42), r, moss=0.45)


# --- buildings ------------------------------------------------------------------------------------------------------
def house(kit, w, l, wall, rise, cover, name, base=0.6, bays=4, windows=2, head=0.0, eave=0.9, gable=1.2, crossed=1.5, smoke=True, moss=0.5, lit=True):
    """One gabled Norse building. cover is 'thatch' or 'shingle'."""
    r = kit.random(name)
    roof = Roof(w, l, wall, rise, eave, gable)
    footing(kit, w, l, base, kit.random(name + "stones"))
    x, y = w / 2, l / 2
    walls = kit.random(name + "walls")
    side_tops = lambda _: wall
    spots = [l * (k + 0.5) / bays for k in range(bays)][1 if bays > 2 else 0:][:windows]
    # Low eaves come down over the windows, whose lintels must stay under the thatch
    sill, hw = min(base + (wall - base) * 0.42, roof.under(x + 0.4) - 1.2), 0.45
    skip = [(s - hw, s + hw, sill, sill + 0.9) for s in spots]
    plank_wall(kit, (x, -y), (x, y), base, side_tops, walls, skip=skip)
    plank_wall(kit, (-x, y), (-x, -y), base, side_tops, walls, skip=[(l - b, l - a, c, d) for a, b, c, d in skip])
    gable_top = lambda s: (lambda t: roof.under(t - x, s))
    doorway = [(x - 0.75, x + 0.75, base, base + 2.4)]
    plank_wall(kit, (-x, -y), (x, -y), base, gable_top(-0.9), walls, skip=doorway)
    plank_wall(kit, (x, y), (-x, y), base, gable_top(0.9), walls)
    for s in spots:
        window(kit, (x + 0.04, -y + s, sill), PI / 2, walls, lit=lit)
        window(kit, (-x - 0.04, -y + s, sill), -PI / 2, walls, lit=lit)
    door(kit, -y, kit.random(name + "door"), z=base)
    if rise > 5 and kit.lod < 2:
        window(kit, (0, -y - 0.04, wall + rise * 0.13), 0, walls, w=1.1, h=1.1, lit=lit)
    frame(kit, w, l, base, wall, roof, kit.random(name + "frame"), bays)
    cover_r = kit.random(name + "roof")
    if cover == "thatch":
        courses(kit, roof, "thatch", cover_r, 1.45, 0.24, 0.085, moss=moss * 0.7)
        ridge_cap(kit, roof, cover_r, "thatch", moss=moss)
    else:
        courses(kit, roof, "shingle", cover_r, 0.52, 1.25, 0.09, rows_in_strip=5, u_scale=3.4, moss=moss)
        ridge_cap(kit, roof, cover_r, "wood", moss=moss * 0.6, pitch=2.7, stick=0.17)
    bargeboards(kit, roof, kit.random(name + "barge"), crossed)
    if head:  # A shingled hood on carved brackets over the door.
        r2 = kit.random(name + "hood")
        hood = Roof(2.6, 1.5, base + 2.95, 1.25, 0.35, 0.2, 0.0, 0.15)
        with kit.at((0, -y - 0.95, 0)):
            courses(kit, hood, "shingle", r2, 0.4, 0.8, 0.07, rows_in_strip=5, u_scale=2.6, moss=0.5)
            if kit.lod < 2:
                bargeboards(kit, hood, r2, 0.45, 0.24)
                for sx in (-1, 1):
                    kit.beam((sx * 1.3, 0.9, base + 1.7), (sx * 1.3, -0.65, base + 2.85), 0.24, 0.26, r2, up=(1, 0, 0), strip="carved", tint=0.62)
                    kit.beam((sx * 1.3, 0.95, base + 2.95), (sx * 1.3, -0.8, base + 2.95), 0.26, 0.26, r2, tint=0.62)
    if smoke:
        chimney(kit, (w * 0.16, l * 0.18, roof.top - rise * 0.55), rise * 0.55 + 1.3, kit.random(name + "chimney"), roof=roof)
    if head:
        prow_head(kit, roof.point(1, 0, -1) + Vector((0, 0.1, 0.35)), kit.random(name + "head"), head)
    # Three stone steps up to the door.
    if kit.lod < 2:
        for i in range(2):
            kit.beam((-1.2 + i * 0.1, -y - 0.55 - i * 0.4, base - 0.2 - i * 0.26), (1.2 - i * 0.1, -y - 0.55 - i * 0.4, base - 0.2 - i * 0.26), 0.7, 0.3, r, strip="fieldstone", moss=0.3)
    return roof


def longhouse(kit):
    house(kit, 8.6, 19, 3.5, 6.2, "thatch", "longhouse", bays=5, windows=3, head=0.95, crossed=1.6)


def hut(kit):
    house(kit, 6.4, 9.5, 2.7, 4.7, "thatch", "hut", base=0.9, bays=3, windows=1, moss=0.95, crossed=1.3)


def shed(kit):
    """A small store with an open porch, as at the top left of the plate."""
    with kit.at((0, 1.2, 0)):
        house(kit, 5.0, 6.0, 2.8, 3.6, "shingle", "shed", bays=2, windows=1, smoke=False, moss=0.85, crossed=1.1, gable=0.7)
    r = kit.random("porch")
    roof = Roof(4.2, 3.0, 2.9, 2.7, 0.6, 0.3, 0.1, 0.3)
    with kit.at((0, -3.1, 0)):
        courses(kit, roof, "shingle", r, 0.52, 1.25, 0.08, rows_in_strip=5, u_scale=3.4, moss=0.85)
        ridge_cap(kit, roof, r, "wood", sticks=False)
        for x in (-1, 1):
            kit.post(x * 1.95, -1.3, 0, 3.0, 0.32, r, tint=0.6)
            kit.beam((x * 1.95, -1.6, 2.95), (x * 1.95, 1.6, 2.95), 0.26, 0.28, r)
            if kit.lod == 0:
                kit.beam((x * 1.95, -1.3, 2.0), (x * 1.1, -1.3, 2.9), 0.16, 0.16, r, up=(0, 1, 0))
        kit.beam((-2.3, -1.3, 2.95), (2.3, -1.3, 2.95), 0.26, 0.3, r)
        if kit.lod < 2:
            bargeboards(kit, roof, r, 0.9, 0.3)


def hall(kit):
    """The chieftain's hall: shingled, with a cross wing, a square lookout tower and a dragon prow at the front."""
    roof = house(kit, 11.5, 25, 4.6, 8.4, "shingle", "hall", base=0.8, bays=6, windows=4, head=1.35, eave=1.2, gable=1.6, crossed=2.2, moss=0.35)
    with kit.at((8.2, 5.0, 0), PI / 2):
        house(kit, 7.0, 9.0, 3.4, 5.0, "shingle", "wing", bays=3, windows=1, smoke=False, crossed=1.3, moss=0.45)
    r = kit.random("belfry")
    with kit.at((-7.3, 6.5, 0)):
        w, top = 5.0, 14.5
        footing(kit, w, w, 0.8, r)
        for k, (ax, ay, bx, by) in enumerate(((-1, -1, 1, -1), (1, -1, 1, 1), (1, 1, -1, 1), (-1, 1, -1, -1))):
            plank_wall(kit, (ax * w / 2, ay * w / 2), (bx * w / 2, by * w / 2), 0.8, lambda _: top, r, skip=[(1.9, 3.1, top - 2.2, top - 0.9)] if kit.lod == 0 else ())
            window(kit, ((ax + bx) * w * 0.252, (ay + by) * w * 0.252, top - 2.1), k * PI / 2, r, w=1.1, h=1.2)
            if kit.lod < 2:
                for z in (1.0, 5.4, 9.6, top - 2.7, top - 0.2):
                    kit.beam((ax * w * 0.52, ay * w * 0.52, z), (bx * w * 0.52, by * w * 0.52, z), 0.26, 0.28, r)
                kit.post(ax * w * 0.51, ay * w * 0.51, 0.8, top, 0.42, r, tint=0.55)
                if kit.lod == 0:
                    for z0, z1 in ((1.1, 5.3), (5.5, 9.5)):
                        kit.beam((ax * w * 0.52, ay * w * 0.52, z0), (bx * w * 0.52, by * w * 0.52, z1), 0.2, 0.14, r, up=(-(by - ay), bx - ax, 0))
        cap = Roof(w, w, top, 4.6, 0.8, 0.8, 0.1, 0.4)
        courses(kit, cap, "shingle", r, 0.52, 1.25, 0.09, rows_in_strip=5, u_scale=3.4, moss=0.3)
        ridge_cap(kit, cap, r, "wood", sticks=False)
        for s in (-1, 1):
            plank_wall(kit, (-s * -w / 2, s * w / 2) if s > 0 else (-w / 2, -w / 2), (-w / 2, w / 2) if s > 0 else (w / 2, -w / 2), top, lambda t: cap.under(t - w / 2), r)
        if kit.lod < 2:
            bargeboards(kit, cap, r, 1.2, 0.34)


def watchtower(kit):
    """A lantern tower on four splayed legs."""
    r, lod = kit.random("watch"), kit.lod
    h, foot, head = 13.0, 3.1, 2.0
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    at = lambda c, z: Vector((c[0], c[1], 0)) * (foot + (head - foot) * z / h) + Vector((0, 0, z))
    for i, c in enumerate(corners):
        d = corners[(i + 1) % 4]
        kit.beam(at(c, -3), at(c, h), 0.42, 0.42, r, up=(0, 1, 0), tint=0.55, ends=False)
        if lod == 2:
            continue
        for z in (0.6, 4.6, 8.6):
            kit.beam(at(c, z), at(d, z), 0.22, 0.26, r)
            kit.beam(at(c, z), at(d, z + 4), 0.16, 0.18, r)
            if lod == 0:
                kit.beam(at(d, z), at(c, z + 4), 0.16, 0.18, r)
    n = 14 if lod == 0 else 5
    if lod < 2:
        for i in range(n):
            x = -2.9 + 5.8 * (i + 0.5) / n
            kit.beam((x, -2.9, h), (x, 2.9, h), 5.8 / n - 0.03, 0.12, r, strip="deck")
        for s in (-1, 1):
            kit.beam((-3.0, s * 2.6, h - 0.2), (3.0, s * 2.6, h - 0.2), 0.26, 0.3, r)
    else:
        kit.beam((0, -2.9, h), (0, 2.9, h), 5.8, 0.4, r, strip="deck")
    with kit.at((0, 0, h)):
        for i, c in enumerate(corners):
            d = corners[(i + 1) % 4]
            kit.post(c[0] * 2.6, c[1] * 2.6, 0, 3.6, 0.28, r, tint=0.6)
            for z in (0.55, 1.1):
                kit.beam((c[0] * 2.6, c[1] * 2.6, z), (d[0] * 2.6, d[1] * 2.6, z), 0.12, 0.16, r, ends=False)
            if lod == 0:
                for t in np.linspace(0.12, 0.88, 7):
                    p = Vector((c[0], c[1], 0)).lerp(Vector((d[0], d[1], 0)), t) * 2.6
                    kit.beam(p + Vector((0, 0, 0.05)), p + Vector((0, 0, 1.0)), 0.3, 0.05, r, up=(d[1] - c[1], c[0] - d[0], 0))
        # The lantern: an iron cage around a fire.
        kit.tube([(0, 0, 0.5), (0, 0, 0.9), (0, 0, 1.7), (0, 0, 2.2)], [0.5, 0.7, 0.62, 0.15], "glow", sides=8 if lod < 2 else 4, r=r, caps=False)
        if lod < 2:
            for a in np.linspace(0, 2 * PI, 8, endpoint=False):
                s, c = math.sin(a), math.cos(a)
                kit.tube([(s * 0.55, c * 0.55, 0.1), (s * 0.78, c * 0.78, 0.9), (s * 0.68, c * 0.68, 1.8), (0, 0, 2.5)], 0.04, "iron", sides=4, r=r)
            kit.tube([(0, 0, 0), (0, 0, 0.5)], [0.6, 0.75], "fieldstone", sides=8, r=r)
        cap = Roof(5.2, 5.2, 3.6, 3.4, 0.8, 0.8, 0.1, 0.5)
        courses(kit, cap, "shingle", r, 0.52, 1.25, 0.09, rows_in_strip=5, u_scale=3.4, moss=0.3)
        ridge_cap(kit, cap, r, "wood", sticks=False)
        if lod < 2:
            bargeboards(kit, cap, r, 1.4, 0.32)


# --- decks, stairs, bridges -----------------------------------------------------------------------------------------
def deck(kit):
    """A 12 m wide, 13 m deep platform on braced timbers. The cliff is at +Y and swallows the back of it."""
    r, lod = kit.random("deck"), kit.lod
    w, front, back = 12.3, -6.5, 6.5
    if lod < 2:
        n = 36 if lod == 0 else 12
        for i in range(n):
            x = -w / 2 + w * (i + 0.5) / n
            wide = w / n - 0.035
            split = r.uniform(-2.5, 2.5)
            for a, b in ((front - r.uniform(0, 0.22), split - 0.02), (split + 0.02, back)):
                z = -0.07 + r.uniform(-0.018, 0.018)
                kit.beam((x, a, z), (x, b, z + r.uniform(-0.01, 0.01)), wide, 0.14, r, strip="deck", moss=0.25, sides=(1, 1, lod == 0, 1))
        kit.quad([(-w / 2, back, -0.2), (w / 2, back, -0.2), (w / 2, front, -0.2), (-w / 2, front, -0.2)], "wood", r, tint=0.2)
    else:
        kit.beam((0, front, -0.15), (0, back, -0.15), w, 0.3, r, strip="deck", moss=0.2, ends=True, band=kit.bands["deck"], sides=(1, 1, 1, 1))
        kit.quad([(-w / 2, front - 0.01, -0.5), (w / 2, front - 0.01, -0.5), (w / 2, front - 0.01, 0), (-w / 2, front - 0.01, 0)], "wood", r, tint=0.4)
    for y in ((-5.7, -1.8, 2.2) if lod < 2 else (-5.7,)):
        kit.beam((-w / 2 - 0.25, y, -0.42), (w / 2 + 0.25, y, -0.42), 0.36, 0.42, r, bow=0.02)
    frames = (-3.6, 2.6)
    for i, x in enumerate(frames):
        dx, low = r.uniform(-0.5, 0.5), r.uniform(-1.6, 0.6)
        kit.beam((x, front + 0.2, -0.82), (x, back, -0.82), 0.5, 0.5, r)
        if lod == 2:
            kit.beam((x, -5.4, -0.95), (x + dx, 5.5, -10.5 + low), 0.55, 0.55, r, up=(0, 1, 0), ends=False)
            continue
        sides = 9 if lod == 0 else 5
        log = lambda a, b, size: kit.tube([a, Vector(a).lerp(Vector(b), 0.5) + Vector((r.uniform(-.06, .06), r.uniform(-.06, .06), 0)), b], [size, size * 0.96, size * 1.08], "wood", sides=sides, r=r, tint=0.5 + r.uniform(-0.08, 0.1), caps=lod == 0)
        # A braced triangle: a long strut to the rock, a post that stands on it, a tie back to the wall.
        log((x, -5.4, -0.9), (x + dx, 5.5, -10.5 + low), 0.32)
        log((x, -1.4, -4.7 + low * 0.35), (x, -1.2, -0.9), 0.24)
        log((x, -1.4, -4.5 + low * 0.35), (x + dx * 0.3, 5.5, -4.6 + low * 0.3), 0.2)
        log((x, 1.9, -0.9), (x, 2.1, -7.2 + low * 0.7), 0.26)
        if lod == 0:
            for y, z in ((-5.35, -0.95), (-1.35, -4.6 + low * 0.35)):
                lashing(kit, (x, y, z), 0.42, r)
    if lod < 2:
        a, b = frames
        kit.beam((a, -1.4, -4.4), (b, -1.4, -4.4), 0.26, 0.3, r)
        kit.beam((a, -4.9, -1.6), (b, -1.6, -4.2), 0.2, 0.22, r)
        kit.beam((b, -4.9, -1.6), (a, -1.7, -4.2), 0.2, 0.22, r)


def lashing(kit, at, size, r):
    """Rope wound round a joint."""
    x, y, z = at
    for i in range(3):
        o = (i - 1) * 0.085
        s = size * 0.75
        kit.tube([(x + o, y - s, z - s), (x + o, y - s, z + s), (x + o, y + s, z + s), (x + o, y + s, z - s), (x + o, y - s, z - s)], 0.045, "rope", sides=4, r=r, caps=False, tint=0.6)


def rail(kit):
    """4 m of railing along X, posts at both ends."""
    r, lod = kit.random("rail"), kit.lod
    for x in (-2.0, 0.0) if lod < 2 else (-2.0,):
        kit.post(x, 0, -0.55, 1.25 + r.uniform(0, 0.1), 0.2, r, tint=0.6, ends=lod == 0)
    for z in (1.0, 0.52):
        kit.beam((-2.15, -0.02, z + r.uniform(-0.03, 0.03)), (2.15, 0.02, z + r.uniform(-0.03, 0.03)), 0.12, 0.16, r, bow=0.03, tint=0.62, ends=lod == 0)
    if lod == 0:
        for x in (-2.0, 0.0):
            for z in (1.0, 0.52):
                kit.tube([(x - .13, -.13, z - .05), (x + .13, -.13, z + .03), (x + .13, .13, z + .05), (x - .13, .13, z), (x - .13, -.13, z - .05)], 0.035, "rope", sides=4, r=r, caps=False, tint=0.65)


def stair(kit):
    """A flight that climbs 9 m over 12 m along +X, starting at the origin. The cliff is on +Y."""
    r, lod = kit.random("stair"), kit.lod
    run, rise, half = 12.0, 9.0, 1.25
    for y in (-half, half):
        kit.beam((-0.3, y, -0.45), (run + 0.3, y, rise - 0.2), 0.18, 0.46, r, tint=0.45)
        for z in (1.05, 0.55):
            kit.beam((-0.1, y, z), (run + 0.1, y, rise + z), 0.11, 0.15, r, bow=0.03, tint=0.62, ends=lod == 0)
        for k in np.linspace(0, 1, 6 if lod < 2 else 2):
            kit.beam((run * k, y, rise * k - 0.5), (run * k, y, rise * k + 1.25), 0.18, 0.18, r, up=(0, 1, 0), tint=0.6)
    n = 34
    if lod == 0:
        for i in range(n):
            x, z = run * (i + 0.5) / n, rise * (i + 1) / n
            kit.beam((x, -half - 0.05, z - 0.05), (x, half + 0.05, z - 0.05 + r.uniform(-0.015, 0.015)), 0.36, 0.09, r, strip="deck", moss=0.2)
    elif lod == 1:
        for i in range(n // 2):
            x, z = run * (i + 0.5) * 2 / n, rise * (i + 1) * 2 / n
            kit.beam((x, -half, z - 0.1), (x, half, z - 0.1), 0.6, 0.12, r, strip="deck", ends=False)
    else:
        kit.quad([(0, -half, 0), (run, -half, rise), (run, half, rise), (0, half, 0)], "deck", r)
    for k in (0.33, 0.68, 1.0):
        for y in ((-half, half) if lod < 2 else (-half,)):
            kit.beam((run * k, y, rise * k - 0.3), (run * k, y + 0.2, rise * k - 7.5), 0.28, 0.28, r, up=(0, 1, 0))
        if lod == 0:
            kit.beam((run * k, -half, rise * k - 1.0), (run * k, half + 2, rise * k - 4.0), 0.18, 0.18, r, up=(1, 0, 0))


def bridge(kit):
    """4 m of rope bridge along X. The game bends a chain of these into a hanging curve."""
    r, lod = kit.random("bridge"), kit.lod
    n = 11 if lod == 0 else 4
    if lod < 2:
        for i in range(n):
            x = -2 + 4 * (i + 0.5) / n
            if lod == 0 and i == 7:
                continue  # One missing board.
            kit.beam((x + r.uniform(-.03, .03), -0.95 - r.uniform(0, .1), 0), (x + r.uniform(-.03, .03), 0.95 + r.uniform(0, .1), r.uniform(-.02, .02)), 4 / n - 0.06, 0.07, r, strip="deck")
    else:
        kit.quad([(-2, -1, 0), (2, -1, 0), (2, 1, 0), (-2, 1, 0)], "deck", r)
        kit.quad([(-2, 1, -.05), (2, 1, -.05), (2, -1, -.05), (-2, -1, -.05)], "deck", r, tint=0.3)
    sides = 6 if lod == 0 else 3
    for y in (-1, 1):
        kit.tube([(-2.02, y * 0.8, -0.1), (2.02, y * 0.8, -0.1)], 0.07, "rope", sides=sides, r=r, caps=False, around=2)
        kit.tube([(-2.02, y * 1.1, 1.15), (0, y * 1.12, 1.08), (2.02, y * 1.1, 1.15)] if lod == 0 else [(-2.02, y * 1.1, 1.13), (2.02, y * 1.1, 1.13)], 0.06, "rope", sides=sides, r=r, caps=False, around=2)
        if lod < 2:
            for x in (-1.5, -0.5, 0.5, 1.5) if lod == 0 else (-1, 1):
                kit.tube([(x, y * 0.85, -0.08), (x + 0.06, y * 1.11, 1.12)], 0.03, "rope", sides=3, r=r, caps=False)
            if lod == 0:
                kit.tube([(-2.02, y * 0.98, 0.52), (2.02, y * 0.98, 0.52)], 0.03, "rope", sides=3, r=r, caps=False)


def bridge_post(kit):
    """The timber gate that carries the bridge ropes. The bridge leaves towards -X."""
    r, lod = kit.random("gate"), kit.lod
    for y in (-1.35, 1.35):
        kit.beam((0, y, -2.2), (-0.12, y, 3.4), 0.48, 0.48, r, up=(0, 1, 0), tint=0.6)
        kit.beam((2.6, y, -0.4), (0.0, y, 2.3), 0.28, 0.28, r, up=(0, 1, 0))
        if lod == 0:
            for z in (1.0, 1.1, 1.2, 2.2, 2.3):
                kit.tube([(-.32, y - .3, z), (.28, y - .3, z), (.28, y + .3, z), (-.32, y + .3, z), (-.32, y - .3, z)], 0.055, "rope", sides=4, r=r, caps=False, tint=0.6)
            kit.tube([(0, y, 3.35), (-0.1, y, 3.75), (-0.35, y, 3.95), (-0.55, y, 3.8)], [0.26, 0.2, 0.14, 0.05], "wood", sides=8, r=r, tint=0.65)
    kit.beam((-0.08, -1.9, 2.75), (-0.08, 1.9, 2.75), 0.32, 0.36, r, tint=0.6, strip="carved" if lod < 2 else "wood")


def lift(kit):
    """A counterweight cliff lift, 36 m tall. The cliff is at +Y. z = 0 is the lower landing."""
    r, lod = kit.random("lift"), kit.lod
    top, w, d = 36.0, 1.9, 1.5
    for x in (-w, w):
        for y in (-d, d):
            kit.beam((x, y, -2), (x, y, top), 0.38, 0.38, r, up=(0, 1, 0), tint=0.55, bow=0.05)
    step = {0: 3.0, 1: 4.5, 2: 9.0}[lod]
    for i, z in enumerate(np.arange(0, top, step)):
        for x in (-w, w):
            kit.beam((x, -d, z), (x, d, z), 0.18, 0.22, r, ends=False)
            if lod < 2:
                kit.beam((x, -d, z), (x, d, z + step) , 0.13, 0.16, r, ends=False, up=(1, 0, 0))
        kit.beam((-w, d, z), (w, d, z), 0.18, 0.22, r, ends=False)
        kit.beam((-w if i % 2 else w, d, z), (w if i % 2 else -w, d, z + step), 0.14, 0.18, r, ends=False, up=(0, 1, 0))
        if lod == 0 and i % 2 == 0:
            for x in (-w, w):
                kit.beam((x, d, z), (x, d + 4.5, z - 1.8), 0.26, 0.26, r, up=(1, 0, 0))
    # Head frame with the great wheel.
    for x in (-w, w):
        kit.beam((x, -d - 2.4, top + 0.2), (x, d + 4, top + 0.2), 0.4, 0.46, r)
        kit.beam((x, -d - 2.2, top), (x, -d, top - 2.6), 0.24, 0.26, r, up=(1, 0, 0))
        kit.beam((x, 0, top + 0.3), (x, 0, top + 2.4), 0.36, 0.36, r, up=(0, 1, 0))
    wheel(kit, (0, 0, top + 2.2), 1.7, r)
    kit.beam((-w - 0.4, 0, top + 2.2), (w + 0.4, 0, top + 2.2), 0.3, 0.3, r, strip="iron" if lod == 0 else "wood")
    roof = Roof(5.4, 6.0, top + 4.0, 2.4, 0.5, 0.5, 0.1, 0.4)
    courses(kit, roof, "shingle", r, 0.52, 1.25, 0.09, rows_in_strip=5, u_scale=3.4, moss=0.4)
    if lod < 2:
        ridge_cap(kit, roof, r, "wood", sticks=False)
        bargeboards(kit, roof, r, 0.9, 0.3)
    for x in (-2.6, 2.6):
        for y in (-2.6, 2.6):
            kit.post(x, y, top + 0.3, top + 4.2, 0.26, r)
        kit.beam((x, -3, top + 4.1), (x, 3, top + 4.1), 0.24, 0.26, r)
    kit.beam((0, -4.1, top + 0.45), (0, 5, top + 0.45), 5.2, 0.14, r, strip="deck", band=kit.bands["deck"])
    # The cage part way up, and a net of boulders as the counterweight.
    with kit.at((0, 0, 14.0)):
        cage(kit, 1.55, 1.25, r)
        kit.tube([(0, 0, 2.9), (0, 0, top + 0.6 - 14)], 0.05, "rope", sides=5 if lod == 0 else 3, r=r, caps=False)
    kit.tube([(0, -d - 1.7, 24.5), (0, -d - 1.7, top + 2.2)], 0.05, "rope", sides=5 if lod == 0 else 3, r=r, caps=False)
    for i in range({0: 9, 1: 4, 2: 1}[lod]):
        big = 0.9 if lod < 2 else 1.9
        kit.rock((r.uniform(-.45, .45), -d - 1.7 + r.uniform(-.45, .45), 23.2 + i * 0.13), (big, big, big * 0.9), r, moss=0.1)
    if lod == 0:
        for a in np.linspace(0, 2 * PI, 7, endpoint=False):
            c, s = math.cos(a), math.sin(a)
            kit.tube([(0, -d - 1.7, 25.3), (c * .85, -d - 1.7 + s * .85, 24.3), (c * .95, -d - 1.7 + s * .95, 23.2), (0, -d - 1.7, 22.4)], 0.035, "rope", sides=3, r=r, caps=False)


def wheel(kit, centre, radius, r):
    """A spoked wooden wheel in the YZ plane."""
    n = {0: 20, 1: 10, 2: 8}[kit.lod]
    with kit.at(centre):
        for i in range(n):
            a, b = 2 * PI * i / n, 2 * PI * (i + 1) / n
            p = lambda t, k=1.0: Vector((0, math.cos(t), math.sin(t))) * radius * k
            kit.beam(p(a), p(b), 0.2, 0.24, r, up=p((a + b) / 2), ends=False)
        for i in range(6 if kit.lod < 2 else 2):
            t = PI * i / (3 if kit.lod < 2 else 2)
            kit.beam((0, 0, 0), (0, math.cos(t) * radius, math.sin(t) * radius), 0.14, 0.16, r, up=(1, 0, 0), ends=False)
        kit.tube([(-0.25, 0, 0), (0.25, 0, 0)], 0.28, "wood", sides=8, r=r)


def cage(kit, w, d, r):
    """A lift platform with rails, hung from four ropes that meet 2.9 m up."""
    lod = kit.lod
    if lod == 0:
        for i in range(8):
            x = -w + 2 * w * (i + 0.5) / 8
            kit.beam((x, -d, 0), (x, d, 0), 2 * w / 8 - 0.03, 0.1, r, strip="deck")
    else:
        kit.beam((0, -d, 0), (0, d, 0), 2 * w, 0.14, r, strip="deck", band=kit.bands["deck"])
    for x in (-w, w):
        kit.beam((x, -d - 0.1, -0.12), (x, d + 0.1, -0.12), 0.18, 0.2, r)
        for y in (-d, d):
            kit.post(x, y, 0, 1.2, 0.14, r)
            if lod < 2:
                kit.tube([(x, y, 1.1), (0, 0, 2.9)], 0.035, "rope", sides=4 if lod == 0 else 3, r=r, caps=False)
        kit.beam((x, -d, 1.05), (x, d, 1.05), 0.1, 0.12, r)
        if lod < 2:
            kit.beam((x, -d, 0.55), (x, d, 0.55), 0.1, 0.12, r)
    kit.beam((-w, d, 1.05), (w, d, 1.05), 0.1, 0.12, r)


def crane(kit):
    """A slewing cargo crane that reaches out over -Y."""
    r, lod = kit.random("crane"), kit.lod
    kit.post(0, 0, -1.5, 6.5, 0.55, r, tint=0.6)
    for a in range(4):
        c, s = math.cos(a * PI / 2 + PI / 4), math.sin(a * PI / 2 + PI / 4)
        kit.beam((c * 2.3, s * 2.3, 0.1), (c * 0.2, s * 0.2, 2.6), 0.26, 0.28, r)
        if lod < 2:
            kit.beam((0, 0, 0.12), (c * 2.7, s * 2.7, 0.12), 0.32, 0.32, r)
    tip = Vector((0, -9.5, 9.4))
    for x in (-0.28, 0.28):
        kit.beam((x, 2.6, 3.4), tip + Vector((x * 0.4, 0, 0)), 0.24, 0.4, r, tint=0.55, bow=0.05)
        kit.beam((x, -0.2, 6.4), (x, 2.4, 3.5), 0.18, 0.2, r)
    kit.beam((0, 0.1, 1.9), (0, -4.6, 6.6), 0.3, 0.3, r, up=(1, 0, 0))
    kit.beam((-0.9, 2.5, 3.2), (0.9, 2.5, 3.2), 0.3, 0.3, r)
    kit.rock((0, 2.9, 2.5), (1.5, 1.2, 1.3), r, moss=0.1)
    sides = 5 if lod == 0 else 3
    kit.tube([(0, 0, 6.5), tip], 0.05, "rope", sides=sides, r=r, caps=False)
    kit.tube([(0, 2.6, 3.7), (0, 0, 6.5)], 0.05, "rope", sides=sides, r=r, caps=False)
    if lod < 2:
        wheel(kit, tip + Vector((0, 0, -0.1)), 0.42, r)
        kit.tube([(-0.8, 0.9, 1.5), (0.8, 0.9, 1.5)], 0.32, "rope", sides=10, r=r, around=2)
        wheel(kit, (1.0, 0.9, 1.5), 0.75, r)
    kit.tube([tip + Vector((0, -0.4, 0)), (0, -9.9, 3.9)], 0.045, "rope", sides=sides, r=r, caps=False)
    with kit.at((0, -9.9, 1.0)):
        cage(kit, 1.1, 0.9, r)
        if lod < 2:
            barrel(kit, (-0.35, 0.1, 0.05), r)


def barrel(kit, at, r, lying=False):
    """Staves and iron hoops, 1.1 m tall."""
    lod = kit.lod
    with kit.at(at, r.uniform(0, 6), tilt=(PI / 2, 0) if lying else (0, 0)):
        z, rad = [0, 0.28, 0.55, 0.82, 1.1], [0.35, 0.44, 0.47, 0.44, 0.35]
        if lod:
            z, rad = z[::2], rad[::2]
        kit.tube([(0, 0, k) for k in z], rad, "deck", sides={0: 14, 1: 8, 2: 5}[lod], r=r, tint=0.42, band=kit.bands["deck"], around=2)
        if lod == 0:
            for k, q in ((0.14, 0.405), (0.36, 0.462), (0.74, 0.462), (0.96, 0.405)):
                kit.tube([(0, 0, k - 0.035), (0, 0, k + 0.035)], q + 0.012, "iron", sides=14, r=r, caps=False, tint=0.55)
            kit.tube([(0, 0, 1.03), (0, 0, 1.07)], 0.31, "wood", sides=10, r=r, tint=0.3)


def crate(kit, at, size, r):
    with kit.at(at, r.uniform(-0.4, 0.4)):
        s = size / 2
        kit.beam((0, -s, s), (0, s, s), size, size, r, strip="deck", band=kit.bands["deck"], tint=0.45, bevel=0.03)
        if kit.lod == 0:
            for x in (-s, s):
                for y in (-s, s):
                    kit.post(x, y, 0, size + 0.03, 0.1, r)
                for z in (0.05, size - 0.03):
                    kit.beam((x, -s, z), (x, s, z), 0.1, 0.1, r)
                    kit.beam((-s, x, z), (s, x, z), 0.1, 0.1, r)


def props(kit):
    """Barrels, crates, sacks and a coil of rope."""
    r = kit.random("props")
    for p in ((0, 0, 0), (1.05, 0.15, 0), (0.45, 0.95, 0)):
        barrel(kit, p, r)
    barrel(kit, (-1.6, 0.9, 0.46), r, lying=True)
    crate(kit, (2.4, 0.4, 0), 1.0, r)
    crate(kit, (2.5, 1.5, 0), 0.8, r)
    crate(kit, (2.35, 0.45, 1.03), 0.65, r)
    if kit.lod < 2:
        for i in range(3):
            x = 3.5 + i * 0.55
            kit.tube([(x, 0.6, 0), (x, 0.62, 0.25), (x + .02, 0.6, 0.6), (x, 0.6, 0.78), (x, 0.6, 0.95)], [0.26, 0.34, 0.27, 0.09, 0.15], "rope", sides=9 if kit.lod == 0 else 5, r=r, tint=0.5, around=1)
    if kit.lod == 0:
        for k in range(4):
            n = 14
            kit.tube([(-0.9 + math.cos(a) * 0.42, -0.6 + math.sin(a) * 0.42, 0.06 + k * 0.09) for a in np.linspace(0, 2 * PI, n)], 0.05, "rope", sides=5, r=r, caps=False)


def rack(kit):
    """A drying rack with rows of split fish."""
    r, lod = kit.random("rack"), kit.lod
    for x in (-2.6, 0, 2.6) if lod < 2 else (-2.6, 2.6):
        for y in (-1, 1):
            kit.beam((x, y * 1.2, 0), (x, -y * 0.25, 3.3), 0.15, 0.15, r, up=(1, 0, 0), tint=0.6)
    lines = [(0, 2.72), (-0.42, 2.0), (0.42, 2.0), (-0.72, 1.3), (0.72, 1.3)]
    for y, z in lines:
        kit.beam((-3.1, y, z), (3.1, y, z + r.uniform(-.05, .05)), 0.09, 0.09, r, tint=0.62)
        for x in np.arange(-2.8, 2.8, {0: 0.24, 1: 0.5, 2: 1.4}[lod]):
            if r.random() < 0.12:
                continue
            h, w = r.uniform(0.6, 0.85), (0.1 if lod < 2 else 0.4)
            a, t = r.uniform(-0.5, 0.5), 0.72 + r.uniform(-.2, .25)
            with kit.at((x, y, z - 0.05), a):
                v0, v1 = kit.lane("deck", r)
                body = [(0, 0, 0), (w, 0.02, -h * 0.35), (w * 0.35, 0, -h * 0.8), (w * 0.9, 0, -h), (-w * 0.9, 0, -h), (-w * 0.35, 0, -h * 0.8), (-w, 0.02, -h * 0.35)]
                uv = [((p[2] * 0.2), v0 + (v1 - v0) * (p[0] / w * 0.5 + 0.5)) for p in body]
                kit.add(body + [(p[0], p[1] + 0.03, p[2]) for p in body], [tuple(range(7)), tuple(range(13, 6, -1))], [uv, uv[::-1]], tint=t)


def lantern(kit):
    """A leaning post with an iron storm lantern."""
    r, lod = kit.random("lantern"), kit.lod
    kit.beam((0, 0, -0.5), (0, 0, 2.9), 0.2, 0.2, r, up=(0, 1, 0), tint=0.6)
    kit.beam((0, 0.2, 2.65), (0, -0.85, 2.75), 0.13, 0.15, r)
    if lod == 0:
        kit.beam((0, 0, 2.1), (0, -0.55, 2.68), 0.1, 0.1, r, up=(1, 0, 0))
    kit.tube([(0, -0.75, 1.95), (0, -0.75, 2.05), (0, -0.75, 2.3), (0, -0.75, 2.4)], [0.1, 0.15, 0.13, 0.06], "glow", sides=6 if lod < 2 else 4, r=r, caps=False)
    if lod < 2:
        kit.tube([(0, -0.75, 2.38), (0, -0.75, 2.46), (0, -0.75, 2.62)], [0.21, 0.17, 0.03], "iron", sides=6, r=r)
        kit.tube([(0, -0.75, 1.86), (0, -0.75, 1.95)], [0.12, 0.19], "iron", sides=6, r=r)
        if lod == 0:
            for a in np.linspace(0, 2 * PI, 6, endpoint=False):
                kit.tube([(math.cos(a) * 0.17, -0.75 + math.sin(a) * 0.17, 1.93), (math.cos(a) * 0.16, -0.75 + math.sin(a) * 0.16, 2.42)], 0.014, "iron", sides=3, r=r, caps=False)


def flagpole(kit):
    """The 9 m mast. Its cloth is the separate 'flag', which the game's wind moves."""
    r = kit.random("pole")
    kit.tube([(0, 0, -1), (0.02, 0, 4), (0, 0, 9)], [0.14, 0.11, 0.07], "wood", sides=7 if kit.lod == 0 else 4, r=r, tint=0.6)
    if kit.lod < 2:
        kit.tube([(0, 0, 8.95), (0, 0, 9.15), (0, 0, 9.6)], [0.05, 0.11, 0.01], "iron", sides=6, r=r)
        for z in (6.2, 8.5):
            kit.tube([(0, 0, z - 0.06), (0, 0, z + 0.06)], 0.15, "rope", sides=6, r=r)
        for a in range(3):
            kit.beam((math.cos(a * 2.1) * 1.1, math.sin(a * 2.1) * 1.1, 0), (0, 0, 1.3), 0.14, 0.14, r)


def flag(kit):
    """A torn swallow-tailed pennant, 5.2 m long, hanging from x = 0 along +X. The top is at z = 0."""
    pennant(kit, 5.2, 2.2, kit.random("flag"))


def pennant(kit, length, height, r, down=False, half=0):
    """Cloth with frayed tails. down hangs it from its top edge instead of a pole."""
    cols, rows = {0: (18, 8), 1: (8, 4), 2: (4, 2)}[kit.lod]
    v0, v1 = kit.bands["cloth"]
    repeat = 0.25 * kit.metres if kit.sheet == "timber" else 600 / 2048 * kit.metres
    pts, us = [], []
    for i in range(rows + 1):
        q = i / rows
        row = []
        for j in range(cols + 1):
            t = j / cols
            reach = 1 - 0.34 * (1 - abs(2 * q - 1)) * t ** 2 + (r.uniform(-0.05, 0.03) if j == cols and kit.lod == 0 else 0)
            x, y = length * t * reach, -height * (0.5 + (q - 0.5) * (1 - 0.35 * t))
            sway = math.sin(t * 7 + q * 1.5) * 0.12 * t * height * 0.5
            row.append(Vector((y + height / 2, sway, -x)) if down else Vector((x, sway, y)))
        pts.append(row)
    u = [half * repeat + repeat * 0.985 * j / cols for j in range(cols + 1)]
    v = [1 - i / rows for i in range(rows + 1)]
    kit.sheet_grid(pts, "cloth", u, v, tint=0.5, smooth=True)


ASSETS = {
    "hall": hall, "longhouse": longhouse, "hut": hut, "shed": shed, "watchtower": watchtower, "deck": deck, "rail": rail,
    "stair": stair, "bridge": bridge, "bridge_post": bridge_post, "lift": lift, "crane": crane, "props": props,
    "rack": rack, "lantern": lantern, "flagpole": flagpole, "flag": flag,
}

# The same houses on the finer sheet, for whoever stands before them
CLOSE = {name: ASSETS[name] for name in ("hut", "longhouse", "shed")}
