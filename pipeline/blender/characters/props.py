"""Things: the storm egg, Kael's folding glider and the carved prow.

    .venv/bin/python pipeline/blender/characters/props.py [egg] [glider] [prow] [--look]
"""
import sys
from pathlib import Path

import bpy
import numpy as np
from PIL import Image
from scipy import ndimage

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import build_dragon as build
import common
import finish
import kael
import sculpt
from creatures import build as rigging
from creatures.paint import Canvas, Noise, save, smooth, to_srgb
from kael_clips import CLIPS as KAEL
from motion import STAND, Person, about
from photo import Camera, Projection, canvas_blur, matched

PROW_HEIGHT, EGG_HEIGHT = 1.8, 0.42


def photographed(name, sculpted, v, f, size, sights, metal=lambda colour, p: np.zeros(len(p)), double=False, relief=0.0012, share=lambda c: np.ones(len(c))):
    """The sculpt's surface on a light model, with the picture laid over it. sights: [(projection, how to get to its space)]. Returns UVs, normals, material."""
    uv, n, baked = sculpt.surface(name, sculpted, v, f, share, size, 0.012)
    canvas = Canvas(size, v, n, f, uv)
    rows = lambda image: image[canvas.mask]
    p, noise = canvas.p, Noise(9)
    base = np.clip(to_srgb(rows(baked["DIFFUSE"])), 0, 1)
    photo, trust = np.zeros_like(base), np.zeros(len(p))
    for projection, back in sights:
        for loose in (False, True):
            for colour, t, _ in projection.look(back(p), canvas.n, loose=loose):
                t = t * (1 - (colour[:, 2] > colour[:, 0] - 0.02) * smooth(0.02, 0.07, base[:, 0] - base[:, 2]))  # the bluish backdrop on something warm
                t = np.minimum(canvas_blur(canvas, t, 4), smooth(0, 0.3, t)) * (1 - trust)
                photo = (photo * trust[:, None] + colour * t[:, None]) / np.maximum(trust + t, 1e-6)[:, None]
                trust = trust + t
    calm = matched(base, photo, trust, p, np.zeros(len(p)), near=600, tint=0.08)
    calm = calm * (1 + 0.12 * noise(p, 0.02, 3) + 0.08 * noise(p, 0.004, 2))[:, None]
    colour = np.clip(calm * (1 - trust[:, None]) + photo * trust[:, None], 0, 1)
    grey = colour @ (0.3, 0.59, 0.11)
    fine = grey - canvas_blur(canvas, grey, 5)
    bumps = sculpt.relief(rows(baked["NORMAL"]), canvas.normal_map(canvas.n - canvas.slope(relief * np.clip(fine, -0.15, 0.15) * trust))[canvas.mask])
    shiny = metal(colour, p)
    rough = np.clip(rows(baked["ROUGHNESS"])[:, 1], 0.45, 0.92) * (1 - 0.3 * shiny) + 0.08 * noise(p, 0.01, 2) - 0.4 * np.clip(fine, -0.1, 0.1)
    orm = np.c_[np.clip(rows(baked["AO"])[:, 0] * 1.1, 0, 1), np.clip(rough, 0.2, 1), 0.85 * shiny]
    folder = rigging.WORK
    maps = {"colour": save(folder / f"{name}_colour.png", canvas.spread(colour)), "normal": save(folder / f"{name}_normal.png", canvas.spread(bumps)),
            "orm": save(folder / f"{name}_orm.png", canvas.spread(orm))}
    print(f"{name}: the picture covers {(trust > 0.5).mean():.0%} of the texture")
    return uv, n, rigging.material(name, maps, double=double)


def levels(name, v, f, uv, n, material, budgets, smallest=0.0006):
    out = [rigging.make_mesh(f"{name}_LOD0", v, f, uv, n, materials=[material])]
    return out + [sculpt.coarser(out[0], count, f"{name}_LOD{i + 1}", smallest * 3 ** i) for i, count in enumerate(budgets)]


def prow():
    """Its origin is the middle of the sawn end of the beam, which goes into the gable or the ship."""
    common.fresh()
    raw = sculpt.load("prow_base")
    view = Projection("prow", raw, Camera(59.5896, -1.0966, 0.0523, 2.6, 2.3781, 0.0055, 0.0045), "prow_three_quarter.jpg", mirror=True)
    v, _ = build.arrays(raw)
    k = PROW_HEIGHT / np.ptp(v[:, 2])
    end = v[(v[:, 2] < v[:, 2].min() + 0.13) & (v[:, 1] > np.quantile(v[v[:, 2] < v[:, 2].min() + 0.13, 1], 0.9))].mean(0) * [0, 1, 1]
    sculpt.move(raw, (v - end) * k)
    v, f = sculpt.lighter(raw, 16000)
    iron = lambda c, p: 0.7 * smooth(0.05, 0.01, c[:, 0] - c[:, 2]) * smooth(0.45, 0.35, c.max(1))
    look = photographed("prow", raw, v, f, 2048, [(view, lambda p: p / k + end)], iron, relief=0.004)
    bpy.data.objects.remove(raw)
    common.export(levels("prow", v, f, *look, (4500, 900)), "prow")


def egg():
    """The generator lost the scales of the picture, so only its outline is used. The picture goes round it twice. Its two sides are joined along the dark gaps between scales, where a cut does not show."""
    common.fresh()
    raw = sculpt.load("storm_egg_base", EGG_HEIGHT)
    v, _ = build.arrays(raw)
    bpy.data.objects.remove(raw)
    v = v - [*((v.max(0) + v.min(0)) / 2)[:2], 0]
    heights = np.linspace(0, EGG_HEIGHT, 41)
    radius = np.array([np.quantile(np.hypot(*v[abs(v[:, 2] - h) < 0.008, :2].T), 0.9) for h in heights])
    radius[[0, -1]] = 0
    # A smooth egg through those: along the angle from the middle, so that the ends are round
    turn = np.linspace(0, np.pi, 400)
    middle = EGG_HEIGHT / 2
    reach = np.interp(np.arctan2(radius, middle - heights), turn, turn)
    far = np.hypot(radius, middle - heights)
    order = np.argsort(reach)
    far = ndimage.gaussian_filter1d(np.interp(turn, reach[order], far[order]), 22, mode="nearest")
    size = 1024
    picture = np.array(Image.open(common.ROOT / "art_bible/turnarounds/storm_egg_three_quarter.jpg").convert("RGB"), np.float32) / 255
    inside = ndimage.binary_opening(np.abs(picture - picture[:8].mean((0, 1))).max(2) > 0.09, iterations=3)
    part = ndimage.label(inside)[0]
    inside = ndimage.binary_fill_holes(part == np.argmax(np.bincount(part[part > 0])))
    rows = np.flatnonzero(inside.any(1))
    top, bottom = rows[0], rows[-1]
    edge = np.array([np.flatnonzero(inside[r])[[0, -1]] for r in range(top, bottom + 1)], float)
    edge = ndimage.gaussian_filter1d(edge, 6, axis=0, mode="nearest")
    # u goes from the left limb of the picture to the right one, v from the bottom of the egg to its top
    lap = 300
    yy, xx = np.mgrid[:size, :size + lap]
    down = np.pi * (1 - (yy + 0.5) / size)  # angle from the bottom
    profile_r, profile_z = np.interp(down, turn, far) * np.sin(down), middle - np.interp(down, turn, far) * np.cos(down)
    side = ((xx + 0.5) / (size + lap) * 2 - 1) * np.radians(73)
    row = np.clip((1 - profile_z / EGG_HEIGHT) * (bottom - top) * 0.955 + (bottom - top) * 0.022, 0, bottom - top)
    left, right = (np.interp(row, np.arange(len(edge)), edge[:, i]) for i in (0, 1))
    col = (left + right) / 2 + (right - left) / 2 * 0.965 * np.sin(side)
    look = lambda image: ndimage.map_coordinates(image, [row + top, col], order=1, mode="nearest")
    colour = np.stack([look(picture[..., k]) for k in range(3)], 2)
    grey = colour @ np.float32([0.3, 0.59, 0.11])
    broad = ndimage.gaussian_filter(grey, 70, mode="nearest")
    colour = colour * np.clip((np.median(broad) / broad) ** 0.8, 0.5, 1.8)[..., None]
    grey = colour @ np.float32([0.3, 0.59, 0.11])
    ahead, behind = colour[:, :lap], colour[:, size:]  # these two lie on top of each other
    cost = np.abs(ahead - behind).sum(2) + 2.5 * np.maximum(grey[:, :lap], grey[:, size:]) + 0.02
    total, came = cost.copy(), np.zeros(cost.shape, int)
    for i in range(1, size):
        options = np.stack([np.roll(total[i - 1], k) for k in (1, 0, -1)])
        options[0, 0] = options[2, -1] = np.inf
        came[i] = options.argmin(0) - 1
        total[i] += options.min(0)
    cut = np.zeros(size, int)
    cut[-1] = total[-1].argmin()
    for i in range(size - 1, 0, -1):
        cut[i - 1] = cut[i] + came[i, cut[i]]
    share = smooth(-3, 3, np.arange(lap)[None] - cut[:, None])[..., None]
    colour = np.concatenate([behind * (1 - share) + ahead * share, colour[:, lap:size]], 1)
    profile_r, down = profile_r[:, :size], down[:, :size]
    grey = colour @ np.float32([0.3, 0.59, 0.11])
    blue = smooth(0.06, 0.20, colour[..., 2] - colour[..., 0])
    gap = np.maximum(smooth(0.05, -0.05, grey - ndimage.gaussian_filter(grey, 9, mode=("nearest", "wrap"))) * smooth(0.22, 0.10, grey), blue)
    height = 0.0035 * ndimage.gaussian_filter(1 - gap, 4, mode=("nearest", "wrap")) + 0.0010 * ndimage.gaussian_filter(grey, 1.2, mode=("nearest", "wrap"))
    # Texture steps in metres, to turn height into slopes
    across = np.maximum(profile_r, 0.004) * np.pi / size
    along = np.interp(down, turn, far) * np.pi / size
    dy, dx = np.gradient(np.pad(height, ((0, 0), (1, 1)), mode="wrap"))
    dy, dx = dy[:, 1:-1], dx[:, 1:-1]
    normal = np.dstack([-dx / across, dy / along, np.ones_like(dx)])
    normal[..., :2] *= smooth(0.0, 0.03, profile_r)[..., None]
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    glow = np.clip(blue + 0.35 * ndimage.gaussian_filter(blue, 5, mode=("nearest", "wrap")), 0, 1)[..., None] * np.float32([0.10, 0.62, 1.0])
    colour = colour * (1 - 0.75 * blue[..., None])
    orm = np.dstack([np.clip(1 - 0.6 * ndimage.gaussian_filter(gap, 2, mode=("nearest", "wrap")), 0, 1), np.clip(0.62 - 0.5 * (grey - np.median(grey)) + 0.25 * gap, 0.32, 1), np.zeros_like(grey)])
    folder = rigging.WORK
    maps = {"colour": save(folder / "egg_colour.png", np.clip(colour, 0, 1)), "normal": save(folder / "egg_normal.png", normal * 0.5 + 0.5),
            "orm": save(folder / "egg_orm.png", orm), "glow": save(folder / "egg_glow.png", glow)}
    material = rigging.material("storm_egg", maps, emission=3.0)
    made = []
    for level, (rings, columns) in enumerate(((56, 96), (22, 36), (10, 14))):
        t, a = np.linspace(0, np.pi, rings + 1), np.linspace(-np.pi, np.pi, columns + 1)
        tt, aa = np.meshgrid(t, a, indexing="ij")
        u = (aa + np.pi) / np.pi  # 0 to 2: the texture repeats once
        w = tt / np.pi
        lift = ndimage.map_coordinates(height, [np.clip((1 - w) * size - 0.5, 0, size - 1), u % 1 * size - 0.5], order=1, mode="grid-wrap") - height.mean()
        r = np.interp(tt, turn, far) + lift * smooth(0.0, 0.2, np.sin(tt))
        points = np.stack([np.sin(aa) * np.sin(tt) * r, -np.cos(aa) * np.sin(tt) * r, middle - np.cos(tt) * r], 2).reshape(-1, 3)
        index = np.arange(points.shape[0]).reshape(rings + 1, columns + 1)
        a_, b_, c_, d_ = index[:-1, :-1].ravel(), index[:-1, 1:].ravel(), index[1:, 1:].ravel(), index[1:, :-1].ravel()
        f = np.concatenate([np.c_[a_, b_, c_], np.c_[a_, c_, d_]])
        flat = np.linalg.norm(np.cross(points[f[:, 1]] - points[f[:, 0]], points[f[:, 2]] - points[f[:, 0]]), axis=1) > 1e-9
        f = f[flat]
        uv = np.c_[u.ravel(), w.ravel()][f]
        # Normals of the smooth egg: the relief is in the normal map
        smooth_r = np.interp(tt, turn, far)
        slope = np.gradient(smooth_r, t, axis=0)
        out = np.sin(tt) * smooth_r - np.cos(tt) * slope  # outwards and up parts of the profile's normal
        up = -(np.cos(tt) * smooth_r + np.sin(tt) * slope)
        n = np.stack([np.sin(aa) * out, -np.cos(aa) * out, up], 2).reshape(-1, 3)
        made.append(rigging.make_mesh(f"storm_egg_LOD{level}", points, f, uv, n / np.linalg.norm(n, axis=1, keepdims=True), materials=[material]))
        print(f"storm_egg_LOD{level}", len(f))
    common.export(made, "storm_egg")
    shell(turn, far, middle, height, gap, colour, normal, orm, material)


def shell(turn, far, middle, height, gap, colour, normal, orm, material):
    """The hatched egg, broken along the seams between its own plates: the cup that stays in the nest, and pieces of the upper half.

    Every part has its origin in its own middle and stands where it was in the whole egg."""
    from skimage.segmentation import watershed
    size = height.shape[0]
    # The plates: basins of the seams. The picture goes round twice, so work on two of them side by side, with a margin
    deep = ndimage.gaussian_filter(np.tile(gap, (1, 4)), 3)
    seeds = ndimage.label(ndimage.gaussian_filter(np.tile(gap, (1, 4)), 11) < 0.10)[0]
    plate = watershed(deep, seeds)[:, size:3 * size]
    around, tall = 128, 60
    a, t = np.linspace(-np.pi, np.pi, around + 1)[:-1], np.linspace(0.02, np.pi - 0.02, tall + 1)
    row = lambda tt: np.clip((1 - tt / np.pi) * size - 0.5, 0, size - 1)
    col = lambda aa: (aa + np.pi) / np.pi * size - 0.5
    mid_a, mid_t = a + np.pi / around, (t[:-1] + t[1:]) / 2
    cell = plate[row(mid_t).round().astype(int)[:, None], (col(mid_a).round().astype(int) % (2 * size))[None]]  # [ring, column]
    beside = lambda k: np.concatenate([cell[1:][cell[:-1] == k], cell[:-1][cell[1:] == k], np.roll(cell, 1, 1)[cell == k], np.roll(cell, -1, 1)[cell == k]])
    ring = np.repeat(mid_t[:, None], around, 1)
    ground = lambda k: np.sin(ring[cell == k]).sum()
    for k in sorted(np.unique(cell), key=ground):  # crumbs join the plate they touch most
        if ground(k) < 45:
            near = beside(k)
            near = near[near != k]
            cell[cell == k] = np.bincount(near).argmax()
    names = np.unique(cell)
    way = np.stack([np.sin(mid_a)[None] * np.sin(ring), -np.cos(mid_a)[None] * np.sin(ring), -np.cos(ring)], -1)
    centre = {k: (way[cell == k] * np.sin(ring[cell == k])[:, None]).mean(0) for k in names}
    centre = {k: c / np.linalg.norm(c) for k, c in centre.items()}
    rng = np.random.default_rng(4)
    # The cup keeps every plate whose middle lies low, and a few that stand up from the rim
    cup = {k for k in names if centre[k][2] < -0.05 or (centre[k][2] < 0.25 and rng.random() < 0.4)}
    loose = [k for k in names if k not in cup]
    seeds = [max(loose, key=lambda k: centre[k][2])]
    while len(seeds) < min(6, len(loose)):
        seeds.append(min((k for k in loose if k not in seeds), key=lambda k: max(centre[k] @ centre[x] for x in seeds)))
    pieces = [{k for k in loose if max(seeds, key=lambda x: centre[k] @ centre[x]) == s} for s in seeds]
    folder = rigging.WORK
    # Outside above, inside below, in one texture: every part is then a single thing to draw
    both = lambda outside, inside: np.concatenate([outside, inside], 0).astype(np.float32)
    dark = np.clip(colour * 0.50 * (1 - 0.4 * gap[..., None]) * np.array([1.05, 1.0, 0.95]), 0, 1)
    light = np.array(Image.open(folder / "egg_glow.png").convert("RGB"), np.float32) / 255
    paths = {"colour": save(folder / "egg_shell_colour.png", both(colour, dark)), "normal": save(folder / "egg_shell_normal.png", both(normal, normal) * 0.5 + 0.5),
             "orm": save(folder / "egg_shell_orm.png", both(orm, np.dstack([orm[..., 0], np.full_like(gap, 0.92), np.zeros_like(gap)]))),
             "glow": save(folder / "egg_shell_glow.png", both(light, np.zeros_like(light)))}
    material = rigging.material("storm_egg_shell", paths, emission=3.0)
    thick = 0.015
    made = []
    for name, keep in (("storm_egg_cup", cup), *((f"storm_egg_piece_{i + 1}", p) for i, p in enumerate(pieces))):
        on = np.isin(cell, list(keep))
        if name.endswith("cup"):
            on[:3] = True
        parts, _ = ndimage.label(np.tile(on, (1, 2)))  # only what hangs together; crumbs would float
        whole = parts == np.bincount(parts[parts > 0]).argmax()
        on = whole[:, :around] | whole[:, around:]
        rings, columns = np.nonzero(on)
        corner = lambda i, j: i * around + j % around
        quads = np.stack([corner(rings, columns), corner(rings, columns + 1), corner(rings + 1, columns + 1), corner(rings + 1, columns)], 1)
        used, index = np.unique(quads, return_inverse=True)
        index = index.reshape(-1, 4)
        at = np.stack([used % around, used // around], 1).astype(float)
        # Round off the stairs that the grid leaves along the break
        edge = np.stack([index, np.roll(index, -1, 1)], 2).reshape(-1, 2)
        key = np.sort(edge, 1) @ [len(used), 1]
        _, first, count = np.unique(key, return_index=True, return_counts=True)
        rim = edge[first[count == 1]]
        for _ in range(3):
            pull, many = np.zeros_like(at), np.zeros(len(at))
            for x, y in (rim.T, rim.T[::-1]):
                gone = at[y] - at[x]
                gone[:, 0] = (gone[:, 0] + around / 2) % around - around / 2
                np.add.at(pull, x, gone)
                np.add.at(many, x, 1)
            at += 0.5 * pull / np.maximum(many, 1)[:, None]
        aa, tt = at[:, 0] / around * 2 * np.pi - np.pi, 0.02 + at[:, 1] / tall * (np.pi - 0.04)
        lift = ndimage.map_coordinates(height, [row(tt), col(aa) % size], order=1, mode="grid-wrap") - height.mean()
        r = np.interp(tt, turn, far) + lift * smooth(0.0, 0.2, np.sin(tt))
        place = lambda r: np.stack([np.sin(aa) * np.sin(tt) * r, -np.cos(aa) * np.sin(tt) * r, middle - np.cos(tt) * r], 1)
        uneven = Noise(3)(place(r), 0.02, 2)
        out, back = place(r), place(r - thick * (1 + 0.35 * uneven))
        if name.endswith("cup"):  # closed at the very bottom
            pole = tt < 0.03
            out[pole, :2] *= 0.02
            back[pole, :2] *= 0.02
        n = len(out)
        faces = np.concatenate([index[:, [0, 1, 2]], index[:, [0, 2, 3]]])
        u = np.stack([(aa + np.pi) / np.pi, tt / np.pi], 1)
        face_uv = u[faces]
        wide = np.ptp(face_uv[..., 0], axis=1) > 1
        face_uv[wide, :, 0] += np.where(face_uv[wide, :, 0] < 1, 2, 0)
        x, y = rim.T
        walls = np.concatenate([np.stack([y, x, x + n], 1), np.stack([y, x + n, y + n], 1)])
        points = np.concatenate([out, back, out, back])  # the last two are the broken edge, which has sharp corners
        walls = walls + 2 * n
        ru = np.stack([(aa * 3) % 2, tt * 2], 1)
        wall_uv = np.concatenate([np.stack([ru[y], ru[x], ru[x] + [0.03, 0.03]], 1), np.stack([ru[y], ru[x] + [0.03, 0.03], ru[y] + [0.03, 0.03]], 1)])
        faces = np.concatenate([faces, faces[:, ::-1] + n, walls])
        uv = np.concatenate([face_uv, face_uv[:, ::-1] * [1, 1], wall_uv])
        uv = np.asarray(uv, float)
        uv[:len(index) * 2, :, 1] = 0.5 + uv[:len(index) * 2, :, 1] / 2
        uv[len(index) * 2:, :, 1] = (uv[len(index) * 2:, :, 1] % 1.0001) / 2
        origin = (out.min(0) + out.max(0)) / 2 if not name.endswith("cup") else np.zeros(3)
        obj = rigging.make_mesh(name, points - origin, faces, uv, sculpt.normals(points, faces), materials=[material])
        rigging.reduce(obj, 4800 if name.endswith("cup") else max(500, len(faces) // 3))
        obj.location = origin
        made.append(obj)
        print(name, common.triangles(obj), np.ptp(out, axis=0).round(2))
    common.export(made, "storm_egg_shell")


# The glider in the sculpt's own measures
SIZE = 2.9                                  # metres to one of them: puts the harness round Kael's trunk
HARNESS, TRUNK = (0, -0.085, -0.16), (0, 0.005, 1.13)  # the middle of the harness, and where that goes on Kael
HUB, ELBOW = (0.088, -0.005), (0.185, 0.155)  # across and up
TIPS = ((0.500, 0.270), (0.455, 0.157), (0.405, 0.050), (0.320, -0.020), (0.200, -0.070))
BACK = (0, 0.165, 1.29)                     # Kael's socket_back


def on_kael(p):
    return (np.asarray(p) - HARNESS) * SIZE + TRUNK


def grips():
    """Where Kael's palms are in the glide clip, told as if her chest had not moved: {side: point}."""
    person = Person(kael.skeleton())
    seconds, _, pose, _ = KAEL["glide"]
    found = {s: [] for s in "LR"}
    for t in np.linspace(0, seconds, 9)[:-1]:
        turns, _ = person.solve({**STAND, **pose(t)})
        for s in "LR":
            chain = ["spine_03", f"clavicle_{s}", f"upper_arm_{s}", f"forearm_{s}", f"hand_{s}"]
            at = person.head["spine_03"]
            for up, bone in zip(chain, chain[1:]):
                at = at + turns[up] @ (person.head[bone] - person.head[up])
            palm = person.head[f"hand_{s}"] * 0.42 + person.tail[f"hand_{s}"] * 0.58 + person.palm[s] * 0.028
            at = at + turns[f"hand_{s}"] @ (palm - person.head[f"hand_{s}"])
            found[s].append(turns["spine_03"].T @ (at - person.head["spine_03"]) + person.head["spine_03"])
    return {s: np.mean(x, 0) for s, x in found.items()}


def near_line(p, a, b):
    a, b = np.array(a), np.array(b)
    t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * (b - a), axis=1)


def glider():
    """Hangs on Kael's socket_back. Clips: open (0.5 s, play it backwards to fold), soar (loop) and folded (loop)."""
    common.fresh()
    raw = sculpt.load("kael_glider_base")
    view = Projection("glider", raw, Camera(24.6358, 3.308, -0.16, 2.6, 2.6252, 0.0289, 0.0121), "kael_glider_three_quarter.jpg", mirror=True)
    own, _ = build.arrays(raw)
    v, f = sculpt.lighter(raw, 15000, lambda v: 0.5 * (abs(v[:, 0]) < 0.13))
    brass = lambda c, p: 0.6 * smooth(0.10, 0.04, abs(c[:, 0] - c[:, 1] - 0.05)) * smooth(0.45, 0.30, c.max(1)) * (abs(p[:, 0]) < 0.10)
    look = photographed("kael_glider", raw, v, f, 2048, [(view, lambda p: p)], brass, double=True, relief=0.0006)
    bpy.data.objects.remove(raw)

    side = np.sign(v[:, 0])
    flat = np.c_[abs(v[:, 0]), v[:, 2]]
    wing = smooth(0.075, 0.105, flat[:, 0]) * (v[:, 1] > -0.17) * smooth(-0.155, -0.12, v[:, 1])
    wing = np.where(flat[:, 0] > 0.13, 1.0, wing)
    # The sheet of the wing leans: how far back it lies at each height
    sheet = np.polyfit(v[(flat[:, 0] > 0.15), 2], v[(flat[:, 0] > 0.15), 1], 1)
    lines = [(HUB, ELBOW)] + [(ELBOW, tip) for tip in TIPS]
    reach = np.stack([near_line(flat, a, b) for a, b in lines], 1)
    pull = 1 / (reach + 0.006) ** 3
    pull /= pull.sum(1, keepdims=True)

    out = on_kael(v)
    # The machinery is lighter than the sculpt has it, so that she can also walk with it
    behind, above = np.clip(v[:, 1] - 0.06, 0, None) * (1 - wing), np.clip(v[:, 2] - 0.02, 0, None) * smooth(-0.03, -0.07, v[:, 1]) * (1 - wing)
    out[:, 1] -= 0.55 * SIZE * behind
    out[:, 2] -= 0.15 * SIZE * above
    out[:, 1] += 0.18 * SIZE * np.clip(-0.06 - v[:, 1], 0, None) * smooth(-0.02, 0.05, v[:, 2])
    harness = smooth(0.085, 0.07, flat[:, 0]) * smooth(-0.01, -0.04, v[:, 1]) * smooth(-0.165, -0.15, v[:, 1]) * smooth(-0.03, -0.06, v[:, 2])
    out[:, 0] *= 1 + 0.22 * harness
    # The bar goes where her hands are, and its ropes follow
    held = grips()
    grip = (held["L"] + held["R"] * [-1, 1, 1]) / 2
    bar = on_kael((0, -0.268, -0.118))
    print(f"hands at {grip.round(3)}, bar at {bar.round(3)}")
    follow = smooth(-0.14, -0.25, v[:, 1]) * smooth(0.06, -0.10, v[:, 2]) * (flat[:, 0] < 0.13)
    out += ((grip - bar) * [0, 1, 1]) * follow[:, None]
    out -= BACK

    names, bones = ["frame"], {"frame": ((0, 0, -0.1), (0, 0, 0.1), None)}
    weights = np.zeros((len(v), 13))
    weights[:, 0] = 1 - wing
    place = lambda q, s: on_kael((q[0] * s, np.polyval(sheet, q[1]), q[1])) - BACK
    for s, name in ((1, "L"), (-1, "R")):
        for i, (a, b) in enumerate(lines):
            bone = f"arm_{name}" if i == 0 else f"finger_{i}_{name}"
            bones[bone] = (place(a, s), place(b, s), "frame" if i == 0 else f"arm_{name}")
            weights[:, len(names)] = wing * (side == s) * pull[:, i]
            names.append(bone)
    rig = rigging.armature("kael_glider_rig", bones)
    uv, n, material = look
    # Moving parts bend the surface a little, so its normals are taken afresh
    made = levels("kael_glider", out, f, uv, sculpt.normals(out, f), material, (5000, 1100), 0.004)
    from scipy.spatial import cKDTree
    near = cKDTree(out)
    for o in made:
        p, _, _ = rigging.read_mesh(o)
        rigging.bind(o, rig, names, rigging.trim(weights[near.query(p)[1]]))
        print(o.name, common.triangles(o))
    # Folding: the arms swing up against the frame, the fingers close like a fan and hang down behind
    lean = np.array([0, sheet[0], 1.0]) / np.hypot(sheet[0], 1)  # up along the sheet
    axis = np.cross([1.0, 0, 0], lean)  # turning about this goes from across to up
    angle = lambda a, b: np.degrees(np.arctan2(b[1] - a[1], b[0] - a[0]))
    fold = [84.0, -79.0, -82.0, -85.0, -88.0, -91.0]

    def pose(open_, flex=0.0):
        turns = {"frame": np.eye(3)}
        for s, name in ((1, "L"), (-1, "R")):
            for i, (a, b) in enumerate(lines):
                bone = f"arm_{name}" if i == 0 else f"finger_{i}_{name}"
                # The fingers spread a little after the arm has begun to swing
                part = np.clip(open_ * 1.35 - (0.0 if i == 0 else 0.35), 0, 1.0)
                part = part * part * (3 - 2 * part) if open_ <= 1 else part
                turns[bone] = about(axis, s * (fold[i] - angle(a, b)) * (1 - part))
                bend = flex * (0.5 if i == 0 else 1.0)
                turns[bone] = about(lean, -s * bend) @ turns[bone]
        return turns, np.zeros(3)
    wave = lambda t: 2.2 * np.sin(2 * np.pi * t / 2.4) + 0.7 * np.sin(4 * np.pi * t / 2.4 + 1)
    clips = {"open": (0.5, False, lambda t: pose(t / 0.5, 5 * np.sin(np.pi * np.clip(t / 0.5, 0, 1)) ** 2), {}), "soar": (2.4, True, lambda t: pose(1, wave(t) - wave(0)), {}), "folded": (1.0, True, lambda t: pose(0), {})}
    for clip, (seconds, _, solve, _) in clips.items():
        finish.key_clip(rig, clip, seconds, solve, "frame")
    finish.tell(rig, clips)
    common.export([rig, *made], "kael_glider", animations=True)


def swept(line, radius, around, closed=True, shape=lambda turn, along: 1.0):
    """A tube along points. radius: one for each point. Returns vertices and triangles."""
    line, radius = np.asarray(line, float), np.broadcast_to(radius, len(line))
    way = np.gradient(line, axis=0)
    way /= np.linalg.norm(way, axis=1, keepdims=True)
    across = np.cross(way, [0, 1.0, 0]) + 1e-9
    across /= np.linalg.norm(across, axis=1, keepdims=True)
    up = np.cross(across, way)
    turn = np.linspace(0, 2 * np.pi, around + 1)[:-1]
    along = np.linspace(0, 1, len(line))
    r = radius[:, None] * np.array([np.broadcast_to(shape(turn, a), around) for a in along])
    v = line[:, None] + r[..., None] * (np.cos(turn)[None, :, None] * across[:, None] + np.sin(turn)[None, :, None] * up[:, None])
    a = np.arange((len(line) - 1) * around).reshape(-1, around)
    b = np.roll(a, -1, 1)
    f = np.concatenate([np.stack([a, b, b + around], -1).reshape(-1, 3), np.stack([a, b + around, a + around], -1).reshape(-1, 3)])
    v = v.reshape(-1, 3)
    if closed:
        n = len(v)
        ends = np.arange(around), np.arange(around) + (len(line) - 1) * around
        v = np.r_[v, line[[0, -1]]]
        f = np.r_[f, np.stack([np.roll(ends[0], -1), ends[0], np.full(around, n)], 1), np.stack([ends[1], np.roll(ends[1], -1), np.full(around, n + 1)], 1)]
    return v, f


def pack():
    """The glider as Kael carries it: both wings furled like umbrellas, strapped side by side to a leather back plate, with the bar stowed below.

    Origin: Kael's socket_back. Behind is +y."""
    common.fresh()
    CANVAS, BRASS, LEATHER, WOOD, ROPE = "#a88f69", "#7d6338", "#5a3423", "#5d3d26", "#8d7850"
    # To Kael's back, and small enough that the hinges stay below the neck: beside the head they looked like the ears of a bear
    CLOSER, SMALLER = np.array([0, -0.030, -0.085]), 0.84
    parts = []

    def add(kind, v, f):
        corner = v[f] - v.mean(0)
        inside_out = np.einsum("ij,ij->i", corner[:, 0], np.cross(corner[:, 1], corner[:, 2])).sum() < 0
        parts.append((kind, v, f[:, ::-1] if inside_out else f))

    noise = Noise(12)
    tall = np.linspace(0, 1, 90)
    for s in (1, -1):
        foot, head = np.array([0.052 * s, 0.085, -0.43]), np.array([0.090 * s, 0.095, 0.27])
        axis = foot + (head - foot) * tall[:, None] + np.stack([np.zeros(90), 0.012 * np.sin(np.pi * tall), np.zeros(90)], 1)
        full = 0.056 * np.interp(tall, [0, 0.06, 0.25, 0.62, 0.90, 1], [0.32, 0.50, 0.82, 1.0, 0.80, 0.42])
        # Pulled in under the straps
        for at in STRAPS:
            full *= 1 - 0.30 * np.exp(-((axis[:, 2] - at) / 0.028) ** 2)
        # Cloth wound round itself: eight folds, laid over to one side, no two alike
        fold = lambda turn, a, s=s: 1 + 0.34 * ((s * turn * 8 / (2 * np.pi) + 2.1 * a + 0.35 * np.sin(5 * a + s)) % 1 - 0.5) + 0.07 * np.sin(3 * turn + 7 * a + s) + 0.03 * np.sin(13 * turn - 21 * a)
        add(CANVAS, *swept(axis, full, 72, shape=fold))
        # The ribs lie on top and end in the points of the wing
        for k in range(4):
            turn = np.pi * (0.10 + 0.27 * k)
            rib = axis + (full * 1.05 + 0.002)[:, None] * np.stack([np.cos(turn + 0.5 * s * tall), np.sin(turn + 0.5 * s * tall), np.zeros(90)], 1)
            low = rib[0] + np.array([0.0, 0.004, -0.035 - 0.022 * (k % 2)])
            add(BRASS, *swept(np.r_[[low], rib[:84:4]], np.r_[0.0012, np.full(21, 0.0044)], 8))
        # Hinge: two discs and a pin, facing backwards, on the end of the spar
        add(BRASS, *swept(np.linspace(axis[-6], head + [0.004 * s, 0, 0.055], 5), 0.013, 12))
        for wide, near, far in ((0.040, -0.016, 0.016), (0.027, 0.016, 0.024), (0.010, 0.024, 0.033)):
            c = head + [0.003 * s, 0.0, 0.035]
            disc = c + np.array([0, 1.0, 0]) * np.array([near, near + 0.002, far - 0.002, far])[:, None]
            add(BRASS, *ring_along_y(disc, np.array([wide - 0.002, wide, wide, wide - 0.002]), 28))
    # Back plate, padded, rounded at the corners
    q = np.linspace(-1, 1, 25)
    a, b = np.meshgrid(q, np.linspace(-1, 1, 41), indexing="ij")
    edge = np.clip(1 - np.maximum(abs(a), abs(b)) ** 6, 0, 1) ** 0.5
    sheets, faces = [], []
    g = np.arange(25 * 41).reshape(25, 41)
    f = np.concatenate([np.stack([g[:-1, :-1], g[1:, :-1], g[1:, 1:]], -1).reshape(-1, 3), np.stack([g[:-1, :-1], g[1:, 1:], g[:-1, 1:]], -1).reshape(-1, 3)])
    for k, side in enumerate((1, -1)):
        sheets.append(np.stack([0.088 * a, 0.045 + side * 0.013 * edge, 0.24 * b - 0.09], -1).reshape(-1, 3))
        faces.append((f[:, ::-1] if side > 0 else f) + k * 25 * 41)
    add(LEATHER, np.concatenate(sheets), np.concatenate(faces))
    # Straps round both bundles, each with a buckle
    for i, z in enumerate(STRAPS):
        t = (z + 0.43) / 0.70
        x = 0.052 + 0.038 * t + 0.056 * np.interp(t, [0, 0.06, 0.25, 0.62, 0.90, 1], [0.32, 0.50, 0.82, 1.0, 0.80, 0.42]) + 0.002
        deep = 0.056 * np.interp(t, [0, 0.06, 0.25, 0.62, 0.90, 1], [0.32, 0.50, 0.82, 1.0, 0.80, 0.42]) + 0.006
        turn = np.linspace(0, 2 * np.pi, 73)[:-1]
        box = lambda c, p: np.sign(c) * abs(c) ** p
        loop = np.stack([x * box(np.cos(turn), 0.62), 0.090 + deep * box(np.sin(turn), 0.62), np.full(72, z)], 1)
        out = np.stack([np.cos(turn) / x, np.sin(turn) / deep, np.zeros(72)], 1)
        out /= np.linalg.norm(out, axis=1, keepdims=True)
        rim = np.array([(0, -0.017), (0.0035, -0.0185), (0.0055, -0.016), (0.0055, 0.016), (0.0035, 0.0185), (0, 0.017)])
        v = (loop[:, None] + rim[None, :, :1] * out[:, None] + rim[None, :, 1:] * [0, 0, 1.0]).reshape(-1, 3)
        g = np.arange(72 * 6).reshape(72, 6)
        h = np.roll(g, -1, 0)
        nx = np.roll(g, -1, 1), np.roll(h, -1, 1)
        add(LEATHER, v, np.concatenate([np.stack([g, h, nx[1]], -1).reshape(-1, 3), np.stack([g, nx[1], nx[0]], -1).reshape(-1, 3)]))
        cx, cy = 0.022 * (-1) ** i, 0.090 + deep + 0.0085
        corner = np.array([(cx + dx, cy, z + dz) for dx, dz in ((-0.019, -0.023), (0.019, -0.023), (0.019, 0.023), (-0.019, 0.023), (-0.019, -0.023))])
        for p, r in zip(corner, corner[1:]):
            add(BRASS, *swept(np.linspace(p, r, 3), 0.0032, 8))
        add(BRASS, *swept(np.linspace([cx - 0.019, cy + 0.002, z], [cx + 0.017, cy + 0.003, z], 3), 0.0022, 6))
    # The bar, wound with rope where the hands go
    bar = np.stack([np.linspace(-0.20, 0.20, 9), np.full(9, 0.125), np.full(9, -0.345)], 1)
    add(WOOD, *swept(bar, 0.0125, 16))
    for s in (1, -1):
        coil = np.linspace(0, 1, 241)
        add(ROPE, *swept(np.stack([s * (0.085 + 0.085 * coil), 0.125 + 0.0155 * np.cos(coil * 2 * np.pi * 12), -0.345 + 0.0155 * np.sin(coil * 2 * np.pi * 12)], 1), 0.0038, 6))
        add(BRASS, *ring_along_x(np.array([[s * 0.19, 0.125, -0.345], [s * 0.202, 0.125, -0.345]]), 0.0155, 16))

    parts = [(kind, v * SMALLER + CLOSER, f) for kind, v, f in parts]
    start = np.cumsum([0, *(len(v) for _, v, _ in parts)])
    v, f = np.concatenate([p[1] for p in parts]), np.concatenate([p[2] + a for p, a in zip(parts, start)])
    kinds = [CANVAS, BRASS, LEATHER, WOOD, ROPE]
    n = sculpt.normals(v, f)
    print(f"glider_pack: {len(f)} triangles before the cut")
    dense = rigging.make_mesh("pack_dense", v, f, np.zeros((len(f), 3, 2)), n, materials=[bpy.data.materials.new("plain")])
    low = [sculpt.lighter(rigging.make_mesh("one", p[1], p[2], np.zeros((len(p[2]), 3, 2)), sculpt.normals(p[1], p[2]), materials=[bpy.data.materials.new("plain")]), max(int(len(p[2]) * PACK_BUDGET / len(f)), 12)) for p in parts]
    start = np.cumsum([0, *(len(a) for a, _ in low)])
    lv, lf = np.concatenate([a for a, _ in low]), np.concatenate([b + a for (_, b), a in zip(low, start)])
    size = 1024
    uv, ln, baked = sculpt.surface("glider_pack", dense, lv, lf, lambda c: np.ones(len(c)), size, 0.008)
    canvas = Canvas(size, lv, ln, lf, uv)
    rows = lambda image: image[canvas.mask]
    p = canvas.p
    what = np.concatenate([np.full(len(b), kinds.index(part[0])) for (_, b), part in zip(low, parts)])[canvas.t]
    shade = np.clip(rows(baked["AO"])[:, 0] * 1.35, 0, 1)
    # Ribs, buckles and rope are thinner than the bake can tell from what they lie on
    thin = (what == 1) | (what == 4)
    shade[thin] = 0.7 + 0.3 * shade[thin]
    baked_normal = np.where(thin[:, None], [0.5, 0.5, 1.0], rows(baked["NORMAL"]))
    # Canvas out of the picture: weathered cloth between two ribs
    cloth = np.asarray(Image.open(common.ROOT / "art_bible/turnarounds/kael_glider_three_quarter.jpg").convert("RGB"), np.float32) / 255
    k = cloth.shape[0] / 1000
    cloth = cloth[int(395 * k):int(500 * k), int(690 * k):int(790 * k)]
    side = np.sign(p[:, 0])
    fold = lambda x, m: (m - 1) - abs(x % (2 * (m - 1)) - (m - 1))
    at = [fold((p[:, 2] + 0.5) * 420, cloth.shape[0]), fold((np.arctan2(p[:, 1] - 0.045, p[:, 0] - 0.07 * side) * 0.055 + side + 2) * 420, cloth.shape[1])]
    woven = np.stack([ndimage.map_coordinates(cloth[..., c], at, order=1) for c in range(3)], 1)
    woven = woven * 0.45 + 0.55 * np.quantile(cloth.reshape(-1, 3), 0.62, axis=0)
    weave = 0.5 + 0.25 * (np.sin(p[:, 2] * 4200) + np.sin(np.arctan2(p[:, 1] - 0.045, p[:, 0] - 0.07 * side) * 0.055 * 4200))
    grain, patch = noise(p, 0.004, 3), noise(p, 0.05, 3)
    colour = np.empty_like(p)
    for i, tint in enumerate(kinds):
        on = what == i
        flat = np.array([int(tint[j:j + 2], 16) for j in (1, 3, 5)]) / 255
        colour[on] = flat * (1 + 0.10 * grain[on] + 0.12 * patch[on])[:, None]
    on = what == 0
    colour[on] = woven[on] * (1.12 + 0.12 * weave[on] + 0.10 * patch[on])[:, None]
    # Metal is bright where hands and straps rub it, leather pale at its rims
    worn = smooth(0.80, 0.98, shade) * smooth(-0.1, 0.5, patch + 0.6 * grain)
    colour[what == 1] *= (0.80 + 0.75 * worn[what == 1])[:, None]
    colour[what == 2] *= (0.95 + 0.55 * worn[what == 2])[:, None]
    colour = np.clip(colour * (0.72 + 0.28 * shade)[:, None], 0, 1)
    rough = np.choose(what, [0.92, 0.42, 0.62, 0.7, 0.95]) + 0.08 * grain
    height = np.choose(what, [0.00025 * weave, 0.00012 * grain, 0.0004 * grain, 0.0003 * grain, 0.0002 * grain])
    bumps = sculpt.relief(baked_normal, canvas.normal_map(canvas.n - canvas.slope(height))[canvas.mask])
    folder = rigging.WORK
    orm = np.c_[shade, np.clip(rough, 0.25, 1), 0.85 * (what == 1)]
    maps = {"colour": save(folder / "glider_pack_colour.png", canvas.spread(colour)), "normal": save(folder / "glider_pack_normal.png", canvas.spread(bumps)), "orm": save(folder / "glider_pack_orm.png", canvas.spread(orm))}
    common.export(levels("glider_pack", lv, lf, uv, ln, rigging.material("glider_pack", maps, double=True), (2600, 500), 0.002), "glider_pack")


STRAPS, PACK_BUDGET = (-0.30, -0.07, 0.15), 11000


def ring_along_y(points, radius, around):
    v, f = swept(np.asarray(points)[:, [0, 2, 1]] * [1, -1, 1], radius, around)
    return v[:, [0, 2, 1]] * [1, 1, -1], f


def ring_along_x(points, radius, around):
    return swept(points, radius, around)


if __name__ == "__main__":
    for make in (egg, prow, glider, pack):
        if make.__name__ in sys.argv or not {"egg", "prow", "glider", "pack"} & set(sys.argv):
            make()
