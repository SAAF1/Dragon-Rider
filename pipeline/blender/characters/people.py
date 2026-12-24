"""Everybody but Kael: one sculpt each, the picture it was made from, and Kael's skeleton.

    .venv/bin/python pipeline/blender/characters/people.py villager_a villager_b [--model] [--clean] [--clips walk,talk 90,0]

The sculpts all stand in the same pose, so at Kael's height their joints lie within a centimetre or two of hers. Each is built at her
height, where every measure below holds, and scaled to its own at the end. The model stage is kept in .cache/characters; --model builds it again.
"""
import sys
from pathlib import Path

import bpy
import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import build_dragon as build
import common
import finish
import kael
import people_clips
import sculpt
from creatures import build as rigging
from creatures.paint import Canvas, Noise, save, smooth, to_linear, to_srgb
from motion import STAND, Person
from photo import Camera, Projection, canvas_blur, matched
from weights import Volume

TEXTURE = 2048
# body and face: where the picture was taken from, found by photo.fitted(). The face has its own, because the sculpt's head is turned a little differently.
# crotch: heights between which the legs stop belonging together. skirt: hem and waist of a tunic. pouch: height from which things on the belt follow the hips only.
PEOPLE = {
    "villager_a": dict(height=1.82, budget=20000, lods=(7000, 1100), clips=people_clips.VILLAGER, wide=0.045, crotch=(0.67, 0.80), pouch=0.79, shift={"shoulder": (0.012, -0.012, 0.0)},
                       body=Camera(20.213, 1.9216, 0.2421, 2.5755, 2.2181, -0.0005, 0.0116),
                       face=Camera(18.2878, 7.4759, -0.5518, 2.5755, 2.2626, -0.0075, 0.0161, crop=(514, 145, 5)), chin=1.44),
    "villager_b": dict(height=1.68, budget=20000, lods=(7000, 1100), clips=people_clips.VILLAGER, wide=0.05, crotch=(0.60, 0.70), skirt=(0.70, 1.0), shift={},
                       body=Camera(17.0377, 3.8125, 0.2102, 2.5755, 2.2524, 0.0018, 0.0119),
                       face=Camera(21.1811, 7.9847, -1.1349, 2.5755, 2.2645, -0.0115, 0.0195, crop=(514, 145, 5)), chin=1.44),
}


def skeleton(who):
    kept = dict(kael.L)
    for joint, by in who["shift"].items():
        kael.L[joint] = tuple(np.add(kept[joint], by))
    try:
        return kael.skeleton()
    finally:
        kael.L.update(kept)


def one_layer(obj, hem, waist):
    """Leave only the outside of a tunic, which is drawn from both sides, and the legs a little way up inside it.

    The generator fills the space below the hem with scraps that take half of all triangles."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    v, f = build.arrays(obj)
    tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
    a, b, c = v[f].transpose(1, 0, 2)
    n = np.cross(b - a, c - a)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    c = (a + b + c) / 3
    inside = (c[:, 2] > hem) & (c[:, 2] < waist) & (abs(c[:, 0]) < 0.27)
    turns = np.radians(np.arange(0, 360, 20))
    ways = np.stack([np.cos(turns), np.sin(turns), np.zeros(len(turns))], 1)
    drop = np.zeros(len(f), bool)
    for i in np.flatnonzero(inside):
        side = ways @ n[i]
        start = Vector(c[i] + n[i] * 0.002)
        drop[i] = not any(k > 0.2 and tree.ray_cast(start, Vector(w), 0.6)[0] is None for w, k in zip(ways, side))
    axis = np.stack([np.sign(c[:, 0]) * 0.1, np.full(len(c), 0.008)], 1)
    from_leg = c[:, :2] - axis
    leg = (np.linalg.norm(from_leg, axis=1) < 0.105) & ((from_leg * n[:, :2]).sum(1) > 0) & (c[:, 2] < hem + 0.08)
    sculpt.delete_faces(obj, drop & ~leg)
    sculpt.sculpts.drop_crumbs(obj, 0.0008)
    print(f"tunic: {(drop & ~leg).sum()} of {inside.sum()} triangles were inside")


def head_zone(p, chin):
    """1 on the head and the front of the neck, 0 on the clothes."""
    return smooth(chin - 0.05, chin - 0.01, p[:, 2]) * smooth(0.14, 0.11, abs(p[:, 0]))


def hand_zone(p):
    return smooth(0.475, 0.50, abs(p[:, 0])) * (p[:, 2] < 1.02)


def textured(name, sculpted, v, f, share, sights, skin_zone, double=False):
    """Unwrap, carry over the sculpt's surface, and lay the pictures on it.

    sights: [(projection, how to get to its space, zone(p) 0..1)], the best first."""
    uv, n, baked = sculpt.surface(name, sculpted, v, f, share, TEXTURE)
    canvas = Canvas(TEXTURE, v, n, f, uv)
    rows = lambda image: image[canvas.mask]
    p, noise = canvas.p, Noise(5)
    base = np.clip(to_srgb(rows(baked["DIFFUSE"])), 0, 1)
    photo, trust = np.zeros_like(base), np.zeros(len(p))
    face = smooth(0.0, -0.03, p[:, 1]) * skin_zone(p) * (p[:, 2] > 1.3)
    for projection, back, zone in sights:
        for colour, t, _ in projection.look(back(p), canvas.n, 0.006 + 0.02 * face):
            t = (t * (1 - face) + smooth(0.0, 0.18, t) * face) * zone(p)
            t = np.minimum(canvas_blur(canvas, t, 5), smooth(0, 0.3, t)) * (1 - trust)
            photo = (photo * trust[:, None] + colour * t[:, None]) / np.maximum(trust + t, 1e-6)[:, None]
            trust = trust + t
    pale = lambda c: smooth(0.30, 0.42, c[:, 0]) * smooth(0.05, 0.10, c[:, 0] - c[:, 1]) * smooth(0.56, 0.66, c[:, 2] / np.maximum(c[:, 0], 0.05))
    calm = matched(base, photo, trust, p, pale(base) * skin_zone(p), near=1500)
    worn = 1 + 0.12 * noise(p, 0.022, 3) + 0.08 * noise(p, 0.004, 2)
    calm = calm * worn[:, None]
    colour = calm * (1 - trust[:, None]) + photo * trust[:, None]
    skin = np.clip(canvas_blur(canvas, pale(colour) * skin_zone(p), 3), 0, 1)
    skin = skin * smooth(0.25, 0.6, rows(baked["AO"])[:, 0])  # light that scatters would make the hollow sockets glow red

    r, g, b = np.maximum(colour, 0.01).T
    metal = np.clip(rows(baked["ROUGHNESS"])[:, 1], 0, 1)
    grey = colour @ (0.3, 0.59, 0.11)
    fine = grey - canvas_blur(canvas, grey, 5)
    rough = np.clip(metal, 0.5, 0.92) + 0.08 * noise(p, 0.012, 3) - 0.6 * np.clip(fine, -0.1, 0.1)
    rough = rough * (1 - skin) + (0.60 + 0.06 * noise(p, 0.0012, 2)) * skin
    depth = 0.0012 * np.clip(fine, -0.12, 0.12) * trust * (1 - 0.6 * skin)
    bumps = sculpt.relief(rows(baked["NORMAL"]), canvas.normal_map(canvas.n - canvas.slope(depth))[canvas.mask])
    hollow = np.clip(rows(baked["AO"])[:, 0] * 1.1, 0, 1)
    hollow = hollow + (1 - hollow) * 0.6 * np.maximum(skin, face)  # the picture already holds the shade of eye sockets and nostrils
    orm = np.c_[hollow, np.clip(rough, 0.05, 1), np.zeros(len(p))]
    folder = rigging.WORK
    maps = {
        "colour": save(folder / f"{name}_colour.png", canvas.spread(np.clip(colour, 0, 1)), canvas.spread(0.5 + 0.5 * skin), limit=TEXTURE),
        "normal": save(folder / f"{name}_normal.png", canvas.spread(bumps), limit=TEXTURE),
        "orm": save(folder / f"{name}_orm.png", canvas.spread(orm), limit=TEXTURE),
    }
    made = rigging.material(name, maps, double=double)
    corner = v[f]
    solid = np.linalg.norm(np.cross(corner[:, 1] - corner[:, 0], corner[:, 2] - corner[:, 0]), axis=1)
    e, g = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    flat = np.abs(e[:, 0] * g[:, 1] - e[:, 1] * g[:, 0])
    some = flat > 1e-9
    made["metres"] = float(np.median(np.sqrt(solid[some] / flat[some])))
    print(f"{name}: the picture covers {(trust > 0.5).mean():.0%} of the texture, {(skin > 0.5).mean():.0%} is skin")
    return uv, n, made, p, to_linear(colour)


def weigher(volume, who):
    """Weights at points of the skin, with the corrections that a nearest-bone rule cannot know about."""
    names = volume.names
    column = {name: j for j, name in enumerate(names)}
    left = np.array([name.endswith("_L") for name in names])
    leg = np.array([name.startswith(("thigh", "shin", "foot", "toe")) for name in names])

    def weigh(v, n):
        w = volume.at(v, n)
        low, high = who["crotch"]
        free = smooth(low, high, v[:, 2])[:, None]
        own = np.where(left, smooth(-0.006, 0.006, v[:, 0])[:, None], smooth(0.006, -0.006, v[:, 0])[:, None])
        w = np.where(leg, w * (free + (1 - free) * own), w)
        arm = np.array([name.startswith(("upper_arm", "forearm", "hand", "fingers", "thumb")) for name in names])
        if "skirt" in who:
            # A tunic hangs from the waist and is pushed along by the thighs, each side by its own
            hem, waist = who["skirt"]
            down = np.clip((waist - v[:, 2]) / (waist - hem), 0, 1)
            cloth = smooth(hem - 0.004, hem + 0.012, v[:, 2]) * smooth(waist + 0.04, waist - 0.02, v[:, 2]) * (w[:, arm].sum(1) < 0.3)
            pushed = 0.80 * down ** 0.8
            to_left = smooth(-0.13, 0.13, v[:, 0])
            hangs = np.zeros_like(w)
            hangs[:, column["hips"]] = 1 - pushed
            hangs[:, column["thigh_L"]], hangs[:, column["thigh_R"]] = pushed * to_left, pushed * (1 - to_left)
            w = w * (1 - cloth[:, None]) + hangs * cloth[:, None]
        if "pouch" in who:
            out = smooth(0.17, 0.20, abs(v[:, 0])) * smooth(who["pouch"] - 0.01, who["pouch"] + 0.03, v[:, 2]) * smooth(1.10, 1.03, v[:, 2]) * (w[:, arm].sum(1) < 0.3)
            w = w * (1 - out[:, None]) + np.eye(len(names))[column["hips"]] * out[:, None]
        return rigging.trim(w)
    return weigh


def model(name):
    who, k = PEOPLE[name], PEOPLE[name]["height"] / kael.HEIGHT
    common.fresh()
    body, chin = sculpt.load(f"{name}_base", kael.HEIGHT), who["chin"]
    if "skirt" in who:
        one_layer(body, who["skirt"][0] + 0.012, who["skirt"][1])
    face = lambda v: smooth(0.02, -0.03, v[:, 1]) * smooth(chin - 0.05, chin, v[:, 2])
    hands = lambda v: 0.6 * smooth(0.48, 0.52, abs(v[:, 0]))
    v, f = sculpt.lighter(body, who["budget"], lambda v: np.maximum(face(v), hands(v)))
    raw = sculpt.load(f"{name}_base")
    low = build.arrays(raw)[0][:, 2]
    back = lambda p: p / (kael.HEIGHT / np.ptp(low)) + [0, 0, low.min()]
    picture = f"{name}_three_quarter.jpg"
    head = lambda p: head_zone(p, chin)
    sights = [(Projection(f"{name}_face", raw, who["face"], picture, mirror=True), back, head),
              (Projection(f"{name}_body", raw, who["body"], picture, mirror=True), back, lambda p: 1 - head(p))]
    bpy.data.objects.remove(raw)
    look = textured(name, body, v, f, lambda c: 1 + 2.0 * face(c) + 0.5 * head(c) * (1 - face(c)) + 0.4 * (abs(c[:, 0]) > 0.5), sights,
                    lambda p: np.maximum(head(p), hand_zone(p)), double="skirt" in who)
    bones = skeleton(who)
    lines = kael.weight_lines(bones)
    solid = sculpt.load(f"{name}_base", kael.HEIGHT, clean=False)  # still has its inner walls, so it is watertight
    volume = Volume(*build.arrays(solid), lines, {b: kael.BLUR[b.removesuffix("_L").removesuffix("_R")] for b in lines}, gaps=1)
    bpy.data.objects.remove(solid)
    weigh = weigher(volume, who)
    bpy.data.objects.remove(body)
    full = rigging.make_mesh(f"{name}_LOD0", v, f, look[0], look[1], materials=[look[2]])
    levels = [full, sculpt.coarser(full, who["lods"][0], f"{name}_LOD1"), sculpt.far_model(f"{name}_LOD2", volume, who["lods"][1], look[3][::11], look[4][::11])]
    rig = rigging.armature(f"{name}_rig", {b: (np.multiply(h, k), np.multiply(t, k), up) for b, (h, t, up) in bones.items()})
    for o in levels:
        p, t, _ = rigging.read_mesh(o)
        w = weigh(p, sculpt.normals(p, t))
        sculpt.move(o, build.arrays(o)[0] * k)
        rigging.bind(o, rig, volume.names, w)
        print(o.name, len(t))
    look[2]["metres"] *= k
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(sculpt.CACHE / f"{name}_model.blend"))


def animate(name, only=None, looks=()):
    who, k = PEOPLE[name], PEOPLE[name]["height"] / kael.HEIGHT
    bpy.ops.wm.open_mainfile(filepath=str(sculpt.CACHE / f"{name}_model.blend"))
    rig = bpy.data.objects[f"{name}_rig"]
    person = Person(skeleton(who))
    told = {}
    for clip, (seconds, loop, pose, facts) in who["clips"].items():
        told[clip] = (seconds, loop, pose, {**facts, **({"speed": round(facts["speed"] * k, 3)} if "speed" in facts else {})})
        if only and clip not in only:
            continue
        reach = [0.0]

        def solve(t):
            p = {**STAND, **pose(t)}
            for s in "LR":  # sleeves and belts are thicker than Kael's
                aside = who["wide"] * np.clip(1 - np.max(p[f"aim{s}"]), 0, 1)
                p[f"hand{s}"] = np.add(p[f"hand{s}"], (aside, 0, 0.012 * aside / 0.045))
            turns, offset = person.solve(p)
            reach[0] = max(reach[0], person.short)
            return turns, np.multiply(offset, k)
        action = finish.key_clip(rig, clip, seconds, solve, "hips")
        if reach[0] > 0.012:
            print(f"{name} {clip}: a foot is {reach[0] * 100:.1f} cm out of reach")
        for azimuth in looks:
            finish.strip(rig, bpy.data.objects[f"{name}_LOD1"], clip, action, seconds, f"people/{name}", azimuth, target=(0, 0, 0.85 * k))
    if only:
        return
    palm = {s: (person.head[f"hand_{s}"] * 0.42 + person.tail[f"hand_{s}"] * 0.58) + person.palm[s] * 0.028 for s in "LR"}
    grip = lambda s: (f"hand_{s}", palm[s] * k, person.spread[s], person.way[f"hand_{s}"])
    sockets = finish.add_sockets(rig, {"hand_R": grip("R"), "hand_L": grip("L"), **{n: (b, np.multiply(at, k), y, z) for n, (b, at, y, z) in who.get("sockets", {}).items()}})
    finish.tell(rig, told)
    common.export([rig, *(bpy.data.objects[f"{name}_LOD{i}"] for i in range(3)), *sockets], name, animations=True)


if __name__ == "__main__":
    wanted = [a for a in sys.argv[1:] if a in PEOPLE]
    for name in wanted:
        if "--model" in sys.argv or not (sculpt.CACHE / f"{name}_model.blend").exists():
            model(name)
        if "--clips" in sys.argv:  # strips of frames to look at: --clips walk,talk 90,0
            clips, angles = sys.argv[sys.argv.index("--clips") + 1:][:2]
            animate(name, clips.split(","), [int(a) for a in angles.split(",")])
        else:
            animate(name)
