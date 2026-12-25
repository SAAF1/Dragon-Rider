"""Vael's saddle, tail fin and winch with lantern, cut to fit Vael's body, the saddle again for Cinder-Blood,
and what Kael rides on before there is a saddle: a folded blanket, two old straps and some rope.

    .venv/bin/python pipeline/blender/characters/gear.py [saddle fin winch cinder harness]

Each model is made where it sits on the dragon at rest, measured from the socket it hangs on, so the game only has to attach it.
"""
import subprocess
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy import ndimage

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import build_dragon as build
import common
import sculpt
from creatures import build as rigging
from creatures.paint import Canvas, Noise, save, smooth, streaks, to_srgb

SEAT_Y = -0.36          # just ahead of the wing roots: further forward the neck rises, further back the wings beat
SCALE = 0.85            # saddle sculpt to metres
SEAT = (0, SEAT_Y, 1.755)
STIRRUP = (0.585, -0.475, 1.165)  # where the tread of the left stirrup hangs: under the ball of Kael's foot in her ride clip
AXIS = (1.15, -0.12)    # height of the middle of Vael's trunk, and of the harness in the sculpt
HIGHER = 0.30           # how much higher Cinder-Blood's back is than Vael's


def dragon(name="vael"):
    """(vertices, triangles of the trunk alone, sockets) of a processed dragon at rest."""
    source, plain = common.PROCESSED / f"{name}.glb", sculpt.CACHE / f"{name}_plain.glb"
    if not plain.exists() or plain.stat().st_mtime < source.stat().st_mtime:
        subprocess.run(["node", str(Path(__file__).parent / "unpack.mjs"), str(source), str(plain)], check=True)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(plain))
    bpy.context.view_layer.update()
    new = [o for o in bpy.data.objects if o not in before]
    skin = next(o for o in new if o.name.startswith(f"{name}_LOD0"))
    trunk = {g.index for g in skin.vertex_groups if g.name.startswith(("spine", "pelvis", "neck", "tail", "root"))}
    on_trunk = np.array([sum(g.weight for g in v.groups if g.group in trunk) > 0.75 for v in skin.data.vertices])
    v, f = build.arrays(skin)
    sockets = {o.name: np.array(o.matrix_world.translation) for o in new if o.name.startswith("socket")}
    for o in new:
        bpy.data.objects.remove(o)
    return v, f[on_trunk[f].all(1)], sockets


def body_radius(v, f, angles, lengths, height):
    """How far the trunk's skin is from its axis: [length, angle from straight up]."""
    tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
    out = np.full((len(lengths), len(angles)), np.nan)
    for i, y in enumerate(lengths):
        for j, a in enumerate(angles):
            way = Vector((np.sin(a), 0, np.cos(a)))
            hit = tree.ray_cast(Vector((0, y, height)) + way * 1.0, -way)[0]
            if hit:
                out[i, j] = (hit - Vector((0, y, height))).length
    near = ndimage.distance_transform_edt(np.isnan(out), return_distances=False, return_indices=True)
    return ndimage.gaussian_filter(ndimage.median_filter(out[tuple(near)], 5, mode="nearest"), 1.6, mode=("nearest", "wrap"))


def look_up(grid, lengths, angles, y, a):
    i = (y - lengths[0]) / (lengths[1] - lengths[0])
    j = (a - angles[0]) / (angles[1] - angles[0])
    return ndimage.map_coordinates(grid, [i, j], order=1, mode="nearest")


def fit_saddle(p, body):
    """p: the sculpt with its front to -y and its middle at x 0. The seat keeps its shape; the straps are laid round the dragon."""
    seat = np.c_[p[:, 0] * SCALE, SEAT_Y + 0.02 + p[:, 1] * SCALE, 1.70 + (p[:, 2] - 0.235) * SCALE]
    angles, own, lengths = np.linspace(-np.pi, np.pi, 73), np.linspace(-0.52, 0.52, 27), np.linspace(-1.0, 0.2, 31)
    turn, far = np.arctan2(p[:, 0], p[:, 2] - AXIS[1]), np.hypot(p[:, 0], p[:, 2] - AXIS[1])
    # The harness's own inner side
    inner = np.full((len(own), len(angles)), np.nan)
    i, j = np.clip(np.round((p[:, 1] - own[0]) / (own[1] - own[0])).astype(int), 0, len(own) - 1), np.round((turn + np.pi) / (angles[1] - angles[0])).astype(int)
    order = np.argsort(-far)
    inner[i[order], j[order]] = far[order]
    near = ndimage.distance_transform_edt(np.isnan(inner), return_distances=False, return_indices=True)
    inner = ndimage.gaussian_filter(ndimage.minimum_filter(inner[tuple(near)], 3, mode=("nearest", "wrap")), 1.0, mode=("nearest", "wrap"))
    skin = body_radius(*body, angles, lengths, AXIS[0])
    r = look_up(skin, lengths, angles, seat[:, 1], turn) + 0.012 + np.clip(far - look_up(inner, own, angles, p[:, 1], turn), 0, None) * SCALE
    laid = np.c_[np.sin(turn) * r, seat[:, 1], AXIS[0] + np.cos(turn) * r]
    round_ = smooth(0.17, -0.02, p[:, 2])[:, None]
    out = seat * (1 - round_) + laid * round_
    # The stirrups hang free of the harness, down to Kael's feet
    side = np.sign(p[:, 0])
    share = smooth(0.225, 0.265, abs(p[:, 0])) * smooth(0.09, 0.02, p[:, 2]) * (p[:, 1] < 0.02) * (p[:, 1] > -0.32)
    drop = np.clip((0.06 - p[:, 2]) / 0.43, 0, 1.1)[:, None]
    line = np.c_[0.25 + 0.095 * drop, -0.10 - 0.05 * drop, 0.06 - 0.43 * drop]
    top = np.array([0.30, -0.50, 1.52])
    hang = top + (np.array(STIRRUP) - top) * drop + (np.c_[abs(p[:, 0]), p[:, 1:]] - line) * [SCALE, SCALE, 0]
    hang[:, 0] *= side
    return out * (1 - share[:, None]) + hang * share[:, None]


def make(name, sculpted, budgets, size, metal, glow=None, dye=(1, 1, 1), leather=None):
    """Reduce, bake and give levels of detail. metal(colour) tells how metallic each texel is. leather: the colour (sRGB) of all that is not metal,
    whose light and dark stay as sculpted, and pale(places): where the sculpt was brass and so far too light."""
    v, f = sculpt.lighter(sculpted, budgets[0])
    uv, n, baked = sculpt.surface(name, sculpted, v, f, lambda c: np.ones(len(c)), size, 0.01)
    canvas = Canvas(size, v, n, f, uv)
    rows = lambda image: image[canvas.mask]
    colour = np.clip(to_srgb(rows(baked["DIFFUSE"])), 0, 1)
    noise = Noise(9)
    colour = colour * (1 + 0.12 * noise(canvas.p, 0.02, 3) + 0.08 * noise(canvas.p, 0.004, 2))[:, None]
    shiny = metal(colour, canvas.p)
    if "--study" in sys.argv:
        np.savez(sculpt.CACHE / f"{name}_study.npz", p=canvas.p, n=canvas.n, colour=colour, shiny=shiny, rough=rows(baked["ROUGHNESS"])[:, 1])
    if leather is not None:
        leather, pale = leather
        light = colour @ (0.3, 0.59, 0.11) * (1 - 0.55 * pale(canvas.p))
        light = np.clip(light / np.median(light[shiny < 0.2]), 0.35, 2.2) ** 0.8
        worn = smooth(1.15, 1.7, light)[:, None]
        hide = light[:, None] * leather * (1 + worn * [0.10, 0.04, 0.0])
        colour = colour * shiny[:, None] + hide * (1 - shiny[:, None])
    colour = colour * (shiny[:, None] + (1 - shiny[:, None]) * dye)
    rough = np.clip(rows(baked["ROUGHNESS"])[:, 1], 0.4, 0.9) * (1 - 0.3 * shiny) + 0.08 * noise(canvas.p, 0.01, 2)
    if leather is not None:  # oiled and dull, not polished: a sheen as on metal is what gave it away
        rough = rough * shiny + (1 - shiny) * np.clip(0.74 - 0.10 * worn[:, 0] + 0.08 * noise(canvas.p, 0.01, 2), 0.6, 0.9)
    orm = np.c_[np.clip(rows(baked["AO"])[:, 0] * 1.1, 0, 1), np.clip(rough, 0.2, 1), 0.85 * shiny]
    folder = rigging.WORK
    maps = {"colour": save(folder / f"{name}_colour.png", canvas.spread(colour)), "normal": save(folder / f"{name}_normal.png", canvas.spread(rows(baked["NORMAL"]))),
            "orm": save(folder / f"{name}_orm.png", canvas.spread(orm))}
    if glow:
        maps["glow"] = save(folder / f"{name}_glow.png", canvas.spread(glow(colour, canvas.p)))
    material = rigging.material(name, maps, emission=4.0 if glow else 0, double=True)
    levels = [rigging.make_mesh(f"{name}_LOD0", v, f, uv, n, materials=[material])]
    levels.append(sculpt.coarser(levels[0], budgets[1], f"{name}_LOD1", 0.0004))
    return levels


def ship(name, levels, origin, sockets=None):
    for o in levels:
        v, _ = build.arrays(o)
        sculpt.move(o, v - origin)
    empties = []
    for key, at in (sockets or {}).items():
        e = bpy.data.objects.new(f"socket_{key}", None)
        e.location = Vector(np.asarray(at, float) - origin)
        bpy.context.scene.collection.objects.link(e)
        empties.append(e)
    common.export([*levels, *empties], name)


def warm_metal(c, p):
    """Brass and steel against leather, rope and canvas, by colour."""
    r, g, b = np.maximum(c, 0.02).T
    return smooth(0.30, 0.42, r) * smooth(0.74, 0.82, g / r)


def saddle(name="gear_saddle", beast="vael", up=0.0, dye=(1, 1, 1)):
    v, f, at = dragon(beast)
    o = sculpt.load("gear_saddle", None, -np.pi / 2)
    p, _ = build.arrays(o)
    p[:, 0] -= 0.03
    sculpt.move(o, fit_saddle(p, (v - [0, 0, up], f)) + [0, 0, up])
    # The sculpt wears a sheet of brass on the breast. On the plates (3, 13) that is leather like the rest, and only buckles, stirrups and the grab rail are metal
    breast = lambda q: smooth(-0.60, -0.64, q[:, 1]) * smooth(0.30, 0.26, abs(q[:, 0])) * smooth(1.40, 1.34, q[:, 2] - up)
    levels = make(name, o, (15000, 4000), 2048, lambda c, q: warm_metal(c, q) * (1 - breast(q)), dye=dye, leather=(np.array([0.205, 0.150, 0.122]), breast))
    ship(name, levels, at["socket_saddle"], {"seat": np.add(SEAT, [0, 0, up]), "horn": (0, SEAT_Y + 0.02 - 0.29 * SCALE, 1.90 + up)})


def fin():
    v, f, at = dragon()
    y = at["socket_tail_fin"][1] - 0.25
    ring = v[np.unique(f)]
    ring = ring[abs(ring[:, 1] - y) < 0.08]
    middle, thick = np.median(ring[:, 2]), np.percentile(np.hypot(ring[:, 0], ring[:, 2] - np.median(ring[:, 2])), 80)
    scale = float(np.clip((thick + 0.015) / 0.095, 0.9, 1.6))
    print(f"tail is {thick:.2f} m thick, {middle:.2f} m up; fin scale {scale:.2f}")
    o = sculpt.load("gear_tail_fin")
    p, _ = build.arrays(o)
    # The collar goes round the tail, and the sails sweep back
    laid = np.c_[-p[:, 0], p[:, 2] - 0.21, p[:, 1]] * scale
    a = np.radians(-32)  # so that its chain runs along the belly of the tail
    sculpt.move(o, laid @ np.array([[1, 0, 0], [0, np.cos(a), np.sin(a)], [0, -np.sin(a), np.cos(a)]]) + [0, y, middle])
    ship("gear_tail_fin", make("gear_tail_fin", o, (11000, 3000), 1024, warm_metal), at["socket_tail_fin"])


def winch():
    _, _, at = dragon()
    o = sculpt.load("gear_winch_lantern")
    p, f = build.arrays(o)
    c = p[f].mean(1)
    sculpt.delete_faces(o, (c[:, 2] < -0.13) & (c[:, 0] < -0.03) & (c[:, 1] < -0.02))  # the grapnel would hang inside the dragon
    p, _ = build.arrays(o)
    scale, place = 0.36, np.array([0.05 * 0.36, 0.17, 1.62 + 0.21 * 0.36])
    sculpt.move(o, p * scale + place)
    inside = lambda q: np.linalg.norm(((q - place) / scale - [0.375, 0, -0.02])[:, :2], axis=1) < 0.10
    crystal = lambda c, q: smooth(0.0, 0.10, c[:, 2] - c[:, 0]) * inside(q)
    glow = lambda c, q: crystal(c, q)[:, None] * (0.25, 0.62, 1.0) * (0.35 + 1.3 * c[:, 1:2])
    ship("gear_winch", make("gear_winch", o, (11000, 3000), 1024, lambda c, q: np.maximum(warm_metal(c, q), smooth(0.3, 0.4, c[:, 0]) * smooth(0.06, 0.02, np.ptp(c, axis=1))) * (1 - crystal(c, q)), glow),
         at["socket_winch"], {"lantern_light": np.array([0.375, 0, -0.02]) * scale + place})


def harness(name="gear_harness"):
    """Laid over Vael's measured back: the blanket folded to a pad where Kael sits, a girth behind the forelegs, a strap round the chest,
    a loop of rope for the hands and one for each foot. The seat is where the saddle has it, so the ride clips fit both."""
    from props import swept
    skin_v, skin_f, at = dragon()
    angles, lengths = np.linspace(-np.pi, np.pi, 73), np.linspace(-1.0, 0.2, 31)
    grid = body_radius(skin_v, skin_f, angles, lengths, AXIS[0])

    def skin(y, a):
        y, a = np.broadcast_arrays(np.asarray(y, float), np.asarray(a, float))
        return look_up(grid, lengths, angles, y.ravel(), (a.ravel() + np.pi) % (2 * np.pi) - np.pi).reshape(y.shape)

    place = lambda y, a, r: np.stack([np.sin(a) * r, y, AXIS[0] + np.cos(a) * r], -1)
    noise = Noise(21)
    WOOL, LEATHER, ROPE, WOOD, IRON = "#797167", "#4d2f20", "#6e6557", "#5d3d26", "#6b6660"
    kinds, parts = [WOOL, LEATHER, ROPE, WOOD, IRON], []
    inside = lambda x, low, high, soft: np.clip(np.minimum(x - low, high - x) / soft, 0, 1)
    round_ = lambda x: np.sqrt(np.clip(1 - (1 - x) ** 2, 0, 1))
    pad = SEAT[2] - 0.012 - AXIS[0] - skin(SEAT_Y, 0.0)  # how thick the folded blanket must be under Kael

    def spread_out(y, a):
        """How high the blanket lies above the skin: one layer all over, and the folded part on top."""
        y, a = np.broadcast_arrays(np.asarray(y, float), np.asarray(a, float))
        crease = 0.006 * noise(np.stack([y * 0.6, a * 0.35, 0 * y], -1).reshape(-1, 3), 0.045, 2).reshape(np.shape(y))
        one = 0.015 + crease * smooth(0.25, 0.8, abs(a))
        fold = round_(inside(y, -0.555, -0.125, 0.05)) * round_(inside(a, -0.62, 0.62, 0.10))
        dip = 1 - 0.16 * np.exp(-((a / 0.22) ** 2 + ((y - SEAT_Y) / 0.13) ** 2)) + 0.05 * np.sin(9 * y + 2)
        return one, fold * (pad / 0.84 - 0.015) * dip * smooth(0.75, 0.15, abs(a)) ** 0.5

    def add(kind, v, f):
        v = np.asarray(v, float)
        # The blanket looks away from the body, everything else away from its own middle line
        a, b, c = v[f].transpose(1, 0, 2)
        n, middle = np.cross(b - a, c - a), (a + b + c) / 3
        flip = (n * (middle - (np.array([0, SEAT_Y, AXIS[0]]) if len(f) > 3000 else v.mean(0)))).sum() < 0
        parts.append((kinds.index(kind), v, f[:, ::-1] if flip else f))

    def sheet(rows, columns):
        g = np.arange(rows * columns).reshape(rows, columns)
        return np.concatenate([np.stack([g[:-1, :-1], g[1:, 1:], g[1:, :-1]], -1).reshape(-1, 3), np.stack([g[:-1, :-1], g[:-1, 1:], g[1:, 1:]], -1).reshape(-1, 3)])

    # The blanket hangs unevenly, and its edges are thick
    t, u = np.meshgrid(np.linspace(-1, 1, 61), np.linspace(0, 1, 35), indexing="ij")
    reach = 1.22 + 0.06 * np.sin(5 * u + 1) + 0.05 * u * np.sign(t)
    y, a = -0.60 + 0.66 * u + 0.012 * np.sin(6 * t), t * reach
    one, fold = spread_out(y, a)
    rim = round_(inside(u, 0, 1, 0.045)) * round_(inside(t, -1, 1, 0.03))
    over = lambda y, a: sum(spread_out(y, a)) * (abs(a) < 1.2) * (np.asarray(y) > -0.60) * (np.asarray(y) < 0.06)
    add(WOOL, place(y, a, skin(y, a) + (one + 0.012) * rim - 0.008 + fold).reshape(-1, 3), sheet(*y.shape))
    # Its fringe, where the weaver cut the warp
    rng = np.random.default_rng(3)
    for side, edge in ((-1, 0), (1, 60)):
        for k in np.linspace(0.02, 0.98, 46):
            y0 = np.interp(k, u[edge], y[edge]) + rng.normal(0, 0.002)
            a0 = np.interp(k, u[edge], a[edge])
            drop = side * np.linspace(0, 0.13 + rng.uniform(-0.03, 0.03), 4)
            add(WOOL, *swept(place(y0 + np.linspace(0, rng.normal(0, 0.008), 4), a0 + drop, skin(np.full(4, y0), a0 + drop) + 0.009), [0.003, 0.0035, 0.003, 0.0015], 3, closed=False))

    def strap(along, wide, lift, thick=0.005):
        """A leather strap all round, with a buckle on the left."""
        turn = np.linspace(-np.pi, np.pi, 97)[:-1]
        y = along(abs(turn))
        r = ndimage.gaussian_filter1d(skin(y, turn) + over(y, turn), 1.0, mode="wrap") + lift
        line, out = place(y, turn, r), np.stack([np.sin(turn), 0 * turn, np.cos(turn)], 1)
        way = np.roll(line, -1, 0) - np.roll(line, 1, 0)
        across = np.cross(way, out)
        across /= np.linalg.norm(across, axis=1, keepdims=True)
        out = np.cross(across, way)
        out /= np.linalg.norm(out, axis=1, keepdims=True)
        shape = np.array([(-0.012, -1), (0.7 * thick, -1.02), (thick, -0.9), (thick, 0.9), (0.7 * thick, 1.02), (-0.012, 1)])
        v = (line[:, None] + shape[None, :, :1] * out[:, None] + shape[None, :, 1:] * wide / 2 * across[:, None]).reshape(-1, 3)
        g = np.arange(96 * 6).reshape(96, 6)
        h = np.roll(g, -1, 0)
        f = np.concatenate([np.stack([g[:, :-1], h[:, 1:], h[:, :-1]], -1).reshape(-1, 3), np.stack([g[:, :-1], g[:, 1:], h[:, 1:]], -1).reshape(-1, 3)])
        add(LEATHER, v, f)
        k = int(np.argmin(abs(turn - 1.42)))
        c, along_, off = line[k] + out[k] * (thick + 0.004), way[k] / np.linalg.norm(way[k]), across[k]
        square = np.array([c + along_ * i + off * j for i, j in ((-0.026, -0.62 * wide), (0.026, -0.62 * wide), (0.026, 0.62 * wide), (-0.026, 0.62 * wide), (-0.026, -0.62 * wide))])
        for p, q in zip(square, square[1:]):
            add(IRON, *swept(np.linspace(p, q, 3), 0.0045, 7))
        add(IRON, *swept(np.linspace(c - along_ * 0.026 + out[k] * 0.003, c + along_ * 0.026 + out[k] * 0.003, 3), 0.003, 6))
        return line

    def rope(points, thick=0.011):
        """Three strands laid round each other, along a smooth line through points."""
        points = np.asarray(points, float)
        far = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
        n = max(int(far[-1] / 0.021), 6)
        line = np.stack([ndimage.gaussian_filter1d(np.interp(np.linspace(0, far[-1], n), far, points[:, k]), 1.5, mode="nearest") for k in range(3)], 1)
        way = np.gradient(line, axis=0)
        way /= np.linalg.norm(way, axis=1, keepdims=True)
        side = np.cross(way, [0.02, 1.0, 0.01])
        side /= np.linalg.norm(side, axis=1, keepdims=True)
        up = np.cross(side, way)
        for k in range(3):
            turn = np.linspace(0, far[-1] / 0.075 * 2 * np.pi, n)[:, None] + k * 2 * np.pi / 3
            add(ROPE, *swept(line + thick * 0.52 * (np.cos(turn) * side + np.sin(turn) * up), thick * 0.58, 4))

    strap(lambda a: np.interp(a, [0, 0.7, 1.6, 2.4, np.pi], [-0.165, -0.165, -0.19, -0.26, -0.30]), 0.055, 0.010)
    strap(lambda a: np.interp(a, [0, 0.5, 1.1, 1.7, np.pi], [-0.50, -0.52, -0.66, -0.75, -0.74]), 0.048, 0.010)
    on = lambda y, a, up=0.012: place(np.float64(y), np.float64(a), skin(y, a) + over(y, a) + up)
    # For the hands: a loop tied to the strap in front, pulled up tight
    rope([on(-0.51, -0.42), on(-0.53, -0.30, 0.02), (-0.075, -0.575, 1.865), (0, -0.59, 1.885), (0.075, -0.575, 1.865), on(-0.53, 0.30, 0.02), on(-0.51, 0.42)], 0.012)
    # Lashing that keeps the fold together
    for y0 in (-0.235, -0.455):
        turn = np.linspace(-0.95, 0.95, 40)
        rope(place(np.full(40, y0) + 0.01 * np.sin(4 * turn), turn, skin(np.full(40, y0), turn) + over(np.full(40, y0), turn) + 0.003), 0.007)
    # For the feet: rope over the front of the pad, down to a piece of wood
    for s in (1, -1):
        tread = np.array(STIRRUP) * [s, 1, 1]
        top = on(-0.47, 0.80 * s, 0.01)
        for shift in (-0.062, 0.062):
            low = tread + [0, shift, 0.0]
            rope([on(-0.42, 0.50 * s, 0.006), top, (top * 0.45 + low * 0.55) + [0.012 * s, 0, 0.0], low + [0, 0, 0.015], low - [0, 0, 0.02]], 0.0085)
        add(WOOD, *swept(np.stack([np.full(6, tread[0]), tread[1] + np.linspace(-0.082, 0.082, 6), np.full(6, tread[2] - 0.012)], 1), [0.013, 0.015, 0.016, 0.0155, 0.015, 0.012], 9))

    start = np.cumsum([0, *(len(v) for _, v, _ in parts)])
    v, f = np.concatenate([p[1] for p in parts]), np.concatenate([p[2] + k for p, k in zip(parts, start)])
    what = np.concatenate([np.full(len(p[2]), p[0]) for p in parts])
    print(f"{name}: {len(f)} triangles, the pad is {pad * 100:.0f} cm thick")
    dense = rigging.make_mesh("dense", v, f, np.zeros((len(f), 3, 2)), sculpt.normals(v, f), materials=[bpy.data.materials.new("plain")])
    size = 1024
    uv, n, baked = sculpt.surface(name, dense, v, f, lambda c: np.ones(len(c)), size, 0.004)
    canvas = Canvas(size, v, n, f, uv)
    p, what = canvas.p, what[canvas.t]
    shade = np.clip(baked["AO"][canvas.mask][:, 0] * 1.15, 0, 1)
    a = np.arctan2(p[:, 0], p[:, 2] - AXIS[0])
    arc = a * 0.46
    grain, patch = noise(p, 0.004, 3), noise(p, 0.06, 3)
    colour = np.array([[int(t[j:j + 2], 16) / 255 for j in (1, 3, 5)] for t in kinds])[what]
    # Woven stripes across the blanket near both ends and one down the middle of each side
    wool = what == 0
    stripe = lambda c, w: smooth(w / 2 + 0.003, w / 2 - 0.003, abs(abs(arc) - c + 0.002 * noise(p, 0.02, 2)))
    for c, w, dye in ((0.505, 0.040, "#5f3228"), (0.455, 0.012, "#34404c"), (0.415, 0.026, "#5f3228"), (0.370, 0.008, "#34404c"), (0.10, 0.030, "#34404c"), (0.06, 0.010, "#5f3228")):
        on_ = (stripe(c, w) * wool)[:, None] * 0.85
        colour = colour * (1 - on_) + np.array([int(dye[j:j + 2], 16) / 255 for j in (1, 3, 5)]) * on_
    thread = 0.5 + 0.25 * (np.sin(arc * 2 * np.pi / 0.0055) + np.sin(p[:, 1] * 2 * np.pi / 0.0055))
    felt = streaks(noise, p, np.tile([0.0, 1.0, 0.0], (len(p), 1)), 0.0016, 0.012)
    light = np.choose(what, [1 + 0.16 * (thread - 0.5) + 0.12 * felt + 0.16 * patch, 1 + 0.10 * grain + 0.10 * patch, 1 + 0.25 * grain, 1 + 0.2 * grain, 1 + 0.2 * patch])
    worn = smooth(0.0, 0.7, patch + 0.5 * grain)
    colour = colour * light[:, None] * np.where(what == 1, 0.92 + 0.22 * worn, 1)[:, None]
    soiled = wool * smooth(-0.2, 0.9, noise(p, 0.11, 4) + 0.9 * smooth(0.30, 0.55, abs(arc)))  # rain, moss and a dragon's back
    colour = colour * (1 - 0.42 * soiled[:, None] * [0.92, 0.96, 1.0])
    colour = np.clip(colour * (0.70 + 0.30 * shade)[:, None], 0, 1)
    rough = np.choose(what, [0.96, 0.62, 0.95, 0.75, 0.55]) + 0.07 * grain
    height = np.choose(what, [0.0006 * thread + 0.0004 * felt, 0.0004 * grain, 0.0003 * grain, 0.0004 * grain, 0.0002 * grain])
    orm = np.c_[shade, np.clip(rough, 0.3, 1), 0.8 * (what == 4)]
    folder = rigging.WORK
    maps = {"colour": save(folder / f"{name}_colour.png", canvas.spread(colour)), "normal": save(folder / f"{name}_normal.png", canvas.normal_map(canvas.n - canvas.slope(height))),
            "orm": save(folder / f"{name}_orm.png", canvas.spread(orm))}
    levels = [rigging.make_mesh(f"{name}_LOD0", v, f, uv, n, materials=[rigging.material(name, maps, double=True)])]
    levels.append(sculpt.coarser(levels[0], 3000, f"{name}_LOD1", 0.0004))
    ship(name, levels, at["socket_saddle"])


if __name__ == "__main__":
    for name in [n for n in ("saddle", "fin", "winch", "cinder", "harness") if n in sys.argv] or ("saddle", "fin", "winch", "cinder", "harness"):
        common.fresh()
        {"saddle": saddle, "fin": fin, "winch": winch, "cinder": lambda: saddle("gear_saddle_cinder", "cinder_blood", HIGHER, (0.95, 0.62, 0.55)), "harness": harness}[name]()
