"""The academy at walking distance: a landing court with a stable for dragons, a hall and an armory along one side.

Same rules as near.py. The court is paved at z = 0. Its buildings are made of one bay, 7 m wide, that stands with its open front
towards -Y at y = 0 and goes back 9 m; what fills a bay is a piece of its own.
"""
import math

import numpy as np
from mathutils import Vector

from .near import hanging

PI = math.pi
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
WIDE, DEEP, HIGH = 7.0, 9.0, 8.6
COURT = (36.0, 50.0)


def quad(kit, corners, strip, r, scale=1.0, tint=0.5, moss=0.0, turn=False, uv=None):
    """A flat face whose strip repeats across it as often as its size asks for, cut into bands of the strip's own height."""
    a, b, c, d = (Vector(p) for p in corners)
    if turn:
        a, b, c, d = b, c, d, a
    v0, v1 = kit.bands[strip]
    tall = (v1 - v0) * kit.metres * scale
    n = max(1, round((d - a).length / tall))
    if n == 1:
        v1 = min(v1, v0 + (d - a).length / kit.metres / scale)
    u = r.uniform(0, 1)
    long = (b - a).length / kit.metres / scale
    for i in range(n):
        p, q = i / n, (i + 1) / n
        kit.add((a.lerp(d, p), b.lerp(c, p), b.lerp(c, q), a.lerp(d, q)), [(0, 1, 2, 3)], [[(u + i * 0.37, v0), (u + i * 0.37 + long, v0), (u + i * 0.37 + long, v1), (u + i * 0.37, v1)]], False, moss, tint)


def block(kit, low, high, r, strip="stone", tint=None, moss=0.2, bevel=0.025, faces="xXyYzZ"):
    """A dressed block with worn edges between two corners."""
    lo, hi = Vector(low), Vector(high)
    size = hi - lo
    tint = 0.5 + r.uniform(-0.08, 0.08) if tint is None else tint
    c = min(bevel, min(size) * 0.3) if kit.lod == 0 else 0
    v0, v1 = kit.bands[strip]
    per = 1 / kit.metres

    def side(o, e, f, n):
        """The face at o spanned by e and f, seen from n, and its two chamfers along e and f."""
        le, lf = e.length, f.length
        ed, fd = e / le, f / lf
        u, v = r.uniform(0, 1), v0 + r.uniform(0, 1) * max(0, (v1 - v0) - lf * per)
        tall = min(lf * per, v1 - v0)
        p = [o + ed * c + fd * c + n * 0, o + e - ed * c + fd * c, o + e + f - ed * c - fd * c, o + f + ed * c - fd * c]
        kit.add(p, [(0, 1, 2, 3)], [[(u, v), (u + le * per, v), (u + le * per, v + tall), (u, v + tall)]], False, moss, tint)
        if c:
            q = [o + fd * c + ed * c, o + f - fd * c + ed * c, o + f - fd * c - n * c, o + fd * c - n * c]
            kit.add(q, [(0, 1, 2, 3)], [[(u, v), (u + lf * per, v), (u + lf * per, v + 0.004), (u, v + 0.004)]], False, 0, min(1, tint + 0.16))
            q = [o + e - ed * c + fd * c, o + ed * c + fd * c, o + ed * c - n * c, o + e - ed * c - n * c]
            kit.add(q, [(0, 1, 2, 3)], [[(u, v), (u + le * per, v), (u + le * per, v + 0.004), (u, v + 0.004)]], False, 0, min(1, tint + 0.16))

    sx, sy, sz = X * size.x, Y * size.y, Z * size.z
    if "y" in faces: side(lo, sx, sz, -Y)
    if "Y" in faces: side(lo + sx + sy, -sx, sz, Y)
    if "X" in faces: side(lo + sx, sy, sz, X)
    if "x" in faces: side(lo + sy, -sy, sz, -X)
    if "Z" in faces: side(lo + sz, sx, sy, Z)
    if "z" in faces: side(lo + sy, sx, -sy, -Z)


def band(kit, points, up, wide, strip, r, tint=0.55):
    """A flat ribbon along points, lying in the surface that faces up."""
    v0, v1 = kit.bands[strip]
    side = []
    for i, p in enumerate(points):
        d = (Vector(points[min(i + 1, len(points) - 1)]) - Vector(points[max(i - 1, 0)])).normalized()
        side.append(d.cross(up).normalized() * wide / 2)
    u = 0.0
    for i in range(len(points) - 1):
        a, b = Vector(points[i]), Vector(points[i + 1])
        w = u + (b - a).length / kit.metres * 0.32 / wide * 0.6
        kit.add((a + side[i], b + side[i + 1], b - side[i + 1], a - side[i]), [(0, 1, 2, 3)], [[(u, v1), (w, v1), (w, v0), (u, v0)]], False, 0, tint)
        u = w


def ring(kit, centre, radius, wide, r, n=64, z=0.012, tint=0.55):
    x, y = centre
    n = {0: n, 1: n // 2, 2: n // 4}[kit.lod]
    band(kit, [(x + math.cos(2 * PI * i / n) * radius, y + math.sin(2 * PI * i / n) * radius, z) for i in range(n + 1)], Z, wide, "brass", r, tint)


def tube(kit, points, radii, strip, r, sides=8, **more):
    way = Vector(points[-1]) - Vector(points[0])
    more.setdefault("up", Y if way.length > 0 and abs(way.normalized().z) > 0.8 else Z)
    kit.tube(points, radii, strip, sides={0: sides, 1: max(4, sides // 2), 2: 4}[kit.lod], r=r, caps=more.pop("caps", kit.lod < 2), **more)


def wood(kit, a, b, w, h, r, up=Z, **more):
    more.setdefault("tint", 0.52 + r.uniform(-0.1, 0.1))
    kit.beam(a, b, w, h, r, up=up, strip="plank", band=kit.bands["plank"], bevel=0.14, **more)


# --- the court ------------------------------------------------------------------------------------------------------
def court(kit):
    """36 by 50 m of paving on a retaining wall, with a brass ring where dragons touch down. The buildings stand along +Y."""
    r, lod = kit.random("court"), kit.lod
    w, d = COURT[1] / 2, COURT[0]
    step = {0: 5.0, 1: 12.5, 2: 50.0}[lod]
    tall = (kit.bands["paving"][1] - kit.bands["paving"][0]) * kit.metres
    if lod == 2:
        quad(kit, [(-w, -d, 0), (w, -d, 0), (w, 0, 0), (-w, 0, 0)], "paving", r, scale=6)
    else:
        rows = round(d / tall)
        for j in range(rows):
            y0, y1 = -d + j * d / rows, -d + (j + 1) * d / rows
            shift = r.uniform(0, 1)
            v0, v1 = kit.bands["paving"]
            xs = np.arange(-w, w + 0.1, step)
            zs = r.uniform(-0.012, 0.006, len(xs)) if lod == 0 else np.zeros(len(xs))
            for x0, x1, z0, z1 in zip(xs[:-1], xs[1:], zs[:-1], zs[1:]):
                flip = j % 2
                uv = [((x + w) / kit.metres + shift, v) for x, v in ((x0, v0), (x1, v0), (x1, v1), (x0, v1))]
                if flip:
                    uv = [(-u, v0 + v1 - v) for u, v in uv]
                kit.add(((x0, y0, z0 * 0), (x1, y0, z1 * 0), (x1, y1, z1 * 0), (x0, y1, z0 * 0)), [(0, 1, 2, 3)], [uv], False, 0.55, 0.5 + r.uniform(-0.05, 0.05))
    centre = (0, -d * 0.56)
    for radius, wide in ((9.5, 0.34), (8.7, 0.12), (3.0, 0.24)):
        ring(kit, centre, radius, wide, r)
    if lod < 2:
        for k in range(16):  # Rays to the eight winds, long and short
            a = k * PI / 8
            c, s = math.cos(a), math.sin(a)
            p = lambda q: (centre[0] + c * q, centre[1] + s * q, 0.012)
            band(kit, [p(3.2), p(8.5 if k % 2 == 0 else 5.6)], Z, 0.16 if k % 2 == 0 else 0.1, "brass", r)
    # Kerb and parapet, open for five metres in the middle of the far side, where they take off
    for a, b in (((-w, -d), (-7, -d)), ((7, -d), (w, -d)), ((-w, -d), (-w, -1.5)), ((w, -d), (w, -1.5))):
        along_x = a[1] == b[1]
        long = abs(b[0] - a[0]) if along_x else abs(b[1] - a[1])
        n = max(1, round(long / 1.55)) if lod == 0 else max(1, round(long / 6)) if lod == 1 else 1
        for i in range(n):
            t0, t1 = i / n, (i + 1) / n
            gap = 0.008 if lod == 0 else 0
            sink = r.uniform(-0.015, 0.012) if lod == 0 else 0
            if along_x:
                x0, x1 = a[0] + (b[0] - a[0]) * t0 + gap, a[0] + (b[0] - a[0]) * t1 - gap
                lo, hi = (x0, -d - 0.25, 0), (x1, -d + 0.25, 0.62 + sink)
                cap = (x0, -d - 0.33, 0.62 + sink), (x1, -d + 0.33, 0.80 + sink)
            else:
                y0, y1 = a[1] + (b[1] - a[1]) * t0 + gap, a[1] + (b[1] - a[1]) * t1 - gap
                lo, hi = (a[0] - 0.25, y0, 0), (a[0] + 0.25, y1, 0.62 + sink)
                cap = (a[0] - 0.33, y0, 0.62 + sink), (a[0] + 0.33, y1, 0.80 + sink)
            block(kit, lo, hi, r, faces="xXyY", moss=0.35)
            block(kit, *cap, r, moss=0.5)
    for x in (-w, -7, 7, w):  # Piers with brass caps
        block(kit, (x - 0.45, -d - 0.45, -0.1), (x + 0.45, -d + 0.45, 1.25), r, moss=0.3)
        if lod < 2:
            block(kit, (x - 0.52, -d - 0.52, 1.25), (x + 0.52, -d + 0.52, 1.4), r, moss=0.4)
            tube(kit, [(x, -d, 1.4), (x, -d, 1.5), (x, -d, 1.72), (x, -d, 1.86)], [0.2, 0.26, 0.16, 0.02], "brass", r, sides=12)
    # The wall below, down to the rock
    for a, b in (((-w, -d - 0.3), (w, -d - 0.3)), ((w + 0.3, -d), (w + 0.3, 9)), ((-w - 0.3, 9), (-w - 0.3, -d))):
        quad(kit, [(*a, -22), (*b, -22), (*b, 0), (*a, 0)], "wall", r, scale=1.6 if lod == 0 else 4, moss=0.45)


# --- one bay --------------------------------------------------------------------------------------------------------
def bay(kit):
    """An arch on two half piers, side walls, a back wall and a barrel vault. Bays stand wall to wall along X."""
    r, lod = kit.random("bay"), kit.lod
    half, spring, pier = WIDE / 2, 4.2, 0.62
    radius = half - pier
    n = {0: 14, 1: 8, 2: 5}[lod]
    arc = [(math.cos(PI * i / n) * radius, spring + math.sin(PI * i / n) * radius) for i in range(n + 1)]
    front = -0.05
    # The front above the arch, up to the cornice, in bands as high as the picture of the wall
    v0, v1 = kit.bands["wall"]
    s, top = 1 / kit.metres, HIGH - 0.7
    levels = np.linspace(spring, top, {0: 4, 1: 3, 2: 2}[lod])
    for low, up in zip(levels[:-1], levels[1:]):
        for (x0, z0), (x1, z1) in zip(arc[:-1], arc[1:]):
            a, b = min(max(z1, low), up), min(max(z0, low), up)
            if a >= up and b >= up:
                continue
            at = lambda z: v0 + (z - low) / (up - low) * (v1 - v0)
            kit.add(((x1, front, a), (x0, front, b), (x0, front, up), (x1, front, up)), [(0, 1, 2, 3)],
                    [[(x1 * s + low, at(a)), (x0 * s + low, at(b)), (x0 * s + low, v1), (x1 * s + low, v1)]], False, 0.2, 0.5)
    for s in (-1, 1):
        a, b = sorted((s * radius, s * half))
        quad(kit, [(a, front, 0), (b, front, 0), (b, front, HIGH - 0.7), (a, front, HIGH - 0.7)], "wall", r, moss=0.2)
        # The pier's face stands proud, on a base, under a capital with a brass necking
        block(kit, (s * half - 0.75 if s > 0 else -half, -0.42, 0), (half if s > 0 else -half + 0.75, 0.1, 0.55), r, moss=0.35, faces="xXyZ")
        drums = 6 if lod == 0 else 5 if lod == 1 else 1
        for k in range(drums):  # Each drum of the pier is a stone of its own, of its own colour
            z0, z1 = (0.55 + (spring - 0.85) * (k + j) / drums for j in (0, 1))
            nudge = r.uniform(-0.008, 0.008) if lod == 0 else 0
            block(kit, (s * half - 0.6 + nudge if s > 0 else -half, -0.3 + nudge, z0 + 0.003), (half if s > 0 else -half + 0.6 + nudge, 0.1, z1 - 0.003), r, moss=0.12, faces="xXy")
        block(kit, (s * half - 0.8 if s > 0 else -half, -0.46, spring - 0.3), (half if s > 0 else -half + 0.8, 0.1, spring), r, moss=0.2, faces="xXyzZ")
        if lod < 2:
            x0, x1 = (half - 0.6, half) if s > 0 else (-half, -half + 0.6)
            band(kit, [(x0, -0.312, spring - 0.42), (x1, -0.312, spring - 0.42)], -Y, 0.2, "brass", r)
        # Side walls
        x = s * (half - 0.08)
        corners = [(x, 0, 0), (x, DEEP, 0), (x, DEEP, spring), (x, 0, spring)]
        quad(kit, corners if s < 0 else [corners[1], corners[0], corners[3], corners[2]], "wall", r, scale=1.0 if lod == 0 else 2)
        if lod < 2:
            block(kit, (min(x, x - s * 0.16), 0.1, spring - 0.12), (max(x, x - s * 0.16), DEEP, spring + 0.06), r, faces="xXzZ")
    # Voussoirs round the arch
    if lod < 2:
        m = 13 if lod == 0 else 7
        for i in range(m):
            t0, t1 = PI * (i + 0.02) / m, PI * (i + 0.98) / m
            q0, q1, y = radius - 0.02, radius + 0.55 + (0.12 if i == m // 2 else 0), -0.13 - (0.08 if i == m // 2 else 0)
            p = lambda t, q, y_: Vector((math.cos(t) * q, y_, spring + math.sin(t) * q))
            v0, v1 = kit.bands["stone"]
            u = r.uniform(0, 1)
            tint = 0.55 + r.uniform(-0.1, 0.1)
            f = [p(t1, q0, y), p(t0, q0, y), p(t0, q1, y), p(t1, q1, y), p(t1, q0, 0.6), p(t0, q0, 0.6), p(t1, q1, front), p(t0, q1, front)]
            uv = [(u, v0), (u + 0.15, v0), (u + 0.15, v1), (u, v1)]
            kit.add(f, [(0, 1, 2, 3), (4, 5, 1, 0), (3, 2, 7, 6)], [uv] * 3, False, 0.1, tint)
    # The vault, with two ribs, and the back wall with a slit window
    for (x0, z0), (x1, z1) in zip(arc[:-1], arc[1:]):
        scale = (half - 0.08) / radius
        k = lambda x, z: (x * scale, spring + (z - spring) * scale)
        (ax, az), (bx, bz) = k(x0, z0), k(x1, z1)
        for y0, y1 in ((0, DEEP / 2), (DEEP / 2, DEEP)) if lod == 0 else ((0, DEEP),):
            v0, v1 = kit.bands["wall"]
            i = arc.index((x0, z0)) % 4
            kit.add(((ax, y0, az), (bx, y0, bz), (bx, y1, bz), (ax, y1, az)), [(0, 1, 2, 3)],
                    [[(y0 / 4, v0 + (v1 - v0) * i / 4), (y0 / 4, v0 + (v1 - v0) * (i + 1) / 4), (y1 / 4, v0 + (v1 - v0) * (i + 1) / 4), (y1 / 4, v0 + (v1 - v0) * i / 4)]], True, 0, 0.42)
    quad(kit, [(-half, DEEP - 0.05, 0), (half, DEEP - 0.05, 0), (half, DEEP - 0.05, HIGH - 0.7), (-half, DEEP - 0.05, HIGH - 0.7)], "wall", r, scale=1.0 if lod == 0 else 2)
    if lod < 2:
        for y in (3.0, 6.0):
            m = 10 if lod == 0 else 6
            for i in range(m):
                t0, t1, q = PI * i / m, PI * (i + 1) / m, half - 0.2
                kit.beam((math.cos(t0) * q, y, spring + math.sin(t0) * q), (math.cos(t1) * q, y, spring + math.sin(t1) * q), 0.32, 0.26, r, up=(math.cos((t0 + t1) / 2), 0, math.sin((t0 + t1) / 2)), strip="stone", band=kit.bands["stone"], ends=False)
    # Cornice, brass line and a flat roof with a parapet
    block(kit, (-half, -0.34, HIGH - 0.7), (half, 0.2, HIGH - 0.35), r, moss=0.3, faces="yzZ")
    block(kit, (-half, -0.5, HIGH - 0.35), (half, 0.2, HIGH - 0.05), r, moss=0.55, faces="yzZ")
    if lod < 2:
        band(kit, [(-half, -0.352, HIGH - 0.52), (half, -0.352, HIGH - 0.52)], -Y, 0.22, "brass", r)
    quad(kit, [(-half, 0, HIGH - 0.05), (half, 0, HIGH - 0.05), (half, DEEP, HIGH - 0.05), (-half, DEEP, HIGH - 0.05)], "paving", r, scale=1.4 if lod == 0 else 4, moss=0.9)
    for i in range(3 if lod < 2 else 1):
        wide = WIDE / (3 if lod < 2 else 1)
        x = -half + wide * (i + 0.5)
        block(kit, (x - wide * 0.3, -0.42, HIGH - 0.05), (x + wide * 0.3, 0.0, HIGH + 0.62), r, moss=0.6)
    # Paving inside
    quad(kit, [(-half, 0, 0.0), (half, 0, 0.0), (half, DEEP, 0.0), (-half, DEEP, 0.0)], "paving", r, scale=1.0 if lod == 0 else 4)


def side_wall(kit):
    """Closes a row of bays: the outer face of the last wall, 9 m deep, at x = 0 and seen from +X."""
    r = kit.random("side")
    quad(kit, [(0, -0.05, -12), (0, DEEP, -12), (0, DEEP, HIGH), (0, -0.05, HIGH)], "wall", r, scale=1.0 if kit.lod == 0 else 3, moss=0.3)


# --- what fills them ------------------------------------------------------------------------------------------------
def stall(kit):
    """A dragon's bed: deep straw against the back wall, a stone trough, a chain that nobody closes, tack on the wall."""
    r, lod = kit.random("stall"), kit.lod
    rings, sides = {0: (9, 32), 1: (4, 14), 2: (2, 6)}[lod]
    rows = []
    for i in range(rings + 1):
        q = i / rings
        row = []
        for j in range(sides + 1):
            a = 2 * PI * j / sides
            rag = 1 + 0.09 * math.sin(3 * a + 1) + 0.05 * math.sin(7 * a)
            bowl = 0.42 * math.exp(-((q - 0.72) / 0.2) ** 2) + 0.12 * (1 - q)
            row.append((math.cos(a) * 2.75 * q * rag, 5.6 + math.sin(a) * 2.7 * q * rag, max(bowl * (1 + 0.25 * math.sin(5 * a + q * 4)) + 0.05 if q < 1 else 0.0, 0.0)))
        rows.append(row)
    kit.sheet_grid(rows, "straw", [2 * PI * 1.8 * j / sides for j in range(sides + 1)], [(i % 2) * 0.96 + 0.02 for i in range(rings + 1)], tint=0.55, smooth=True, flip=True)
    if lod == 0:  # Loose stalks where it has been trodden about
        v0, v1 = kit.bands["straw"]
        for i in range(260):
            a, far = r.uniform(0, 2 * PI), 2.5 + abs(r.normal()) * 0.8
            p = Vector((math.cos(a) * far, 5.6 + math.sin(a) * far, 0.012 + r.uniform(0, 0.02)))
            if abs(p.x) > 3.2 or p.y > 8.8 or p.y < 0.4:
                continue
            t, long = r.uniform(0, PI), r.uniform(0.12, 0.34)
            e, s = Vector((math.cos(t), math.sin(t), r.uniform(-0.05, 0.1))) * long, Vector((-math.sin(t), math.cos(t), 0)) * 0.005
            u = r.uniform(0, 1)
            kit.add((p - s, p + e - s, p + e + s, p + s), [(0, 1, 2, 3)], [[(u, v0 + 0.01), (u + 0.05, v0 + 0.01), (u + 0.05, v0 + 0.014), (u, v0 + 0.014)]], False, 0, 0.8)
    # The trough by the pier, full of water: the darkest, smoothest thing in the picture
    for lo, hi in (((-3.3, 1.2, 0), (-3.12, 3.4, 0.72)), ((-2.42, 1.2, 0), (-2.24, 3.4, 0.72)), ((-3.12, 1.2, 0), (-2.42, 1.38, 0.72)), ((-3.12, 3.22, 0), (-2.42, 3.4, 0.72))):
        block(kit, lo, hi, r, moss=0.4)
    kit.quad([(-3.12, 1.38, 0.6), (-2.42, 1.38, 0.6), (-2.42, 3.22, 0.6), (-3.12, 3.22, 0.6)], "iron", r, tint=0.0)
    if lod == 2:
        return
    # A chain across the front, let down, as thick as a wrist
    for x, y in ((-2.75, -0.1), (2.75, -0.1)):
        tube(kit, [(x + 0.12 * math.cos(t), y - 0.12, 1.5 + 0.12 * math.sin(t)) for t in np.linspace(0, 2 * PI, 11)], 0.022, "brass", r, sides=6, caps=False)
    links = hanging((2.75, -0.26, 1.4), (2.62, -0.34, 0.06), 0.0, 9) + [Vector((2.62 - i * 0.13, -0.42 - 0.12 * math.sin(i * 0.7), 0.04)) for i in range(1, 13)]
    if lod == 0:
        for i, (a, b) in enumerate(zip(links[:-1], links[1:])):
            d = (b - a).normalized()
            side = d.cross(Y if i % 2 else X)
            side = side.normalized() if side.length > 0.1 else Z
            m, k = (a + b) / 2, (b - a).length * 0.68
            tube(kit, [m + d * math.cos(t) * k + side * math.sin(t) * k * 0.55 for t in np.linspace(0, 2 * PI, 9)], 0.016, "iron", r, sides=5, caps=False)
    # Harness on pegs, a hay fork and a broom
    for i, y in enumerate((2.0, 3.1, 4.2)):
        wood(kit, (3.42, y, 2.3), (3.05, y, 2.38), 0.07, 0.07, r)
        for k in range(3 if lod == 0 else 1):
            q = 0.30 + 0.05 * k
            tube(kit, [(3.12 + 0.03 * k, y + math.sin(t) * q * 0.55, 2.38 - q * 1.5 + math.cos(t) * q * 1.5) for t in np.linspace(0, 2 * PI, 13)], 0.02, "leather", r, sides=5, caps=False, squash=0.4, tint=0.45 + 0.12 * i)
    tube(kit, [(3.3, 7.6, 0.02), (3.36, 7.9, 1.75)], [0.018, 0.016], "plank", r, sides=6)
    if lod == 0:
        for k in (-1, 0, 1):
            tube(kit, [(3.36, 7.9, 1.72), (3.37, 7.92 + k * 0.08, 1.84), (3.36, 7.94 + k * 0.09, 2.12)], [0.009, 0.008, 0.003], "iron", r, sides=4)


def forge(kit):
    """The armory's fire: a raised hearth under a hood, anvil, quenching trough, bellows and tongs."""
    r, lod = kit.random("forge"), kit.lod
    block(kit, (-1.5, 6.6, 0), (1.5, 8.9, 0.85), r, moss=0, strip="wall")
    if lod < 2:
        for i in range(26 if lod == 0 else 10):
            a, q = r.uniform(0, 2 * PI), math.sqrt(r.uniform(0, 1)) * 0.62
            kit.rock((math.cos(a) * q, 7.6 + math.sin(a) * q * 0.8, 0.9 + 0.12 * (1 - q)), (0.16, 0.14, 0.12), r, "glow" if q < 0.42 else "iron", moss=0, tint=0.5 if q < 0.42 else 0.1)
    else:
        block(kit, (-0.5, 7.2, 0.85), (0.5, 8.0, 0.98), r, strip="glow")
    for a, b, c, d in (((-1.6, 6.5, 2.6), (1.6, 6.5, 2.6), (0.5, 8.0, 5.6), (-0.5, 8.0, 5.6)), ((1.6, 6.5, 2.6), (1.6, 8.95, 2.6), (0.5, 8.95, 5.6), (0.5, 8.0, 5.6)), ((-1.6, 8.95, 2.6), (-1.6, 6.5, 2.6), (-0.5, 8.0, 5.6), (-0.5, 8.95, 5.6))):
        kit.quad([a, b, c, d], "wall", r, tint=0.32)
    band(kit, [(-1.6, 6.48, 2.66), (1.6, 6.48, 2.66)], -Y, 0.16, "brass", r)
    # The anvil on its oak block
    tube(kit, [(1.5, 4.0, 0), (1.5, 4.0, 0.3), (1.5, 4.0, 0.56)], [0.34, 0.31, 0.32], "plank", r, sides=14)
    kit.beam((1.18, 4.0, 0.64), (1.82, 4.0, 0.64), 0.26, 0.14, r, strip="iron", band=kit.bands["iron"], tint=0.6)
    kit.beam((1.32, 4.0, 0.78), (1.68, 4.0, 0.78), 0.13, 0.2, r, strip="iron", band=kit.bands["iron"], tint=0.6)
    kit.beam((1.12, 4.0, 0.93), (1.86, 4.0, 0.93), 0.17, 0.13, r, strip="iron", band=kit.bands["iron"], tint=1.0)
    tube(kit, [(1.12, 4.0, 0.93), (0.95, 4.0, 0.95), (0.76, 4.0, 0.985)], [0.075, 0.05, 0.012], "iron", r, sides=8, tint=1.0)
    if lod == 2:
        return
    # Quenching trough, and a bench of tools
    for lo, hi in (((-3.2, 3.2, 0), (-3.05, 5.0, 0.6)), ((-2.55, 3.2, 0), (-2.4, 5.0, 0.6)), ((-3.05, 3.2, 0), (-2.55, 3.35, 0.6)), ((-3.05, 4.85, 0), (-2.55, 5.0, 0.6))):
        block(kit, lo, hi, r)
    kit.quad([(-3.05, 3.35, 0.5), (-2.55, 3.35, 0.5), (-2.55, 4.85, 0.5), (-3.05, 4.85, 0.5)], "iron", r, tint=0.0)
    for y in (5.6, 5.9, 6.2):
        wood(kit, (-3.3, y, 0.88), (-1.9, y, 0.88), 0.28, 0.07, r)
    for x in (-3.2, -2.0):
        for y in (5.55, 6.25):
            wood(kit, (x, y, 0), (x, y, 0.85), 0.1, 0.1, r, up=Y)
    # A rail of hanging tongs and hammers on the wall, over a leather apron
    wood(kit, (3.3, 2.0, 2.2), (3.3, 6.2, 2.2), 0.08, 0.1, r)
    for i in range(9 if lod == 0 else 4):
        y = 2.2 + i * 0.46
        long = r.uniform(0.55, 0.9)
        for k in (-1, 1):
            tube(kit, [(3.24, y + k * 0.02, 2.2), (3.22, y + k * 0.05, 2.2 - long * 0.6), (3.22, y - k * 0.03, 2.2 - long * 0.8), (3.22, y + k * 0.015, 2.2 - long)], 0.011, "iron", r, sides=5, tint=0.7)
    # The bellows, a man's length, on a frame beside the hearth
    for z, t in ((1.05, 0.6), (1.45, 0.62)):
        kit.beam((2.5, 6.4, z), (1.7, 8.4, z - 0.12), 0.75, 0.05, r, strip="plank", band=kit.bands["plank"], tint=t, taper=0.35)
    kit.beam((2.48, 6.45, 1.25), (1.74, 8.3, 1.13), 0.66, 0.34, r, strip="leather", band=kit.bands["leather"], tint=0.4, taper=0.35)
    for x, y in ((2.2, 6.6), (2.75, 6.6), (1.9, 7.9)):
        wood(kit, (x, y, 0), (x, y, 1.05), 0.1, 0.1, r, up=Y)


def stand(kit):
    """A timber stand that holds a dragon's saddle or tail fin at chest height, with straps hanging from it."""
    r, lod = kit.random("stand"), kit.lod
    for x in (-0.55, 0.55):
        for y in (-0.35, 0.35):
            wood(kit, (x * 1.15, y * 1.2, 0), (x, y * 0.35, 1.0), 0.085, 0.085, r, up=Y)
    tube(kit, [(-0.8, 0, 1.05), (0.8, 0, 1.05)], 0.13, "plank", r, sides=12)
    if lod == 0:
        for x in (-0.42, 0.36):
            for y in (-1, 1):
                tube(kit, [(x, 0, 1.2), (x, y * 0.17, 1.1), (x + 0.02, y * 0.2, 0.7), (x + 0.03, y * 0.22, 0.42)], 0.03, "leather", r, sides=5, squash=0.25, caps=False)


def mess(kit):
    """The long table of the riders' hall with its benches, jugs and bowls, 5 m along Y."""
    r, lod = kit.random("mess"), kit.lod
    for x in (-0.36, -0.12, 0.12, 0.36) if lod < 2 else (0,):
        wood(kit, (x, 1.6, 0.78), (x, 6.8, 0.78), 0.235 if lod < 2 else 0.95, 0.07, r)
    for y in (2.2, 4.2, 6.2):
        wood(kit, (-0.38, y, 0.7), (0.38, y, 0.7), 0.12, 0.1, r)
        for x in (-0.3, 0.3):
            wood(kit, (x, y, 0), (x, y, 0.7), 0.13, 0.13, r, up=Y)
    for x in (-0.95, 0.95):
        wood(kit, (x, 1.7, 0.45), (x, 6.7, 0.45), 0.3, 0.07, r)
        for y in (2.1, 6.3):
            wood(kit, (x, y, 0), (x, y, 0.42), 0.24, 0.09, r, up=Y)
    if lod < 2:
        for i in range(9 if lod == 0 else 4):
            y, x = 1.95 + i * 0.55, (-1) ** i * r.uniform(0.12, 0.3)
            if i % 3 == 0:
                tube(kit, [(x, y, 0.815), (x, y, 0.87), (x, y, 0.98), (x, y, 1.06), (x, y, 1.10)], [0.07, 0.10, 0.09, 0.05, 0.062], "brass", r, sides=12, caps=False)
            else:
                tube(kit, [(x, y, 0.815), (x, y, 0.84), (x, y, 0.875)], [0.05, 0.095, 0.12], "plank", r, sides=10, caps=False, tint=0.7)
        tube(kit, [(0, 4.1, 0.815), (0, 4.1, 0.83), (0, 4.1, 1.02), (0, 4.1, 1.04)], [0.1, 0.03, 0.025, 0.08], "brass", r, sides=10)
        tube(kit, [(0, 4.1, 1.05), (0, 4.1, 1.12), (0, 4.1, 1.2)], [0.02, 0.028, 0.003], "glow", r, sides=6)


def standard(kit):
    """A brass fire bowl on a stone foot, 2 m high. Its flame is drawn by the game at z = 1.95."""
    r, lod = kit.random("standard"), kit.lod
    block(kit, (-0.42, -0.42, 0), (0.42, 0.42, 0.22), r, moss=0.4)
    block(kit, (-0.31, -0.31, 0.22), (0.31, 0.31, 0.4), r, moss=0.3)
    tube(kit, [(0, 0, 0.4), (0, 0, 0.5), (0, 0, 0.95), (0, 0, 1.45), (0, 0, 1.52)], [0.24, 0.17, 0.13, 0.15, 0.22], "stone", r, sides=12)
    tube(kit, [(0, 0, 1.5), (0, 0, 1.56), (0, 0, 1.68), (0, 0, 1.86), (0, 0, 1.9), (0, 0, 1.84), (0, 0, 1.72)], [0.1, 0.2, 0.38, 0.47, 0.45, 0.42, 0.1], "brass", r, sides=18, caps=False)
    if lod < 2:
        for i in range(9):
            a, q = i * 2.4, 0.09 * math.sqrt(i)
            kit.rock((math.cos(a) * q, math.sin(a) * q, 1.82), (0.14, 0.12, 0.1), r, "glow" if i % 3 else "iron", moss=0, tint=0.3)


def pennon(kit):
    """A narrow banner, 3.6 m long, hung from a brass rod across z = 0. The wind moves it."""
    r = kit.random("pennon")
    cols, rows = {0: (6, 18), 1: (3, 8), 2: (2, 3)}[kit.lod]
    v0, v1 = kit.bands["cloth"]
    pts = [[(-0.62 + 1.24 * j / cols, 0.02 * math.sin(j * 1.7 + i * 0.3), -3.6 * i / rows * (1 - 0.13 * abs(2 * j / cols - 1) * (i == rows))) for j in range(cols + 1)] for i in range(rows + 1)]
    verts = [p for row in pts for p in row]
    faces, uvs = [], []
    at = lambda i, j: (0.004 + 0.206 * i / rows, v0 + (v1 - v0) * (0.02 + 0.96 * j / cols))
    for i in range(rows):
        for j in range(cols):
            faces.append((i * (cols + 1) + j, (i + 1) * (cols + 1) + j, (i + 1) * (cols + 1) + j + 1, i * (cols + 1) + j + 1))
            uvs.append([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)])
    kit.add(verts, faces, uvs, True, 0, 0.55)
    del r


ASSETS = {"court": court, "bay": bay, "side_wall": side_wall, "stall": stall, "forge": forge, "stand": stand, "mess": mess, "standard": standard, "pennon": pennon}
AO = {"court": 1.5, "bay": 5.0, "side_wall": 0.0, "stall": 0.0,  # its straw is one crumpled sheet, on which a bake only leaves blots
       "forge": 1.4}
STANDS = {"stall", "forge", "stand", "mess", "standard"}
