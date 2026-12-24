"""Close-up kit for Skarhold: what the player stands on, leans against and works with, built to be seen from half a metre.

Same rules as skarhold.py: decks have their walking surface at z = 0 and the cliff on +Y. deck, rail, stair and lantern
have the outlines of their namesakes there, which take over a little further off. LOD2 of every piece is also what people bump into.
"""
import math

import numpy as np
from mathutils import Vector

from .near_sheet import LANES

PI = math.pi
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))


# --- parts ----------------------------------------------------------------------------------------------------------
def board(kit, a, b, wide, thick, r, up=Z, strip="plank", tint=None, moss=0.5, warp=0.006, step=1.1, bottom=False, ends=True):
    """One old plank with its wide face along up. The strip's painted edges fall on the plank's own edges."""
    a, b = Vector(a), Vector(b)
    along = b - a
    long = along.length
    along.normalize()
    side = along.cross(Vector(up)).normalized()
    top = side.cross(along)
    lod = kit.lod
    n = max(1, round(long / step)) if lod == 0 else 1
    tint = 0.5 + r.uniform(-0.12, 0.12) if tint is None else tint
    v0, v1 = kit.lane(strip, r, LANES, 0.0) if strip == "plank" else kit.bands[strip]
    if r.random() < 0.5:
        v0, v1 = v1, v0
    u0, c = r.uniform(0, 1), min(0.016, thick * 0.3)
    w, h = wide / 2, thick / 2
    ring = [(-w, -h), (-w, h - c), (-w + c, h), (w - c, h), (w, h - c), (w, -h)] if lod == 0 else [(-w, -h), (-w, h), (w, h), (w, -h)]
    vs = [0.0, 0.05, 0.085, 0.915, 0.95, 1.0] if lod == 0 else [0.0, 0.06, 0.94, 1.0]
    verts, faces, uvs, tints, mosses = [], [], [], [], []
    m = len(ring)
    skew = (r.uniform(-0.03, 0.03), r.uniform(-0.03, 0.03)) if lod == 0 else (0, 0)
    for j in range(n + 1):
        t = j / n
        lift = r.normal() * warp if 0 < j < n else 0
        twist = r.normal() * warp * 0.8
        for x, z in ring:
            nick = r.uniform(-0.006, 0.002) * np.sign(x) if lod == 0 else 0
            off = skew[0] * (1 - t) + skew[1] * t if j in (0, n) else 0
            verts.append(a + along * (long * t + off * x / w) + side * (x + nick) + top * (z + lift + twist * x / w))
    for j in range(n):
        ua, ub = (u0 + long * j / n / kit.metres), (u0 + long * (j + 1) / n / kit.metres)
        for i in range(m if bottom else m - 1):
            k = (i + 1) % m
            faces.append((j * m + i, j * m + k, (j + 1) * m + k, (j + 1) * m + i))
            va, vb = (v0 + (v1 - v0) * vs[i], v0 + (v1 - v0) * vs[k]) if i < m - 1 else (v1, v0)
            uvs.append([(ua, va), (ua, vb), (ub, vb), (ub, va)])
            upright = i in (0, m - 2)
            tints.append(tint - 0.16 if upright else tint + 0.05 if lod == 0 and i in (1, 3) else tint)
            mosses.append(moss)
    if ends and lod < 2:
        e0, e1 = kit.bands["end"]
        for base, back in ((0, True), (n * m, False)):
            q = r.uniform(0, 1)
            f = [base + i for i in range(m)]
            uv = [(q + ring[i][0] / kit.metres, e0 + (ring[i][1] / wide + 0.5) * (e1 - e0)) for i in range(m)]
            faces.append(f[::-1] if back else f)
            uvs.append(uv[::-1] if back else uv)
            tints.append(tint)
            mosses.append(0)
    kit.add(verts, faces, uvs, False, mosses, tints)


def timber(kit, a, b, w, h, r, up=Z, strip="beam", **more):
    """A squared beam, hewn and not sawn: its faces wander."""
    more.setdefault("tint", 0.52 + r.uniform(-0.1, 0.1))
    more.setdefault("bevel", 0.16)
    band = kit.lane("plank", r, LANES, 0.04) if strip == "plank" else None
    kit.beam(a, b, w, h, r, up=up, strip=strip, bow=more.pop("bow", 0.008), band=band, **more)


def pole(kit, points, radii, r, strip="beam", sides=10, **more):
    more.setdefault("tint", 0.52 + r.uniform(-0.08, 0.1))
    band = kit.lane("plank", r, LANES, 0.16) if strip == "plank" else None  # clear of the board's dark, ragged edges
    way = Vector(points[-1]) - Vector(points[0])
    more.setdefault("up", Y if abs(way.normalized().z) > 0.8 else Z)  # no twist in posts, which are parallel to the usual up
    kit.tube(points, radii, strip, sides={0: sides, 1: max(5, sides // 2), 2: 4}[kit.lod], r=r, band=band, caps=more.pop("caps", kit.lod < 2), **more)


def rope(kit, points, radius, r, sides=6, tint=0.5):
    if kit.lod == 2 and radius < 0.03:
        return
    kit.tube(points, radius, "rope", sides={0: sides, 1: 3, 2: 3}[kit.lod], r=r, caps=False, tint=tint, around=2, uv_scale=max(radius / 0.02, 0.5))


def nail(kit, at, r, size=0.017):
    """A hand-forged head: a low pyramid, a little askew."""
    x, y, z = at
    s, a = size * r.uniform(0.8, 1.2), r.uniform(0, PI)
    e0, e1 = kit.bands["iron"]
    ring = [(x + s * math.cos(a + k * PI / 2), y + s * math.sin(a + k * PI / 2), z) for k in range(4)]
    u = r.uniform(0, 1)
    kit.add([*ring, (x, y, z + s * 0.45)], [(k, (k + 1) % 4, 4) for k in range(4)], [[(u, e0), (u + 0.01, e0), (u + 0.005, e1)]] * 4, False, 0, 0.55 + r.uniform(-0.15, 0.25))


def lashing(kit, centre, axis, across, r, size=0.12, turns=5, radius=0.013):
    """Turns of rope round a post where something is tied to it, with loose ends."""
    if kit.lod == 2:
        return
    centre, axis = Vector(centre), Vector(axis).normalized()
    across = Vector(across).normalized()
    other = axis.cross(across)
    if kit.lod == 1:
        kit.tube([centre - axis * radius * turns, centre + axis * radius * turns], size, "rope", sides=5, r=r, caps=False, tint=0.45)
        return
    n = turns * 8
    pts = []
    for i in range(n + 1):
        t = i / 8 * 2 * PI
        k = size * (1 + 0.05 * math.sin(4 * t)) * r.uniform(0.98, 1.03)
        pts.append(centre + axis * ((i / n - 0.5) * 2 * radius * turns) + across * math.cos(t) * k + other * math.sin(t) * k)
    rope(kit, pts, radius, r, sides=5)
    end = pts[-1]
    rope(kit, [end, end + across * 0.03 - Z * 0.05, end + across * 0.035 + other * 0.02 - Z * 0.17, end + across * 0.02 + other * 0.03 - Z * 0.24], radius * 0.9, r, sides=4)


def hanging(a, b, sag, n):
    a, b = Vector(a), Vector(b)
    return [a.lerp(b, i / n) - Z * (sag * 4 * (i / n) * (1 - i / n)) for i in range(n + 1)]


# --- decks ----------------------------------------------------------------------------------------------------------
def deck(kit):
    """12.3 by 13 m of planks of every width, worn, patched and nailed to joists. The sea shows between them."""
    r, lod = kit.random("neardeck"), kit.lod
    w, front, back = 12.3, -6.5, 6.5
    joists = (-5.7, -3.75, -1.8, 0.2, 2.2, 4.2)
    if lod == 2:
        return kit.beam((0, front, -0.15), (0, back, -0.15), w, 0.3, r, strip="plank", band=kit.bands["plank"])
    x = -w / 2
    while x < w / 2 - 0.02:
        wide = min(r.uniform(0.2, 0.36), w / 2 - x)
        if w / 2 - x - wide < 0.12:
            wide = w / 2 - x
        gap = r.uniform(0.008, 0.028)
        cuts = [front - r.uniform(0.0, 0.16)]
        first = joists[int(r.integers(1, 5))]
        cuts += [first, back] if r.random() < 0.75 else [back]
        mid = x + wide / 2
        for a, b in zip(cuts[:-1], cuts[1:]):
            z = -0.045 + r.uniform(-0.009, 0.007)
            patch = r.random() < 0.07
            board(kit, (mid, a + 0.006, z), (mid + r.uniform(-0.004, 0.004), b - 0.006, z), wide - gap, 0.085, r, tint=0.72 if patch else None, step=1.6)
            if lod == 0:
                for j in joists:
                    y = j + (0.06 if abs(j - a) < 0.05 else -0.06 if abs(j - b) < 0.05 else 0)
                    if a < y < b:
                        for s in (-1, 1):
                            if r.random() < 0.94:
                                nail(kit, (mid + s * (wide * 0.32 + r.uniform(-0.015, 0.015)), y + r.uniform(-0.03, 0.03), z + 0.043), r)
        x += wide
    for y in joists:
        timber(kit, (-w / 2 - 0.1, y, -0.24), (w / 2 + 0.1, y, -0.24), 0.2, 0.3, r)
    frames = (-3.6, 2.6)
    for x in frames:
        timber(kit, (x, front + 0.2, -0.62), (x, back, -0.62), 0.42, 0.46, r)
        for y, z, by, bz in ((-5.4, -0.8, 5.5, -10.8), (-1.2, -0.85, -1.4, -5.0), (-1.4, -4.8, 5.5, -4.9)):
            pole(kit, [(x, y, z), (x + 0.05, (y + by) / 2, (z + bz) / 2), (x, by, bz)], [0.24, 0.25, 0.27], r)
        lashing(kit, (x, -5.0, -1.15), (0, 0.6, -0.55), X, r, 0.31, 6, 0.022)
    # The kerb that keeps barrels on board
    if lod == 0:
        for a, b in ((-w / 2, -0.8), (-0.6, w / 2)):
            timber(kit, (a, -6.28, 0.07), (b, -6.28, 0.07), 0.13, 0.15, r, strip="plank")


def rail(kit):
    """4 m of railing along X: adzed posts and split poles, tied with tarred rope."""
    r, lod = kit.random("nearrail"), kit.lod
    if lod == 2:
        for z in (1.0, 0.52):
            kit.beam((-2.15, 0, z), (2.15, 0, z), 0.12, 0.16, r, strip="plank")
        return kit.post(-2.0, 0, -0.55, 1.25, 0.2, r, strip="plank")
    for x in (-2.0, 0.0):
        lean = r.uniform(-0.035, 0.035)
        timber(kit, (x, 0, -0.6), (x + lean, 0, 1.2 + r.uniform(0, 0.12)), 0.17, 0.19, r, up=Y, strip="plank", taper=0.9, bow=0.01)
        for z in (1.0, 0.54):
            lashing(kit, (x + lean * 0.6, -0.02, z), (0, 0, 1), X, r, 0.135, 4, 0.014)
    for z in (1.0, 0.54):
        n = 9 if lod == 0 else 2
        pts = [(-2.2 + 4.4 * i / n, -0.13 + r.uniform(-0.015, 0.015), z + r.uniform(-0.018, 0.018)) for i in range(n + 1)]
        pole(kit, pts, [0.05 + r.uniform(-0.006, 0.006) for _ in pts], r, strip="plank", sides=9, tint=0.62)
    if lod == 0:  # A line hangs slack along the outside
        rope(kit, hanging((-2.0, 0.1, 0.86), (0, 0.1, 0.88), 0.16, 8), 0.013, r, sides=4)


def stair(kit):
    """A flight that climbs 9 m over 12 m along +X, starting at the origin. The cliff is on +Y."""
    r, lod = kit.random("nearstair"), kit.lod
    run, rise, half = 12.0, 9.0, 1.25
    if lod == 2:
        return kit.quad([(0, -half, 0), (run, -half, rise), (run, half, rise), (0, half, 0)], "plank", r)
    slope = Vector((run, 0, rise)).normalized()
    for y in (-half, half):
        timber(kit, (-0.3, y, -0.45), (run + 0.3, y, rise - 0.2), 0.14, 0.4, r)
        for k in np.linspace(0, 1, 6):
            timber(kit, (run * k, y, rise * k - 0.5), (run * k + r.uniform(-0.03, 0.03), y, rise * k + 1.2), 0.15, 0.15, r, up=Y, strip="plank")
            lashing(kit, (run * k, y, rise * k + 1.0), Z, X, r, 0.12, 4, 0.013)
        n = 14 if lod == 0 else 3
        for z in (1.0, 0.52):
            pts = [(run * i / n, y * 0.94, rise * i / n + z + r.uniform(-0.015, 0.015)) for i in range(n + 1)]
            pole(kit, pts, 0.045, r, strip="plank", sides=8, tint=0.62)
    n = 34
    for i in range(n):
        x, z = run * (i + 0.5) / n, rise * (i + 1) / n
        board(kit, (x, -half - r.uniform(0.02, 0.1), z - 0.04), (x, half + r.uniform(0.02, 0.1), z - 0.04 + r.uniform(-0.01, 0.01)), 0.33, 0.075, r, bottom=lod == 0, moss=0.7)
        if lod == 0:
            for y in (-half, half):
                nail(kit, (x - 0.07, y, z - 0.002), r, 0.02)
                nail(kit, (x + 0.07, y, z - 0.002), r, 0.02)
    del slope
    for k in (0.33, 0.68, 1.0):
        for y in (-half, half):
            timber(kit, (run * k, y, rise * k - 0.3), (run * k, y + 0.2, rise * k - 7.5), 0.24, 0.24, r, up=Y)


def lantern(kit):
    """A driftwood post with an iron arm. Its lantern box hangs from the hook at (0, -0.75, 2.62)."""
    r, lod = kit.random("nearlantern"), kit.lod
    pts = [(0, 0, -0.5), (0.03, 0.01, 0.6), (0.0, 0.03, 1.5), (0.04, 0.0, 2.3), (0.02, 0.02, 2.95)]
    pole(kit, pts if lod == 0 else pts[::2], [0.12, 0.115, 0.10, 0.09, 0.07][:: 1 if lod == 0 else 2], r, strip="plank", sides=11)
    if lod == 2:
        return
    kit.tube([(0, 0.1, 2.72), (0, -0.4, 2.8), (0, -0.7, 2.74), (0, -0.76, 2.66), (0, -0.74, 2.6)], [0.017, 0.016, 0.013, 0.011, 0.009], "iron", sides=6 if lod == 0 else 3, r=r, tint=0.6)
    kit.tube([(0, -0.07, 2.3), (0, -0.3, 2.55), (0, -0.44, 2.79)], 0.011, "iron", sides=5 if lod == 0 else 3, r=r, tint=0.6)
    for z in (2.28, 2.71):
        kit.tube([(0.02, 0.01, z - 0.025), (0.02, 0.01, z + 0.025)], 0.098, "iron", sides=11 if lod == 0 else 5, r=r, caps=False, tint=0.6)
    lashing(kit, (0.01, 0.02, 1.35), Z, X, r, 0.108, 7, 0.013)
    flame(kit, (0, -0.75, 2.1))


def flame(kit, at):
    """The burning wick inside a lantern box, and its light on the horn panes."""
    r = kit.random("flame")
    x, y, z = at
    with kit.at(at):
        kit.tube([(0, 0, 0.06), (0, 0, 0.10), (0, 0, 0.15), (0, 0, 0.21)], [0.012, 0.03, 0.022, 0.003], "glow", sides=6 if kit.lod == 0 else 4, r=r, caps=False, tint=1.0)


# --- things on the decks --------------------------------------------------------------------------------------------
def coil(kit):
    """A thick mooring rope laid down in rings by somebody who has done it a thousand times."""
    r, lod = kit.random("coil"), kit.lod
    if lod == 2:
        return kit.tube([(0, 0, 0), (0, 0, 0.3)], [0.5, 0.44], "rope", sides=7, r=r)
    pts, step = [], 0.42 if lod == 0 else 0.8
    a = 0.0
    while a < 2 * PI * 9:
        layer, share = divmod(a / (2 * PI), 3)
        way = share / 3 if layer % 2 else 1 - share / 3
        rad = 0.2 + 0.24 * way
        pts.append(Vector((math.cos(a) * rad * r.uniform(0.97, 1.03), math.sin(a) * rad * r.uniform(0.97, 1.03), 0.036 + layer * 0.068 + r.uniform(-0.004, 0.004))))
        a += step
    pts += [Vector((0.62, 0.1, 0.05)), Vector((0.85, -0.14, 0.036)), Vector((1.12, -0.1, 0.036)), Vector((1.3, 0.12, 0.036))]
    kit.tube(pts, 0.036, "rope", sides=7 if lod == 0 else 4, r=r, around=2, uv_scale=1.6, tint=0.5)


def sacks(kit):
    """Four full sacks thrown against each other, tied at the neck."""
    r, lod = kit.random("sacks"), kit.lod
    for k, (x, y, z, turn, tip) in enumerate(((0, 0, 0, 0.3, 0.12), (0.52, 0.06, 0, 1.2, -0.1), (0.24, 0.42, 0, 2.2, 0.15), (0.3, 0.12, 0.4, 0.8, 1.25))):
        with kit.at((x, y, z), turn, tilt=(tip, 0)):
            zs = [0, 0.04, 0.16, 0.34, 0.5, 0.6, 0.655, 0.70, 0.77]
            rad = [0.17, 0.235, 0.275, 0.26, 0.2, 0.11, 0.048, 0.075, 0.11]
            if lod:
                zs, rad = (zs[1::2] if lod == 1 else zs[1::3]), (rad[1::2] if lod == 1 else rad[1::3])
            sides = {0: 16, 1: 8, 2: 5}[lod]
            lumps = [r.uniform(0, 6), r.uniform(0, 6)]
            rows = []
            for h, q in zip(zs, rad):
                row = []
                for i in range(sides + 1):
                    a = 2 * PI * i / sides
                    fold = 1 + 0.06 * math.sin(2 * a + lumps[0]) + (0.05 * math.sin(7 * a + lumps[1]) if lod == 0 else 0) * (0.4 + h * 1.6)
                    row.append((math.cos(a) * q * fold, math.sin(a) * q * fold * 0.86, h))
                rows.append(row)
            kit.sheet_grid(rows, "sack", [2 * PI * 0.27 * i / sides for i in range(sides + 1)], [((h * 7) % 1) * 0.0 + min(h / 0.78, 1) for h in zs], tint=0.5 + 0.06 * (k % 3 - 1))
            if lod == 0:
                lashing(kit, (0, 0, 0.655), Z, X, r, 0.058, 3, 0.008)


def one_fish(kit, at, turn, long, r, fresh=False, tilt=(0.0, 0.0)):
    """A fish along +X from its head. Dried ones are split and flat."""
    k = int(r.integers(4)) + (4 if fresh else 0)
    v0, v1 = kit.bands["fish"]
    outline = [(0, 0.02), (0.06, 0.32), (0.2, 0.75), (0.38, 0.95), (0.6, 0.62), (0.8, 0.26), (0.88, 0.2), (1.0, 0.78)]
    if kit.lod or not fresh:
        outline = outline[::2] + [outline[-1]]
    half = long * (0.15 if fresh else 0.2)
    verts, faces, uvs = [], [], []
    thick = 0.42 if fresh else 0.10
    for x, q in outline:
        body = q * half * (thick if x < 0.85 else 0.03)
        curl = 0 if fresh else 0.06 * long * math.sin(x * 5)
        verts += [(x * long, -q * half, curl), (x * long, 0, body + curl), (x * long, q * half, curl), (x * long, 0, -body + curl)]
    for i in range(len(outline) - 1):
        for j, (a, b) in enumerate(((0, 0.5), (0.5, 1), (1, 0.5), (0.5, 0))):
            q = (j + 1) % 4
            faces.append((i * 4 + j, (i + 1) * 4 + j, (i + 1) * 4 + q, i * 4 + q))
            ua, ub = (k + 0.02 + outline[i][0] * 0.96) / 8, (k + 0.02 + outline[i + 1][0] * 0.96) / 8
            uvs.append([(ua, v0 + (v1 - v0) * a), (ub, v0 + (v1 - v0) * a), (ub, v0 + (v1 - v0) * b), (ua, v0 + (v1 - v0) * b)])
    with kit.at(at, turn, tilt=tilt):
        kit.add(verts, faces, uvs, True, 0, 0.55 + r.uniform(-0.12, 0.12))


def rack(kit):
    """A drying rack with rows of split fish, tied by the tail in pairs."""
    r, lod = kit.random("nearrack"), kit.lod
    for x in (-2.6, 0, 2.6) if lod < 2 else (-2.6, 2.6):
        for y in (-1, 1):
            pole(kit, [(x + r.uniform(-0.03, 0.03), y * 1.2, 0), (x, y * 0.45, 1.8), (x, -y * 0.25, 3.35)], [0.075, 0.065, 0.05], r, strip="plank", sides=8)
        lashing(kit, (x, 0, 2.86), (1, 0, 0), Y, r, 0.12, 6, 0.014)
    for y, z in ((0, 2.72), (-0.42, 2.0), (0.42, 2.0), (-0.72, 1.3), (0.72, 1.3)):
        n = 6 if lod == 0 else 1
        pole(kit, [(-3.1 + 6.2 * i / n, y, z + r.uniform(-0.02, 0.02)) for i in range(n + 1)], 0.034, r, strip="plank", sides=7)
        if lod == 2:
            kit.quad([(-2.7, y, z - 0.65), (2.7, y, z - 0.65), (2.7, y, z), (-2.7, y, z)], "sack", r, tint=0.35)
            continue
        x = -2.85
        while x < 2.85:
            x += r.uniform(0.09, 0.19) * (1 if lod == 0 else 2.4)
            if r.random() < 0.1:
                x += 0.25
            if abs(x) > 2.9:
                continue
            long = r.uniform(0.5, 0.72)
            side = 1 if r.random() < 0.5 else -1
            # Tail up: the fish runs downwards from its tail
            with kit.at((x, y + side * 0.045, z - long + 0.03), r.uniform(-0.5, 0.5)):
                one_fish(kit, (0, 0, 0), 0, long, r, tilt=(PI / 2 + r.uniform(-0.12, 0.12), -PI / 2))
            if lod == 0:
                kit.beam((x, y - 0.05, z + 0.036), (x, y + 0.05, z + 0.036), 0.014, 0.012, r, strip="rope", bevel=0, ends=False)


def table(kit):
    """The gutting table: a thick, scarred top on trestles, with today's catch."""
    r, lod = kit.random("table"), kit.lod
    if lod == 2:
        return kit.beam((-1.1, 0, 0.45), (1.1, 0, 0.45), 0.8, 0.9, r, strip="plank", band=kit.bands["plank"])
    for y in (-0.28, 0, 0.28):
        board(kit, (-1.15 + r.uniform(-0.04, 0.04), y, 0.86), (1.15 + r.uniform(-0.04, 0.04), y, 0.86), 0.27, 0.07, r, tint=0.6, moss=0, bottom=True)
    for x in (-0.8, 0.8):
        timber(kit, (x, -0.42, 0.78), (x, 0.42, 0.78), 0.1, 0.11, r, strip="plank")
        for y in (-1, 1):
            timber(kit, (x + 0.06 * y, y * 0.42, 0), (x, y * 0.24, 0.8), 0.085, 0.085, r, up=X, strip="plank")
        timber(kit, (x, -0.38, 0.28), (x, 0.38, 0.28), 0.05, 0.08, r, strip="plank")
    for i, (x, y, a) in enumerate(((-0.9, 0.12, 0.25), (-0.82, -0.05, 0.1), (-0.95, -0.2, -0.12), (-0.55, 0.26, 0.05), (0.35, 0.18, 2.7), (0.5, 0.05, 3.0), (0.42, -0.2, 0.4))):
        one_fish(kit, (x, y, 0.925 + (i % 2) * 0.01), a, r.uniform(0.38, 0.55), r, fresh=True, tilt=(r.uniform(-0.2, 0.2) + PI / 2 * 0.0, 0))


def catch(kit):
    """A heap of fresh fish, 0.6 m across, to fill tubs and baskets."""
    r, lod = kit.random("catch"), kit.lod
    if lod == 2:
        return kit.tube([(0, 0, 0), (0, 0, 0.08)], [0.28, 0.12], "fish", sides=6, r=r)
    for i in range(17 if lod == 0 else 8):
        a, far = r.uniform(0, 2 * PI), 0.21 * math.sqrt(r.uniform(0, 1))
        turn, long = r.uniform(0, 2 * PI), r.uniform(0.24, 0.36)
        x, y = math.cos(a) * far - math.cos(turn) * long / 2, math.sin(a) * far - math.sin(turn) * long / 2
        one_fish(kit, (x, y, 0.03 + 0.085 * (1 - (far / 0.21) ** 2) + i * 0.0016), turn, long, r, fresh=True, tilt=(r.uniform(-0.5, 0.5), r.uniform(-0.12, 0.12)))


def logs(kit):
    """Split firewood stacked between two stakes, 2 m long and 1.2 m high."""
    r, lod = kit.random("logs"), kit.lod
    if lod == 2:
        return kit.beam((-1, 0, 0.55), (1, 0, 0.55), 0.45, 1.1, r, strip="plank", band=kit.bands["plank"])
    size = 0.135 if lod == 0 else 0.24
    rows = int(1.15 / size)
    for j in range(rows):
        n = int(2.0 / size)
        for i in range(n):
            x = -1 + (i + 0.5 + 0.5 * (j % 2)) * 2 / n + r.uniform(-0.012, 0.012)
            if abs(x) > 0.98:
                continue
            q, a = size * r.uniform(0.44, 0.56), r.uniform(0, 2 * PI)
            depth = r.uniform(0.19, 0.25)
            z = size / 2 + j * size * 0.93
            pole(kit, [(x, -depth, z), (x + r.uniform(-0.01, 0.01), depth, z)], q, r, strip="beam" if r.random() < 0.6 else "plank", sides=5 if r.random() < 0.6 else 7, tint=r.uniform(0.4, 0.75))
    for x in (-1.06, 1.06):
        pole(kit, [(x, 0, 0), (x * 1.02, 0, 1.35)], 0.045, r, strip="plank", sides=7)


def bench(kit):
    r, lod = kit.random("bench"), kit.lod
    board(kit, (-0.95, 0, 0.44), (0.95, 0, 0.44), 0.34, 0.07, r, tint=0.62, moss=0, bottom=True)
    for x in (-0.68, 0.68):
        for y in (-1, 1) if lod < 2 else (0,):
            pole(kit, [(x * 1.1, y * 0.16, 0), (x, y * 0.09, 0.42)], [0.032, 0.036], r, strip="plank", sides=7)


def boat(kit):
    """A clinker-built faering, 5.2 m long, upright on two trestles for new tar. Bow towards -X."""
    r, lod = kit.random("boat"), kit.lod
    long, strakes = 5.2, 6
    if lod == 2:
        strakes = 2
    n = {0: 12, 1: 7, 2: 4}[lod]

    def hull(t, q):
        """t from -1 at the bow to 1 at the stern, q from 0 at the keel to 1 at the rail."""
        full = max(1 - abs(t) ** 2.6, 0) ** 0.72
        beam = 0.74 * full * math.sin(min(q * 1.12, 1) * PI / 2) ** 0.8
        sheer = 0.52 + 0.34 * abs(t) ** 2.4
        keel = 0.15 * abs(t) ** 3.5
        return Vector((t * long / 2 * (1 + 0.05 * q), beam, keel + (sheer - keel) * q ** 1.12))

    with kit.at((0, 0, 0.62)):
        for side in (-1, 1):
            for s in range(strakes):
                q0, q1 = s / strakes, (s + 1) / strakes
                ts = np.linspace(-1, 1, n + 1)
                tint = 0.46 + r.uniform(-0.08, 0.08)
                flip = lambda p, out=0.0: Vector((p.x, side * (p.y + out), p.z))
                low = [flip(hull(t, max(q0 - 0.035, 0)), 0.020) for t in ts]
                high = [flip(hull(t, q1), 0.004) for t in ts]
                u = [float(t * long / 2) + s * 0.37 for t in ts]
                band = kit.lane("plank", r, LANES, 0.02) if s % 3 else kit.bands["beam"]
                kit.sheet_grid([low, high], band, u, [0, 1], tint=tint, smooth=True, moss=0, flip=side > 0)
                inner_low = [flip(hull(t, q0), -0.014) for t in ts]
                inner_high = [flip(hull(t, q1), -0.016) for t in ts]
                kit.sheet_grid([inner_low, inner_high], band, u, [0, 1], tint=tint - 0.14, smooth=True, moss=0, flip=side < 0)
                if lod < 2:
                    lip = [flip(hull(t, max(q0 - 0.035, 0)), -0.004) for t in ts]
                    kit.sheet_grid([lip, low], band, u, [0.45, 0.5], tint=0.25, smooth=False, moss=0, flip=side > 0)
                if lod == 0:
                    for t in np.linspace(-0.84, 0.84, 9):
                        p = flip(hull(t, q0 + 0.02), 0.024)
                        kit.rock((p.x, p.y, p.z), (0.02, 0.012, 0.02), r, "iron", moss=0, tint=0.6)
            ts = np.linspace(-0.97, 0.97, n + 1)
            pole(kit, [Vector((p.x, side * p.y, p.z + 0.01)) for p in (hull(t, 1.0) for t in ts)], 0.028, r, sides=7, strip="plank", tint=0.66)
        if lod < 2:
            keel = [(-2.78, 0, 1.16), (-2.72, 0, 0.8), (-2.45, 0, 0.3), (-2.0, 0, 0.07), (-1, 0, -0.03), (1, 0, -0.03), (2.0, 0, 0.07), (2.45, 0, 0.3), (2.72, 0, 0.8), (2.78, 0, 1.16)]
            for a, b in zip(keel[:-1], keel[1:]):
                kit.beam(a, b, 0.055, 0.11, r, up=(0, 1, 0) if abs(a[0]) > 2.3 else Z, strip="beam", tint=0.5, ends=False)
            for t in (-0.62, -0.36, -0.1, 0.16, 0.42, 0.66):
                rib = [hull(t, q) for q in np.linspace(0, 0.96, 6)]
                for side in (-1, 1):
                    kit.tube([(p.x, side * max(p.y - 0.04, 0), p.z + 0.02) for p in rib], 0.024, "plank", sides=4 if lod == 0 else 3, r=r, tint=0.55, caps=False)
            for t in (-0.36, 0.16, 0.5):
                p = hull(t, 0.72)
                board(kit, (p.x, -p.y + 0.02, p.z), (p.x, p.y - 0.02, p.z), 0.2, 0.035, r, tint=0.66, moss=0, bottom=True)
            for y, a in ((-0.14, 0.02), (0.12, -0.03)):  # Oars lie across the thwarts
                pole(kit, [(-1.7, y, 0.47), (1.0, y + a * 3, 0.5)], [0.024, 0.021], r, strip="plank", sides=7, tint=0.7)
                board(kit, (1.0, y + a * 3, 0.5), (1.75, y + a * 4, 0.51), 0.12, 0.02, r, tint=0.7, moss=0, bottom=True)
    for x in (-1.35, 1.35):  # The trestles
        timber(kit, (x, -0.62, 0.55), (x, 0.62, 0.55), 0.13, 0.13, r, strip="plank")
        for y in (-1, 1):
            for d in (-1, 1) if lod < 2 else (0,):
                timber(kit, (x + d * 0.26, y * 0.62, 0), (x, y * 0.44, 0.55), 0.085, 0.085, r, up=Y, strip="plank")


def oars(kit):
    """Oars, a boathook and a long gaff, leaning together against the rock."""
    r = kit.random("oars")
    for i, (x, lean, long) in enumerate(((0, 0.62, 3.3), (0.26, 0.55, 3.35), (0.52, 0.66, 3.2), (0.85, 0.5, 3.6))):
        top = Vector((x + r.uniform(-0.12, 0.2), lean, long))
        foot = Vector((x, 0, 0))
        d = (top - foot).normalized()
        if i < 3:
            pole(kit, [foot + d * 0.85, top], [0.026, 0.022], r, strip="plank", sides=8, tint=0.66)
            board(kit, foot + d * 0.02, foot + d * 0.9, 0.13, 0.024, r, up=(r.uniform(-0.2, 0.2), -1, 0.2), tint=0.62, moss=0, bottom=True)
        else:
            pole(kit, [foot, top], [0.022, 0.018], r, strip="plank", sides=7)
            if kit.lod < 2:
                kit.tube([top - d * 0.12, top + d * 0.1, top + d * 0.16 + X * 0.05, top + d * 0.1 + X * 0.1, top + X * 0.1], [0.026, 0.014, 0.011, 0.009, 0.003], "iron", sides=6, r=r, tint=0.6)


def tar(kit):
    """A tar pot over embers on a flat stone, its brush across the rim."""
    r, lod = kit.random("tar"), kit.lod
    kit.rock((0, 0, 0.06), (0.95, 0.85, 0.16), r, "iron", moss=0, tint=0.75)
    zs, rad = [0.24, 0.28, 0.4, 0.54, 0.62, 0.64], [0.06, 0.16, 0.225, 0.215, 0.19, 0.205]
    if lod:
        zs, rad = zs[::2], rad[::2]
    kit.tube([(0, 0, z) for z in zs], rad, "iron", sides={0: 14, 1: 8, 2: 5}[lod], r=r, tint=0.35, caps=False)
    if lod == 2:
        return
    kit.tube([(0, 0, 0.57), (0, 0, 0.585)], [0.19, 0.185], "iron", sides=12, r=r, tint=0.02)
    for a in (0.3, 2.4, 4.5):
        c, s = math.cos(a), math.sin(a)
        pole(kit, [(c * 0.62, s * 0.62, 0.02), (0, 0, 1.45), (-c * 0.08, -s * 0.08, 1.62)], [0.028, 0.024, 0.02], r, strip="plank", sides=6)
    kit.tube([(0.2, 0, 0.62), (0.13, 0, 0.9), (0, 0, 0.99), (-0.13, 0, 0.9), (-0.2, 0, 0.62)], 0.008, "iron", sides=5, r=r, caps=False)
    kit.tube([(0, 0, 0.99), (0, 0, 1.44)], 0.009, "iron", sides=4, r=r, caps=False)
    for i in range(7):  # Embers between charred sticks
        a = i * 0.9
        kit.rock((math.cos(a) * 0.13, math.sin(a) * 0.13, 0.16), (0.1, 0.08, 0.05), r, "glow" if i % 2 else "beam", moss=0, tint=0.5 if i % 2 else 0.1)
        if lod == 0:
            pole(kit, [(math.cos(a) * 0.36, math.sin(a) * 0.36, 0.17), (math.cos(a) * 0.05, math.sin(a) * 0.05, 0.2)], 0.022, r, sides=5, tint=0.15)
    pole(kit, [(-0.32, 0.12, 0.68), (0.34, -0.1, 0.66)], 0.013, r, strip="plank", sides=6, tint=0.4)


def floats(kit):
    """Wooden net floats strung on a line, hung up to dry over a rail 2 m long."""
    r, lod = kit.random("floats"), kit.lod
    if lod == 2:
        return kit.beam((-0.9, 0, -0.45), (0.9, 0, -0.5), 0.06, 0.06, r, strip="plank", ends=False)
    line = hanging((-1, 0, 0), (0, 0, 0), 0.5, 10) + hanging((0, 0, 0), (1, 0.02, 0), 0.62, 10)[1:]
    rope(kit, line, 0.009, r, sides=4)
    for i, p in enumerate(line):
        if i % 10 in (0,):
            continue
        a = r.uniform(0, PI)
        d = Vector((math.cos(a), math.sin(a) * 0.4, 0.3)).normalized() * 0.055
        kit.tube([p - d, p - d * 0.6, p + d * 0.6, p + d], [0.03, 0.05, 0.05, 0.03], "plank", sides=8 if lod == 0 else 5, r=r, tint=0.62, band=kit.lane("plank", r, LANES, 0.1))


def laundry(kit):
    """A washing line between two poles, 5 m apart. Its cloth is 'washing', which the wind moves."""
    r = kit.random("laundry")
    for x in (-2.5, 2.5):
        pole(kit, [(x, 0, -0.1), (x + 0.03, 0.02, 1.2), (x * 1.01, 0, 2.35)], [0.055, 0.048, 0.04], r, strip="plank", sides=8)
        lashing(kit, (x, 0, 2.18), Z, X, r, 0.052, 5, 0.009)
    rope(kit, hanging((-2.5, 0, 2.2), (2.5, 0, 2.2), 0.14, 12), 0.008, r, sides=4)
    if kit.lod == 0:
        for x in (-2.0, -1.4, -0.98, -0.32, 0.0, 0.62, 1.02, 1.42, 1.95):
            z = 2.2 - 0.14 * (1 - (x / 2.5) ** 2)
            kit.beam((x, -0.012, z + 0.03), (x, -0.012, z - 0.06), 0.014, 0.02, r, up=Y, strip="plank", bevel=0)


def washing(kit):
    """Two shirts, a blanket and breeches, hanging from z = 0 along X, to go on a laundry line."""
    r = kit.random("washing")
    fine = {0: 1.0, 1: 0.5, 2: 0.25}[kit.lod]

    def cloth(x0, x1, tall, tint, shape, strip="linen"):
        cols, rows = max(2, round((x1 - x0) / 0.09 * fine)), max(2, round(tall / 0.12 * fine))
        ripple = r.uniform(0, 6)
        pts = []
        for i in range(rows + 1):
            q = i / rows
            row = []
            for j in range(cols + 1):
                t = j / cols * 2 - 1
                left, right = shape(q)
                x = (x0 + x1) / 2 + (x1 - x0) / 2 * (left + (right - left) * (t + 1) / 2)
                row.append(Vector((x, 0.05 * q * math.sin(x * 9 + ripple), -0.14 * (1 - (x / 2.5) ** 2) - tall * q - 0.03 * (1 - q) * (1 - abs(math.cos(x * 7))))))
            pts.append(row)
        u = [(x1 - x0) * j / cols for j in range(cols + 1)]
        kit.sheet_grid(pts, strip, u, [1 - (i / rows) * 0.98 for i in range(rows + 1)], tint=tint, smooth=True)

    def shirt(q):  # Wide where the sleeves hang
        return (-1, 1) if q < 0.34 else (-0.56 - 0.1 * q, 0.56 + 0.1 * q)

    cloth(-2.05, -0.95, 0.92, 0.55, shirt)
    cloth(-0.35, 0.65, 1.15, 0.24, lambda q: (-1, 1), "sack")
    for s in (-1, 1):  # Breeches: two legs under one waist
        cloth(1.02 if s < 0 else 1.215, 1.215 if s < 0 else 1.42, 0.85, 0.34, lambda q, s=s: (-1 - 0.15 * q, 1 - 0.35 * q) if s < 0 else (-1 + 0.35 * q, 1 + 0.15 * q))
    cloth(1.5, 1.98, 0.5, 0.6, lambda q: (-1, 1))


# --- nets: cut out of plain sheets by a pattern that the game draws, two centimetres to the mesh ---------------------
def net_sheet(kit, points, wide, tall, tint=0.5):
    rows, cols = len(points), len(points[0])
    verts = [p for row in points for p in row]
    faces, uvs = [], []
    for i in range(rows - 1):
        for j in range(cols - 1):
            faces.append((i * cols + j, i * cols + j + 1, (i + 1) * cols + j + 1, (i + 1) * cols + j))
            at = lambda a, b: (b / (cols - 1) * wide, 0.02 + a / (rows - 1) * tall)
            uvs.append([at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)])
    kit.add(verts, faces, uvs, True, 0, tint)


def net_hung(kit):
    """A net hung up along X to dry and be mended: 5 m wide, in heavy swags from z = 0 down."""
    r = kit.random("nethung")
    cols, rows = {0: (40, 9), 1: (20, 4), 2: (6, 2)}[kit.lod]
    for layer in range(2 if kit.lod < 2 else 1):
        shift = r.uniform(0, 6)
        pts = []
        for i in range(rows + 1):
            q = i / rows
            row = []
            for j in range(cols + 1):
                x = -2.5 + 5 * j / cols
                swag = abs(math.sin(x * PI / 1.66 + layer * 0.5))
                fold = math.sin(x * 11 + shift + q * 2) * 0.07 * (0.35 + q) + math.sin(x * 5 + shift) * 0.05
                row.append(Vector((x * (1 - 0.06 * q), fold + layer * 0.09 - 0.05, -0.05 * swag - 0.22 * swag * (1 - q) - q * (1.55 - 0.35 * swag + layer * 0.22))))
            pts.append(row)
        net_sheet(kit, pts, 5.6, 1.7, 0.42 + layer * 0.12)


def net_heap(kit):
    """A wet net as it was dropped: folds over folds."""
    r = kit.random("netheap")
    rings, sides = {0: (7, 26), 1: (4, 12), 2: (2, 7)}[kit.lod]
    for layer in range({0: 4, 1: 2, 2: 1}[kit.lod]):
        size, tall = 1.05 - layer * 0.13, 0.20 + layer * 0.085
        shift = [r.uniform(0, 6) for _ in range(4)]
        pts = []
        for i in range(rings + 1):
            q = i / rings
            row = []
            for j in range(sides + 1):
                a = 2 * PI * j / sides
                rag = 1 + 0.16 * math.sin(3 * a + shift[0]) + 0.10 * math.sin(5 * a + shift[1])
                fold = 0.045 * math.sin(9 * a + shift[2] + q * 5) + 0.03 * math.sin(15 * q + 4 * a + shift[3])
                far = q * size * rag
                row.append(Vector((math.cos(a) * far, math.sin(a) * far * 0.72, max(tall * (1 - q ** 1.7) + fold * (1 - q * 0.6), 0.012 + 0.01 * layer))))
            pts.append(row)
        net_sheet(kit, pts, 4.2, size * 1.3, 0.36 + layer * 0.07)
        if layer == 0:  # Marked by its texture place: too deep in the heap to see through
            low = [[p * 0.93 - Z * 0.012 for p in row] for row in pts]
            start = len(kit.uvs)
            net_sheet(kit, low, 4.2, size * 1.3, 0.2)
            kit.uvs[start:] = [(0.0, 0.0)] * (len(kit.uvs) - start)


# --- the crane, in the parts that move ------------------------------------------------------------------------------
TIP = Vector((0, -9.5, 9.4))


def crane(kit):
    """Everything of the cargo crane that stands still. Rope, drum and load are parts of their own."""
    r, lod = kit.random("nearcrane"), kit.lod
    timber(kit, (0, 0, -1.5), (0, 0, 6.6), 0.5, 0.5, r, up=Y, tint=0.75)
    for a in range(4):
        c, s = math.cos(a * PI / 2 + PI / 4), math.sin(a * PI / 2 + PI / 4)
        timber(kit, (c * 2.3, s * 2.3, 0.1), (c * 0.2, s * 0.2, 2.6), 0.22, 0.25, r, strip="plank")
        if lod < 2:
            timber(kit, (0, 0, 0.12), (c * 2.7, s * 2.7, 0.12), 0.28, 0.24, r)
            for k in (0.93,):
                lashing(kit, (c * 2.3 * k, s * 2.3 * k, 0.3), (c, s, 0), Z, r, 0.27, 6, 0.018)
    for x in (-0.3, 0.3):
        timber(kit, (x, 2.6, 3.4), TIP + X * (x * 0.4), 0.2, 0.34, r, tint=0.55, bow=0.03, strip="plank")
        timber(kit, (x, -0.2, 6.4), (x, 2.4, 3.5), 0.15, 0.17, r)
    timber(kit, (0, 0.1, 1.9), (0, -4.6, 6.5), 0.24, 0.26, r, up=X, strip="plank")
    if lod < 2:
        # A box of ballast holds the other end down
        for y in (2.42, 3.38):
            for k in range(4):
                board(kit, (-0.62, y, 1.72 + k * 0.23), (0.62, y, 1.72 + k * 0.23), 0.22, 0.05, r, up=Y * (1 if y > 3 else -1), moss=0, bottom=True)
        for x in (-0.6, 0.6):
            for k in range(4):
                board(kit, (x, 2.42, 1.72 + k * 0.23), (x, 3.38, 1.72 + k * 0.23), 0.22, 0.05, r, up=X * (1 if x > 0 else -1), moss=0, bottom=True)
            timber(kit, (x, 2.42, 1.55), (x * 0.55, 2.62, 3.4), 0.1, 0.1, r, up=Y)
            timber(kit, (x, 3.38, 1.55), (x * 0.55, 2.7, 3.4), 0.1, 0.1, r, up=Y)
        kit.beam((0, 2.42, 1.6), (0, 3.38, 1.6), 1.2, 0.06, r, strip="plank", band=kit.bands["plank"], tint=0.4)
        for i in range(12):
            kit.rock((r.uniform(-0.42, 0.42), r.uniform(2.6, 3.2), 2.52 + r.uniform(-0.05, 0.08)), (r.uniform(0.3, 0.5), r.uniform(0.28, 0.42), 0.32), r, "iron", moss=0, tint=1.0)
        for z in (1.9, 2.4):
            rope(kit, [(-0.66, 2.36, z), (0, 2.355, z - 0.02), (0.66, 2.36, z), (0.67, 2.9, z), (0.66, 3.45, z), (0, 3.455, z + 0.02), (-0.66, 3.45, z), (-0.67, 2.9, z), (-0.66, 2.36, z)], 0.02, r, sides=5)
        for x in (-0.14, 0.14):  # Cheeks of the block at the tip
            board(kit, TIP + Vector((x, 0.1, 0.35)), TIP + Vector((x, -0.1, -0.5)), 0.42, 0.05, r, up=X, tint=0.55, moss=0, bottom=True)
        for x in (-0.95, 0.95):  # Where the drum turns
            timber(kit, (x, 0.95, 0.1), (x, 0.95, 1.75), 0.16, 0.2, r, up=Y, strip="plank")
        lashing(kit, (0, 0.0, 6.0), Z, X, r, 0.4, 7, 0.022)
        lashing(kit, (0, -4.45, 6.35), (0, -0.7, 0.7), X, r, 0.36, 7, 0.02)
        timber(kit, (0.42, -0.1, 0.24), (0.42, -0.1, 1.15), 0.09, 0.09, r, up=Y, strip="plank")  # a cleat for the free end
        rope(kit, [(0.42, -0.1, 1.0), (0.5, -0.2, 0.7), (0.62, -0.3, 0.3), (0.9, -0.2, 0.26), (1.1, 0.1, 0.27)], 0.02, r)
    else:
        kit.beam((0, 2.42, 2.1), (0, 3.38, 2.1), 1.24, 0.95, r, strip="plank", band=kit.bands["plank"], tint=0.5)


def drum(kit):
    """The winch: a rope drum with a spoked wheel at each end, turning about X."""
    r, lod = kit.random("drum"), kit.lod
    pole(kit, [(-0.75, 0, 0), (0.75, 0, 0)], 0.17, r, strip="plank", sides=12)
    if lod < 2:
        rope(kit, [Vector((-0.5 + 1.0 * i / 176, 0.195 * math.cos(i * PI / 4), 0.195 * math.sin(i * PI / 4))) for i in range(177 if lod == 0 else 9)], 0.024, r, sides=4)
        kit.tube([(-1.15, 0, 0), (1.15, 0, 0)], 0.035, "iron", sides=8 if lod == 0 else 4, r=r)
    for x in (-0.72, 0.72):
        n = 16 if lod == 0 else 8
        p = lambda t, k: Vector((x, math.cos(t) * k, math.sin(t) * k))
        for i in range(n):
            a, b = 2 * PI * i / n, 2 * PI * (i + 1) / n
            kit.beam(p(a, 0.72), p(b, 0.72), 0.075, 0.1, r, up=p((a + b) / 2, 1) - X * x, strip="plank", ends=False, tint=0.6)
        for i in range(8 if lod == 0 else 4):
            a = 2 * PI * i / (8 if lod == 0 else 4)
            pole(kit, [p(a, 0.1), p(a, 0.92)], [0.03, 0.026], r, strip="plank", sides=6 if lod == 0 else 4, tint=0.66)


def sheave(kit):
    """The wheel in the block at the crane's tip, turning about X."""
    r = kit.random("sheave")
    kit.tube([(-0.075, 0, 0), (-0.05, 0, 0), (0, 0, 0), (0.05, 0, 0), (0.075, 0, 0)], [0.3, 0.3, 0.25, 0.3, 0.3], "plank", sides={0: 20, 1: 10, 2: 6}[kit.lod], r=r, tint=0.55, band=kit.lane("plank", r, LANES, 0.1))
    if kit.lod == 0:
        for x in (-0.08, 0.08):
            for i in range(5):
                a = i * PI / 2.5
                kit.rock((x, math.cos(a) * 0.19, math.sin(a) * 0.19), (0.02, 0.06, 0.06), r, "iron", moss=0, tint=0.2)


def load(kit):
    """The cargo tray and its four ropes, which meet at z = 2.4 in the hook. The floor is at z = 0."""
    r, lod = kit.random("load"), kit.lod
    w, d = 1.0, 0.8
    for i in range(6 if lod < 2 else 1):
        n = 6 if lod < 2 else 1
        x = -w + 2 * w * (i + 0.5) / n
        board(kit, (x, -d, 0), (x, d, 0), 2 * w / n - 0.015, 0.06, r, bottom=True, moss=0)
    for y in (-d + 0.1, d - 0.1):
        timber(kit, (-w - 0.08, y, -0.09), (w + 0.08, y, -0.09), 0.12, 0.12, r)
    for y in (-d, d):
        board(kit, (-w, y, 0.13), (w, y, 0.13), 0.2, 0.035, r, up=Y, bottom=True, moss=0)
    if lod < 2:
        for x in (-w, w):
            for y in (-d + 0.1, d - 0.1):
                rope(kit, [(x, y, -0.09), (x * 0.5, y * 0.5, 1.15), (0, 0, 2.4)], 0.018, r)
                lashing(kit, (x, y, -0.09), X, Y, r, 0.09, 4, 0.014)
        kit.tube([(0, 0, 2.36), (0.05, 0, 2.42), (0.05, 0, 2.5), (0, 0, 2.55), (0, 0, 2.7)], 0.02, "iron", sides=6, r=r, tint=0.6)


ASSETS = {
    "deck": deck, "rail": rail, "stair": stair, "lantern": lantern, "coil": coil, "sacks": sacks, "rack": rack, "table": table, "catch": catch, "logs": logs, "bench": bench, "boat": boat,
    "oars": oars, "tar": tar, "floats": floats, "laundry": laundry, "washing": washing, "net_hung": net_hung, "net_heap": net_heap,
    "crane": crane, "drum": drum, "sheave": sheave, "load": load,
}
# How far away something still shades a surface, in metres, and what stands on the deck and is shaded by it.
AO = {"deck": 1.6, "stair": 1.2, "crane": 1.5, "boat": 0.9}
STANDS = {"logs", "coil", "sacks", "rack", "table", "bench", "boat", "oars", "tar", "net_heap", "crane", "lantern"}
