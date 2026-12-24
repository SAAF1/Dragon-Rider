"""Vael's saddle, tail fin and winch with lantern, cut to fit Vael's body, and the saddle again for Cinder-Blood.

    .venv/bin/python pipeline/blender/characters/gear.py [saddle fin winch cinder]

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
from creatures.paint import Canvas, Noise, save, smooth, to_srgb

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


def make(name, sculpted, budgets, size, metal, glow=None, dye=(1, 1, 1)):
    """Reduce, bake and give levels of detail. metal(colour) tells how metallic each texel is."""
    v, f = sculpt.lighter(sculpted, budgets[0])
    uv, n, baked = sculpt.surface(name, sculpted, v, f, lambda c: np.ones(len(c)), size, 0.01)
    canvas = Canvas(size, v, n, f, uv)
    rows = lambda image: image[canvas.mask]
    colour = np.clip(to_srgb(rows(baked["DIFFUSE"])), 0, 1)
    noise = Noise(9)
    colour = colour * (1 + 0.12 * noise(canvas.p, 0.02, 3) + 0.08 * noise(canvas.p, 0.004, 2))[:, None]
    shiny = metal(colour, canvas.p)
    colour = colour * (shiny[:, None] + (1 - shiny[:, None]) * dye)
    rough = np.clip(rows(baked["ROUGHNESS"])[:, 1], 0.4, 0.9) * (1 - 0.3 * shiny) + 0.08 * noise(canvas.p, 0.01, 2)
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
    levels = make(name, o, (15000, 4000), 2048, warm_metal, dye=dye)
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


if __name__ == "__main__":
    for name in [n for n in ("saddle", "fin", "winch", "cinder") if n in sys.argv] or ("saddle", "fin", "winch", "cinder"):
        common.fresh()
        {"saddle": saddle, "fin": fin, "winch": winch, "cinder": lambda: saddle("gear_saddle_cinder", "cinder_blood", HIGHER, (0.95, 0.62, 0.55))}[name]()
