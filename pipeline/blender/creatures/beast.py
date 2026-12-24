"""Shared parts for four-legged animals: armour plates, claws, eyes, fur cards, the coat bake and the final assembly."""
import os

import numpy as np
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree

import common
from . import build, paint
from .paint import Noise, hex_rgb, mix, smooth, streaks
from .sdf import catmull, unit

ATLAS = 1024
# Set CREATURE_TEXTURE=1024 for quicker trial builds.
TEXTURE = int(os.environ.get("CREATURE_TEXTURE", 2048))


def cell(u, v, x, y, w, h):
    """Place 0..1 coordinates (v up from the bottom of the cell) into a pixel box of the atlas."""
    return np.stack([(x + 2 + np.asarray(u) * (w - 4)) / ATLAS, 1 - (y + h - 2 - np.asarray(v) * (h - 4)) / ATLAS], -1)


class Extras:
    """Everything that is not skin: pieces with their own corners, atlas UVs, tint, normals and an anchor point for the rig."""

    def __init__(self):
        self.rows = []

    def add(self, v, f, uv, tint, anchor, normal=None, bone=None):
        """uv per vertex. normal None means computed smooth normals. anchor: one point, or one per vertex."""
        v, f = np.asarray(v, float), np.asarray(f, int)
        if normal is None:
            fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
            normal = np.zeros_like(v)
            for i in range(3):
                np.add.at(normal, f[:, i], fn)
            normal = unit(normal)
        self.rows.append((v, f, np.asarray(uv, float), np.broadcast_to(tint, (len(v), 3)), np.broadcast_to(anchor, v.shape), np.broadcast_to(normal, v.shape), bone))

    def mirror(self, start=0):
        """Copy every piece from index start on to the other side."""
        flip = np.array([-1.0, 1, 1])
        for v, f, uv, tint, anchor, normal, bone in self.rows[start:]:
            other = bone.replace(".L", ".R") if bone else None
            self.rows.append((v * flip, f[:, ::-1], uv, tint, anchor * flip, normal * flip, other))

    def join(self):
        base, out, bones = 0, [], []
        for v, f, uv, tint, anchor, normal, bone in self.rows:
            out.append((v, f + base, uv, tint, anchor, normal))
            bones += [bone] * len(v)
            base += len(v)
        return [np.vstack(c) for c in zip(*out)] + [bones]

    @property
    def triangles(self):
        return sum(len(r[1]) for r in self.rows)


def ribbon_faces(rows, cols):
    f = []
    for i in range(rows - 1):
        for j in range(cols - 1):
            a = i * cols + j
            f += [[a, a + 1, a + cols + 1], [a, a + cols + 1, a + cols]]
    return np.array(f)


SHIELD = [(0.0, 0.62), (0.28, 0.98), (0.62, 0.84), (1.0, 0.0)]


def plates(extras, field, points, dirs, length, width, lift, keel, tint, rng, sink=0.004, detail=2):
    """Overlapping keeled scutes that wrap the surface. points: (n, 3) root centres; dirs: which way the tips point."""
    points = field.snap(np.asarray(points, float))
    normals = field.normal(points, 0.012)
    dirs = np.asarray(dirs, float)
    dirs = unit(dirs - normals * (dirs * normals).sum(1, keepdims=True))
    n = len(points)
    length, width, lift, keel = (np.broadcast_to(np.asarray(q, float), n) for q in (length, width, lift, keel))
    shield = SHIELD if detail == 2 else [(0.0, 0.7), (0.45, 0.95), (1.0, 0.0)]
    for i in range(n):
        p, z, y = points[i], normals[i], dirs[i]
        x = np.cross(y, z)
        size = rng.uniform(0.92, 1.08)
        top, uv, low = [], [], []
        flat = []
        for b, half in shield:
            for a in ((-1, 0, 1) if half else (0,)):
                q = p + (x * a * half * width[i] / 2 * rng.uniform(0.95, 1.05) + y * (b - 0.12) * length[i]) * size
                flat.append((q, a, b, half))
        ground = field.snap(np.array([q[0] for q in flat]), 3)
        for (q, a, b, half), g in zip(flat, ground):
            rise = lift[i] * b ** 1.6 + (keel[i] * (0.55 + 0.45 * b) if a == 0 else 0) + 0.0028
            tip = g + z * rise
            top.append(tip)
            uv.append((0.5 + a * half * 0.46, 0.03 + 0.94 * b))
            low.append(g - z * sink if b < 1 else tip - z * 0.004 - y * 0.006)
        f, idx, k = [], [], 0
        for b, half in shield:
            idx.append([k, k + 1, k + 2] if half else [k])
            k += 3 if half else 1
        for r0, r1 in zip(idx[:-1], idx[1:]):
            if len(r1) == 3:
                for j in (0, 1):
                    f += [[r0[j], r0[j + 1], r1[j + 1]], [r0[j], r1[j + 1], r1[j]]]
            else:
                f += [[r0[0], r0[1], r1[0]], [r0[1], r0[2], r1[0]]]
        left, right = [r[0] for r in idx], [r[-1] for r in idx]
        rim = left + right[-2::-1]
        top, uv, low = np.array(top), np.array(uv), np.array(low)
        box = (int(rng.integers(4)) * 256, 0, 256, 256)
        shade = np.asarray(tint) * rng.uniform(0.82, 1.15)
        f = np.array(f)
        if np.cross(top[f[0, 1]] - top[f[0, 0]], top[f[0, 2]] - top[f[0, 0]]) @ z < 0:
            f = f[:, ::-1]
        extras.add(top, f, cell(uv[:, 0], uv[:, 1], *box), shade, p)
        # The side wall gives the plate its thickness.
        m = len(rim)
        wall = np.vstack([top[rim], low[rim]])
        wall_uv = np.vstack([uv[rim], uv[rim] * [0.9, 0.96] + [0.05, 0.0]])
        g = []
        for j in range(m - 1):
            g += [[j, j + 1, m + j + 1], [j, m + j + 1, m + j]]
        g = np.array(g)
        c = np.cross(wall[g[0, 1]] - wall[g[0, 0]], wall[g[0, 2]] - wall[g[0, 0]])
        if c @ (wall[g[0, 0]] - p - y * length[i] * 0.3) < 0:
            g = g[:, ::-1]
        extras.add(wall, g, cell(wall_uv[:, 0], wall_uv[:, 1], *box), shade * 0.72, p)


def spike(extras, path, radii, sides, box, tint, anchor=None, bone=None, flat=1.0, side=None):
    """Curved cone for claws, teeth and horns. path: (n, 3)."""
    path, radii = np.asarray(path, float), np.asarray(radii, float)
    t = unit(np.gradient(path, axis=0))
    side = np.array([1.0, 0, 0]) if side is None else np.asarray(side, float)
    x = unit(side - t * (t @ side)[:, None])
    z = np.cross(t, x)
    a = np.linspace(0, 2 * np.pi, sides + 1)
    v = path[:, None] + x[:, None] * (np.cos(a)[None, :, None] * radii[:, None, None] * flat) + z[:, None] * (np.sin(a)[None, :, None] * radii[:, None, None])
    n = unit(x[:, None] * np.cos(a)[None, :, None] / flat + z[:, None] * np.sin(a)[None, :, None])
    u, w = np.meshgrid(np.linspace(0, 1, sides + 1), np.linspace(0, 1, len(path)))
    f = ribbon_faces(len(path), sides + 1)
    v, n = v.reshape(-1, 3), np.broadcast_to(n, v.shape).reshape(-1, 3)
    if np.cross(v[f[0, 1]] - v[f[0, 0]], v[f[0, 2]] - v[f[0, 0]]) @ n[f[0, 0]] < 0:
        f = f[:, ::-1]
    f = np.array([q for q in f if len(np.unique(np.round(v[q] * 1e6), axis=0)) == 3])
    extras.add(v, f, cell(u.ravel(), w.ravel(), *box), tint, path[0] if anchor is None else anchor, n, bone)


def eyeball(extras, centre, radius, look, box, rings=5, sides=14, reach=80, bone=None):
    look = unit(np.asarray(look, float))
    x = unit(np.cross([0, 0, 1.0], look))
    y = np.cross(look, x)
    v, uv = [look], [(0.5, 0.5)]
    for i in range(1, rings + 1):
        th = np.radians(reach) * i / rings
        for j in range(sides):
            ph = 2 * np.pi * j / sides
            v.append(look * np.cos(th) + (x * np.cos(ph) + y * np.sin(ph)) * np.sin(th))
            uv.append((0.5 + 0.49 * np.cos(ph) * i / rings, 0.5 + 0.49 * np.sin(ph) * i / rings))
    f = [[0, 1 + j, 1 + (j + 1) % sides] for j in range(sides)]
    for i in range(rings - 1):
        for j in range(sides):
            a, b = 1 + i * sides + j, 1 + i * sides + (j + 1) % sides
            f += [[a, a + sides, b + sides], [a, b + sides, b]]
    v, uv = np.array(v), np.array(uv)
    extras.add(np.asarray(centre) + v * radius, f, cell(uv[:, 0], uv[:, 1], *box), (1, 1, 1), centre, v, bone)


def cards(extras, field, roots, dirs, length, width, lift, tints, rng, kinds, bend=0.35, segments=2, bone=None, free=False):
    """Hair cards that follow the coat. Lighting uses the skin's own normals, so they melt into the body."""
    roots = np.asarray(roots, float)
    normals = field.normal(roots, 0.012)
    dirs = unit(np.asarray(dirs, float))
    if free:  # Tufts stand on a tip, so they keep their own direction.
        normals = unit(np.cross(dirs, np.cross(np.random.default_rng(3).normal(size=dirs.shape), dirs)))
    else:
        dirs = unit(dirs - normals * (dirs * normals).sum(1, keepdims=True))
    count = len(roots)
    length, width, lift = (np.broadcast_to(np.asarray(q, float), count) for q in (length, width, lift))
    tints = np.broadcast_to(tints, (count, 3))
    for i in range(count):
        z, y = normals[i], dirs[i]
        yaw = rng.normal(0, 0.16)
        x = np.cross(y, z)
        y = unit(y + x * yaw)
        x = np.cross(y, z)
        ln, wd, rise = length[i] * rng.uniform(0.8, 1.2), width[i] * rng.uniform(0.85, 1.2), lift[i]
        roll = rng.normal(0, 0.22)
        x = x * np.cos(roll) + z * np.sin(roll)
        v, uv, n = [], [], []
        for s in np.linspace(0, 1, segments + 1):
            mid = roots[i] - z * 0.003 + y * ln * s * np.cos(rise) + z * ln * np.sin(rise) * (s - bend * s * s)
            for a in (-1, 1):
                v.append(mid + x * a * wd / 2 * (1 - 0.15 * s))
                uv.append((0.5 + a * 0.5, s))
                n.append(unit(z + x * a * 0.25 + y * 0.12 * s))
        box = kinds[int(rng.integers(len(kinds)))]
        extras.add(v, ribbon_faces(segments + 1, 2), cell(*np.array(uv).T, *box), tints[i] * rng.uniform(0.85, 1.15), roots[i], n, bone)


# --- Atlas ---------------------------------------------------------------------------------------------------------

HAIR = [(0, 256, 256, 384), (256, 256, 256, 384), (512, 256, 256, 384), (768, 256, 256, 384)]
HORN = (0, 0, 1024, 256)
CLAW, TOOTH, IRIS, FLAT = (0, 640, 256, 384), (256, 640, 256, 384), (512, 640, 256, 256), (768, 640, 256, 256)


def atlas(name, seed, eye, horn="#6b655c", horn_joints=None):
    """Paint the extras texture. Hair, plates and horn are near-neutral, because the vertex tint colours them."""
    size = ATLAS
    rng = np.random.default_rng(seed)
    noise, fine = Noise(seed), Noise(seed + 1)
    colour, height = np.full((size, size, 3), 0.5), np.zeros((size, size))
    rough, alpha = np.full((size, size), 0.7), np.ones((size, size))

    def box(b):
        x, y, w, h = b
        v, u = np.mgrid[0:h, 0:w]
        return (slice(y, y + h), slice(x, x + w)), (u + 0.5) / w, 1 - (v + 0.5) / h

    for k in range(4):  # Armour: growth striations, a worn keel, chipped pale rims, dirt at the root.
        at, u, v = box((k * 256, 0, 256, 256))
        a = (u - 0.5) * 2
        q = np.stack([u * 26 + k * 40, v * 6, 0 * u], -1).reshape(-1, 3)
        half = np.interp(v, [0, 0.03, 0.30, 0.62, 0.97, 1], [0.60, 0.62, 0.92, 0.79, 0.02, 0])
        edge = np.clip((half - np.abs(a)) / 0.92, 0, 1)
        grow = noise(q, 1.0, 3).reshape(u.shape)
        q2 = np.stack([u * 14 + k * 31, v * 14, 0 * u + k], -1).reshape(-1, 3)
        pit = fine(q2, 0.55, 3).reshape(u.shape)
        stain = noise(q2, 3.2, 3, 7).reshape(u.shape)
        crease = np.sin((v * 7 + np.abs(a) * 2.4 + 0.5 * stain) * 2 * np.pi)
        ridge = np.exp(-(a / 0.09) ** 2)
        chip = 1 - smooth(0.0, 0.055 + 0.035 * pit, edge)
        c = mix(hex_rgb("#7d7b77"), hex_rgb("#a29d95"), np.clip(0.5 + 0.5 * grow, 0, 1))
        c = c * (1 + 0.20 * stain + 0.14 * pit)[..., None]
        c = mix(c, hex_rgb("#45403a"), 0.75 * (1 - smooth(0.0, 0.42, v)))
        c = mix(c, hex_rgb("#d6cdbf"), np.clip(0.62 * chip * smooth(0.25, 0.6, v) + 0.42 * ridge * smooth(0.2, 0.9, v) * (0.6 + 0.4 * grow), 0, 1))
        colour[at] = c
        height[at] = 2.6 * ridge + 1.3 * grow + 0.8 * pit + 0.55 * crease + 3.0 * smooth(0, 0.12, edge)
        rough[at] = 0.76 + 0.12 * stain - 0.14 * chip - 0.10 * ridge + 0.1 * (1 - v)

    for k, b in enumerate(HAIR):  # One lock each: strands start at staggered heights and gather to a point, so no edge is square.
        at, u, v = box(b)
        cover, shade, relief = np.zeros(u.shape), np.zeros(u.shape), np.zeros(u.shape)
        count, spread, gather, thick0 = ((46, 0.20, 0.10, 0.021), (38, 0.23, 0.13, 0.020), (30, 0.21, 0.08, 0.020), (34, 0.16, 0.16, 0.013))[k]
        for s in range(count):
            side = np.clip(rng.normal(0, 1), -2, 2)
            root, tip = 0.5 + side * spread, 0.5 + side * gather + rng.normal(0, 0.03)
            begin = (0.02 + 0.16 * abs(side) + rng.uniform(0, 0.10)) if k < 3 else 0.0
            end = np.clip(rng.uniform(0.70, 1.0) - 0.13 * abs(side), 0.3, 0.99)
            line = root + (tip - root) * v ** 1.2 + rng.normal(0, 0.018) * np.sin(v * rng.uniform(3, 6)) + 0.05 * v * v
            grow = np.clip((v - begin) / 0.10, 0, 1) * (v > begin)
            thick = thick0 * np.clip(1 - np.clip(v / end, 0, 1) ** 2.6, 0, 1) ** 0.7 * np.clip(grow, 0.05, 1) + 0.001
            d = np.abs(u - line) / thick
            on = np.clip(1.4 - d, 0, 1) * (v < end) * (v > begin)
            tone = rng.uniform(0.78, 1.14)
            hit = on > 0.35
            shade, relief = np.where(hit, tone, shade), np.where(hit, 1 - d ** 2, relief)
            cover = np.maximum(cover, on)
        # Transparent texels take the colour of nearby hair, so filtering never pulls in a dark fringe.
        _, near = distance_transform_edt(shade == 0, return_indices=True)
        shade = shade[tuple(near)]
        colour[at] = np.clip(shade * mix(0.86, 1.10, smooth(0.0, 0.8, v)) * 0.88, 0, 1)[..., None] * np.array([1.0, 0.985, 0.96])
        height[at], rough[at], alpha[at] = 1.2 * relief, 0.82, cover

    at, u, v = box(CLAW)
    q = np.stack([np.cos(u * 6.283) * 3, np.sin(u * 6.283) * 3, v * 5], -1).reshape(-1, 3)
    g, p2 = noise(q, 1.0, 3).reshape(u.shape), fine(q * 2.2, 1.0, 3).reshape(u.shape)
    colour[at] = mix(hex_rgb(horn), hex_rgb("#2b2825"), smooth(0.05, 0.55, v)) * (1 + 0.25 * g + 0.15 * p2)[..., None]
    height[at], rough[at] = 1.2 * g + 0.6 * p2, 0.32 + 0.10 * g

    at, u, v = box(TOOTH)
    q = np.stack([u * 12, v * 4, 0 * u], -1).reshape(-1, 3)
    g = noise(q, 1.0, 2).reshape(u.shape)
    colour[at] = mix(hex_rgb("#8c7347"), hex_rgb("#e4dac0"), smooth(0.0, 0.45, v + 0.08 * g)) * (1 + 0.1 * g)[..., None]
    height[at], rough[at] = 0.4 * g, 0.22

    at, u, v = box(IRIS)
    r, ang = np.hypot(u - 0.5, v - 0.5) * 2, np.arctan2(v - 0.5, u - 0.5)
    colour[at], rough[at] = eye(r, ang, u, v, noise), np.where(r < 0.62, 0.035, 0.18)
    at, u, v = box(FLAT)
    colour[at], rough[at] = 0.85, 0.6
    if horn_joints is not None:  # The ram has no armour, so its horns take that space.
        at, u, v = box(HORN)
        paint_basalt(at, u, v, horn_joints, colour, height, rough, noise, fine)

    return finish_maps(f"{name}_parts", colour, height, rough, alpha, 0.55)


def paint_basalt(at, along, around, joints, colour, height, rough, noise, fine):
    """Six column faces side by side, split by joints: pitted dark stone with worn arrises, lichen and dirt in the cracks."""
    face = np.floor(around * 6)
    across = around * 6 - face
    drum = np.searchsorted(joints, along) - 1
    # Joints wander a little from face to face.
    q = np.stack([along * 60, around * 14, 0 * along], -1).reshape(-1, 3)
    rough_noise, grain = noise(q, 1.0, 4).reshape(along.shape), fine(q * 3.5, 1.0, 3).reshape(along.shape)
    broad = noise(q, 6.0, 2, 5).reshape(along.shape)
    gap = np.min(np.abs(along[..., None] - np.asarray(joints)), axis=-1) + 0.0010 * rough_noise
    crack = 1 - smooth(0.0010, 0.0036, gap)
    lip = np.exp(-((gap - 0.0065) / 0.0028) ** 2)
    arris = np.exp(-(np.minimum(across, 1 - across) / 0.07) ** 2)
    tone = np.sin(face * 12.9 + drum * 78.2) * 43758.5 % 1
    fissure = 1 - smooth(0.02, 0.10, np.abs(noise(q * [1.0, 0.35, 1], 2.2, 3, 21).reshape(along.shape)))
    c = mix(hex_rgb("#33322f"), hex_rgb("#66625b"), np.clip(0.36 + 0.30 * tone + 0.26 * rough_noise + 0.18 * broad, 0, 1))
    c = c * (1 + 0.28 * grain)[..., None]
    c = mix(c, hex_rgb("#a09a8e"), np.clip((0.42 * arris + 0.30 * lip) * (0.55 + 0.6 * rough_noise), 0, 0.75))
    c = mix(c, hex_rgb("#7d7f63"), 0.55 * smooth(0.45, 0.9, broad + 0.4 * rough_noise) * (1 - crack))
    c = mix(c, hex_rgb("#12100f"), np.clip(0.92 * crack + 0.55 * fissure * (1 - arris), 0, 1))
    colour[at] = np.clip(c, 0.003, 1)
    height[at] = 5.0 * (1 - crack) + 1.5 * rough_noise + 1.1 * grain - 1.6 * fissure - 1.2 * arris
    rough[at] = 0.74 + 0.12 * rough_noise - 0.16 * arris


def finish_maps(name, colour, height, rough, alpha, strength):
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / 2
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) / 2
    n = unit(np.dstack([-gx * strength, gy * strength, np.ones_like(gx)]))
    orm = np.dstack([np.ones_like(rough), np.clip(rough, 0.03, 1), np.zeros_like(rough)])
    return build.write_maps(name, np.clip(colour, 0.001, 1), n * 0.5 + 0.5, orm, np.clip(alpha, 0, 1))


# --- Skin ----------------------------------------------------------------------------------------------------------

def flow_field(guides, rough=None):
    """Which way the hair lies. guides: (point, direction, reach) rows for the left side."""
    pts = np.array([g[0] for g in guides], float)
    dirs = unit(np.array([g[1] for g in guides], float))
    reach = np.array([g[2] for g in guides], float)

    def at(p, n):
        flip = np.where(p[:, 0] < 0, -1.0, 1.0)
        q = p * np.column_stack([flip, np.ones(len(p)), np.ones(len(p))])
        total = np.zeros((len(p), 3))
        for c, d, r in zip(pts, dirs, reach):
            total += d * np.exp(-np.linalg.norm(q - c, axis=1) / (r * 0.38))[:, None]
        total[:, 0] *= flip
        total = unit(total)
        return unit(total - n * (total * n).sum(1, keepdims=True))

    return at


def lowpoly(field, name, triangles, keep, weight):
    """Decimated, snapped and unwrapped skin. Returns arrays plus the Blender object used for later LODs."""
    v, f = field.mesh()
    obj = build.make_mesh(name, v, f)
    build.reduce(obj, 60000)
    v, f, _ = build.read_mesh(obj)
    build.reduce(obj, triangles, keep(v))
    v, f, _ = build.read_mesh(obj)
    obj.data.vertices.foreach_set("co", field.snap(v, 3).ravel())
    obj.data.update()
    build.unwrap(obj, 72, 0.0028, weight)
    return obj


def bake_skin(name, size, field, obj, coat, strands, flow, scale=1.0):
    """Project every texel onto the sculpt, then paint coat colour, fur relief, roughness and occlusion.

    coat(p, n, occlusion) returns linear colour and roughness. strands(p) returns (length, width, height) of the hair in metres.
    """
    v, f, uv = build.read_mesh(obj)
    vn = field.normal(v, 0.007)
    canvas = paint.Canvas(size, v, vn, f, uv)
    p = field.snap(canvas.p, 3)
    # Where the sculpt is thin the nearest surface can be the wrong side; keep the flat position there.
    far = np.linalg.norm(p - canvas.p, axis=1) > 0.012
    p[far] = canvas.p[far]
    n = field.normal(p, 0.0045)
    n = np.where(((n * canvas.n).sum(1) < 0.1)[:, None], canvas.n, n)
    occ = 0.45 * field.occlusion(p, n, 0.16) + 0.55 * field.occlusion(p, n, 0.045, 2)
    colour, rough, bare = coat(p, n, occ)
    lie = flow(p, n)
    length, width, height = strands(p)
    hair, tuft, tone = Noise(301), Noise(302), Noise(303)
    # Wobble the direction a little so the coat does not look combed by a machine.
    side = np.cross(n, lie)
    lie = unit(lie + side * (0.35 * tone(p, 0.05, 2))[:, None])
    # Hair widths vary over the body, so blend two fixed scales.
    thin = streaks(hair, p, lie, 0.0016 * scale, 0.026 * scale, 13)
    thick = streaks(hair, p, lie, 0.0030 * scale, 0.045 * scale, 13, 31)
    coarse = np.clip((width - 0.0016 * scale) / (0.0014 * scale), 0, 1)
    fur = mix(thin, thick, coarse)
    clump = streaks(tuft, p, lie, 0.011 * scale, 0.055 * scale, 11)
    fade = 1 - bare
    relief = (fur * 0.00085 + clump * 0.0021) * height * fade * scale
    relief += bare * (tone(p, 0.004, 3) * 0.00025)
    normal = unit(n - canvas.slope(relief) * 1.0)
    # Hair tips catch light, gaps between tufts stay dark.
    colour = colour * np.clip(1 + fade * (0.30 * fur + 0.26 * clump), 0.35, 1.8)[:, None]
    colour = colour * mix(0.50, 1.0, occ ** 0.8)[:, None]
    rough = np.clip(rough + fade * 0.06 * fur, 0.05, 1)
    orm = np.dstack([canvas.spread(np.clip(occ, 0, 1)), canvas.spread(rough), np.zeros((size, size))])
    maps = build.write_maps(name, np.clip(canvas.spread(colour), 0.002, 0.95), canvas.normal_map(normal), orm)
    return maps, vn


def tint_of(coat, field, p, n, gain=1.22):
    """Card colour that matches the baked skin at the root."""
    occ = 0.45 * field.occlusion(p, n, 0.16) + 0.55 * field.occlusion(p, n, 0.045, 2)
    return np.clip(coat(p, n) * mix(0.62, 1.0, occ ** 0.8)[:, None] * gain, 0, 1)


def scatter(field, n, seed, accept):
    """Random surface points, thinned by accept(p, normal) in 0..1."""
    rng = np.random.default_rng(seed)
    out = []
    solid = np.argwhere(np.abs(field.d) < field.step * 0.9)
    while sum(map(len, out)) < n:
        p = field.lo + (solid[rng.integers(len(solid), size=n * 8)] + rng.uniform(-0.5, 0.5, (n * 8, 3))) * field.step
        p = field.snap(p, 3)
        out.append(p[rng.uniform(size=len(p)) < accept(p, field.normal(p, 0.01))])
    return np.vstack(out)[:n]


def assemble(name, level, body, body_normals, extras, skin, parts, rig, names, weigh):
    """Join skin and extras into one object and bind it. weigh(points) gives rows of bone weights."""
    v, f, uv = build.read_mesh(body)
    ev, ef, euv, tint, anchor, en, bones = extras.join()
    verts = np.vstack([v, ev])
    faces = np.vstack([f, ef + len(v)])
    normals = np.vstack([body_normals, en])
    colours = np.vstack([np.ones((len(v), 3)), np.clip(tint, 0, 1)])
    uvs = np.vstack([uv, euv[ef]])
    ids = np.r_[np.zeros(len(f), int), np.ones(len(ef), int)]
    obj = build.make_mesh(f"{name}_LOD{level}", verts, faces, uvs, normals, colours, ids, (skin, parts))
    w = build.relax(weigh(v), f, 5)
    near = cKDTree(v).query(anchor)[1]
    ew = w[near]
    for i, b in enumerate(bones):
        if b:
            ew[i] = 0
            ew[i, names.index(b)] = 1
    build.bind(obj, rig, names, np.vstack([w, ew]))
    return obj
