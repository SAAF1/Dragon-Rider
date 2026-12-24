"""Glimmer-Ray, traced from plate 19. Plan coordinates are plate pixels: u sideways from the spine, v from head to tail."""
import bpy
import numpy as np
from mathutils.geometry import delaunay_2d_cdt
from scipy.ndimage import distance_transform_edt, gaussian_filter
from scipy.spatial import cKDTree
from skimage.measure import find_contours

import common
from . import build, paint
from .paint import Noise, hex_rgb, mix, smooth
from .sdf import catmull, unit

PLATE = common.ROOT / "art_bible" / "19_glimmer_ray_ortho.jpg"
M = 4.5 / 754          # metres per plate pixel: a 4.5 m wingspan
V0 = 590               # plan row at the model origin
SPINE = 456            # plate column of the spine, top view
SPINE_UNDER = 1307.5
SIZE = 2048
PANEL = 1024 / 392     # texture pixels per plate pixel
TOP_ROW = 340

# Side profile from the plate: v, height above and below the wing plane.
PROFILE = np.array([
    [405, 4, -10], [422, 11, -20], [450, 25, -32], [480, 37, -43], [530, 47, -52], [580, 48, -54], [630, 41, -50],
    [680, 31, -45], [730, 22, -36], [780, 13, -23], [815, 7, -9], [840, 5, -5]], float)
BODY = np.array([[400, 60], [430, 78], [470, 86], [510, 92], [560, 84], [620, 70], [680, 56], [740, 42], [790, 30], [840, 14]], float)

# Glowing lines: (u, v) points with a width and a brightness.
GLOW_TOP = [
    ([(521.5, 463), (525, 472), (535, 482), (538, 500), (527, 517), (505, 537), (490, 555), (481, 575), (479, 592)], 3.1, 1.0),
    ([(479, 601), (485, 620), (494, 635), (496, 650), (491, 667)], 1.9, 0.8),
    ([(488, 676), (482, 695), (479, 715)], 1.3, 0.45),
    ([(492, 461), (497, 480), (485, 500), (477, 517), (475, 528)], 1.6, 0.6),
    ([(534, 551), (517, 562), (507, 577), (505, 590), (506, 599)], 1.8, 0.7),
    ([(562, 501), (575, 515), (587, 530), (610, 539), (642, 546)], 1.7, 0.75),
    ([(657, 550), (677, 562), (690, 580), (691, 590), (686, 600)], 1.7, 0.75),
    ([(691, 581), (710, 584), (732, 586), (770, 597)], 1.8, 0.8),
    ([(702, 592), (722, 594)], 1.3, 0.6),
    ([(561, 534), (572, 555), (587, 572), (607, 578), (630, 572), (657, 569), (675, 580), (676, 595), (662, 609), (637, 618)], 2.0, 0.9),
    ([(612, 621), (590, 627), (579, 640)], 1.4, 0.6),
    ([(590, 608), (575, 620), (567, 640), (552, 657), (540, 670)], 1.8, 0.75),
    ([(535, 675), (525, 692), (520, 714)], 1.5, 0.6),
]
DOTS_TOP = [(474, 544), (507, 611), (627, 618), (586, 657), (526, 490), (525, 501), (598, 652), (742, 604)]
GLOW_UNDER = [
    ([(1196, 506), (1182, 525), (1160, 540)], 1.8, 0.5), ([(1277, 520), (1286, 540), (1290, 572)], 1.9, 0.6),
    ([(1271, 625), (1262, 642), (1259, 662)], 2.0, 0.7), ([(1307, 644), (1307, 670), (1307, 697)], 1.3, 0.55),
]
DOTS_UNDER = [(1157, 618), (1186, 631), (1199, 641), (1211, 656), (1222, 675), (1142, 617)]
GILLS = [[(1220, 502), (1236, 508), (1252, 507), (1267, 509)], [(1217, 524), (1234, 530), (1252, 526), (1270, 529)],
         [(1221, 547), (1238, 552), (1256, 547), (1272, 547)], [(1232, 569), (1246, 574), (1262, 567), (1276, 567)],
         [(1242, 588), (1256, 593), (1270, 586), (1283, 584)]]
MOUTH = [(1269, 451), (1288, 444), (1307.5, 442)]


def outline():
    """Half outline of body, wings, head lobes and pelvic fins as (u, v) points, plus its distance-to-edge image."""
    plate = paint.Plate(PLATE, (60, 330, 852, 1110))
    m = plate.mask.astype(float)
    cx = SPINE - 60
    half = 0.5 * (m[:, cx:cx + 390] + m[:, cx:cx - 390:-1])
    v = np.arange(m.shape[0])[:, None] + 330
    u = np.arange(390)[None]
    half = np.where((v > 811) | ((v > 790) & (u < 27)), 0, half)
    half = np.maximum(half, (v >= 700) & (v < 820) & (u < 27.5 - np.maximum(v - 792, 0) * 0.85))
    big = np.kron(half, np.ones((3, 3)))
    full = np.hstack([big[:, ::-1], big])
    full = gaussian_filter(full, 5.0)
    c = max(find_contours(full, 0.5), key=len)
    uv = np.column_stack([(c[:, 1] - 390 * 3 + 0.5) / 3, (c[:, 0] - 1) / 3 + 330])
    edge = distance_transform_edt(full[:, 390 * 3:] > 0.5) / 3
    return uv, edge


def edge_at(edge, u, v):
    return paint.sample(edge, np.abs(u) * 3, (v - 330) * 3 + 1)


def resample(line, spacing):
    """Walk along a polyline with a step that spacing(points) chooses."""
    seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    at, out = 0.0, []
    while at < seg[-1]:
        p = np.array([np.interp(at, seg, line[:, 0]), np.interp(at, seg, line[:, 1])])
        out.append(p)
        at += spacing(p)
    if np.linalg.norm(out[-1] - line[-1]) < spacing(line[-1]) * 0.5:
        out.pop()
    return np.vstack([*out, line[-1]])


def sheet(detail):
    """Half plan mesh: points and triangles for u >= 0, with the outline flags. detail scales the spacing."""
    contour, edge = outline()
    right = contour[contour[:, 0] >= 0]
    start = np.argmin(np.where(right[:, 1] < 500, right[:, 0], 1e9))
    right = np.roll(right, -start, axis=0)
    if right[5, 1] > 700 or right[5, 0] < right[0, 0]:
        right = right[::-1]
    if np.linalg.norm(right[0] - right[1]) > 20:
        right = np.roll(right, 1, axis=0)
    right[0, 0] = right[-1, 0] = 0
    fine = lambda p: detail * (3.6 if p[1] < 440 else 5.0 if (p[1] > 700 and p[0] < 90) or p[0] > 340 else 9)
    rim = resample(right, fine)
    grid = []
    rows = np.arange(415, 812, detail * 8.6)
    for i, v in enumerate(rows):
        step = detail * 9.6
        grid.append(np.column_stack([np.arange((i % 2) * step / 2, 385, step), np.full(len(np.arange((i % 2) * step / 2, 385, step)), v)]))
    grid.append(np.column_stack([np.zeros(200), np.linspace(442, 800, 200)])[::max(1, int(4 * detail))])
    lobe_v = np.arange(357, 415, detail * 5.5)
    for v in lobe_v:
        grid.append(np.column_stack([np.arange(35, 66, detail * 5), np.full(len(np.arange(35, 66, detail * 5)), v)]))
    grid = np.vstack(grid)
    e = edge_at(edge, grid[:, 0], grid[:, 1])
    grid = grid[e > 7 * detail]
    # Rows that follow the outline keep the rounded edge even; a loose grid there would make it ragged.
    inset = []
    for depth in (1.6, 4.6) if detail < 1.5 else (3.0,):
        for c in find_contours(edge, depth):
            c = np.column_stack([c[:, 1] / 3, (c[:, 0] - 1) / 3 + 330])
            if len(c) > 60:
                inset.append(resample(c, lambda p: fine(p) * (1.0 if depth < 2 else 1.25)))
    front = rim[0, 1]
    inset = np.vstack([*inset, *([[0, front + depth]] for depth in (1.6, 4.6, 9, 15))])
    inset = inset[((inset[:, 0] > 3 * detail) | (inset[:, 0] == 0)) & (cKDTree(rim).query(inset)[0] > 0.8)]
    keep = []
    tree = cKDTree(inset)
    for p in grid:
        if tree.query(p)[0] < detail * 2.6 or (0 < p[0] < detail * 4.5):
            continue
        keep.append(p)
    keep = np.array(keep)
    _, first = np.unique(np.round(keep / (detail * 2.5)), axis=0, return_index=True)
    keep = np.vstack([inset, keep[first]])
    pts = np.vstack([rim, keep])
    loop = [(i, i + 1) for i in range(len(rim) - 1)] + [(len(rim) - 1, 0)]
    out = delaunay_2d_cdt([tuple(p) for p in pts], loop, [], 1, 1e-6)
    p, f = np.array([tuple(q) for q in out[0]]), np.array(out[2])
    a, b, c = p[f[:, 0]], p[f[:, 1]], p[f[:, 2]]
    turn = (b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]
    f = np.where((turn < 0)[:, None], f[:, ::-1], f)[np.abs(turn) > 1e-6]
    on_rim = cKDTree(rim).query(p)[0] < 1e-3
    # The centre line closes the half outline but is not an edge of the animal.
    on_rim &= ~((p[:, 0] < 1e-6) & (p[:, 1] > rim[0, 1] + 1e-3) & (p[:, 1] < rim[-1, 1] - 1e-3))
    return p, f, on_rim, edge


def surface(u, v, e):
    """Heights of the back and belly in plate pixels, before the head lobes are twisted."""
    up, down = np.interp(v, PROFILE[:, 0], PROFILE[:, 1]), np.interp(v, PROFILE[:, 0], PROFILE[:, 2])
    s = np.clip(np.abs(u) / np.interp(v, BODY[:, 0], BODY[:, 1]), 0, 1)
    shape = (1 - s ** 2.3) ** 0.95
    head = 1 - smooth(430, 475, v)
    radius = 5 + 7 * head * (1 - smooth(66, 90, np.abs(u)))
    rim = np.sqrt(np.clip(1 - (1 - np.minimum(e / radius, 1)) ** 2, 0, 1))
    span = np.clip((np.abs(u) - 40) / 340, 0, 1)
    fin = 1 - smooth(405, 424, v)
    wing = mix(9.0, 1.6, span ** 0.7) * mix(1, 0.45, fin)
    # The wing thins towards its rim, so the edge reads as membrane and not as a slab.
    wing = wing * mix(0.28, 1.0, smooth(0, 42, e) * (1 - head) + head)
    soft = lambda a, b, k=5.0: 0.5 * (a + b + np.sqrt((a - b) ** 2 + (k * np.clip(e / 20, 0.1, 1)) ** 2))
    top = soft(up * shape * (1 - fin), wing) * rim
    low = soft(-down * shape * (1 - fin), wing * 0.8) * rim
    keel = 3.5 * np.exp(-(u / 5) ** 2) * smooth(600, 700, v) * (1 - smooth(780, 810, v))
    arch = 17 * np.sin(np.pi * np.clip(span * 1.25, 0, 1)) - 26 * span ** 2.2
    curl = 5 * smooth(600, 780, v) * smooth(60, 160, np.abs(u))
    mid = arch - curl + (-10) * smooth(720, 800, v) * smooth(22, 60, np.abs(u))
    # Front of the snout sits a little below the wing plane.
    mid = mid - 5 * head
    return mid + top + keel * rim, mid - low


def pose(u, v, z):
    """Plan pixels and height to metres, with the head lobes rolled into forward paddles."""
    side = np.where(u < 0, -1.0, 1.0)
    a = np.abs(u)
    t = 1 - smooth(362, 425, v)
    axis = np.interp(v, [350, 370, 395, 425], [41, 46, 50, 48])
    roll = np.radians(52) * t
    w = (a - axis) * (1 + 0.45 * t)
    hang = -24 * t
    a2 = axis + w * np.cos(roll) + (z + 5) * np.sin(roll) * t
    z2 = np.where(t > 0, (z + 5) * np.cos(roll) - 5 - w * np.sin(roll) + hang, z)
    a = np.where(t > 0, a2, a)
    return np.column_stack([side * a * M, (v - V0) * M, z2 * M])


def tex(u, v, under):
    """Plan coordinates to the shared texture: back on the left panel, belly on the right."""
    x = 4 + np.abs(u) * PANEL + (1024 if under else 0)
    y = (v - TOP_ROW) * PANEL
    return np.stack([x / SIZE, 1 - y / SIZE], -1)


class Parts:
    """Collects pieces that share the texture. plan holds flat coordinates for painting."""

    def __init__(self):
        self.v, self.f, self.uv = [], [], []
        self.count = 0
        self.sheet = []

    def add(self, v, f, uv, sheet=2):
        self.v.append(v)
        self.f.append(np.asarray(f) + self.count)
        self.uv.append(uv)
        self.sheet.append(np.full(len(v), sheet))
        self.count += len(v)

    def join(self):
        return np.vstack(self.v), np.vstack(self.f), np.vstack(self.uv), np.concatenate(self.sheet)


def tube(path, wide, thick, roll, around):
    """Tapered strip or tube along plan points (u, v, z). Returns plan vertices, faces and an under flag per vertex."""
    path = np.asarray(path, float)
    n = len(path)
    t = unit(np.gradient(path, axis=0))
    side = unit(np.cross(t, [0, 0, 1.0]))
    up = np.cross(side, t)
    c, s = np.cos(np.radians(roll))[:, None], np.sin(np.radians(roll))[:, None]
    side, up = side * c + up * s, up * c - side * s
    a = np.linspace(0, 2 * np.pi, around, endpoint=False)
    ring = path[:, None] + side[:, None] * (np.cos(a)[None, :, None] * wide[:, None, None]) + up[:, None] * (np.sin(a)[None, :, None] * thick[:, None, None])
    v = np.vstack([ring.reshape(-1, 3), path[-1] + t[-1] * wide[-1]])
    f = []
    for i in range(n - 1):
        for j in range(around):
            p, q = i * around + j, i * around + (j + 1) % around
            f += [[p, q, q + around], [p, q + around, p + around]]
    f += [[(n - 1) * around + j, (n - 1) * around + (j + 1) % around, n * around] for j in range(around)]
    return v, np.array(f), np.tile(a, n)


def assemble(detail=1.0, extras=1.0):
    p, f, rim, edge = sheet(detail)
    e = np.where(rim, 0, edge_at(edge, p[:, 0], p[:, 1]))
    top, low = surface(p[:, 0], p[:, 1], e)
    parts = Parts()
    # v grows backwards (+Y) and u to the left (+X), so plan triangles are anticlockwise seen from above.
    for sign in (1, -1):
        g = f if sign > 0 else f[:, ::-1]
        for z, under, h in ((top, False, g), (low, True, g[:, ::-1])):
            verts = pose(p[:, 0] * sign + (1e-9 * sign), p[:, 1], z)
            parts.add(verts, h, tex(p[:, 0], p[:, 1], under)[h], int(under))

    around = max(4, int(8 * extras))
    v = np.linspace(752, 1026, max(6, int(20 * extras)))
    tail = np.column_stack([0 * v, v, np.interp(v, [752, 800, 840, 1026], [-6, -2, -2, -13])])
    pv, pf, a = tube(tail, np.interp(v, [752, 800, 850, 1026], [16, 12.5, 7.5, 1.6]), np.interp(v, [752, 800, 850, 1026], [14, 10.5, 6.5, 1.5]), 0 * v, around)
    ribbon = catmull([[14, 752, -9], [20, 806, -9], [32, 855, -20], [45, 895, -32], [55, 930, -44], [60, 965, -51], [58, 1000, -50],
                      [52, 1035, -44], [50, 1062, -46], [55, 1085, -52]], max(2, int(3 * extras)))
    r = np.linspace(0, 1, len(ribbon))
    wide = np.interp(r, [0, 0.2, 0.45, 0.62, 0.78, 0.86, 1], [7, 5.0, 6, 10.5, 10, 6.5, 0.8])
    thick = np.interp(r, [0, 0.3, 0.5, 1], [7, 2.2, 0.9, 0.5])
    roll = np.interp(r, [0, 0.3, 0.55, 0.8, 1], [0, 18, 48, 20, -10])
    for piece, sides in ((( pv, pf, a), (1,)), (tube(ribbon, wide, thick, roll, max(4, int(6 * extras))), (1, -1))):
        q, g, ang = piece
        for sign in sides:
            w = q * [sign, 1, 1]
            h = g if sign > 0 else g[:, ::-1]
            world = np.column_stack([w[:, 0] * M, (w[:, 1] - V0) * M, w[:, 2] * M])
            # A face belongs to the belly side when the middle of its arc does.
            arc = np.r_[np.exp(1j * ang), 0]
            uv = np.where((arc[h].imag.sum(1) < 0)[:, None, None], tex(q[h][..., 0], q[h][..., 1], True), tex(q[h][..., 0], q[h][..., 1], False))
            parts.add(world, h, uv)

    # Dorsal fin: a swept airfoil between its leading and trailing edge, painted in the empty corner beside the head.
    rows, cols = max(4, int(9 * extras)), max(3, int(6 * extras))
    lead = catmull([[-2, 722], [14, 738], [24, 755], [36, 773], [44, 785], [48.5, 794]], 6)
    trail = catmull([[-2, 822], [8, 815], [18, 806], [28, 800], [38, 798], [44, 798], [48.5, 795]], 6)
    z = np.repeat(np.linspace(-2, 48.5, rows), cols)
    c = np.tile(np.linspace(0, 1, cols), rows)
    q = np.interp(z, lead[:, 0], lead[:, 1]) * (1 - c) + np.interp(z, trail[:, 0], trail[:, 1]) * c
    # The base flares into the back like a fillet.
    x = np.sin(np.pi * c) ** 0.8 * (2.4 * (1 - np.clip(z, 0, 60) / 60) + 5.0 * np.exp(-np.maximum(z, 0) / 5.0))
    g = np.array([t for i in range(rows - 1) for k in range(cols - 1) for a in [i * cols + k] for t in ([a, a + 1, a + cols + 1], [a, a + cols + 1, a + cols])])
    for sign in (1, -1):
        world = np.column_stack([(x + 0.05) * sign * M, (q - V0) * M, z * M])
        h = g if sign > 0 else g[:, ::-1]
        parts.add(world, h, tex(220 + (q - 728), 350 + (50 - z), False)[h])

    # Eyes: glossy domes with their own painted patch.
    n_ring, n_seg = max(3, int(5 * extras)), max(6, int(16 * extras))
    for sign in (1, -1):
        centre = np.array([sign * 78.0, 436, 0.5])
        out_dir = unit(np.array([sign * 0.93, -0.28, 0.22]))
        s = unit(np.cross([0, 0, 1.0], out_dir))
        t = np.cross(out_dir, s)
        vs, uvs = [out_dir * 7.0], [[0, 0]]
        for i in range(1, n_ring + 1):
            th = np.radians(100) * i / n_ring
            for j in range(n_seg):
                ph = 2 * np.pi * j / n_seg
                vs.append((out_dir * np.cos(th) + (s * np.cos(ph) + t * np.sin(ph)) * np.sin(th)) * 7.0)
                uvs.append([np.cos(ph) * i / n_ring, np.sin(ph) * i / n_ring])
        fs = [[0, 1 + j, 1 + (j + 1) % n_seg] for j in range(n_seg)]
        for i in range(n_ring - 1):
            for j in range(n_seg):
                a, b = 1 + i * n_seg + j, 1 + i * n_seg + (j + 1) % n_seg
                fs += [[a, a + n_seg, b + n_seg], [a, b + n_seg, b]]
        w = np.array(vs) + centre
        uvs = np.array(uvs)
        fs = np.array(fs)
        uv = tex(340 + uvs[:, 0] * 22, 365 + uvs[:, 1] * 22, False)
        parts.add(np.column_stack([w[:, 0] * M, (w[:, 1] - V0) * M, w[:, 2] * M]), fs, uv[fs])
        # Lids: a soft ring that seats the eye in the skin.
        n_tube, lid, flat = max(3, int(6 * extras)), [], []
        for i in range(n_seg):
            ph = 2 * np.pi * i / n_seg
            radial = s * np.cos(ph) + t * np.sin(ph)
            brow = 1 + 0.5 * max(np.sin(ph), 0)
            for j in range(n_tube):
                th = 2 * np.pi * j / n_tube
                q = out_dir * (3.0 + 2.6 * brow * np.sin(th)) + radial * (7.6 - 0.9 * brow + 2.6 * np.cos(th))
                lid.append(q + centre)
                flat.append([26 + 2 * np.cos(ph), 436 + 2 * np.sin(ph) + j * 0.3])
        lid, flat = np.array(lid), np.array(flat)
        ls = []
        for i in range(n_seg):
            for j in range(n_tube):
                a, b = i * n_tube + j, i * n_tube + (j + 1) % n_tube
                c, d2 = ((i + 1) % n_seg) * n_tube + j, ((i + 1) % n_seg) * n_tube + (j + 1) % n_tube
                ls += [[a, c, d2], [a, d2, b]]
        ls = np.array(ls)
        parts.add(np.column_stack([lid[:, 0] * M, (lid[:, 1] - V0) * M, lid[:, 2] * M]), ls, tex(flat[:, 0], flat[:, 1], False)[ls])
    return parts.join(), edge


def line_distance(u, v, line, per=14):
    """Distance to a smooth line and position along it (0..1)."""
    c = catmull(np.asarray(line, float), per)
    best, at = np.full(u.shape, 1e9), np.zeros(u.shape)
    seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
    box = (u > c[:, 0].min() - 40) & (u < c[:, 0].max() + 40) & (v > c[:, 1].min() - 40) & (v < c[:, 1].max() + 40)
    pu, pv = u[box], v[box]
    b, w = np.full(pu.shape, 1e9), np.zeros(pu.shape)
    for i, (p, q) in enumerate(zip(c[:-1], c[1:])):
        d = q - p
        t = np.clip(((pu - p[0]) * d[0] + (pv - p[1]) * d[1]) / max(d @ d, 1e-9), 0, 1)
        r = np.hypot(pu - p[0] - t * d[0], pv - p[1] - t * d[1])
        w = np.where(r < b, (seg[i] + t * (seg[i + 1] - seg[i])) / seg[-1], w)
        b = np.minimum(b, r)
    best[box], at[box] = b, w
    return best, at


def textures(edge):
    y, x = np.mgrid[0:SIZE, 0:SIZE].astype(np.float32)
    colour, height, glow = np.zeros((SIZE, SIZE, 3)), np.zeros((SIZE, SIZE)), np.zeros((SIZE, SIZE))
    alpha, rough = np.ones((SIZE, SIZE)), np.full((SIZE, SIZE), 0.42)
    noise, grain = Noise(31), Noise(32)
    top = paint.Plate(PLATE, (60, 330, 852, 1110))
    low = paint.Plate(PLATE, (910, 330, 1704, 1110))
    u = np.where(x < 1024, x - 4, x - 1028) / PANEL
    v = y / PANEL + TOP_ROW
    for under, plate, spine, x0, sign, lines, dots in (
        (False, top, SPINE, 60, 1, GLOW_TOP, DOTS_TOP), (True, low, SPINE_UNDER, 910, -1, GLOW_UNDER, DOTS_UNDER)):
        side = (x >= 1024) if under else (x < 1024)
        a, b = u[side], v[side]
        h, w = plate.mask.shape
        image = plate.filled(erode=2)
        # Take the painted lines out of the skin, then draw them again as sharp emissive curves.
        py, px = np.mgrid[0:h, 0:w].astype(float)
        gu = np.abs(px + x0 - spine)
        ink = np.zeros((h, w), bool)
        for line, width, _ in lines:
            pts = np.array(line) - [spine, 0]
            pts[:, 0] = np.abs(pts[:, 0])
            ink |= line_distance(gu, py + 330, pts)[0] < width + 3.5
        for q in dots:
            ink |= np.hypot(gu - abs(q[0] - spine), py + 330 - q[1]) < 4.5
        if under:
            for line in [*GILLS, MOUTH]:
                ink |= line_distance(gu, py + 330, np.abs(np.array(line) - [spine, 0]))[0] < 4.5
        hole = gaussian_filter((~ink).astype(float), 5)
        clean = np.stack([gaussian_filter(image[..., i] * ~ink, 5) / np.maximum(hole, 1e-3) for i in range(3)], -1)
        soft = gaussian_filter(ink.astype(float), 1.2)[..., None]
        image = image * (1 - soft) + clean * soft
        # Flatten the painted light: keep colour and pattern, reduce broad shading.
        lum = image.mean(-1)
        broad = gaussian_filter(lum, 26)
        image = image * (np.median(broad[plate.mask]) / np.maximum(broad, 0.02))[..., None] ** (0.35 if under else 0.3)
        c = paint.sample(image, sign * a + spine - x0, b - 330)
        e = edge_at(edge, a, b)
        strip = (b > 806) | ((b > 778) & (a < 22))
        # Skin: mottled pigment, pores, and rays fanning through the thin wing.
        q = np.column_stack([a, b, np.full(len(a), 40.0 if under else 5.0)])
        fan = unit(np.column_stack([a * 0.75 + 10, np.maximum(b - 430, 20) * 0.9, 0 * a]))
        rays = paint.streaks(noise, q, fan, 2.0, 46, 22)
        thin = smooth(75, 230, a) * smooth(500, 640, b + a * 0.12)
        trailing = np.exp(-e / 34) * thin
        blotch = noise(q, 21, 3)
        speck = grain(q, 1.3, 2)
        wash = noise(q, 60, 2, 9)
        calm = np.maximum(smooth(0, 16, e), smooth(455, 480, b)) * smooth(0, 3, e)  # The lip is steep, so any pattern would smear.
        blotch, speck, rays = blotch * calm, speck * calm, rays * calm
        broad_c = paint.sample(np.stack([gaussian_filter(image[..., i], 7) for i in range(3)], -1), sign * a + spine - x0, b - 330)
        c = mix(broad_c, c, calm)
        c = c * (1 + (0.09 if under else 0.16) * blotch + 0.08 * speck)[:, None] * (1 + rays * ((0.0 if under else 0.06) + 0.30 * trailing))[:, None]
        if not under:
            iris = hex_rgb("#3f7f86") - hex_rgb("#5b5a78")
            c = c + iris * (wash * 0.10)[:, None]
            # Cool, deep flanks: the plate's painted sheen there would read as a brown patch under warm light.
            c = mix(c, hex_rgb("#2a5563") * (1 + 0.18 * blotch)[:, None], 0.55 * smooth(455, 500, b) * (1 - smooth(700, 760, b)) * smooth(25, 55, a) * (1 - smooth(92, 125, a)))
            spots = smooth(0.62, 0.95, grain(q, 5.5, 2, 40)) * smooth(20, 60, e)
            c = mix(c, hex_rgb("#9fc7c4"), spots * 0.05)
            c = np.maximum(mix(c.mean(1, keepdims=True), c, 1.45), 0) * mix(0.50, 0.80, np.clip(np.exp(-e / 40) * smooth(80, 180, a), 0, 1))[:, None]
        else:
            c = mix(c * 1.5, hex_rgb("#d8cdb9") * (0.95 + 0.1 * wash)[:, None], 0.45 * smooth(12, 60, e))
            c = mix(c, hex_rgb("#41606d"), 0.8 * smooth(745, 830, b) * (1 - smooth(860, 960, b) * smooth(10, 20, a)) * (1 - smooth(26, 60, a)))
        # Painted creases between the limbs would show as gaps, so the tail root gets plain, blended skin.
        root = smooth(700, 780, b) * (1 - smooth(30, 66, a)) * (1 - smooth(800, 900, b))
        c = mix(c, (hex_rgb("#2f4b5a") if not under else mix(hex_rgb("#8f8f88"), hex_rgb("#41606d"), smooth(750, 812, b))) * (1 + 0.12 * blotch)[:, None], root * 0.7)
        c = np.clip(c, 0.004, 0.86)
        membrane = np.maximum(np.exp(-e / 15) * smooth(60, 170, a), 1 - smooth(398, 420, b))
        membrane = np.maximum(membrane, np.exp(-e / 9) * smooth(730, 775, b) * smooth(20, 40, a))
        c = mix(c, hex_rgb("#8fc3d2"), np.clip(membrane, 0, 1) * 0.35)
        colour[side] = c
        lobe = 1 - smooth(398, 422, b)
        veins = paint.streaks(noise, q, np.tile([0.12, 1.0, 0.0], (len(a), 1)), 1.8, 40, 16, 5) * lobe
        colour[side] *= (1 + 0.22 * veins)[:, None]
        hgt = 0.5 * veins + 0.35 * rays * (0.35 + trailing) + 0.08 * speck + 0.45 * blotch * smooth(5, 30, e) + 0.12 * grain(q, 3.2, 2, 11)
        see = 1 - 0.50 * np.exp(-e / 17) * smooth(110, 230, a) * smooth(560, 640, b + a * 0.05)
        see = np.minimum(see, 1 - 0.30 * np.exp(-e / 10) * smooth(100, 200, a))
        see = np.minimum(see, mix(0.62, 1.0, smooth(392, 424, b)))
        see = np.minimum(see, 1 - 0.38 * smooth(735, 780, b) * smooth(24, 44, a) * (1 - smooth(4, 34, e)) * ~strip)
        see = np.where(strip & (a > 13), mix(1.0, 0.6, smooth(860, 940, b)), see)
        r = 0.56 + 0.10 * blotch + 0.06 * speck + (0.10 if under else 0.0)
        g = np.zeros(len(a))
        for line, width, power in lines:
            pts = np.array(line) - [spine, 0]
            pts[:, 0] = np.abs(pts[:, 0])
            d, t = line_distance(a, b, pts)
            wd = 0.82 * width * (0.25 + 0.75 * np.sin(np.pi * np.clip(t * 0.86 + 0.09, 0, 1))) * (1 + 0.18 * grain(q, 7, 1, 3))
            # A hot core, a soft halo under the skin, and a shallow channel in the surface.
            g = np.maximum(g, power * (1 - smooth(wd * 0.45, wd * 1.05, d)))
            g = np.maximum(g, power * 0.07 * np.exp(-np.maximum(d - wd * 0.6, 0) / 4.2))
            hgt = hgt + 0.9 * np.exp(-(d / (wd * 1.3)) ** 2)
        for q0 in dots:
            d = np.hypot(a - abs(q0[0] - spine), b - q0[1])
            g = np.maximum(g, 0.85 * (1 - smooth(1.1, 2.4, d)) + 0.2 * np.exp(-np.maximum(d - 1.5, 0) / 2.6))
        if under:
            for line in [*GILLS, MOUTH]:
                d, t = line_distance(a, b, np.abs(np.array(line) - [spine, 0]))
                wd = 2.1 * np.sin(np.pi * np.clip(t * 0.9 + 0.05, 0, 1)) if line is not MOUTH else 2.0 * np.sin(np.pi * np.clip(0.06 + t * 0.44, 0, 1))
                cut = 1 - smooth(wd * 0.35, wd + 0.5, d)
                colour[side] = mix(colour[side], np.array([0.018, 0.014, 0.014]), cut * 0.95)
                lip = np.exp(-((d - wd - 1.6) / 1.5) ** 2)
                hgt = hgt - 3.2 * cut + 0.9 * lip
                r = r + 0.2 * cut
        height[side], alpha[side], rough[side], glow[side] = hgt, see, r, g

    # Side-view patches: the dorsal fin and the eye.
    plate = paint.Plate(PLATE, (1750, 640, 2530, 800))
    fin = (x < 1024) & (u > 212) & (u < 316) & (v > 344) & (v < 404)
    fv, fz = u[fin] - 220 + 728, 50 - (v[fin] - 350)
    q = np.column_stack([fv, fz, 0 * fv])
    rays = paint.streaks(noise, q, unit(np.column_stack([np.full(len(fv), 0.55), np.full(len(fv), 0.83), 0 * fv])), 2.0, 40, 16)
    c = paint.sample(plate.filled(erode=2), fv - 350 + 1770 - 1750, 716 - fz - 640)
    colour[fin] = np.clip(c * (1 + 0.18 * rays)[:, None], 0.004, 0.8)
    height[fin], rough[fin], alpha[fin], glow[fin] = 0.5 * rays, 0.4, mix(1.0, 0.72, smooth(20, 46, fz)), 0
    eye = (x < 1024) & (np.hypot(u - 340, v - 365) < 24)
    r = np.hypot(u[eye] - 340, v[eye] - 365) / 22
    ang = np.arctan2(v[eye] - 365, u[eye] - 340)
    fibre = noise(np.column_stack([np.cos(ang) * 9, np.sin(ang) * 9, r * 1.5]), 0.5, 2)
    iris = mix(hex_rgb("#12444c"), hex_rgb("#5f9a92"), smooth(0.28, 0.42, r) * (0.55 + 0.35 * fibre))
    ball = mix(np.array([0.002, 0.003, 0.004]), iris, smooth(0.24, 0.27, r))
    ball = mix(ball, hex_rgb("#12262c"), smooth(0.44, 0.52, r))
    ball = mix(ball, hex_rgb("#35525c"), smooth(0.66, 0.78, r))
    colour[eye], height[eye], alpha[eye], glow[eye] = ball, 0, 1, 0
    rough[eye] = np.where(r < 0.62, 0.05, 0.35)

    height = height / PANEL
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * PANEL ** 2 / 2
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * PANEL ** 2 / 2
    n = unit(np.dstack([-gx * 0.34, gy * 0.34, np.ones_like(gx)]))
    cavity = np.clip(1 + (height - gaussian_filter(height, 7)) * 0.35, 0.55, 1.05)
    orm = np.dstack([np.clip(cavity, 0, 1), np.clip(rough, 0.05, 1), np.zeros_like(rough)])
    light = glow[..., None] * mix(hex_rgb("#1fc9b4"), hex_rgb("#55f7e2"), smooth(0.45, 1.0, glow))
    colour = mix(colour, hex_rgb("#4fd8cc"), np.clip(glow, 0, 1) * 0.6)
    return build.write_maps("glimmer_ray", np.clip(colour * cavity[..., None], 0, 1), n * 0.5 + 0.5, orm, np.clip(alpha, 0, 1), light)


def build_ray(render=True):
    common.fresh()
    skin, objects = None, []
    for level, (detail, extras) in enumerate(((1.22, 1.0), (2.3, 0.62), (4.6, 0.3))):
        (v, f, uv, sheet_id), edge = assemble(detail, extras)
        if skin is None:
            maps = textures(edge)
            skin = build.material("glimmer_ray", maps, alpha="BLEND", emission=1.25, normal=1.0)
        # Weld the seams for smooth shading, but keep the thin edges as they are.
        keys = np.unique(np.column_stack([np.round(v * 1e5), sheet_id]), axis=0, return_inverse=True)[1].ravel()
        fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        n = np.zeros((keys.max() + 1, 3))
        for i in range(3):
            np.add.at(n, keys[f[:, i]], fn)
        obj = build.make_mesh(f"glimmer_ray_LOD{level}", v, f, uv, unit(n)[keys][f], materials=[skin])
        obj.data.materials[0] = skin
        objects.append(obj)
        print(obj.name, common.triangles(obj))
    if render:
        common.turntable(objects[:1], "glimmer_ray", angles={
            "front34": (35, 22), "side": (90, 4), "back34": (215, 28), "top": (180, 88), "under": (0.01, -88)}, samples=40, target=(0, 0.75, 0), distance=10.6)
        common.turntable(objects[:1], "glimmer_ray", angles={"head": (40, 14)}, samples=40, target=(0.15, -0.95, 0), distance=3.6)
    common.export(objects, "glimmer_ray")
