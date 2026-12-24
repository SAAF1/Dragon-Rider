"""Silverfin: the slim silver fish from plate 11. s runs from snout (0) to the tips of the tail (1)."""
import numpy as np

import common
from . import build, paint
from .paint import Noise, hex_rgb, mix, smooth
from .sdf import catmull, unit

LENGTH = 0.45
SIZE = 1024
# s, back height, belly depth, half width: read off the plate along the fish's axis.
BODY = np.array([
    [0.000, 0.012, -0.016, 0.009], [0.010, 0.024, -0.029, 0.018], [0.038, 0.038, -0.045, 0.028], [0.085, 0.054, -0.062, 0.036],
    [0.140, 0.072, -0.083, 0.045], [0.210, 0.088, -0.102, 0.052], [0.300, 0.099, -0.115, 0.055], [0.400, 0.099, -0.114, 0.052],
    [0.500, 0.089, -0.101, 0.045], [0.600, 0.073, -0.081, 0.036], [0.690, 0.055, -0.058, 0.026], [0.760, 0.042, -0.044, 0.017],
    [0.815, 0.033, -0.035, 0.009], [0.850, 0.017, -0.019, 0.001]])


def profile(s):
    c = catmull(BODY, 12)
    return [np.interp(s, c[:, 0], c[:, i]) for i in (1, 2, 3)]


def body_point(s, a):
    """a: 0 at the back, pi at the belly. Returns (x, y, z) in body lengths on the left side."""
    top, low, half = profile(s)
    mid = (top + low) / 2 + 0.006
    c, sn = np.cos(a), np.sin(a)
    x = half * np.abs(sn) ** 0.9 * np.sign(sn)
    z = np.where(c > 0, mid + (top - mid) * np.abs(c) ** 0.92, mid - (mid - low) * np.abs(c) ** 0.92)
    return np.stack([x, s - 0.45, z], -1)


def tex(s, a):
    return np.stack([4 / SIZE + s * 1.15, 1 - (a / np.pi) * 0.5 - 2 / SIZE], -1)


# Fins: outline as (root point, tip point) pairs along the root, in (s, height). patch: texture corner in pixels.
FINS = {
    "tail_up": dict(root=[(0.795, 0.034), (0.812, 0.018), (0.825, 0.000)], tip=[(1.000, 0.118), (0.945, 0.058), (0.905, 0.000)], patch=(10, 530), side=0),
    "tail_low": dict(root=[(0.825, 0.000), (0.812, -0.018), (0.795, -0.036)], tip=[(0.905, 0.000), (0.945, -0.060), (0.995, -0.128)], patch=(270, 530), side=0),
    "dorsal": dict(root=[(0.420, 0.092), (0.480, 0.086), (0.545, 0.076)], tip=[(0.490, 0.165), (0.535, 0.130), (0.590, 0.095)], patch=(530, 530), side=0),
    "anal": dict(root=[(0.610, -0.072), (0.665, -0.060), (0.720, -0.047)], tip=[(0.660, -0.125), (0.715, -0.094), (0.755, -0.066)], patch=(790, 530), side=0),
    "pectoral": dict(root=[(0.215, -0.030), (0.222, -0.040), (0.226, -0.052)], tip=[(0.345, -0.046), (0.330, -0.068), (0.285, -0.078)], patch=(10, 790), side=0.047),
    "pelvic": dict(root=[(0.440, -0.100), (0.455, -0.101), (0.470, -0.100)], tip=[(0.515, -0.140), (0.525, -0.122), (0.520, -0.107)], patch=(270, 790), side=0.022),
}
PATCH = 224


def assemble(rings, around, fin_grid, eye_ring):
    vs, fs, uvs = [], [], []
    count = 0

    def add(v, f, uv):
        nonlocal count
        vs.append(v)
        fs.append(np.asarray(f) + count)
        uvs.append(uv)
        count += len(v)

    s = np.linspace(0, 1, rings) ** 1.35 * 0.85
    a = np.linspace(0, np.pi, around)
    for sign in (1, -1):
        grid = body_point(np.repeat(s, around), np.tile(a, rings)) * [sign, 1, 1]
        uv = tex(np.repeat(s, around), np.tile(a, rings))
        f = []
        for i in range(rings - 1):
            for j in range(around - 1):
                p = i * around + j
                f += [[p, p + 1, p + around + 1], [p, p + around + 1, p + around]]
        f = np.array(f)
        f = f[:, ::-1] if sign < 0 else f
        cap = [[0, j + 1, j] if sign > 0 else [0, j, j + 1] for j in range(1, around - 1)]
        f = np.vstack([f, cap])
        add(grid, f, uv[f])
        # The eye sits slightly proud, turned a little forward.
        c = body_point(np.array([0.082]), np.array([1.22]))[0] * [sign, 1, 1]
        out = unit(np.array([sign * 1.0, -0.22, 0.16]))
        x = unit(np.cross([0, 0, 1.0], out))
        y = np.cross(out, x)
        c = c - out * 0.0075
        v, w = [c + out * 0.0112], [[0, 0]]
        for i in (1, 2):
            for j in range(eye_ring):
                ph = 2 * np.pi * j / eye_ring
                r = i / 2
                v.append(c + out * 0.0112 * (1 - r ** 2 * 0.75) + (x * np.cos(ph) + y * np.sin(ph)) * 0.0215 * r)
                w.append([np.cos(ph) * r, np.sin(ph) * r])
        f = [[0, 1 + j, 1 + (j + 1) % eye_ring] for j in range(eye_ring)]
        for j in range(eye_ring):
            p, q = 1 + j, 1 + (j + 1) % eye_ring
            f += [[p, p + eye_ring, q + eye_ring], [p, q + eye_ring, q]]
        w = (np.array(w) * 100 + [640, 900]) / SIZE
        w[:, 1] = 1 - w[:, 1]
        f = np.array(f)
        add(np.array(v), f, w[f])

    n, m = fin_grid
    for fin in FINS.values():
        t, r = np.meshgrid(np.linspace(0, 1, n), np.linspace(0, 1, m), indexing="ij")
        curve = lambda pts: np.stack([np.interp(t.ravel() * 2, [0, 1, 2], np.array(pts)[:, k]) for k in (0, 1)], -1)
        root, tip = curve(fin["root"]), curve(fin["tip"])
        rr = r.ravel()[:, None]
        q = root + (tip - root) * (rr * 1.04 - 0.04)
        flare = fin["side"] and (fin["side"] - 0.004 + rr[:, 0] * 0.030)
        # A slight ripple keeps the membranes from looking like flat cards.
        wave = 0.004 * np.sin(t.ravel() * 9) * rr[:, 0]
        uv = np.stack([(fin["patch"][0] + rr[:, 0] * PATCH) / SIZE, 1 - (fin["patch"][1] + t.ravel() * PATCH) / SIZE], -1)
        for sign in ((1, -1) if fin["side"] else (1,)):
            p = np.stack([(flare + wave) * sign, q[:, 0] - 0.45, q[:, 1]], -1)
            f = []
            for i in range(n - 1):
                for j in range(m - 1):
                    k = i * m + j
                    f += [[k, k + 1, k + m + 1], [k, k + m + 1, k + m]]
            f = np.array(f)
            add(p, f, uv[f])
            add(p + [0.0004 * sign, 0, 0], f[:, ::-1], uv[f[:, ::-1]])
    return np.vstack(vs) * LENGTH, np.vstack(fs), np.vstack(uvs)


def textures():
    y, x = np.mgrid[0:SIZE, 0:SIZE].astype(np.float64)
    noise, fine = Noise(51), Noise(52)
    colour, height = np.full((SIZE, SIZE, 3), 0.3), np.zeros((SIZE, SIZE))
    rough, metal, alpha = np.full((SIZE, SIZE), 0.4), np.zeros((SIZE, SIZE)), np.ones((SIZE, SIZE))

    side = y < 520
    s, a = (x[side] / SIZE - 4 / SIZE) / 1.15, np.clip(y[side] / 512, 0, 1)
    p = np.stack([s * 100, a * 40, 0 * s], -1)
    # Overlapping scales: each point belongs to the scale nearest the head that covers it.
    cu, cv = s / 0.0105, a * 38
    best, shade, lift = np.full(s.shape, 1e9), np.zeros(s.shape), np.zeros(s.shape)
    for di in range(-2, 2):
        i = np.floor(cu) + di
        for dj in range(-1, 2):
            j = np.floor(cv) + dj
            ci, cj = i + 0.5 * (j % 2), j + 0.5
            d = np.hypot((cu - ci) / 1.28, (cv - cj) / 0.72)
            cover = (d < 1) & (ci < best)
            best = np.where(cover, ci, best)
            shade = np.where(cover, np.sin(i * 12.99 + j * 78.23) * 43758.5453 % 1, shade)
            lift = np.where(cover, d, lift)
    scaly = smooth(0.224, 0.238, np.where(a < 0.30, s + 0.035 - 0.10 * (0.30 - a) + 0.010 * noise(p, 2.5, 2, 13), 0.150 + np.hypot(s - 0.150, (body_point(s, a * np.pi)[..., 2] + 0.004) * 0.92) * (s > 0.15))) * (1 - smooth(0.80, 0.845, s + 0.012 * noise(p, 1.2, 1, 3)))
    rim = smooth(0.72, 0.98, lift) * scaly
    back = 1 - smooth(0.12, 0.40, a + 0.03 * noise(p, 6, 2))
    belly = smooth(0.62, 0.92, a)
    silver = mix(hex_rgb("#d3dcde"), hex_rgb("#f4f3ea"), belly)
    c = mix(silver, hex_rgb("#6f8d97"), 0.55 * (1 - smooth(0.25, 0.52, a)))
    c = mix(c, hex_rgb("#1f3138"), back * 0.92)
    c = c * (1 + scaly * (0.22 * (shade - 0.5)) + 0.08 * fine(p, 0.5, 2))[:, None]
    c = mix(c, hex_rgb("#24343a"), rim * (0.40 - 0.32 * belly))
    # Dark specks on the upper flank, warm blush low on the belly and gill, and the thin lateral line.
    c = mix(c, hex_rgb("#1a262a"), smooth(0.55, 0.9, noise(p, 1.4, 1, 5)) * (1 - smooth(0.25, 0.5, a)) * scaly * 0.55)
    c = mix(c, hex_rgb("#cfa596"), 0.35 * np.exp(-((a - 0.86) / 0.08) ** 2) * smooth(0.2, 0.4, s) * (1 - smooth(0.6, 0.8, s)))
    line = np.exp(-((a - (0.40 + 0.05 * smooth(0.2, 0.5, s))) / 0.0045) ** 2) * scaly
    c = mix(c, hex_rgb("#2a3335"), line * 0.30)
    h = 0.55 * scaly * (1 - lift) - 0.35 * rim - 0.15 * line + 0.05 * fine(p, 0.6, 2)
    r = mix(0.30, 0.20, scaly) + 0.12 * (shade - 0.5) * scaly + 0.05 * back + 0.10 * rim
    m = 0.68 * (1 - 0.6 * back) * (1 - 0.45 * rim)
    # Head: cheek plates, gill opening, jaw and nostril.
    head = 1 - scaly
    rel = lambda sc, ac, w: np.exp(-(((s - sc) / w) ** 2 + ((a - ac) / (w * 4)) ** 2))
    z = body_point(s, a * np.pi)[..., 2]
    gill = 0.150 + np.hypot(s - 0.150, (z + 0.004) * 0.92) + 0.004 * np.sin(a * 11)
    slit = np.exp(-((gill - 0.232) / 0.0026) ** 2) * (s > 0.15) * smooth(0.2, 0.34, a) * (1 - smooth(0.86, 0.97, a))
    inner = np.hypot((s - 0.118) * 1.0, z - 0.012)
    pre = np.exp(-((inner - 0.062) / 0.0022) ** 2) * (s > 0.112) * (z < 0.03) * smooth(-0.085, -0.055, z)
    seam = np.exp(-((z + 0.044 - (s - 0.17) * 0.45) / 0.0018) ** 2) * smooth(0.165, 0.178, s) * (gill < 0.230)
    # Mouth: a straight oblique cut that rises to the tip of the snout.
    t = np.clip(((s - 0.001) * 0.052 + (z - 0.013) * -0.026) / (0.052 ** 2 + 0.026 ** 2), 0, 1)
    jaw = np.exp(-(np.hypot(s - 0.001 - 0.052 * t, z - 0.013 + 0.026 * t) / 0.0019) ** 2)
    c = mix(c, mix(hex_rgb("#d5d8d2"), hex_rgb("#2c3d44"), 1 - smooth(0.16, 0.36, a + 0.02 * noise(p, 4, 2, 3))) * (1 + 0.22 * noise(p, 2.2, 4, 9) + 0.25 * smooth(0.5, 0.9, fine(p, 0.35, 1)))[:, None], head * (s < 0.4) * 0.8)
    c = mix(c, hex_rgb("#c9998d"), 0.45 * np.exp(-((s - 0.05) / 0.04) ** 2) * smooth(0.45, 0.62, a) * (1 - smooth(0.8, 0.95, a)))
    c = mix(c, hex_rgb("#b98f3c"), 0.30 * rel(0.19, 0.38, 0.018))
    for cut, depth in ((slit, 0.95), (pre, 0.55), (seam, 0.45), (jaw, 0.9)):
        c = mix(c, hex_rgb("#1c1a1a"), cut * depth)
        h = h - 1.6 * cut * depth
    # Maxilla: a pale, pinkish plate that overlaps the corner of the mouth.
    maxilla = 1 - smooth(0.75, 1.1, np.hypot((s - 0.044 + (z + 0.008) * 0.5) / 0.012, (z + 0.012) / 0.017))
    c = mix(c, hex_rgb("#c9aaa0"), 0.5 * maxilla)
    h = h + 0.8 * maxilla
    # Shadow under the free edge of the gill cover, and dark flesh running into the tail rays.
    c = mix(c, hex_rgb("#39464a"), 0.45 * np.exp(-np.maximum(gill - 0.234, 0) / 0.010) * (gill > 0.234) * smooth(0.22, 0.4, a))
    iris = np.sin(np.stack([a * 9 + s * 5, a * 9 + s * 5 + 2.1, a * 9 + s * 5 + 4.2], -1) + noise(p, 7, 2, 30)[:, None])
    c = c * (1 + 0.07 * iris * (scaly * (1 - back))[:, None])
    c = mix(c, hex_rgb("#5d6b70"), 0.75 * smooth(0.775, 0.835, s))
    c = mix(c, hex_rgb("#101314"), rel(0.022, 0.24, 0.005) * 0.9)
    h = h + (0.35 * noise(p, 1.6, 3, 21) + 0.25 * np.sin((a - 0.4) * 60 + s * 30) * smooth(0.18, 0.2, gill)) * head * (s > 0.06)
    h = h + 0.8 * smooth(0.150, 0.225, gill) * (gill < 0.232) * smooth(0.3, 0.45, a)
    colour[side], height[side], rough[side], metal[side] = c, h, r, np.clip(m * (1 - 0.25 * head) - slit, 0, 1)

    for name, fin in FINS.items():
        x0, y0 = fin["patch"]
        box = (x >= x0 - 6) & (x < x0 + PATCH + 6) & (y >= y0 - 6) & (y < y0 + PATCH + 6)
        t, k = (y[box] - y0) / PATCH, (x[box] - x0) / PATCH
        count = 15 if "tail" in name else 11
        fan = t * count
        split = fan * np.where(k > 0.5, 2, 1)
        ray = np.exp(-((split % 1 - 0.5) / 0.20) ** 2)
        q = np.stack([t * 40, k * 8, 0 * t], -1)
        dark = "tail" in name or name in ("anal", "dorsal")
        base = mix(hex_rgb("#a9b3b2"), hex_rgb("#47565d"), (0.25 + 0.75 * smooth(0.05, 0.6, k)) if dark else 0.30 * k)
        c = mix(base, hex_rgb("#dfe4e0") if not dark else hex_rgb("#8fa1a8"), ray * 0.5) * (1 + 0.25 * noise(q, 1.5, 2))[:, None]
        c = mix(c, hex_rgb("#c09a9a"), 0.35 * np.exp(-(k / 0.18) ** 2))
        colour[box], height[box], rough[box], metal[box] = c, 0.4 * ray, 0.32, 0.25 * (1 - k)
        torn = 0.985 - 0.06 * np.abs(noise(np.stack([fan.round(), 0 * t, 0 * t], -1), 0.9)) - 0.014 * (1 - ray)
        alpha[box] = np.where(k < torn, 1, 0)

    eye = (np.hypot(x - 640, y - 900) < 108)
    r = np.hypot(x[eye] - 640, y[eye] - 900) / 100
    ang = np.arctan2(y[eye] - 900, x[eye] - 640)
    f = noise(np.stack([np.cos(ang) * 7, np.sin(ang) * 7, r], -1), 0.6, 2)
    c = mix(np.array([0.003, 0.004, 0.006]), mix(hex_rgb("#7f7a62"), hex_rgb("#c9c6b4"), np.clip(0.45 + 0.35 * f + 0.5 * np.sin(ang), 0, 1)), smooth(0.46, 0.50, r))
    c = mix(c, hex_rgb("#5d6460"), smooth(0.70, 0.78, r))
    c = mix(c, hex_rgb("#59676b"), smooth(0.84, 0.92, r))
    colour[eye], height[eye], alpha[eye] = c, 0, 1
    rough[eye], metal[eye] = 0.06, np.where((r > 0.42) & (r < 0.75), 0.5, 0)

    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / 2
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) / 2
    n = unit(np.dstack([-dx * 2.4, dy * 2.4, np.ones_like(dx)]))
    orm = np.dstack([np.ones_like(rough), np.clip(rough, 0.04, 1), metal])
    return build.write_maps("silverfin", np.clip(colour, 0.002, 0.95), n * 0.5 + 0.5, orm, alpha)


def build_silverfin(render=True):
    common.fresh()
    skin = build.material("silverfin", textures(), alpha="MASK")
    objects = []
    for level, shape in enumerate(((26, 13, (7, 4), 18), (13, 7, (4, 2), 6), (7, 4, (2, 2), 4))):
        v, f, uv = assemble(*shape)
        keys = np.unique(np.round(v * 1e6), axis=0, return_inverse=True)[1].ravel()
        fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        n = np.zeros((keys.max() + 1, 3))
        for i in range(3):
            np.add.at(n, keys[f[:, i]], fn)
        objects.append(build.make_mesh(f"silverfin_LOD{level}", v, f, uv, unit(n)[keys][f], materials=[skin]))
        print(objects[-1].name, common.triangles(objects[-1]))
    if render:
        common.turntable(objects[:1], "silverfin", angles={"side": (90, 4), "front34": (40, 14), "back34": (140, 20), "top": (90, 75)}, samples=40, distance=1.02)
        common.turntable(objects[:1], "silverfin", angles={"head": (65, 10)}, samples=40, target=(0, -0.13, 0), distance=0.5)
    common.export(objects, "silverfin")
