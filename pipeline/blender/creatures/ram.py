"""Basalt Crag-Ram: heavy mountain prey with horns that break like basalt columns."""
import bpy
import numpy as np

import common
from . import beast, build
from .beast import HAIR, HORN, IRIS, Extras
from .gaits import ram_clips
from .paint import Noise, hex_rgb, mix, smooth
from .ram_body import EYE, EYE_R, H0, M, P, S0, horn, sculpt
from .sdf import catmull, unit


def where(p):
    return p[:, 1] / M + S0, H0 - p[:, 2] / M, np.abs(p[:, 0]) / M


class Coat:
    """Slate-brown winter coat: pale muzzle, belly and rump, dark stockings and a sooty line along the spine."""

    def __init__(self):
        self.noise = Noise(171)

    def __call__(self, p, n, occ=None):
        s, h, w = where(p)
        blot, fine = self.noise(p, 0.085, 3), self.noise(p, 0.022, 3, 7)
        c = mix(hex_rgb("#4f463c"), hex_rgb("#7b6c59"), np.clip(0.5 + 0.55 * blot + 0.25 * fine, 0, 1))
        pale, dark, slate = hex_rgb("#a99c88"), hex_rgb("#27221e"), hex_rgb("#4a4a49")
        edge = 0.6 * blot + 0.3 * fine
        c = mix(c, slate, np.clip(0.45 * self.noise(p, 0.16, 2, 3) + 0.25, 0, 0.6))
        c = mix(c, pale, 0.75 * smooth(0.35, 0.85, -n[:, 2] + 0.25 * edge) * (h > 660) * (h < 775))
        c = mix(c, pale, 0.80 * (1 - smooth(0.7, 1.15, np.hypot((s - 716) / 44, (h - 585) / 62) + 0.25 * edge)) * smooth(0.1, 0.5, n[:, 1]))
        c = mix(c, pale, 0.80 * (1 - smooth(110, 142, s + 14 * edge - (h - 470) * 0.3)))
        c = mix(c, dark, 0.80 * smooth(700, 772, h + 26 * edge))
        c = mix(c, pale * 0.8, 0.55 * smooth(0.1, 0.8, n[:, 1]) * smooth(720, 750, h) * (1 - smooth(845, 870, h)))
        c = mix(c, dark, 0.75 * np.exp(-(w / 17) ** 2) * smooth(0.5, 0.9, n[:, 2]) * (s > 230))
        c = mix(c, dark, 0.45 * np.exp(-((s - 125) / 34) ** 2) * (1 - smooth(12, 24, w)) * (h < 470))
        c = mix(c, hex_rgb("#8d7f6b"), 0.5 * (1 - smooth(0.8, 1.4, np.hypot((s - 290) / 62, (h - 610) / 105))) * (0.6 + 0.4 * fine))
        return np.clip(c * (1 + 0.14 * fine)[:, None], 0.004, 0.7)


def bake_coat(coat):
    grain = Noise(172)

    def skin(p, n, occ):
        s, h, w = where(p)
        c, rough, bare = coat(p, n), np.full(len(p), 0.84), np.zeros(len(p))

        def patch(mask, colour, r):
            nonlocal c, rough, bare
            m = np.clip(mask, 0, 1)
            c, rough, bare = mix(c, np.asarray(colour, float), m), mix(rough, r, m), np.maximum(bare, m)

        ell = lambda ds, dh, dw: np.sqrt(ds ** 2 + dh ** 2 + dw ** 2)
        patch(1 - smooth(0.75, 1.05, ell((s - 94) / 11, (h - 476) / 12, w / 21)), hex_rgb("#231d1b") * (1 + 0.35 * grain(p, 0.003, 2))[:, None], 0.42)
        slit = np.interp(s, [90, 100, 118], [489.5, 489.5, 487.5])
        patch((1 - smooth(1.6, 3.4, np.abs(h - slit))) * (1 - smooth(108, 119, s)), hex_rgb("#1a1412"), 0.45)
        patch(1 - smooth(0.72, 1.0, ell((s - EYE[0]) / 17, (h - EYE[1]) / 10.5, (w - EYE[2]) / 14)), hex_rgb("#15100e"), 0.35)
        # Hooves: grown in rings, scuffed towards the ground.
        rings = np.sin((h + 0.12 * s + 0.8 * grain(p, 0.012, 2)) * 2.1)
        hoof = smooth(878, 882, h + 1.2 * grain(p, 0.006, 2) + 0.05 * (s - 330) * (s < 420))
        patch(hoof, mix(hex_rgb("#1b1816"), hex_rgb("#5b5248"), np.clip(0.30 + 0.16 * rings + 0.5 * smooth(888, 900, h), 0, 1)), 0.48)
        ear = (w > 46) * (h > 420) * (h < 462) * (s < 224) * (n[:, 1] < -0.15) * (1 - smooth(0.62, 0.9, occ))
        c = mix(c, hex_rgb("#6d574a"), ear * 0.7)
        return c, rough, bare

    return skin


def strands(p):
    s, h, w = where(p)
    face = 1 - smooth(178, 222, s)
    leg = smooth(705, 760, h)
    return np.full(len(p), 0.04), mix(0.0031, 0.0017, np.maximum(face, leg)), 1.35 - 0.95 * np.maximum(face, 0.85 * leg)


def guides():
    rows = [
        (95, 470, 0, 1, -.6, 0, 40), (130, 440, 10, 1, -.7, .2, 50), (165, 405, 20, 1, -.4, .3, 50), (130, 485, 18, 1, .1, .2, 40), (185, 450, 35, .7, .8, .2, 50), (170, 480, 10, 1, .5, 0, 40),
        (215, 440, 70, .3, .1, 1, 40), (240, 460, 40, .8, .8, 0, 70), (250, 540, 30, .3, 1, 0, 80), (285, 640, 20, .3, 1, 0, 90), (300, 520, 40, .8, .7, 0, 80), (350, 560, 85, .5, 1, 0, 90),
        (360, 660, 90, .4, 1, 0, 90), (430, 560, 80, .9, .5, 0, 110), (470, 680, 70, .7, 1, 0, 100), (540, 580, 80, .9, .5, 0, 110), (560, 720, 50, .7, 1, -.2, 80), (630, 560, 70, .7, .8, 0, 90),
        (650, 660, 80, .3, 1, 0, 90), (700, 580, 30, .3, 1, 0, 60), (728, 560, 0, .2, 1, 0, 50), (650, 740, 62, .5, 1, 0, 60), (688, 820, 58, -.1, 1, 0, 70), (355, 740, 66, 0, 1, 0, 70), (346, 830, 62, 0, 1, 0, 70)]
    return [(P(s, h, w), (dw, ds, -dh), r * M) for s, h, w, ds, dh, dw, r in rows]


JOINTS = np.linspace(0, 1, 16) ** 1.12


def horns(extras, detail):
    """A stack of hexagonal basalt drums: each ring steps out from the last, so the outline is notched like a column."""
    path, radius, t = horn((44, 24, 12)[detail])
    tangent = unit(np.gradient(path, axis=0))
    out = unit(np.column_stack([np.ones(len(path)), 0 * t, 0 * t]) * 1.0 - tangent * tangent[:, :1])
    up = np.cross(tangent, out)
    rng = np.random.default_rng(6)
    sides = (6, 6, 5)[detail]
    base = np.linspace(0, 2 * np.pi, sides, endpoint=False) + 0.35
    drums = (15, 9, 0)[detail]
    corner = rng.uniform(0.94, 1.07, (drums + 2, sides))
    rows, where_t = [], []
    if drums:
        cuts = JOINTS if drums == len(JOINTS) - 1 else np.linspace(0, 1, drums + 1) ** 1.12
        rows.append((0.0, 0.25, 0))  # closed root, sunk in the skull
        for i in range(drums):
            for end, swell in ((0.03, 1.07), (0.5, 1.02) if detail == 0 else (None, 0), (0.95, 0.955)):
                if end is not None:
                    rows.append((cuts[i] + (cuts[i + 1] - cuts[i]) * end, swell, i))
    else:
        rows = [(q, 1, 0) for q in np.linspace(0, 1, 10)]
    rows.append((1.0, 0.15, max(drums - 1, 0)))
    verts, uv, normal, faces = [], [], [], []
    ring = []
    for q, swell, i in rows:
        at = np.array([np.interp(q, t, path[:, c]) for c in range(3)])
        o, u = (unit(np.array([np.interp(q, t, m[:, c]) for c in range(3)])) for m in (out, up))
        r = np.interp(q, t, radius) * swell
        ang = base + 0.10 * q + 0.05 * np.sin(i * 2.4)
        ring.append([at + (o * np.cos(a) * 0.92 + u * np.sin(a)) * r * corner[i, j] for j, a in enumerate(ang)])
    ring = np.array(ring)
    # Each facet has its own corners, so the column edges stay crisp.
    n = 0
    for j in range(sides):
        jj = (j + 1) % sides
        strip = np.stack([ring[:, j], ring[:, jj]], 1).reshape(-1, 3)
        f = beast.ribbon_faces(len(ring), 2)
        v0 = np.array([q for q, _, _ in rows])
        tex = np.column_stack([np.tile([j / sides, (j + 1) / sides], len(ring)), np.repeat(v0, 2)])
        mid = strip[2] * 0.25 + strip[3] * 0.25 + strip[0] * 0.25 + strip[1] * 0.25
        c = np.cross(strip[f[0, 1]] - strip[f[0, 0]], strip[f[0, 2]] - strip[f[0, 0]])
        if c @ (mid - path[0]) < 0:
            f = f[:, ::-1]
        verts.append(strip)
        uv.append(tex)
        faces.append(f + n)
        n += len(strip)
    start = len(extras.rows)
    for v, tex, f in zip(verts, uv, faces):
        extras.add(v, f - f.min(), beast.cell(tex[:, 1], tex[:, 0], *HORN), (0.95, 0.94, 0.93), path[0], bone="head")
    extras.mirror(start)


def eye_paint(r, ang, u, v, noise):
    """Amber eye with the wide, flat pupil of a grazing animal."""
    q = np.stack([np.cos(ang) * 10, np.sin(ang) * 10, r * 2], -1).reshape(-1, 3)
    fibre = noise(q, 0.6, 3).reshape(r.shape)
    c = mix(hex_rgb("#4f3512"), hex_rgb("#9c7434"), np.clip(0.5 + 0.8 * fibre, 0, 1))
    slot = (np.abs(u - 0.5) / 0.155) ** 4 + (np.abs(v - 0.5) / 0.062) ** 4
    c = mix(c, np.array([0.003, 0.003, 0.004]), 1 - smooth(0.8, 1.2, slot))
    c = mix(c, hex_rgb("#120d09"), smooth(0.48, 0.58, r))
    return mix(c, hex_rgb("#2c211b"), smooth(0.64, 0.8, r))


def fur_cards(extras, field, coat, flow, density):
    rng = np.random.default_rng(22)

    def patch(count, seed, accept, length, width, lift, segments=1, gain=1.22):
        count = int(count * density)
        if not count:
            return
        p = beast.scatter(field, count, seed, lambda q, n: accept(*where(q), n) * 1.0)
        n = field.normal(p, 0.01)
        beast.cards(extras, field, p, flow(p, n), length * M / density ** 0.25, width * M / density ** 0.4, lift, beast.tint_of(coat, field, p, n, gain), rng, HAIR[:3], segments=segments)

    # A shaggy bib and mane, belly fringe, breeches, then a close layer over the flanks.
    patch(330, 1, lambda s, h, w, n: (s > 200) * (s < 345) * (h > 455) * (h < 750) * (n[:, 1] < 0.4), 46, 14, 0.20)
    patch(100, 2, lambda s, h, w, n: (s > 205) * (s < 400) * (n[:, 2] > 0.35) * (w < 60) * (h < 560), 36, 13, 0.24)
    patch(230, 3, lambda s, h, w, n: (s > 380) * (s < 620) * (n[:, 2] < -0.1) * (h > 700) * (h < 780), 36, 13, 0.20)
    patch(140, 4, lambda s, h, w, n: (s > 610) * (s < 712) * (h > 520) * (h < 745) * (n[:, 1] > 0.3), 30, 12, 0.18)
    patch(480, 5, lambda s, h, w, n: (s > 300) * (s < 700) * (h < 745) * (w > 30) * (h > 470), 31, 13, 0.09)
    patch(40, 6, lambda s, h, w, n: (s > 708) * (h > 520) * (h < 610), 24, 9, 0.18)
    # Poll and horn bases, so the horns grow out of hair.
    patch(60, 7, lambda s, h, w, n: (s > 158) * (s < 232) * (h < 420) * (n[:, 2] > 0.1) * (w < 44), 20, 8, 0.32)


BONES = {
    "root": (P(600, 580), P(560, 580), None),
    "spine1": (P(600, 580), P(520, 580), "root"), "spine2": (P(520, 580), P(440, 578), "spine1"), "chest": (P(440, 578), P(345, 560), "spine2"),
    "neck1": (P(345, 560), P(280, 510), "chest"), "neck2": (P(280, 510), P(214, 436), "neck1"), "head": (P(214, 436), P(108, 478), "neck2"),
    "jaw": (P(196, 452), P(112, 495), "head"), "ear.L": (P(204, 436, 42), P(222, 443, 92), "head"),
    "hips": (P(600, 580), P(690, 570), "root"), "tail1": (P(702, 516), P(733, 592), "hips"),
    "scapula.L": (P(368, 500, 50), P(322, 634, 68), "chest"), "humerus.L": (P(322, 634, 68), P(376, 694, 70), "scapula.L"),
    "radius.L": (P(376, 694, 70), P(345, 784, 65), "humerus.L"), "cannon.L": (P(345, 784, 65), P(346, 856, 62), "radius.L"), "paw.L": (P(346, 856, 62), P(318, 896, 62), "cannon.L"),
    "femur.L": (P(648, 570, 48), P(606, 690, 66), "hips"), "tibia.L": (P(606, 690, 66), P(694, 776, 60), "femur.L"),
    "foot.L": (P(694, 776, 60), P(676, 856, 58), "tibia.L"), "toes.L": (P(676, 856, 58), P(648, 896, 58), "foot.L"),
}
for _k in [k for k in BONES if k.endswith(".L")]:
    _a, _b, _p = BONES[_k]
    BONES[_k[:-2] + ".R"] = (_a * [-1, 1, 1], _b * [-1, 1, 1], _p.replace(".L", ".R") if _p else None)

REACH = {"spine1": 105, "spine2": 108, "chest": 104, "neck1": 86, "neck2": 62, "head": 58, "jaw": 20, "ear": 16, "hips": 88, "tail1": 18,
         "scapula": 40, "humerus": 38, "radius": 27, "cannon": 18, "paw": 18, "femur": 54, "tibia": 36, "foot": 19, "toes": 18}


def weigh():
    radius = {b: REACH[b.split(".")[0]] * M for b in BONES if b != "root"}

    def rows(p):
        names, w = build.bone_weights(p, BONES, radius, 5.0)
        s, h, x = where(p)
        j, k = names.index("jaw"), names.index("head")
        line = np.interp(s, [90, 100, 118, 136, 190], [489.5, 489.5, 486.5, 479, 455])
        low = smooth(-1.0, 1.0, h - line) * (1 - smooth(140, 196, s))
        w[:, j] = 0
        w[:, k] = np.maximum(w[:, k], 1 - smooth(165, 215, s))
        w = w * (1 - low)[:, None]
        w[:, j] = low
        for side, sign in ((".L", 1), (".R", -1)):
            e = names.index("ear" + side)
            up = smooth(40, 54, x) * (h > 415) * (h < 468) * (s > 186) * (s < 236) * (p[:, 0] * sign > 0)
            w[:, e] = 0
            w = w * (1 - up)[:, None]
            w[:, e] = up
        return build.trim(w)

    return list(radius), rows


def keep(v):
    s, h, w = where(v)
    eye = np.exp(-(((s - EYE[0]) / 22) ** 2 + ((h - EYE[1]) / 16) ** 2 + ((w - EYE[2]) / 22) ** 2))
    return np.clip(0.15 + 0.45 * (1 - smooth(165, 230, s)) + 0.4 * eye + 0.35 * smooth(760, 850, h), 0, 1)


def build_ram(render=True):
    common.fresh()
    field = sculpt(0.0045)
    coat, flow = Coat(), beast.flow_field(guides())
    body = beast.lowpoly(field, "skin", 5200, keep, lambda c: 1 + 0.7 * (1 - smooth(170, 240, where(c)[0])) + 0.25 * smooth(850, 880, where(c)[1]))
    maps, normals = beast.bake_skin("crag_ram", beast.TEXTURE, field, body, bake_coat(coat), strands, flow, 1.15)
    skin = build.material("crag_ram_skin", maps)
    parts = build.material("crag_ram_parts", beast.atlas("crag_ram", 181, eye_paint, horn_joints=JOINTS), alpha="MASK", tinted=True, double=True)
    rig = build.armature("crag_ram_rig", BONES)
    names, rows = weigh()
    objects = []
    for level, (tris, density) in enumerate(((5200, 1.0), (2300, 0.30), (800, 0.0))):
        if level:
            build.reduce(body, tris)
            normals = field.normal(build.read_mesh(body)[0], 0.007)
        extras = Extras()
        horns(extras, level)
        start = len(extras.rows)
        beast.eyeball(extras, P(EYE[0] + 0.6, EYE[1] + 0.4, EYE[2] - 1.0), EYE_R * M, (0.88, -0.45, 0.02), IRIS, (5, 3, 2)[level], (16, 10, 6)[level], bone="head")
        extras.mirror(start)
        if density:
            fur_cards(extras, field, coat, flow, density)
        obj = beast.assemble("crag_ram", level, body, normals, extras, skin, parts, rig, names, rows)
        objects.append(obj)
        print(obj.name, common.triangles(obj))
    bpy.data.objects.remove(body)
    ram_clips(rig, BONES)
    if render:
        look = dict(samples=48, size=(1200, 900))
        common.turntable(objects[:1], "crag_ram", angles={"side": (-90, 2), "front34": (-38, 10), "back34": (145, 20)}, target=(0, -0.2, 0.62), distance=4.9, **look)
        common.turntable(objects[:1], "crag_ram", angles={"head": (-48, 6)}, target=(0, -0.76, 1.12), distance=2.0, **look)
        common.turntable(objects[:1], "crag_ram", angles={"front": (0.01, 3)}, target=(0, 0, 0.72), distance=4.9, **look)
    common.export([rig, *objects], "crag_ram", animations=True)
