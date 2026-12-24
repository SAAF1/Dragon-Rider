"""Everybody but Kael: a sculpt, the picture it was made from, a portrait for those who are seen up close, and Kael's skeleton.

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
import faces
import finish
import hair
import kael
import people_clips
import sculpt
from creatures import build as rigging
from creatures.paint import Canvas, Noise, save, smooth, streaks, to_linear, to_srgb
from motion import STAND, Person
from photo import Camera, Projection, canvas_blur, matched
from weights import Volume

TEXTURE = 2048
# body and face: where the picture was taken from, found by photo.fitted(). The face has its own, because the sculpt's head is turned a little differently.
# portrait: the same for the close-up, seen from the body sculpt. bust: a sculpt of the head to join on, and how it lies on the body.
# crotch: heights between which the legs stop belonging together. skirt: hem and waist of a tunic. pouch: height from which things on the belt follow the hips only.
PEOPLE = {
    "villager_a": dict(height=1.82, budget=20000, lods=(7000, 1100), clips=people_clips.VILLAGER, wide=0.045, crotch=(0.67, 0.80), pouch=0.79, shift={"shoulder": (0.012, -0.012, 0.0)},
                       body=Camera(20.213, 1.9216, 0.2421, 2.5755, 2.2181, -0.0005, 0.0116),
                       face=Camera(18.2878, 7.4759, -0.5518, 2.5755, 2.2626, -0.0075, 0.0161, crop=(514, 145, 5)), chin=1.44),
    "villager_b": dict(height=1.68, budget=20000, lods=(7000, 1100), clips=people_clips.VILLAGER, wide=0.05, crotch=(0.60, 0.70), skirt=(0.70, 1.0), shift={},
                       body=Camera(17.0377, 3.8125, 0.2102, 2.5755, 2.2524, 0.0018, 0.0119),
                       face=Camera(21.1811, 7.9847, -1.1349, 2.5755, 2.2645, -0.0115, 0.0195, crop=(514, 145, 5)), chin=1.44),
    "astrid": dict(height=1.72, budget=24000, lods=(11000, 1190), clips=people_clips.RIDER, wide=0.0, crotch=(0.76, 0.84), shift={},
                   body=Camera(21.8544, 1.9202, -0.0458, 2.5755, 2.2531, 0.0015, 0.0075), chin=1.46, look=hair.ASTRID, extra=dict(dull=lambda p: (p[:, 1] > 0.05) & (p[:, 2] > 1.25) & (p[:, 2] < 1.42)),
                   bust=dict(scale=0.493103, pitch=-0.120193, at=(0, 0.004871, 1.492119), budget=24000, camera=Camera(17.3537, 0.9753, -0.7249, 1.8685, 1.7298, 0.0096, 0.0494),
                             leave=(0, 341, 150, 660))),
    "soren": dict(height=1.82, budget=32000, lods=(10000, 1190), clips=people_clips.RIDER, wide=0.0, crotch=(0.73, 0.81), shift={},
                  body=Camera(19.495, 2.9882, 0.0116, 2.5755, 2.2651, 0.0012, 0.0138), chin=1.47, look=hair.SOREN, extra=dict(comb=True),
                  portrait=Camera(18.8321, 8.7412, 0.1509, 0.534, 1.6854, 0.0028, 0.3792)),
    "halvard": dict(height=1.85, budget=34000, lods=(11000, 1190), clips=people_clips.ELDER, wide=0.045, crotch=(0.60, 0.68), skirt=(0.675, 0.93), pouch=0.80, beard=(1.27, 1.47),
                    shift={"knee": (0.012, -0.02, 0), "ankle": (0.014, -0.01, 0), "ball": (0.03, 0, 0), "toe_end": (0.035, 0, 0), "shoulder": (0.008, -0.012, 0)},
                    body=Camera(20.4269, 0.5407, 0.3004, 2.5755, 2.2312, -0.0035, 0.0118), chin=1.44, look=hair.HALVARD, hold=0.22,
                    portrait=Camera(21.6408, 0.4042, -0.7758, 0.534, 1.5868, -0.0077, 0.3768)),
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


def back_of_head(p):
    """1 on the hair behind the ears of a head that wears nothing."""
    return smooth(0.040, 0.062, p[:, 1]) * smooth(1.492, 1.510, p[:, 2]) * (abs(p[:, 0]) < 0.11)


def flattened(obj, centre=(0, 0.03, 1.60), near=0.12, deep=0.012):
    """Lay the flakes that the generator left on the back of a head down on the outline they stand on."""
    from scipy.spatial import cKDTree
    v, f = build.arrays(obj)
    out = v - centre
    r = np.linalg.norm(out, axis=1)
    way = out / r[:, None]
    some = np.flatnonzero((v[:, 1] > 0.02) & (v[:, 2] > 1.475) & (abs(v[:, 0]) < 0.11) & (r < 0.14))
    tree = cKDTree(way[some])
    beside = tree.query_ball_point(way[some], near)
    outline = np.array([np.percentile(r[some][k], 70) for k in beside])
    for _ in range(2):
        outline = np.array([outline[k].mean() for k in beside])
    under = outline - r[some]
    calm = outline - np.sign(under) * np.maximum(abs(under) - deep, 0)
    share = back_of_head(v[some])
    r2 = r.copy()
    r2[some] = r[some] * (1 - share) + calm * share
    v2 = way * r2[:, None] + centre
    sculpt.move(obj, v2)
    a, b, c = v2[f].transpose(1, 0, 2)
    away = (np.cross(b - a, c - a) * way[f].mean(1)).sum(1)
    turned = (back_of_head(v[f].mean(1)) > 0.5) & (away < 0)
    print(f"{obj.name}: {turned.sum()} triangles of folds left out at the back of the head")
    sculpt.delete_faces(obj, turned)


def combed(p, n, noise, crown=(0.0, 0.045, 1.70)):
    """Strands from the crown down over the back of a head: -1..1, and how light each lock is."""
    down = p - crown
    flow = down - (down * n).sum(1, keepdims=True) * n
    flow /= np.maximum(np.linalg.norm(flow, axis=1, keepdims=True), 1e-6)
    bend = 0.35 * noise(p, 0.03, 2)[:, None] * np.cross(n, flow)
    flow = (flow + bend) / np.linalg.norm(flow + bend, axis=1, keepdims=True)
    fine = streaks(noise, p, flow, 0.0011, 0.022)
    lock = streaks(noise, p, flow, 0.0055, 0.045, offset=31.0)
    even = lambda x: np.clip(x / max(2 * x.std(), 1e-6), -1, 1)
    return even(fine), even(lock)


def textured(name, sculpted, v, f, share, sights, skin_zone, double=False, look=None, **extra):
    """Unwrap, carry over the sculpt's surface, and lay the pictures on it.

    sights: [(projection, how to get to its space, zone(p) 0..1)], the best first."""
    uv, n, baked = sculpt.surface(name, sculpted, v, f, share, TEXTURE, near=sculpt.LIMBS_APART)
    canvas = Canvas(TEXTURE, v, n, f, uv)
    rows = lambda image: image[canvas.mask]
    p, noise = canvas.p, Noise(5)
    base = np.clip(to_srgb(rows(baked["DIFFUSE"])), 0, 1)
    photo, trust = np.zeros_like(base), np.zeros(len(p))
    face = smooth(0.0, -0.03, p[:, 1]) * skin_zone(p) * (p[:, 2] > 1.3)
    pale = lambda c: smooth(0.30, 0.42, c[:, 0]) * smooth(0.05, 0.10, c[:, 0] - c[:, 1]) * smooth(0.56, 0.66, c[:, 2] / np.maximum(c[:, 0], 0.05))
    tone = pale(base) * skin_zone(p)
    seen_at = None
    for projection, back, zone in sights:
        views = projection.look(back(p), canvas.n, 0.006 + 0.02 * face)
        seen_at = views[0][2] if seen_at is None else seen_at
        if len(views) == 2:  # near its own outline a view gives way to the other one, if that looks straight at the place
            (c1, t1, at1), (c2, t2, at2) = views
            t1, t2 = (t1 * (1 - smooth(0.25, 0.55, t2) * (1 - smooth(0.15, 0.5, t1))), t2)
            views = [(c1, t1, at1), (c2, t2, at2)]
        for colour, t, _ in views:
            t = (t * (1 - face) + smooth(0.0, 0.18, t) * face) * zone(p)
            t = t * (1 - pale(colour) * (1 - pale(base)) * (1 - np.maximum(skin_zone(p), hand_zone(p))))  # nor is cloth skin
            t = t * (1 - tone * (colour[:, 2] > colour[:, 0] - 0.03))  # the backdrop is bluish, skin never is
            t = np.minimum(canvas_blur(canvas, t, 5), smooth(0, 0.3, t)) * (1 - trust)
            photo = (photo * trust[:, None] + colour * t[:, None]) / np.maximum(trust + t, 1e-6)[:, None]
            trust = trust + t
    # What no camera saw well is still better seen badly than made up
    for projection, back, zone in sights[:1]:
        for colour, t, _ in projection.look(back(p), canvas.n, 0.026, loose=True):
            t = t * zone(p) * skin_zone(p) * (colour[:, 2] < colour[:, 0] + 0.02)
            t = np.minimum(canvas_blur(canvas, t, 4), t) * (1 - trust)
            photo = (photo * trust[:, None] + colour * t[:, None]) / np.maximum(trust + t, 1e-6)[:, None]
            trust = trust + t
    if "dull" in extra:  # a pale patch that the generator left on the cloth
        odd = extra["dull"](p) & (base.mean(1) > 0.30)
        base[odd] = base[extra["dull"](p) & ~odd].mean(0)
    calm = matched(base, photo, trust, p, tone, near=1500, tint=0.05)
    if (p[:, 2] > 1.42).any() and trust[p[:, 2] > 1.42].max() > 0.6:  # hair and beard: go by what is close
        top = p[:, 2] > 1.42
        calm[top] = matched(base[top], photo[top], trust[top], p[top], tone[top], near=120, tint=0.05)
    # Skin follows the skin that the camera saw, not the gloves and sleeves beside it
    for part in (p[:, 2] > 1.3, p[:, 2] <= 1.3):
        seen = part & (tone > 0.5) & (trust > 0.6)
        if seen.sum() > 500:
            by = np.log(np.median(photo[seen], 0) + 0.05) - np.log(np.median(base[seen], 0) + 0.05)
            own = np.clip(np.exp(np.log(base + 0.05) + by) - 0.05, 0.02, 1)
            calm = np.where(part[:, None], calm * (1 - tone[:, None]) + own * tone[:, None], calm)
    worn = 1 + 0.12 * noise(p, 0.022, 3) + 0.08 * noise(p, 0.004, 2)
    calm = calm * worn[:, None]
    colour = calm * (1 - trust[:, None]) + photo * trust[:, None]
    # Deep shade is redder in the picture than it should be once it is lit
    cool = np.stack([colour[:, 0], np.maximum(colour[:, 1], 0.64 * colour[:, 0]), np.maximum(colour[:, 2], 0.52 * colour[:, 0])], 1)
    lit = (face * smooth(1.52, 1.54, p[:, 2]) * smooth(0.62, 0.45, colour[:, 0]))[:, None]
    colour = colour * (1 - lit) + cool * lit
    comb = strand = np.zeros(len(p))
    if "comb" in extra:  # the pictures show the front of the hair only
        above_ear = smooth(-0.045, -0.015, p[:, 1]) * smooth(1.585, 1.605, p[:, 2])
        comb = np.maximum(back_of_head(p), above_ear) * (1 - np.clip(2 * pale(colour), 0, 1)) * (1 - smooth(0.3, 0.7, trust))
        fine, lock = combed(p, canvas.n, noise)
        strand = 0.6 * fine + 0.4 * lock
        blend = lambda x, wide: np.stack([canvas_blur(canvas, x[:, k], wide) for k in range(3)], 1)
        pictured = (trust > 0.7) & (p[:, 2] > 1.61) & (pale(colour) < 0.2)
        hue = np.median(colour[pictured], 0) * 0.65 + blend(colour, 40) * 0.35
        colour = colour * (1 - comb[:, None]) + hue * (1 + 0.30 * fine + 0.18 * lock)[:, None] * comb[:, None]
    wet = gloss = bulge = brow = np.zeros(len(p))
    if look:
        on_face = face > 0.5
        around = np.stack([canvas_blur(canvas, colour[:, k], 45) for k in range(3)], 1)
        painted, brow = hair.thinned(seen_at, colour, np.maximum(around, colour), look)
        painted, wet, gloss, bulge = hair.eyes(seen_at, painted, noise, look)
        colour = np.where(on_face[:, None], painted, colour)
        wet, gloss, bulge, brow = (x * on_face for x in (wet, gloss, bulge, brow))
    skin = np.clip(canvas_blur(canvas, pale(colour) * skin_zone(p), 3), 0, 1)
    skin = skin * smooth(0.25, 0.6, rows(baked["AO"])[:, 0])  # light that scatters would make the hollow sockets glow red
    skin = skin * (1 - wet)

    r, g, b = np.maximum(colour, 0.01).T
    metal = np.clip(rows(baked["ROUGHNESS"])[:, 1], 0, 1)
    grey = colour @ (0.3, 0.59, 0.11)
    fine = grey - canvas_blur(canvas, grey, 5)
    rough = np.clip(metal, 0.5, 0.92) + 0.08 * noise(p, 0.012, 3) - 0.6 * np.clip(fine, -0.1, 0.1)
    # Oily along the forehead, nose and chin, drier on the cheeks, moist lips
    middle = np.exp(-(p[:, 0] / 0.017) ** 2) * face
    lips = smooth(0.045, 0.085, (r - g) - canvas_blur(canvas, r - g, 40)) * face * (p[:, 2] < 1.53) * (abs(p[:, 0]) < 0.035)
    rough = rough * (1 - skin) + (0.61 - 0.09 * middle - 0.15 * lips + 0.06 * noise(p, 0.0012, 2) + 0.05 * noise(p, 0.012, 2)) * skin
    rough = rough * (1 - wet) + (0.38 - 0.32 * gloss) * wet
    depth = 0.0012 * np.clip(fine, -0.12, 0.12) * trust * (1 - 0.6 * skin) + 0.00022 * strand * comb
    flat = rows(baked["NORMAL"])
    flat = flat + (np.array([0.5, 0.5, 1.0]) - flat) * 0.85 * comb[:, None]
    bumps = sculpt.relief(flat, canvas.normal_map(canvas.n - canvas.slope(depth) * (1 - wet)[:, None] - canvas.slope(bulge) * wet[:, None])[canvas.mask])
    bumps = bumps + (np.array([0.5, 0.5, 1.0]) - bumps) * (0.75 * brow)[:, None]  # sculpted brows are raised slabs
    hollow = np.clip(rows(baked["AO"])[:, 0] * 1.1, 0, 1)
    hollow = hollow + (0.85 + 0.15 * strand - hollow) * 0.8 * comb
    rough = rough * (1 - comb) + (0.66 - 0.08 * strand) * comb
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
        if "beard" in who:  # its tip rests on the chest
            low, high = who["beard"]
            hair_ = smooth(-0.105, -0.12, v[:, 1]) * smooth(0.10, 0.08, abs(v[:, 0])) * smooth(low - 0.02, low, v[:, 2])
            share = np.clip((v[:, 2] - low) / (high - low), 0, 1)
            hangs = np.eye(len(names))[column["head"]] * (0.3 + 0.7 * share)[:, None] + np.eye(len(names))[column["spine_03"]] * (0.7 - 0.7 * share)[:, None]
            w = w * (1 - hair_[:, None]) + hangs * hair_[:, None]
        if "bust" in who:  # the join lies inside the scarf, so everything above it can be stiff
            stiff = smooth(-0.01, 0.015, scarf(v))[:, None]
            w = w * (1 - stiff) + np.eye(len(names))[column["head"]] * stiff
        return rigging.trim(w)
    return weigh


def scarf(p):
    """Height above the sloping line where Astrid's neck comes out of her scarf."""
    return p[:, 2] - 1.462 - 0.25 * p[:, 1]


def drop_strays(obj, thick=0.006):
    """Loose hairs come out of the generator as ragged little tubes. hair.py makes better ones."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    v, f = build.arrays(obj)
    tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
    a, b, c = v[f].transpose(1, 0, 2)
    n = np.cross(b - a, c - a)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    c = (a + b + c) / 3
    where = ((abs(c[:, 0]) > 0.060) & (c[:, 2] > 1.42) & (c[:, 2] < np.where(c[:, 1] < -0.012, 1.58, 1.515)) & (c[:, 1] < 0.03)) | (c[:, 2] > 1.68)
    below_ears = where & (c[:, 2] < 1.515)
    thin = where & np.array([tree.ray_cast(Vector(p - q * 0.0003), Vector(-q), 0.013 if below else thick)[0] is not None for p, q, below in zip(c, n, below_ears)])
    sculpt.delete_faces(obj, thin)
    sculpt.sculpts.drop_crumbs(obj, 0.0008)


def headgear(name, who, body):
    """Take the head off the body and put the bust's in its place. Where one ends and the other begins is told by colour: skin and hair are much lighter than scarf and leather."""
    bust = who["bust"]
    head = sculpt.load(f"{name}_head_base")
    v, _ = build.arrays(head)
    c, s = np.cos(bust["pitch"]), np.sin(bust["pitch"])
    sculpt.move(head, v @ np.array([[1, 0, 0], [0, c, s], [0, -s, c]]) * bust["scale"] + bust["at"])

    def light(obj):
        v, f = build.arrays(obj)
        bright = sculpt.sculpts.vertex_colours(obj)[:, :3].mean(1)[f].mean(1) > 0.33
        centre = v[f].mean(1)
        bright |= (centre[:, 2] > 1.495) | ((scarf(centre) > 0.004) & (abs(centre[:, 0]) < 0.055) & (centre[:, 1] < 0.07))  # bun, and the neck in the shade
        f = sculpt.sculpts.welded(v, f)[1][f]
        return sculpt.sculpts.tidy((bright & (centre[:, 2] > 1.42) & (abs(centre[:, 0]) < 0.13)) | (centre[:, 2] > 1.50), f, 400), centre
    is_head, centre = light(body)
    sculpt.delete_faces(body, is_head | (centre[:, 2] > 1.50))
    sculpt.sculpts.drop_crumbs(body, 0.0002)
    drop_strays(head)
    is_head, centre = light(head)
    # A little of the bust's own scarf goes along, pulled in, so that no gap shows inside the body's
    from scipy.spatial import cKDTree
    near = cKDTree(centre[is_head]).query(centre)[0]
    keep = is_head | ((near < 0.03) & (scarf(centre) < 0.01) & (np.hypot(centre[:, 0], centre[:, 1] - 0.03) < 0.085))
    kept_head = centre[is_head]
    sculpt.delete_faces(head, ~keep | (centre[:, 2] < 1.41))
    v, _ = build.arrays(head)
    far = cKDTree(kept_head).query(v)[0]
    v[:, :2] -= (v[:, :2] - [0, 0.03]) * (0.18 * smooth(0.002, 0.02, far) * (scarf(v) < 0.02))[:, None]
    sculpt.move(head, v)
    sculpt.sculpts.drop_crumbs(head, 0.0008)
    return head


def model(name):
    who, k = PEOPLE[name], PEOPLE[name]["height"] / kael.HEIGHT
    common.fresh()
    body, chin = sculpt.load(f"{name}_base", kael.HEIGHT), who["chin"]
    if "comb" in who.get("extra", {}):
        flattened(body)
    if "skirt" in who:
        one_layer(body, who["skirt"][0] + 0.012, who["skirt"][1])
    face = lambda v: smooth(0.02, -0.03, v[:, 1]) * smooth(chin - 0.05, chin, v[:, 2])
    hands = lambda v: 0.6 * smooth(0.48, 0.52, abs(v[:, 0]))
    zone = lambda p: np.maximum(head(p), hand_zone(p))
    raw = sculpt.load(f"{name}_base")
    low = build.arrays(raw)[0][:, 2]
    back = lambda p: p / (kael.HEIGHT / np.ptp(low)) + [0, 0, low.min()]
    head = lambda p: head_zone(p, chin)
    picture, portrait = f"{name}_three_quarter.jpg", f"{name}_head_three_quarter.jpg"
    whole = Projection(f"{name}_body", raw, who["body"], picture, mirror=True)
    parts, hairs = [], None  # (object, triangles, which of them to keep, sights, share of the texture)
    if "bust" in who:
        bust = who["bust"]
        top = headgear(name, who, body)
        c, s = np.cos(bust["pitch"]), np.sin(bust["pitch"])
        turn = np.array([[1, 0, 0], [0, c, s], [0, -s, c]])
        own = sculpt.load(f"{name}_head_base")
        near = Projection(f"{name}_head", own, bust["camera"], portrait, mirror=True, margin=10, leave=bust["leave"])
        bpy.data.objects.remove(own)
        parts.append((f"{name}_head", top, bust["budget"], face, [(near, lambda p: (p - bust["at"]) / bust["scale"] @ turn.T, lambda p: np.ones(len(p)))], lambda c: 1 + 2.2 * face(c)))
        points, faces, facing = hair.strands(near, bust["scale"], who["look"])
        hairs = points @ turn * bust["scale"] + bust["at"], faces, facing @ turn
        sights = [(whole, back, lambda p: np.ones(len(p)))]
    else:
        close = (Projection(f"{name}_portrait", raw, who["portrait"], portrait, mirror=True, margin=13, hold=who.get("hold", 0.14)) if "portrait" in who else
                 Projection(f"{name}_face", raw, who["face"], picture, mirror=True))
        sights = [(close, back, head), (whole, back, lambda p: 1 - head(p))]
    bpy.data.objects.remove(raw)
    grow = 3.0 if "portrait" in who else 2.0
    parts.append((f"{name}_body" if parts else name, body, who["budget"], lambda v: np.maximum(face(v), hands(v)), sights,
                  lambda c: 1 + grow * face(c) + 0.5 * head(c) * (1 - face(c)) + 0.4 * (abs(c[:, 0]) > 0.5)))
    done = []  # (vertices, triangles, uvs, normals, material, points, colours)
    for i, (label, obj, budget, detail, seen, share) in enumerate(parts):
        v, f = sculpt.lighter(obj, budget, detail)
        done.append((v, f, *textured(label, obj, v, f, share, seen, hand_zone if i else (lambda p: zone(p) * smooth(-0.008, 0.008, scarf(p))) if "bust" in who else zone, double="skirt" in who, look=who.get("look") if i == 0 else None, **who.get("extra", {}))))
        bpy.data.objects.remove(obj)
    start = np.cumsum([0, *(len(d[0]) for d in done)])
    v, f = np.concatenate([d[0] for d in done]), np.concatenate([d[1] + k_ for d, k_ in zip(done, start)])
    uv, n, slot = np.concatenate([d[2] for d in done]), np.concatenate([d[3] for d in done]), np.repeat(np.arange(len(done)), [len(d[1]) for d in done])
    materials, texels, colours = [d[4] for d in done], np.concatenate([d[5] for d in done]), np.concatenate([d[6] for d in done])
    bones = skeleton(who)
    lines = kael.weight_lines(bones)
    solid = sculpt.load(f"{name}_base", kael.HEIGHT, clean=False)  # still has its inner walls, so it is watertight
    volume = Volume(*build.arrays(solid), lines, {b: kael.BLUR[b.removesuffix("_L").removesuffix("_R")] for b in lines}, gaps=1)
    bpy.data.objects.remove(solid)
    weigh = weigher(volume, who)
    full = rigging.make_mesh(f"{name}_LOD0", v, f, uv, n, material_ids=slot, materials=materials)
    levels = [full, sculpt.coarser(full, who["lods"][0], f"{name}_LOD1"), sculpt.far_model(f"{name}_LOD2", volume, who["lods"][1], texels[::11], colours[::11])]
    if hairs:
        dark = bpy.data.materials.new("hair")
        dark.use_nodes, dark.use_backface_culling = True, False
        dark.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = common.srgb("#4a3529")
        dark.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.75
        points, faces, facing = hairs
        bpy.data.objects.remove(full)
        levels[0] = rigging.make_mesh(f"{name}_LOD0", np.concatenate([v, points]), np.concatenate([f, faces + len(v)]), np.concatenate([uv, np.zeros((len(faces), 3, 2))]),
                                      np.concatenate([n, facing]), material_ids=np.r_[slot, np.full(len(faces), len(done))], materials=[*materials, dark])
    rig = rigging.armature(f"{name}_rig", {b: (np.multiply(h, k), np.multiply(t, k), up) for b, (h, t, up) in bones.items()})
    for o in levels:
        p, t, _ = rigging.read_mesh(o)
        w = weigh(p, sculpt.normals(p, t))
        sculpt.move(o, build.arrays(o)[0] * k)
        rigging.bind(o, rig, volume.names, w)
        print(o.name, len(t))
    for made in materials:
        made["metres"] *= k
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
    common.export([rig, *faces.open_up(name), *(bpy.data.objects[f"{name}_LOD{i}"] for i in range(3)), *sockets], name, animations=True)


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
