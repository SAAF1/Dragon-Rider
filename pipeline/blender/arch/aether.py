"""Aether Ring kit (plate 12) and the Wind-Beacon (plate 04), both on the stone sheet.

The ring segment is a 15 degree slice of a ring with a middle radius of 330 m, centred on the top of the ring, with the
ring's axis along Y. 24 copies make a full circle. Everything else stands on z = 0 and faces -Y.
"""
import math

import numpy as np
from mathutils import Vector

from .skarhold import pennant

PI = math.pi
RADIUS, STEP = 330.0, math.radians(15)


# --- masonry helpers ------------------------------------------------------------------------------------------------
def block(kit, corners, out, r, proud=0.3, joint=0.12, strip="raw", scale=2.0, moss=0.3, tint=None):
    """One dressed stone in the plane of four corners: a raised face with chamfered edges. 10 triangles."""
    p = [Vector(c) for c in corners]
    mid = sum(p, Vector()) / 4
    out = Vector(out)
    lift = proud * (1 + r.uniform(-0.45, 0.45))
    face = []
    for q in p:
        d = mid - q
        face.append(q + d * min(0.45, joint * 2.6 / max(d.length, 0.01)) + out * lift * (1 + r.uniform(-0.12, 0.12)))
    foot = [q + (mid - q) * min(0.4, joint / max((mid - q).length, 0.01)) for q in p]
    v0, v1 = kit.bands[strip]
    s = 1 / (kit.metres * scale)
    w, h = (p[1] - p[0]).length * s, min((p[3] - p[0]).length * s, (v1 - v0) * 0.98)
    u, v = r.uniform(0, 1), r.uniform(v0, v1 - h)
    uv = [(u, v), (u + w, v), (u + w, v + h), (u, v + h)]
    tint = 0.5 + r.uniform(-0.16, 0.16) if tint is None else tint
    faces, uvs, tints = [(4, 5, 6, 7)], [uv], [tint]
    for i in range(4):
        k = (i + 1) % 4
        faces.append((i, k, 4 + k, 4 + i))
        uvs.append([uv[i], uv[k], uv[k], uv[i]])
        tints.append(min(1, tint + 0.06))
    if (p[1] - p[0]).cross(p[3] - p[0]).dot(out) < 0:
        faces, uvs = [f[::-1] for f in faces], [x[::-1] for x in uvs]
    kit.add(foot + face, faces, uvs, False, moss, tints)


def face(kit, a, b, height, r, scale=1.0, moss=0.25, tint=0.5, blocks=False):
    """An upright wall from ground points a to b."""
    a, b, up = Vector(a), Vector(b), Vector((0, 0, height))
    taper_face(kit, a, b, b + up, a + up, r, scale, moss=moss, tint=tint, blocks=blocks)


def pier(kit, foot, head, w0, w1, r, d0=None, d1=None, out=(0, -1, 0), scale=1.0, moss=0.3, blocks=False, top=True, skip=()):
    """A tapering masonry pillar with level courses. w is its width across, d its depth along out."""
    foot, head, out = Vector(foot), Vector(head), Vector(out).normalized()
    across = out.cross(Vector((0, 0, 1))) * -1
    d0, d1 = d0 or w0, d1 or w1
    ring = lambda c, w, d: [c + across * (x * w / 2) + out * (y * d / 2) for x, y in ((-1, 1), (1, 1), (1, -1), (-1, -1))]
    if blocks and kit.lod == 0 and w1 < w0 * 0.4:
        return stacked(kit, foot, head, w0, w1, d0, d1, across, out, r, scale, moss, top)
    a, b = ring(foot, w0, d0), ring(head, w1, d1)
    if (a[1] - a[0]).cross(b[0] - a[0]).dot(out) < 0:
        a, b = [a[1], a[0], a[3], a[2]], [b[1], b[0], b[3], b[2]]
    beds = courses(r, (head - foot).length, scale)
    for i in range(4):
        k = (i + 1) % 4
        if i not in skip:
            taper_face(kit, a[i], a[k], b[k], b[i], r, scale if blocks and kit.lod == 0 else scale * 0.5, moss=moss, blocks=blocks, beds=beds)
    if top:
        kit.quad(b, "raw", r, moss=min(1, moss * 2))


def stacked(kit, foot, head, w0, w1, d0, d1, across, out, r, scale, moss, top):
    """A pillar laid course by course. Each has its own size, worn corners and rounded edges."""
    high = (head - foot).length
    n = max(1, round(high / (1.5 * scale)))
    v0, v1 = kit.bands["raw"]
    turned = across.cross(out).z < 0
    for i in range(n):
        lo, hi = foot.lerp(head, i / n), foot.lerp(head, (i + 1) / n)
        w, d = (p + (q - p) * (i + 0.5) / n + r.uniform(-0.05, 0.03) * p for p, q in ((w0, w1), (d0, d1)))
        cut = [min(w, d) * r.uniform(0.05, 0.17 if r.random() > 0.12 else 0.3) for _ in range(4)]
        x, y = w / 2, d / 2
        plan = [(-x + cut[0], y), (x - cut[1], y), (x, y - cut[1]), (x, -y + cut[2]), (x - cut[2], -y), (-x + cut[3], -y), (-x, -y + cut[3]), (-x, y - cut[0])]
        if turned:
            plan = plan[::-1]
        soft = min(0.12 * scale, high / n * 0.2)
        rise = (hi - lo) / (hi - lo).length
        inset = 1 - 0.16 * scale / max(w, d)
        rings = [[lo + across * (px * k) + out * (py * k) + rise * z for px, py in plan] for z, k in ((0, inset), (soft, 1), (high / n - soft, 1), (high / n, inset))]
        verts = [v for ring_ in rings for v in ring_]
        s = 1 / (kit.metres * 0.8 * scale ** 0.5)
        u, tall = r.uniform(0, 1), min(high / n * s, (v1 - v0) * 0.95)
        v = r.uniform(v0, v1 - tall)
        faces, uvs, tints = [], [], []
        shade = 0.5 + r.normal() * 0.06
        run = [0.0]
        for k in range(8):
            run.append(run[-1] + (verts[8 + (k + 1) % 8] - verts[8 + k]).length * s)
        for j, (va, vb) in enumerate(((v, v), (v, v + tall), (v + tall, v + tall))):
            for k in range(8):
                q = (k + 1) % 8
                faces.append((j * 8 + q, j * 8 + k, (j + 1) * 8 + k, (j + 1) * 8 + q))
                uvs.append([(u + run[k + 1], va), (u + run[k], va), (u + run[k], vb), (u + run[k + 1], vb)])
                tints.append(shade + (0.05 if j != 1 else 0))
        kit.add(verts, faces, uvs, False, moss if i else min(1, moss + 0.2), tints)
        if top and i == n - 1:
            kit.add(rings[3], [tuple(range(7, -1, -1))], [[(p.x * s, (v0 + v1) / 2 + max(-1, min(1, p.y * s * 4)) * 0.1) for p in rings[3][::-1]]], False, min(1, moss * 2), shade)


def ngon(radius, sides, z=0.0, turn=None):
    turn = PI / sides if turn is None else turn
    return [Vector((math.sin(turn + 2 * PI * i / sides) * radius, -math.cos(turn + 2 * PI * i / sides) * radius, z)) for i in range(sides)]


def drum(kit, r0, r1, z0, z1, sides, r, scale=1.0, strip="ashlar", moss=0.25, tint=0.5, blocks=False, skip=()):
    """A many-sided wall whose radius goes from r0 to r1."""
    a, b = ngon(r0, sides, z0), ngon(r1, sides, z1)
    beds = courses(r, z1 - z0, scale)
    for i in range(sides):
        k = (i + 1) % sides
        if i not in skip:
            taper_face(kit, a[i], a[k], b[k], b[i], r, scale, strip, moss, tint, blocks, beds)


def taper_face(kit, a, b, c, d, r, scale=1.0, strip="ashlar", moss=0.25, tint=0.5, blocks=False, beds=None):
    """Like face, for any four corners."""
    if blocks and kit.lod == 0:
        return stone_face(kit, a, b, c, d, r, scale, moss, tint, beds)
    v0, v1 = kit.bands[strip]
    h = ((d - a).length + (c - b).length) / 2
    band = (v1 - v0) * kit.metres * scale
    rows = max(1, round(h / band))
    u = r.uniform(0, 1)
    out = (b - a).cross(d - a).normalized()
    for i in range(rows):
        lo, hi = i / rows, (i + 1) / rows
        q = [a.lerp(d, lo), b.lerp(c, lo), b.lerp(c, hi), a.lerp(d, hi)]
        half = [(q[1] - q[0]).length / kit.metres / scale / 2, (q[2] - q[3]).length / kit.metres / scale / 2]
        s = u + i * 0.37
        kit.add(q, [(0, 1, 2, 3)], [[(s - half[0], v0), (s + half[0], v0), (s + half[1], v1), (s - half[1], v1)]], False, moss, tint + r.uniform(-0.05, 0.05))


def courses(r, high, scale):
    """Heights (0 to 1) where the courses of a wall change. Faces that share them line up at the corner."""
    out, z = [0.0], 0.0
    while z < 1 - 1e-3:
        step = r.uniform(0.95, 1.45) * scale / high
        z = 1.0 if z + step * 1.45 > 1 else z + step
        out.append(z)
    return out


def stone_face(kit, a, b, c, d, r, scale, moss, tint, beds=None):
    """The close-up version of taper_face: every stone is modelled, over a shadowed bed of mortar."""
    wide, high = ((b - a).length + (c - d).length) / 2, ((d - a).length + (c - b).length) / 2
    out = (b - a).cross(d - a).normalized()
    at = lambda x, z: a.lerp(d, z).lerp(b.lerp(c, z), x)
    kit.quad([a, b, c, d], "raw", r, tint=0.36, uv_scale=max(1, high / 6))
    beds = beds or courses(r, high, scale)
    for z, top in zip(beds[:-1], beds[1:]):
        x = -r.uniform(0, 0.5) * 2.4 * scale / wide
        while x < 1 - 1e-3:
            across = r.uniform(1.5, 3.1) * scale / wide
            x0, x1 = max(0, x), min(1, x + across)
            if x1 < 1 and 1 - x1 < 0.5 * scale / wide:
                x1 = 1.0
            x += across
            if x1 - x0 < 0.25 * scale / wide or r.random() < 0.012:
                continue  # Now and then one has fallen out.
            shade = tint + r.normal() * 0.085 + (0.14 if r.random() < 0.05 else 0)
            block(kit, [at(x0, z), at(x1, z), at(x1, top), at(x0, top)], out, r, 0.11 * scale, 0.05 * scale ** 0.5, scale=0.8 * scale ** 0.5, moss=moss, tint=shade)
            if x1 == 1.0:
                break


def pier(kit, foot, head, w0, w1, r, d0=None, d1=None, out=(0, -1, 0), scale=1.0, moss=0.3, blocks=False, top=True, skip=()):
    """A tapering masonry pillar with level courses. w is its width across, d its depth along out."""
    foot, head, out = Vector(foot), Vector(head), Vector(out).normalized()
    across = out.cross(Vector((0, 0, 1))) * -1
    d0, d1 = d0 or w0, d1 or w1
    ring = lambda c, w, d: [c + across * (x * w / 2) + out * (y * d / 2) for x, y in ((-1, 1), (1, 1), (1, -1), (-1, -1))]
    if blocks and kit.lod == 0 and w1 < w0 * 0.4:
        return stacked(kit, foot, head, w0, w1, d0, d1, across, out, r, scale, moss, top)
    a, b = ring(foot, w0, d0), ring(head, w1, d1)
    if (a[1] - a[0]).cross(b[0] - a[0]).dot(out) < 0:
        a, b = [a[1], a[0], a[3], a[2]], [b[1], b[0], b[3], b[2]]
    beds = courses(r, (head - foot).length, scale)
    for i in range(4):
        k = (i + 1) % 4
        if i not in skip:
            taper_face(kit, a[i], a[k], b[k], b[i], r, scale if blocks and kit.lod == 0 else scale * 0.5, moss=moss, blocks=blocks, beds=beds)
    if top:
        kit.quad(b, "raw", r, moss=min(1, moss * 2))


def ngon(radius, sides, z=0.0, turn=None):
    turn = PI / sides if turn is None else turn
    return [Vector((math.sin(turn + 2 * PI * i / sides) * radius, -math.cos(turn + 2 * PI * i / sides) * radius, z)) for i in range(sides)]


def drum(kit, r0, r1, z0, z1, sides, r, scale=1.0, strip="ashlar", moss=0.25, tint=0.5, blocks=False, skip=()):
    """A many-sided wall whose radius goes from r0 to r1."""
    a, b = ngon(r0, sides, z0), ngon(r1, sides, z1)
    beds = courses(r, z1 - z0, scale)
    for i in range(sides):
        k = (i + 1) % sides
        if i not in skip:
            taper_face(kit, a[i], a[k], b[k], b[i], r, scale, strip, moss, tint, blocks, beds)


def taper_face(kit, a, b, c, d, r, scale=1.0, strip="ashlar", moss=0.25, tint=0.5, blocks=False, beds=None):
    """Like face, for any four corners."""
    if blocks and kit.lod == 0:
        return stone_face(kit, a, b, c, d, r, scale, moss, tint, beds)
    v0, v1 = kit.bands[strip]
    h = ((d - a).length + (c - b).length) / 2
    band = (v1 - v0) * kit.metres * scale
    rows = max(1, round(h / band))
    u = r.uniform(0, 1)
    out = (b - a).cross(d - a).normalized()
    for i in range(rows):
        lo, hi = i / rows, (i + 1) / rows
        q = [a.lerp(d, lo), b.lerp(c, lo), b.lerp(c, hi), a.lerp(d, hi)]
        half = [(q[1] - q[0]).length / kit.metres / scale / 2, (q[2] - q[3]).length / kit.metres / scale / 2]
        s = u + i * 0.37
        kit.add(q, [(0, 1, 2, 3)], [[(s - half[0], v0), (s + half[0], v0), (s + half[1], v1), (s - half[1], v1)]], False, moss, tint + r.uniform(-0.05, 0.05))
    if blocks and kit.lod == 0:
        for _ in range(int((b - a).length * h / (scale * scale * 30))):
            bw, bh = r.uniform(1.6, 3.0) * scale / (b - a).length, r.uniform(0.9, 1.3) * scale / h
            if bw > 0.8 or bh > 0.5:
                continue
            x, z = r.uniform(0, 1 - bw), r.uniform(0, 1 - bh)
            pt = lambda x_, z_: a.lerp(d, z_).lerp(b.lerp(c, z_), x_)
            block(kit, [pt(x, z), pt(x + bw, z), pt(x + bw, z + bh), pt(x, z + bh)], out, r, 0.16 * scale, 0.05, scale=scale, moss=moss)


def moulding(kit, radius, z, sides, r, height=0.8, out=0.6, strip="frieze", moss=0.45, skip=()):
    """A projecting band round a drum: underside, carved front and a sloping top."""
    inner, outer = radius - 0.4, radius + out
    lo, hi = ngon(outer, sides, z), ngon(outer, sides, z + height)
    under, over = ngon(inner, sides, z - out * 0.7), ngon(inner, sides, z + height + out * 0.3)
    for i in (i for i in range(sides) if i not in skip):
        k = (i + 1) % sides
        kit.quad([under[i], under[k], lo[k], lo[i]], "raw", r, tint=0.3)
        kit.quad([lo[i], lo[k], hi[k], hi[i]], strip, r, moss=moss * 0.4, uv_scale=height / 1.1)
        kit.quad([hi[i], hi[k], over[k], over[i]], "raw", r, moss=moss)


def cap(kit, radius, z, sides, r, moss=0.5, strip="raw", skip=()):
    p = ngon(radius, sides, z)
    for i in (i for i in range(sides) if i not in skip):
        k = (i + 1) % sides
        v0, v1 = kit.bands[strip]
        kit.add([p[i], p[k], Vector((0, 0, z))], [(0, 1, 2)], [[(0, v0), ((p[k] - p[i]).length / kit.metres, v0), (0.1, v1)]], False, moss, 0.5)


def bay(kit, w, h, depth, r, pier=0.9, spring=None, through=True, scale=0.6, moss=0.15, dark=0.02, ring=True):
    """One round-headed arch, w wide and h high, centred on x = 0, front face on y = 0, going back by depth."""
    lod = kit.lod
    n = {0: 10, 1: 6, 2: 4}[lod]
    half = w / 2 - pier
    spring = h - half - (h * 0.12) if spring is None else spring
    arc = [Vector((-half * math.cos(PI * i / n), 0, spring + half * math.sin(PI * i / n))) for i in range(n + 1)]
    v0, v1 = kit.bands["ashlar"]
    # The head of the arch fills the strip once, and never less than the scale of the wall round it.
    head = max(h - spring, (v1 - v0) * kit.metres * scale)
    uv = lambda p: ((p.x + w / 2) / head * (v1 - v0), v0 + (v1 - v0) * min(1, max(0, (p.z - spring) / head)))
    back = Vector((0, depth, 0))
    polys = []
    for y, flip in ((0, False), (depth, True)) if through else ((0, False),):
        for x0, x1 in ((-w / 2, -half), (half, w / 2)):
            lo = [Vector((x0, y, 0)), Vector((x1, y, 0)), Vector((x1, y, spring)), Vector((x0, y, spring))]
            taper_face(kit, *([lo[1], lo[0], lo[3], lo[2]] if flip else lo), r, scale * 1.6, moss=moss, blocks=ring)
    for i in range(n):
        a, b = arc[i], arc[i + 1]
        x0 = -w / 2 if i == 0 else a.x
        x1 = w / 2 if i == n - 1 else b.x
        polys.append([a, b, Vector((x1, 0, h)), Vector((x0, 0, h))])
    polys += [[Vector((-w / 2, 0, spring)), arc[0], Vector((-w / 2, 0, h))], [arc[-1], Vector((w / 2, 0, spring)), Vector((w / 2, 0, h))]]
    sides = ((0, False), (depth, True)) if through else ((0, False),)
    for y, flip in sides:
        for p in polys:
            q = [v + Vector((0, y, 0)) for v in p]
            t = [uv(v) for v in p]
            if ring and lod == 0:  # Dressed slabs, not small masonry squeezed into the corner.
                r0, r1 = kit.bands["raw"]
                t = [((v.x / 9.0) % 7, r0 + (r1 - r0) * min(1, max(0, (v.z - spring) / max(h - spring, 3)))) for v in p]
            kit.add(q[::-1] if flip else q, [tuple(range(len(q)))], [t[::-1] if flip else t], False, moss, 0.5)
    # Inside of the arch and its jambs.
    path = [Vector((-half, 0, 0))] + arc + [Vector((half, 0, 0))]
    length = 0.0
    for a, b in zip(path[:-1], path[1:]):
        d = (b - a).length
        s = 1 / kit.metres / scale
        r0, r1 = kit.bands["raw"]
        kit.add([a, a + back, b + back, b], [(0, 1, 2, 3)], [[(length * s, r0), (length * s, r1), ((length + d) * s, r1), ((length + d) * s, r0)]], False, 0, 0.36)
        length += d
    if not through:
        kit.quad([(-half, depth, 0), (half, depth, 0), (half, depth, spring + half), (-half, depth, spring + half)], "raw", r, tint=dark, uv_scale=max(1, (spring + half) / 3))
        # Its cheeks and top run back into the wall, so the surround is a solid piece.
        deep = depth * 2.2
        if lod < 2:
            kit.quad([(-w / 2, deep, 0), (-w / 2, 0, 0), (-w / 2, 0, h), (-w / 2, deep, h)], "raw", r, uv_scale=max(1, h / 3))
            kit.quad([(w / 2, 0, 0), (w / 2, deep, 0), (w / 2, deep, h), (w / 2, 0, h)], "raw", r, uv_scale=max(1, h / 3))
            kit.quad([(-w / 2, 0, h), (w / 2, 0, h), (w / 2, deep, h + depth * 0.5), (-w / 2, deep, h + depth * 0.5)], "raw", r, moss=0.5)
    if ring and lod == 0:
        # Wedge-shaped stones round the head, and capitals at the springing.
        t = min(0.45 * pier + 0.15, h - spring - half)
        for i in range(n):
            a, b = arc[i], arc[i + 1]
            c = Vector((0, 0, spring))
            block(kit, [a, b, b + (b - c).normalized() * t, a + (a - c).normalized() * t], (0, -1, 0), r, 0.12 * scale + 0.05, 0.03, scale=scale)
        for x in (-1, 1):
            kit.beam((x * (half - 0.1 * pier), depth * 0.5, spring - pier * 0.12), (x * (w / 2), depth * 0.5, spring - pier * 0.12), depth + 0.3 * pier, pier * 0.24, r, strip="raw", ends=True, bevel=0.2)


def arcade(kit, w, h, n, depth, r, **more):
    for i in range(n):
        with kit.at((-w / 2 + w * (i + 0.5) / n, 0, 0)):
            bay(kit, w / n, h, depth, r, **more)


def broken_wall(kit, a, b, z0, heights, thick, r, column=2.2, scale=0.8, moss=0.4):
    """A wall that ends in steps where stones have fallen. heights(t) is the height at t from 0 to 1."""
    a, b = Vector(a), Vector(b)
    n = max(2, round((b - a).length / (column * (1 if kit.lod == 0 else 1.8 if kit.lod == 1 else 3))))
    out = (b - a).cross(Vector((0, 0, 1))).normalized()
    for i in range(n):
        p, q = a.lerp(b, i / n), a.lerp(b, (i + 1) / n)
        z = max(z0 + 0.5, heights((i + 0.5) / n) + r.uniform(-1, 1) * column * 0.7)
        up = lambda v, h: Vector((v.x, v.y, h))
        p2, q2 = p - out * thick, q - out * thick
        f = lambda s, e: face(kit, up(s, z0), up(e, z0), z - z0, r, scale, moss=moss)
        f(p, q), f(q2, p2), f(p2, p), f(q, q2)
        kit.quad([up(p, z), up(q, z), up(q2, z), up(p2, z)], "raw", r, moss=0.7)
        if kit.lod == 0:
            for _ in range(2):
                t = r.uniform(0.2, 0.8)
                c = p.lerp(q, t) - out * thick * r.uniform(0.2, 0.8)
                s = column * r.uniform(0.35, 0.7)
                kit.rock((c.x, c.y, z + s * 0.25), (s, s * 0.8, s * 0.7), r, "raw", moss=0.6)


def rubble(kit, radius, inner, n, r, size=(1.0, 4.0)):
    for _ in range(n if kit.lod == 0 else n // 3 if kit.lod == 1 else n // 8):
        a, d, s = r.uniform(0, 2 * PI), r.uniform(inner, radius), r.uniform(*size)
        kit.rock((math.cos(a) * d, math.sin(a) * d, s * 0.15), (s * 1.4, s, s * 0.8), r, "raw", moss=0.6)


# --- the ring -------------------------------------------------------------------------------------------------------
# The cross-section, from the inside face round one side to the outside face: (radius, half depth, courses, strip).
SECTION = [
    (302, 0, 0, None), (302, 24, 3, "wall"), (298, 27, 1, "step"), (298, 48, 2, "wall"), (302, 52, 1, "step"),
    (316, 53, 1, "wall"), (319, 41, 1, "step"), (339, 41, 2, "panel"), (342, 55, 1, "step"), (358, 55, 1, "wall"),
    (362, 50, 1, "step"), (362, 34, 2, "wall"), (357, 31, 1, "step"), (357, 0, 3, "wall"),
]
NICHES = 3


def polar(radius, angle, y):
    return Vector((math.sin(angle) * radius, y, math.cos(angle) * radius))


def ring(kit, gallery=False):
    r, lod = kit.random("ring"), kit.lod
    pieces = {0: 11, 1: 7, 2: 5}[lod]
    niche_half = math.radians(3.1) if gallery else -1.0
    for side in (-1, 1):
        turned = None
        for (r0, y0, _, _), (r1, y1, count, kind) in zip(SECTION[:-1], SECTION[1:]):
            def pt(t, a):
                return polar(r0 + (r1 - r0) * t, a, side * (y0 + (y1 - y0) * t))
            middle = pt(0.5, 0)
            along = pt(0.5, 0.01) - middle
            out = along.cross(pt(1, 0) - pt(0, 0)).normalized()
            centre = polar(330, 0, 0)
            # The section is walked from the inside out, so one test on its first face settles every face of this side.
            if turned is None:
                turned = out.dot(middle - centre) < 0
            if turned:
                out = -out
            if kind == "step" or lod:
                strip = "raw" if kind == "step" else "ashlar"
                v0, v1 = kit.bands[strip]
                ends = np.linspace(-STEP / 2, STEP / 2, pieces + 1)
                for a, b in zip(ends[:-1], ends[1:]):
                    q = [pt(0, a), pt(0, b), pt(1, b), pt(1, a)]
                    # Whole repeats per segment, so neighbouring segments line up.
                    ua, ub = ((x / STEP + 0.5) * 2 for x in (a, b))
                    uv = [(ua, v0), (ub, v0), (ub, v1), (ua, v1)]
                    if (q[1] - q[0]).cross(q[3] - q[0]).dot(out) < 0:
                        q, uv = q[::-1], uv[::-1]
                    kit.add(q, [(0, 1, 2, 3)], [uv], False, 0.45, 0.4 if kind == "step" else 0.5)
                continue
            for c in range(count):
                cuts = [-STEP / 2]
                while cuts[-1] < STEP / 2 - 0.045:
                    cuts.append(cuts[-1] + r.uniform(0.022, 0.044))
                cuts[-1] = STEP / 2
                for a, b in zip(cuts[:-1], cuts[1:]):
                    if kind == "panel" and abs(a + b) / 2 < niche_half:
                        continue
                    t0, t1 = c / count, (c + 1) / count
                    m = (a + b) / 2
                    n = Vector((out.x * math.cos(m) + out.z * math.sin(m), out.y, out.z * math.cos(m) - out.x * math.sin(m)))
                    block(kit, [pt(t0, a), pt(t0, b), pt(t1, b), pt(t1, a)], n, r, 0.75, 0.2, scale=2.4, moss=0.5, tint=0.5 + r.normal() * 0.06)
        # Joints behind the blocks.
        if lod == 0:
            for (r0, y0, _, _), (r1, y1, _, kind) in zip(SECTION[:-1], SECTION[1:]):
                if kind == "step":
                    continue
                for i in range(6):
                    a, b = -STEP / 2 + STEP * i / 6, -STEP / 2 + STEP * (i + 1) / 6
                    if kind == "panel" and abs(a + b) / 2 < niche_half:
                        continue
                    q = [polar(r0, a, side * y0), polar(r0, b, side * y0), polar(r1, b, side * y1), polar(r1, a, side * y1)]
                    want = (sum(q, Vector()) / 4) - polar(330, (a + b) / 2, 0)
                    if (q[1] - q[0]).cross(q[3] - q[0]).dot(want) < 0:
                        q = q[::-1]
                    kit.quad(q, "raw", r, tint=0.2, uv_scale=6)
        if not gallery:
            continue
        # A small arcaded gallery in the middle of each side.
        width = 2 * niche_half * 318 * 1.06
        with kit.at((0, side * 42.2, 317.0), 0 if side < 0 else PI):
            if lod == 2:
                for i in range(NICHES):  # Too far away for depth: a dark panel each.
                    x, w = width * ((i + 0.5) / NICHES - 0.5), width / NICHES / 2 - 2.4
                    kit.quad([(x - w, 0, 0), (x + w, 0, 0), (x + w, 0, 20), (x - w, 0, 20)], "raw", r, tint=0.0)
                continue
            arcade(kit, width, 25.5, NICHES, 4.5, r, pier=2.4, through=False, scale=1.6, ring=lod == 0, dark=0.2)
            if lod < 2:
                kit.beam((-width / 2 - 1, -0.6, 0.6), (width / 2 + 1, -0.6, 0.6), 3.2, 1.6, r, strip="frieze", up=(0, -1, 0))
                kit.beam((-width / 2 - 1, -0.6, 25.6), (width / 2 + 1, -0.6, 25.6), 3.2, 1.6, r, strip="frieze", up=(0, -1, 0))
    if lod == 0:
        for _ in range(26):  # Loose stones and tufts on the outer rim.
            a, y = r.uniform(-STEP / 2, STEP / 2), r.uniform(-46, 46)
            p, s = polar(357.5 + (3.5 if abs(y) > 33 else 0), a, y), r.uniform(1.0, 3.4)
            kit.rock(tuple(p), (s * 1.5, s, s * 0.7), r, "raw", moss=0.9)


def ring_gallery(kit):
    ring(kit, True)


def ring_clasp(kit):
    """A segment held by a great stone clasp: a stepped band right round the section, like a keystone."""
    ring(kit)
    r = kit.random("clasp")
    for side in (-1, 1):
        for x in (-1, 0, 1):
            wide, proud = (6.4, 3.2) if x else (10.5, 5.4)
            a, b = polar(297 if x else 294, x * 0.026, side * (50 + proud / 2)), polar(364 if x else 368, x * 0.026, side * (50 + proud / 2))
            n = 6 if kit.lod == 0 else 1
            for i in range(n):
                kit.beam(a.lerp(b, i / n), a.lerp(b, (i + 0.985) / n), wide * (0.86 + 0.14 * (i + 1) / n), proud + 7, r, up=(0, side, 0), strip="raw", bevel=0.07, uv_scale=2.4, moss=0.4, ends=i == n - 1)
        if kit.lod < 2:
            kit.beam(polar(316, 0, side * 56.2), polar(343, 0, side * 56.2), 7.5, 1.4, r, up=(0, side, 0), strip="frieze", bevel=0.15)
    for radius, out in ((364, 5), (297, -5)):
        sign = 1 if out > 0 else -1
        kit.beam(polar(radius, 0, -53), polar(radius, 0, 53), 10.5, 7, r, up=(0, 0, sign), strip="raw", bevel=0.1, uv_scale=2.4, moss=0.6)


# --- academy buildings ----------------------------------------------------------------------------------------------
def tower(kit):
    """An eight-sided tower, 46 m to the parapet, with an open arcaded lantern on top."""
    r, lod = kit.random("tower"), kit.lod
    sides = 8
    drum(kit, 9.4, 8.2, -6, 5, sides, r, 0.9, moss=0.5, blocks=True)
    moulding(kit, 8.0, 5, sides, r, 0.9, 0.7)
    drum(kit, 7.8, 7.3, 5.6, 31, sides, r, 0.95, blocks=True)
    if lod < 2:
        flat = 7.6 * math.cos(PI / sides)
        for i in range(sides):
            with kit.at(turn=2 * PI * i / sides):
                for z in ((10, 20) if i % 2 == 0 else (15,)):
                    with kit.at((0, -flat - 0.8, z)):
                        bay(kit, 2.8, 5.4, 0.5, r, pier=0.65, through=False, scale=0.5)
    moulding(kit, 7.3, 18, sides, r, 0.5, 0.35, "raw")
    moulding(kit, 7.4, 31, sides, r, 1.4, 1.6)
    cap(kit, 8.6, 32.7, sides, r)
    if lod < 2:  # Corbels under the gallery.
        for p in ngon(7.6, sides * 2, 30.2, 0):
            d = Vector((p.x, p.y, 0)).normalized()
            kit.beam(p - d * 0.6, p + d * 1.2 + Vector((0, 0, 0.5)), 0.7, 1.0, r, strip="raw", bevel=0.2)
    flat = 7.9 * math.cos(PI / sides)
    edge = 2 * 7.9 * math.sin(PI / sides)
    for i in range(sides):
        with kit.at(turn=2 * PI * i / sides):
            with kit.at((0, -flat, 32.7)):
                bay(kit, edge, 9.0, 1.2, r, pier=1.25, scale=0.7)
                if lod == 0:
                    for x in np.linspace(-1.5, 1.5, 6):
                        kit.beam((x, 0.5, 0), (x, 0.5, 1.2), 0.3, 0.3, r, up=(0, -1, 0), strip="raw", ends=False)
                    kit.beam((-2, 0.5, 1.3), (2, 0.5, 1.3), 0.55, 0.28, r, strip="raw")
    moulding(kit, 7.8, 41.7, sides, r, 1.2, 0.9)
    drum(kit, 8.3, 8.1, 43, 45, sides, r, 0.5)
    cap(kit, 8.0, 43.4, sides, r)
    if lod < 2:
        for p in ngon(8.0, sides * 2, 45, 0):
            d = Vector((p.x, p.y, 0)).normalized()
            kit.beam(p, p + Vector((0, 0, 1.4)), 1.7, 1.0, r, up=d, strip="raw", bevel=0.1)
    flag_mast(kit, (0, 0, 43.4), 14, r)


def flag_mast(kit, at, height, r):
    x, y, z = at
    kit.tube([(x, y, z), (x, y, z + height)], [0.22, 0.1], "bronze", sides=6 if kit.lod == 0 else 3, r=r)


def span(kit):
    """A 68.4 m arched bridge along X, 9 m wide, walkway at z = 0, with small arches in its haunches."""
    r, lod = kit.random("span"), kit.lod
    n, half, width = {0: 28, 1: 14, 2: 8}[lod], 32.0, 9.0
    rise = lambda x: -2.2 - 17.5 * (1 - math.sqrt(max(0.0, 1 - (x / 33.5) ** 2)))
    xs = [half * math.sin(PI / 2 * t) for t in np.linspace(-1, 1, n + 1)]
    v0, v1 = kit.bands["ashlar"]
    s = 1 / (kit.metres * 1.3)
    uv = lambda x, z: (x * s, v1 + (v1 - v0) * max(-1, z / 19.0))
    for y, flip in ((-width / 2, False), (width / 2, True)):
        for a, b in zip(xs[:-1], xs[1:]):
            q = [Vector((a, y, rise(a))), Vector((b, y, rise(b))), Vector((b, y, 0)), Vector((a, y, 0))]
            t = [uv(p.x, p.z) for p in q]
            kit.add(q[::-1] if flip else q, [(0, 1, 2, 3)], [t[::-1] if flip else t], False, 0.3, 0.5)
            if lod == 0:  # The arch ring, stone by stone.
                da, db = (Vector((0, 0, -21)) - Vector((x, 0, rise(x))) for x in (a, b))
                block(kit, [q[0], q[1], q[1] - db.normalized() * 1.7, q[0] - da.normalized() * 1.7], (0, 1 if flip else -1, 0), r, 0.3, 0.06, scale=1.0)
    for a, b in zip(xs[:-1], xs[1:]):
        kit.quad([(a, width / 2, rise(a)), (b, width / 2, rise(b)), (b, -width / 2, rise(b)), (a, -width / 2, rise(a))], "raw", r, tint=0.34)
    kit.quad([(-half, -width / 2, 0), (half, -width / 2, 0), (half, width / 2, 0), (-half, width / 2, 0)], "raw", r, moss=0.6)
    for side in (-1, 1):
        with kit.at((0, side * width / 2, 0), 0 if side < 0 else PI):
            kit.beam((-half, -0.35, -0.35), (half, -0.35, -0.35), 1.0, 0.7, r, strip="frieze", up=(0, -1, 0) if lod == 0 else (0, 0, 1))
            for x in (-1, 1):
                for k in range(3):
                    with kit.at((x * (28.6 - k * 4.0), -0.05, -9.0 + k * 2.4)):
                        bay(kit, 3.4, 7.2 - k * 1.7, 1.6, r, pier=0.7, through=False, scale=0.6)
            # Parapet: panels between piers, with lamp finials on every third.
            count = 16
            for i in range(count + 1):
                x = -half + 2 * half * i / count
                if lod < 2:
                    kit.beam((x, 0.1, 0), (x, 0.1, 1.75), 0.75, 0.75, r, up=(0, -1, 0), strip="raw")
                if i < count and lod < 2:
                    kit.beam((x + 0.3, 0.1, 0.95), (x + 3.7, 0.1, 0.95), 0.4, 0.28, r, strip="raw")
                    if lod == 0:
                        for k in range(4):
                            kit.beam((x + 0.9 + k * 0.75, 0.1, 0), (x + 0.9 + k * 0.75, 0.1, 0.85), 0.3, 0.3, r, up=(0, -1, 0), strip="raw", ends=False)
                if i % 4 == 0:
                    kit.tube([(x, 0.1, 1.7), (x, 0.1, 2.6), (x, 0.1, 3.6), (x, 0.1, 5.2)], [0.5, 0.28, 0.42, 0.04], "raw", sides=8 if lod == 0 else 4, r=r)
            if lod == 2:
                kit.quad([(-half, 0, 0), (half, 0, 0), (half, 0, 1.2), (-half, 0, 1.2)], "raw", r)
    # Keystone shields at the crown, and the end piers.
    if lod < 2:
        for y in (-1, 1):
            kit.beam((0, y * width / 2, 1.9), (0, y * width / 2, -4.0), 2.9, 1.3, r, up=(0, y, 0), strip="raw", bevel=0.16, taper=0.55)
            kit.beam((0, y * (width / 2 + 0.55), 1.2), (0, y * (width / 2 + 0.45), -2.4), 1.5, 0.5, r, up=(0, y, 0), strip="frieze", bevel=0.2, taper=0.6)
    for x in (-1, 1):
        with kit.at((x * (half + 2.2), 0, 0)):
            # Half a pier: the next span brings the other half.
            for ax, ay, bx, by in ((-1, -1, 1, -1), (1, -1, 1, 1), (1, 1, -1, 1), (-1, 1, -1, -1)):
                if ax != bx or ax != x:
                    face(kit, (ax * 1.1 - x * 1.1, ay * 5.4, -26), (bx * 1.1 - x * 1.1, by * 5.4, -26), 26.0, r, 1.0, blocks=True, moss=0.35)
            foot = [(-x * 2.2, -5.4, -26), (0, -5.4, -26), (0, 5.4, -26), (-x * 2.2, 5.4, -26)]
            tip = [(-x * 0.7, -1.2, -36), (0, -1.2, -36), (0, 1.2, -36), (-x * 0.7, 1.2, -36)]
            for i in range(4):  # A corbel under it, for where the pier stands on nothing.
                k, turn = (i + 1) % 4, x < 0
                q = [Vector(v) for v in (tip[i], tip[k], foot[k], foot[i])]
                taper_face(kit, *([q[1], q[0], q[3], q[2]] if turn else q), r, 1.0, moss=0.5)
            kit.beam((-x * 1.25, -5.8, 0.2), (-x * 1.25, 5.8, 0.2), 2.4, 0.7, r, strip="raw", bevel=0.05, moss=0.4)


def amphitheatre(kit):
    """A 20 degree wedge of stepped seating, 34 to 68 m from the arena's centre at the origin, backed by a two-storey arcade."""
    r, lod = kit.random("amphi"), kit.lod
    half = math.radians(10)
    p = lambda d, a, z: Vector((math.sin(a) * d, math.cos(a) * d, z))
    rows = {0: 14, 1: 7, 2: 1}[lod]
    cuts = np.linspace(-half, half, {0: 5, 1: 3, 2: 3}[lod])
    r0, r1, top = 34.0, 60.0, 15.0
    for a, b in zip(cuts[:-1], cuts[1:]):
        kit.quad([p(r0, a, -4), p(r0, b, -4), p(r0, b, 1.6), p(r0, a, 1.6)][::-1], "raw", r, moss=0.3)
        for i in range(rows):
            d0, d1 = r0 + (r1 - r0) * i / rows, r0 + (r1 - r0) * (i + 1) / rows
            z0, z1 = 1.6 + top * i / rows, 1.6 + top * (i + 1) / rows
            if lod == 2:
                kit.quad([p(d0, a, z0), p(d1, a, z1), p(d1, b, z1), p(d0, b, z0)][::-1], "ashlar", r, tint=0.5, turn=True, uv_scale=3)
                continue
            t = 0.5 + r.uniform(-0.12, 0.12)
            kit.quad([p(d0, b, z0), p(d0, a, z0), p(d0, a, z1), p(d0, b, z1)][::-1], "raw", r, tint=t - 0.1)
            kit.quad([p(d0 - 0.25, b, z1), p(d0 - 0.25, a, z1), p(d1, a, z1), p(d1, b, z1)][::-1], "raw", r, tint=t + 0.06, moss=0.42)
            if lod == 0:
                kit.quad([p(d0 - 0.25, b, z1 - 0.28), p(d0 - 0.25, a, z1 - 0.28), p(d0 - 0.25, a, z1), p(d0 - 0.25, b, z1)][::-1], "raw", r, tint=t + 0.15)
    for a, turn in ((-half, False), (half, True)):  # End walls under the seats.
        q = [p(r0, a, -4), p(66, a, -4), p(66, a, top + 1.6), p(r0, a, 1.6)]
        taper_face(kit, *([q[1], q[0], q[3], q[2]] if turn else q), r, 1.0, moss=0.3)
    if lod < 2:  # A stairway up one edge.
        n = 28 if lod == 0 else 14
        for i in range(n):
            d, z = r0 + (r1 - r0) * i / n, 1.6 + top * (i + 1) / n
            kit.beam(p(d + 0.4, -half + 0.022, z - 0.2), p(d + 0.4, -half + 0.055, z - 0.2), 1.1, 0.5, r, strip="raw")
    # The colonnade behind the top row, and a blind arcade on the outside below it.
    chord = 2 * 62 * math.sin(half)
    with kit.at((0, 62 * math.cos(half), top + 1.6)):
        arcade(kit, chord, 8.0, 4, 1.8, r, pier=1.1, scale=0.7)
        kit.beam((-chord / 2, 0.9, 8.4), (chord / 2, 0.9, 8.4), 2.6, 0.9, r, strip="frieze", up=(0, -1, 0) if lod == 0 else (0, 0, 1))
        with kit.at((0, 0.3, 8.8)):
            arcade(kit, chord, 5.4, 6, 1.4, r, pier=0.8, scale=0.6)
            kit.beam((-chord / 2, 0.7, 5.6), (chord / 2, 0.7, 5.6), 2.4, 0.7, r, strip="raw", moss=0.5)
            if lod == 0:
                for i in range(9):
                    x = -chord / 2 + chord * (i + 0.5) / 9
                    kit.beam((x, 0.7, 5.8), (x, 0.7, 7.0), 1.2, 0.9, r, up=(0, -1, 0), strip="raw")
    with kit.at((0, 66 * math.cos(half), -4), PI):
        arcade(kit, 2 * 66 * math.sin(half), 21, 3, 2.0, r, pier=1.6, through=False, scale=1.0)
    kit.quad([p(62, half, top + 1.6), p(62, -half, top + 1.6), p(66, -half, 17), p(66, half, 17)], "raw", r, moss=0.4)
    kit.quad([p(60, half, top + 1.55), p(60, -half, top + 1.55), p(62.6, -half, top + 1.55), p(62.6, half, top + 1.55)][::-1], "raw", r)


def stairs(kit):
    """A broad processional flight: 10 m wide, climbs 8 m over 14 m towards +Y."""
    r, lod = kit.random("stairs"), kit.lod
    n = {0: 26, 1: 13, 2: 6}[lod]
    for i in range(n):
        y, z = 14 * i / n, 8 * (i + 1) / n
        kit.beam((-5, y + 7 / n + 0.02, z - 1.0), (5, y + 7 / n + 0.02, z - 1.0), 14 / n + 0.1, 2.0, r, strip="raw", ends=False, moss=0.35, bevel=0.05, sides=(1, 1, 0, 0))
    for x in (-1, 1):
        for k in range(5):
            y0, y1 = 14 * k / 5, 14 * (k + 1) / 5
            z = 8 * (k + 1) / 5
            middle = (x * 5.6, (y0 + y1) / 2, 0)
            pier(kit, Vector(middle) + Vector((0, 0, -3)), Vector(middle) + Vector((0, 0, z + 0.5)), 1.3, 1.3, r, d0=y1 - y0, d1=y1 - y0, scale=1.0, moss=0.35, blocks=True)
            if lod < 2:
                kit.beam((x * 5.6, y0 - 0.1, z + 0.65), (x * 5.6, y1 + 0.1, z + 0.65), 1.7, 0.4, r, strip="raw", moss=0.5)
        kit.beam((x * 5.6, -0.8, -2), (x * 5.6, -0.8, 3.4), 2.0, 2.0, r, strip="raw", up=(0, -1, 0))
        kit.tube([(x * 5.6, -0.8, 3.4), (x * 5.6, -0.8, 4.0), (x * 5.6, -0.8, 4.8), (x * 5.6, -0.8, 5.6)], [0.5, 0.8, 0.7, 0.1], "raw", sides=9 if lod == 0 else 5, r=r)


def brazier(kit):
    """A tapered eight-sided pedestal, 5 m high, with a bronze fire bowl. The flame is drawn by the game."""
    r, lod = kit.random("brazier"), kit.lod
    sides = 8
    drum(kit, 2.1, 2.0, -1.5, 0.7, sides, r, 0.4, "raw")
    moulding(kit, 1.95, 0.7, sides, r, 0.25, 0.12, "raw")
    drum(kit, 1.55, 1.15, 0.9, 4.0, sides, r, 0.55, "raw")
    if lod < 2:
        for a, b in zip(ngon(1.62, sides, 0.9), ngon(1.2, sides, 4.0)):
            kit.beam(a, b, 0.4, 0.34, r, up=(a.x, a.y, 0), strip="raw", ends=False, bevel=0.2)
        for i in range(0, sides):
            with kit.at(turn=2 * PI * i / sides):
                kit.beam((-0.36, -1.33, 2.3), (0.36, -1.33, 2.3), 0.1, 0.5, r, strip="frieze", up=(0, 0.1, 1), ends=False)
    moulding(kit, 1.2, 4.0, sides, r, 0.45, 0.4)
    cap(kit, 1.6, 4.5, sides, r)
    n = {0: 18, 1: 10, 2: 6}[lod]
    kit.tube([(0, 0, 4.4), (0, 0, 4.62), (0, 0, 5.0), (0, 0, 5.35), (0, 0, 5.5)], [0.6, 1.2, 1.85, 2.2, 2.32], "bronze", sides=n, r=r, around=4, caps=False)
    kit.tube([(0, 0, 5.5), (0, 0, 5.52), (0, 0, 5.2)], [2.32, 2.12, 1.7], "bronze", sides=n, r=r, around=4, caps=False, tint=0.7)
    kit.quad([(-1.5, -1.5, 5.2), (1.5, -1.5, 5.2), (1.5, 1.5, 5.2), (-1.5, 1.5, 5.2)], "glow", r, tint=0.5)
    if lod == 0:
        for i in range(9):
            a = 2 * PI * i / 9
            kit.rock((math.cos(a) * 1.0, math.sin(a) * 1.0, 5.3), (0.7, 0.5, 0.45), r, "raw", tint=0.0, moss=0)
        for i in range(4):
            a = PI / 4 + PI / 2 * i
            kit.tube([(math.cos(a) * 1.75, math.sin(a) * 1.75, 4.85), (math.cos(a) * 2.35, math.sin(a) * 2.35, 4.7), (math.cos(a) * 2.6, math.sin(a) * 2.6, 5.1), (math.cos(a) * 2.3, math.sin(a) * 2.3, 5.42)], 0.08, "bronze", sides=6, r=r)


def banner(kit):
    """A long hanging banner, 16 m by 6 m, top edge at z = 0."""
    pennant(kit, 16, 6, kit.random("banner"), down=True)


def banner_arm(kit):
    r = kit.random("arm")
    kit.beam((0, 1.5, 0.35), (0, -0.4, 0.35), 0.4, 0.5, r, strip="bronze", band=kit.bands["bronze"])
    kit.tube([(-3.7, 0, 0.15), (3.7, 0, 0.15)], 0.16, "bronze", sides=7 if kit.lod == 0 else 4, r=r)
    if kit.lod < 2:
        for x in (-3.8, 3.8):
            kit.tube([(x - 0.25, 0, 0.15), (x, 0, 0.15), (x + 0.25, 0, 0.15)], [0.1, 0.36, 0.1], "bronze", sides=8, r=r)


# --- the Wind-Beacon ------------------------------------------------------------------------------------------------
def beacon(kit):
    """A ruined eight-sided spire, 245 m tall, with buttresses, a broken lantern storey and fallen flying arches."""
    r, lod = kit.random("beacon"), kit.lod
    sides = 8
    drum(kit, 50, 46, -14, 2, sides, r, 2.6, moss=0.6, blocks=True)
    cap(kit, 46, 2, sides, r, moss=0.8)
    drum(kit, 41, 37, 2, 14, sides, r, 2.4, moss=0.5, blocks=True)
    moulding(kit, 36.5, 14, sides, r, 2.2, 1.6)
    FALLEN = (4, 5, 6)
    tiers = [(34, 30, 16, 74), (28.5, 25.5, 78, 132), (24, 22, 136, 178)]
    for t, (r0, r1, z0, z1) in enumerate(tiers):
        gone = FALLEN if t == 2 else ()
        drum(kit, r0, r1, z0, z1, sides, r, 2.9 - t * 0.25, blocks=True, skip=gone)
        moulding(kit, r1, z1, sides, r, 2.0, 1.8, skip=gone)
        for i in gone:  # Here the crown took the storey below down with it.
            a, b = ngon(23.6, sides, 0)[i], ngon(23.6, sides, 0)[(i + 1) % sides]
            dip = {4: (30, 14), 5: (12, 3), 6: (3, 26)}[i]
            broken_wall(kit, a, b, z0, lambda x, d=dip: z0 + d[0] + (d[1] - d[0]) * x, 5, r, 3.0, 1.6)
        above = 178 if t == 2 else tiers[t + 1][2]
        drum(kit, r1 - 0.3, (tiers[t + 1][0] if t < 2 else 22) + 0.4, z1 + 2.4, above + 3, sides, r, 1.0, moss=0.5, skip=gone)
        flat = lambda rad: rad * math.cos(PI / sides)
        for i in (i for i in range(sides) if i not in gone):
            with kit.at(turn=2 * PI * i / sides):
                h = z1 - z0
                lean = math.atan2(flat(r0) - flat(r1), h)
                w = 2 * r1 * math.sin(PI / sides)
                # Tall blind lancets, with a real opening where the face has given way.
                with kit.at((0, -flat(r0) + 0.05, z0 + h * 0.10), tilt=(-lean, 0)):
                    n = 2 if t < 2 else 1
                    for k in range(n):
                        with kit.at(((k - (n - 1) / 2) * w * 0.36, -3.0, 0)):
                            bay(kit, w * 0.34, h * (0.72 if (i + t) % 3 else 0.55), 2.2, r, pier=w * 0.055, through=False, scale=1.3, dark=0.1)
    # Corner buttresses that step back at every storey.
    for i, a in enumerate(ngon(1, sides)):
        for t, (r0, r1, z0, z1) in enumerate(tiers):
            w = 6.4 - t * 1.2
            lost = (i * 5 + t * 3) % 7 == 0 or (t == 2 and i in (5, 6))
            top = z1 - (z1 - z0) * ((0.7 if t == 2 else 0.45) if lost else 0.06)
            foot, head = a * (r0 + 1.2 + (3 - t) * 0.9), a * (r1 + 0.8)
            n = {0: 3, 1: 2, 2: 1}[lod]
            for k in range(n):  # In lifts, each set back from the one below it.
                p, q = (foot.lerp(head, x) + Vector((0, 0, z0 + (top - z0) * x)) for x in (k / n, (k + 1) / n))
                if k == 0:
                    p.z -= 5.5
                size = w * (1.12 - 0.12 * k)
                pier(kit, p, q, size, size * 0.94, r, out=a, scale=3.0, blocks=True)
                if lod < 2 and k < n - 1:
                    kit.beam(q - Vector((0, 0, 0.5)), q + Vector((0, 0, 0.7)), size * 1.1, size * 1.1, r, up=a, strip="raw", bevel=0.12, moss=0.5)
            if lod < 2 and not lost and (i + t) % 4:
                c = head * 1.0 + Vector((0, 0, top))
                pier(kit, c + Vector((0, 0, -0.5)), c + Vector((0, 0, 8 - t)), w * 0.85, 0.5, r, out=a, scale=1.7, blocks=True, moss=0.4)
    # The lantern storey, torn open: tall arches between piers of uneven height.
    heights = [44, 82, 71, 46, 26, 8, 5, 19]
    flat, edge = 21.5 * math.cos(PI / sides), 2 * 21.5 * math.sin(PI / sides)
    for i in (i for i in range(sides) if i not in FALLEN):
        with kit.at(turn=2 * PI * i / sides):
            h = heights[i]
            if h > 40:
                with kit.at((0, -flat, 181)):
                    bay(kit, edge, 40, 4.2, r, pier=3.4, scale=1.4, moss=0.3)
                broken_wall(kit, (-edge / 2, -flat, 0), (edge / 2, -flat, 0), 221, lambda t, h=h: 181 + h - 14 * abs(t - (0.8 if h < 60 else 0.3)), 4.2, r, 2.6, 1.3)
            else:
                nxt = heights[(i + 1) % sides]
                broken_wall(kit, (-edge / 2, -flat, 0), (edge / 2, -flat, 0), 181, lambda t, h=h, m=nxt: 181 + h * 0.5 + (m - h) * 0.3 * t + 9 * (2 * t - 1) ** 2, 4.2, r, 2.6, 1.3)
    for i, a in enumerate(ngon(22.3, sides)):
        if i in (5, 6):
            continue
        h = max(7, min(heights[i - 1], heights[i]) * r.uniform(0.75, 1.0) + abs(heights[i - 1] - heights[i]) * 0.35)
        pier(kit, a * 0.98 + Vector((0, 0, 168)), a + Vector((0, 0, 177)), 2.6, 5.9, r, out=a, scale=1.6, blocks=True, top=False)
        pier(kit, a + Vector((0, 0, 177)), a * 0.97 + Vector((0, 0, 181 + h)), 5.7, 4.6, r, out=a, scale=2.7, blocks=True)
        if lod == 0:
            for _ in range(5):
                size = r.uniform(1.2, 2.8)
                kit.rock(tuple(a * 0.97 + Vector((r.uniform(-1.6, 1.6), r.uniform(-1.6, 1.6), 181 + h + size * 0.2))), (size, size, size), r, "raw", moss=0.4)
    cap(kit, 21, 181.2, sides, r, moss=0.4, skip=(5,))
    # A low scorched hearth that the pillar of fire rises from.
    n = {0: 16, 1: 10, 2: 8}[lod]
    kit.tube([(0, 0, 178), (0, 0, 184), (0, 0, 188)], [6.5, 6.8, 9], "raw", sides=n, r=r, around=4, caps=False, tint=0.3, uv_scale=1.5)
    kit.tube([(0, 0, 188), (0, 0, 185.5)], [7.4, 5], "raw", sides=n, r=r, around=4, caps=False, tint=0.05)
    kit.tube([(math.cos(t) * 8.2, math.sin(t) * 8.2, 188) for t in np.linspace(0, 2 * PI, n + 1)], 0.9, "raw", sides=6 if lod == 0 else 4, r=r, caps=False, tint=0.35)
    # Flying buttresses: outer piers and half arches. Some have lost their arch, some their pier's top.
    for i, (whole, height) in enumerate(((1.0, 62), (0.45, 50), (1.0, 66), (0.25, 38), (1.0, 58), (0.6, 44))):
        with kit.at(turn=2 * PI * (i + 0.5) / 6 + 0.13):
            flyer(kit, 72, height, whole, r)
    # A lower stair turret against one side.
    with kit.at((25, -21, 0)):
        drum(kit, 11, 10, -10, 88, 6, r, 2.3, blocks=True)
        moulding(kit, 9.9, 88, 6, r, 1.6, 1.2)
        for i, p in enumerate(ngon(9.8, 6)):
            q = ngon(9.8, 6)[(i + 1) % 6]
            broken_wall(kit, p, q, 90, lambda t, i=i: 97 + 6 * math.sin(i * 2.1 + t), 2.4, r, 2.6, 1.2)
    # Fallen masonry and the stumps of an outer wall.
    for i in range(7):
        a0 = 0.5 + i * 0.86
        p, q = (Vector((math.cos(a) * 88, math.sin(a) * 88, 0)) for a in (a0, a0 + 0.42))
        broken_wall(kit, q, p, -8, lambda t, i=i: 3 + (i * 37 % 13) * (0.4 + 0.6 * math.sin(PI * t)), 5, r, 4.5, 1.6, moss=0.7)
    rubble(kit, 84, 48, 80, r, (1.5, 6.5))


def flyer(kit, reach, height, whole, r):
    """One pier at distance reach on -Y, with an arch leaning back to the tower. whole is how much of the arch is left."""
    lod = kit.lod
    w = 8.5
    with kit.at((0, -reach, 0)):
        pier(kit, (0, 0, -12), (0, 0, height), w * 1.24, w * 0.9, r, d0=w * 1.6, d1=w * 1.2, scale=3.0, moss=0.4, blocks=True)
        kit.beam((0, 0, height * 0.55), (0, 0, height * 0.55 + 1.8), w * 1.12, w * 1.45, r, up=(0, 1, 0), strip="raw", bevel=0.1, moss=0.6)
        if whole == 1.0:
            pier(kit, (0, 0, height), (0, 0, height + 15), w * 0.8, 0.7, r, scale=1.2, moss=0.3, blocks=True)
        else:
            broken_wall(kit, (-w * .45, -w * .5, 0), (w * .45, -w * .5, 0), height, lambda t: height + 3, w, r, 2.4, 1.3)
    n = {0: 16, 1: 8, 2: 5}[lod]
    y0, y1 = -reach + w * 0.4, -31.0
    path = lambda t: Vector((0, y0 + (y1 - y0) * (1 - math.cos(t * PI / 2)) ** 0.9, height * 0.72 + 26 * math.sin(t * PI / 2)))
    stop = max(2, round(n * whole))
    for k in range(stop):
        p, q = path(k / n), path((k + 1) / n)
        mid = (p + q) / 2
        deep = 5.0 + r.uniform(-0.3, 0.3)
        kit.beam(p, q + (q - p) * 0.04, 5.4, deep, r, strip="raw", bevel=0.07, uv_scale=2, moss=0.55, ends=k == stop - 1 or lod == 0)
        if whole == 1.0:  # The wall that the arch carries.
            top = lambda y: height * 0.72 + 31.6 + 3 * (y - y0) / (y1 + 3 - y0)
            for x in (-1.8, 1.8):
                c = [Vector((x, v.y, z)) for v, z in ((p, p.z + 1.5), (q, q.z + 1.5), (q, max(q.z + 1.6, top(q.y))), (p, top(p.y)))]
                taper_face(kit, *(c if x > 0 else [c[1], c[0], c[3], c[2]]), r, 1.0, moss=0.4)
    if whole == 1.0:
        parts = 7 if lod == 0 else 1
        for k in range(parts):  # Coping stones.
            p, q = (Vector((0, y0 + (y1 + 3 - y0) * x, height * 0.72 + 32 + 3 * x)) for x in (k / parts, (k + 0.97) / parts))
            tip = Vector((0, 0, r.uniform(-0.2, 0.2)))
            kit.beam(p + tip, q + tip, 5.0 + r.uniform(-0.3, 0.3), 2.0, r, strip="raw", moss=0.7, bevel=0.14)


def beacon_ice(kit):
    """Storm-ice that chokes the dormant beacon: curtains of icicles under every ledge. Hidden once it is lit."""
    r, lod = kit.random("ice"), kit.lod
    n = {0: 34, 1: 16, 2: 8}[lod]
    for radius, z, longest in ((38.4, 15.5, 11), (32.2, 75, 26), (27.6, 133, 24), (24.0, 179, 22)):
        p = ngon(radius, 8, z)
        for i in range(8):
            if radius < 25 and i in (4, 5, 6):
                continue
            a, b = p[i], p[(i + 1) % 8]
            for k in range(n // 2):
                t = r.random()
                c = a.lerp(b, t)
                clump = 0.35 + 0.65 * abs(math.sin(t * 5 + i * 1.7 + z))
                h, w = longest * r.uniform(0.25, 1) * clump, r.uniform(0.7, 1.7) * (1.0, 1.5, 2.4)[lod]
                kit.tube([c + Vector((0, 0, 1.2)), c - Vector((0, 0, h * 0.35)), c - Vector((r.uniform(-.4, .4), r.uniform(-.4, .4), h))],
                         [w, w * 0.62, 0.05], "raw", sides=9 if lod == 0 else 5, r=r, tint=0.5, caps=False)


ASSETS = {
    "ring": ring, "ring_gallery": ring_gallery, "ring_clasp": ring_clasp, "tower": tower, "span": span, "amphitheatre": amphitheatre, "stairs": stairs, "brazier": brazier,
    "banner": banner, "banner_arm": banner_arm, "beacon": beacon, "beacon_ice": beacon_ice,
}
AO = {"ring": 20.0, "ring_gallery": 20.0, "ring_clasp": 20.0, "beacon": 24.0, "beacon_ice": 0.0, "span": 8.0, "amphitheatre": 8.0, "tower": 6.0, "brazier": 2.0}
