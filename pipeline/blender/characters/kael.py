"""Kael: the body sculpt with the head of the bust sculpt, on a humanoid skeleton.

    .venv/bin/python pipeline/blender/characters/kael.py [--model] [--clean] [--clips walk,run 90,0]

The model stage (mesh, textures, skeleton, weights) is kept in .cache/characters; --model builds it again.
"""
import sys
from pathlib import Path

import bpy
import numpy as np
from scipy.spatial import cKDTree

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import build_dragon as build
import common
import faces
import finish
import hair
import sculpt
from creatures import build as rigging
from creatures.paint import Canvas, Noise, smooth, to_linear, to_srgb
from kael_clips import CLIPS
from motion import Person
from photo import Camera, Projection, canvas_blur, matched
from weights import Volume

HEIGHT = 1.70
# The bust, moved onto the body's own head by matching the surfaces of the two (within 2 mm)
BUST_SCALE, BUST_PITCH, BUST_AT = 0.48563, -0.0022827, (0, 0.017729, 1.482417)
# Where the pictures in art_bible/turnarounds were taken from, found from a dozen matching points each
BUST_CAMERA = Camera(22.6615, 2.3254, -1.4128, 1.8685, 1.7249, -0.0147, 0.0391)
BODY_CAMERA = Camera(21.1698, 2.8398, -0.0079, 2.5755, 2.2241, 0.0006, 0.0113)
BUDGET = {"head": 23000, "body": 27000}
LODS = (12000, 1190)
TEXTURE = 2048

L = {  # Joints on the left side (+x). Kael faces -y.
    "hips": (0, 0.03, 0.93), "spine_01": (0, 0.04, 1.02), "spine_02": (0, 0.045, 1.14), "spine_03": (0, 0.055, 1.27),
    "neck": (0, 0.055, 1.425), "head": (0, 0.035, 1.505), "crown": (0, 0.03, 1.70),
    "clavicle": (0.03, 0.045, 1.385), "shoulder": (0.172, 0.062, 1.352), "elbow": (0.342, 0.050, 1.158), "wrist": (0.500, -0.042, 0.990),
    "knuckle": (0.550, -0.078, 0.932), "finger": (0.570, -0.087, 0.895), "tip": (0.584, -0.093, 0.857),
    "thumb": (0.503, -0.078, 0.965), "thumb_mid": (0.506, -0.108, 0.930), "thumb_tip": (0.510, -0.124, 0.900),
    "hip": (0.095, 0.03, 0.885), "knee": (0.113, 0.028, 0.480), "ankle": (0.122, 0.085, 0.095), "ball": (0.126, -0.065, 0.030), "toe_end": (0.130, -0.150, 0.028),
}
LIMBS = (  # bone, from, to, parent
    ("clavicle", "clavicle", "shoulder", "spine_03"), ("upper_arm", "shoulder", "elbow", "clavicle"), ("forearm", "elbow", "wrist", "upper_arm"),
    ("forearm_twist", "forearm_mid", "wrist", "forearm"), ("hand", "wrist", "knuckle", "forearm"),
    ("fingers_01", "knuckle", "finger", "hand"), ("fingers_02", "finger", "tip", "fingers_01"),
    ("thumb_01", "thumb", "thumb_mid", "hand"), ("thumb_02", "thumb_mid", "thumb_tip", "thumb_01"),
    ("thigh", "hip", "knee", "hips"), ("shin", "knee", "ankle", "thigh"), ("foot", "ankle", "ball", "shin"), ("toe", "ball", "toe_end", "foot"),
)
BLUR = {"hips": 0.045, "spine_01": 0.04, "spine_02": 0.04, "spine_03": 0.04, "neck": 0.022, "head": 0.015, "clavicle": 0.04, "upper_arm": 0.034,
        "forearm": 0.026, "forearm_twist": 0.03, "hand": 0.014, "fingers_01": 0.008, "fingers_02": 0.008, "thumb_01": 0.009, "thumb_02": 0.008,
        "thigh": 0.042, "shin": 0.03, "foot": 0.022, "toe": 0.016}


def skeleton():
    """{bone: (head, tail, parent)}"""
    at = {k: np.array(p, float) for k, p in L.items()}
    at["forearm_mid"] = (at["elbow"] + at["wrist"]) / 2
    spine = ["hips", "spine_01", "spine_02", "spine_03", "neck", "head", "crown"]
    bones = {"root": ((0, 0, 0), (0, 0, 0.12), None)}
    bones |= {b: (at[b], at[after], "root" if b == "hips" else spine[i - 1]) for i, (b, after) in enumerate(zip(spine, spine[1:]))}
    for side, mirror in (("L", 1), ("R", -1)):
        for bone, a, b, parent in LIMBS:
            bones[f"{bone}_{side}"] = (at[a] * [mirror, 1, 1], at[b] * [mirror, 1, 1], parent if parent in bones else f"{parent}_{side}")
    return bones


def weight_lines(bones):
    """Where weights.Volume measures from: {bone: [(start, end), ...]}"""
    lines = {b: [(h, t)] for b, (h, t, _) in bones.items() if b != "root"}
    for side in (1, -1):  # ribs and pelvis are wider than their bones
        lines["spine_03"] += [((0.05 * side, 0.05, 1.29), (0.11 * side, 0.05, 1.31))]
        lines["spine_02"] += [((0.03 * side, 0.03, 1.17), (0.09 * side, 0.03, 1.19))]
        lines["hips"] += [((0.03 * side, 0.05, 0.95), (0.10 * side, 0.05, 0.965))]
        name = "LR"[side < 0]
        lines[f"forearm_{name}"] = [(bones[f"forearm_{name}"][0], bones[f"forearm_twist_{name}"][0])]
        a, b = np.array([0.50 * side, -0.02, 0.975]), np.array([0.535 * side, -0.045, 0.925])
        lines[f"hand_{name}"] += [(a, b)]
    return lines


def collar(p):
    """Height above the sloping plane where the bust's head meets the body: over the scarf in front, under the helmet's rim behind."""
    return p[:, 2] - 1.464 - 0.37 * p[:, 1]


def joined_sculpt():
    body, head = sculpt.load("kael_base", HEIGHT), sculpt.load("kael_head_base")
    body = sculpt.mended(body, (0.05, 0.14), (1.16, 1.29))  # beside the strap on the left of the chest
    v, _ = build.arrays(head)
    c, s = np.cos(BUST_PITCH), np.sin(BUST_PITCH)
    sculpt.move(head, v @ np.array([[1, 0, 0], [0, c, s], [0, -s, c]]) * BUST_SCALE + BUST_AT)

    v, f = build.arrays(body)
    c = v[f].mean(1)
    # Both sculpts have the hanging chin strap. The body's lies on its own collar, so that one stays, tucked in under the bust's ear flap
    strap = (c[:, 0] < -0.06) & (c[:, 0] > -0.105) & (c[:, 1] < -0.01)
    sculpt.delete_faces(body, collar(c) > np.where(strap, 0.022, 0))
    v, _ = build.arrays(body)
    loose = (v[:, 0] < -0.055) & (v[:, 0] > -0.11) & (v[:, 1] < -0.005) & (v[:, 2] > 1.40)
    top = v[loose & (v[:, 2] > 1.455)].mean(0)
    v[loose, :2] += ((-0.064, -0.030) - top[:2]) * smooth(1.408, 1.455, v[loose, 2])[:, None]
    sculpt.move(body, v)

    v, f = build.arrays(head)
    c = v[f].mean(1)
    up, out = collar(c), np.hypot(c[:, 0], c[:, 1] - 0.03)
    keep = (up > -0.004) | ((up > -0.022) & (c[:, 1] > 0.03)) | ((out < 0.052) & (up > -0.05))
    keep &= ~((c[:, 0] < -0.050) & (c[:, 0] > -0.077) & (c[:, 1] < -0.036) & (c[:, 1] > -0.066) & (c[:, 2] < 1.447))  # its chin strap
    sculpt.delete_faces(head, ~keep)
    # What is left of the bust's collar slides down inside the body's, so the join stays hidden when the head turns
    v, _ = build.arrays(head)
    tuck = np.clip(-collar(v) / 0.02, 0, 1) * np.clip(v[:, 1] / 0.03, 0, 1)
    v[:, :2] -= (v[:, :2] - [0, 0.03]) * (0.16 * tuck)[:, None]
    sculpt.move(head, v)
    return body, head


def ridges(sculpted):
    """How far each point of a sculpt stands out over its surroundings some 5 mm wide, in metres."""
    from scipy.sparse import coo_matrix
    v, f = build.arrays(sculpted)
    a, b = f[:, [0, 1, 2]].ravel(), f[:, [1, 2, 0]].ravel()
    near = coo_matrix((np.ones(2 * len(a)), (np.r_[a, b], np.r_[b, a])), (len(v), len(v))).tocsr()
    near.data[:] = 1
    share = 1 / np.maximum(np.asarray(near.sum(1)).ravel(), 1)
    length = np.linalg.norm(v[a] - v[b], axis=1).mean()
    soft = v
    for _ in range(int(np.clip((0.0045 / length) ** 2, 3, 60))):
        soft = 0.3 * soft + 0.7 * (near @ soft) * share[:, None]
    return v, ((v - soft) * sculpt.normals(v, f)).sum(1)


def rubbed(p, colour, sculpted, skin, noise, scarf):
    """Leather loses its dye where it rubs: along edges, straps and folds. The scarf is rust red wool, a tone brighter than the coat."""
    v, out = ridges(sculpted)
    far, i = cKDTree(v).query(p, k=4)
    out = (out[i] / (far + 1e-4)).sum(1) / (1 / (far + 1e-4)).sum(1)
    r, g, b = np.maximum(colour, 0.01).T
    # The scarf fills the V between the collars
    inside = np.minimum(0.007 + 0.55 * (p[:, 2] - 1.345), np.where(p[:, 0] < 0, 0.050, 0.062)) - abs(p[:, 0] - 0.003)
    wool = smooth(-0.001, 0.003, inside) * smooth(1.340, 1.347, p[:, 2]) * smooth(0.03, 0.015, p[:, 1]) * scarf
    leather = (1 - skin) * (1 - wool) * smooth(0.62, 0.5, r)
    level = np.percentile(out[leather > 0.5], 90)
    edge = leather * smooth(0.2 * level, 1.7 * level, out + 0.6 * level * noise(p, 0.007, 3)) * (0.75 + 0.4 * noise(p, 0.05, 2)).clip(0, 1)
    pale = np.clip(colour * 1.5 + [0.12, 0.075, 0.045], 0, 0.62)
    colour = colour * (1 + 0.14 * (leather * smooth(0.90, 0.95, p[:, 2]))[:, None])  # the coat a little lighter than the trousers
    colour = colour * (1 - 0.62 * edge[:, None]) + pale * 0.62 * edge[:, None]
    grey = (colour @ (0.3, 0.59, 0.11))[:, None]
    red = np.clip(np.array([0.40, 0.225, 0.185]) * np.clip(0.4 + 0.6 * grey / max(float(np.median(grey[wool > 0.5])) if scarf else 1, 0.05), 0.45, 1.25), 0, 0.6)
    print(f"  rubbed {edge.mean():.1%}, wool {wool.mean():.1%}")
    return colour * (1 - wool[:, None]) + red * wool[:, None], edge, wool


def textured(name, sculpted, v, f, share, projection, back, skin_zone, red):
    """Unwrap one part, carry over the sculpt's surface, and lay the picture on it. back() goes to the space of the picture's camera.

    red: how much redder than leather the generator painted skin."""
    uv, n, baked = sculpt.surface(name, sculpted, v, f, share, TEXTURE, near=sculpt.LIMBS_APART)
    canvas = Canvas(TEXTURE, v, n, f, uv)
    rows = lambda image: image[canvas.mask]
    p, noise = canvas.p, Noise(5)
    base = np.clip(to_srgb(rows(baked["DIFFUSE"])), 0, 1)
    views = projection.look(back(p), canvas.n)
    face = smooth(0.028, 0.015, p[:, 1]) * skin_zone(p)
    # On her face the generator's paint must not show through at all, so any view at all wins over it, and the true one over the mirrored one
    trusts = [t * (1 - face) + smooth(0.0, 0.18, t) * face for _, t, _ in views]
    # Pixel-sized steps in how far the picture is trusted would show as edges
    trusts = [np.minimum(canvas_blur(canvas, t, 5), smooth(0, 0.3, t)) for t in trusts]
    photo, trust = views[0][0], trusts[0]
    for (colour, _, _), t in zip(views[1:], trusts[1:]):
        t = t * (1 - trust)
        photo = (photo * trust[:, None] + colour * t[:, None]) / np.maximum(trust + t, 1e-6)[:, None]
        trust = trust + t
    skinny = smooth(*red, base[:, 0] - base[:, 1]) * skin_zone(p)
    calm = matched(base, photo, trust, p, skinny)
    # Where no camera looked, uneven dye and wear keep the leather from looking like plastic
    worn = 1 + 0.16 * noise(p, 0.022, 3) + 0.10 * noise(p, 0.004, 2)
    calm = calm * np.where(skinny > 0.5, 1 + 0.04 * noise(p, 0.006, 3), worn)[:, None]
    colour = calm * (1 - trust[:, None]) + photo * trust[:, None]
    # Light from all sides washes out freckles and lines, so they are laid on a little stronger than in the picture
    on_skin = smooth(0.30, 0.42, colour[:, 0]) * smooth(0.055, 0.10, colour[:, 0] - colour[:, 1]) * skin_zone(p) * trust
    soft = [np.stack([canvas_blur(canvas, colour[:, k], s) for k in range(3)], 1) for s in (6, 30)]
    colour = colour + on_skin[:, None] * np.clip(0.4 * (colour - soft[0]) + 0.12 * (soft[0] - soft[1]), -0.04, 0.04)
    wet = gloss = bulge = brow = np.zeros(len(p))
    if name == "kael_head":
        around = np.stack([canvas_blur(canvas, colour[:, k], 45) for k in range(3)], 1)
        colour, brow = hair.thinned(views[0][2], colour, np.maximum(around, colour))
        colour, wet, gloss, bulge = hair.eyes(views[0][2], colour, noise)

    r, g, b = np.maximum(colour, 0.01).T
    if name.startswith("kael"):
        bare = np.maximum(smooth(0.30, 0.42, r) * smooth(0.055, 0.10, r - g) * skin_zone(p), wet)
        colour, edge, wool = rubbed(p, colour, sculpted, bare, noise, name == "kael_body")
    else:
        edge = wool = np.zeros(len(p))
    r, g, b = np.maximum(colour, 0.01).T
    skin = smooth(0.30, 0.42, r) * smooth(0.055, 0.10, r - g) * skin_zone(p)
    skin = canvas_blur(canvas, skin, 2) * (1 - wool)
    brass = (1 - edge) * smooth(0.77, 0.84, g / r) * smooth(0.80, 0.70, b / r) * smooth(0.30, 0.42, r) * (1 - smooth(0.02, 0.2, skin_zone(p)))
    glass = np.zeros(len(p))
    rough = np.clip(rows(baked["ROUGHNESS"])[:, 1], 0.42, 0.9)
    grey = colour @ (0.3, 0.59, 0.11)
    fine = grey - canvas_blur(canvas, grey, 5)
    rough = rough + 0.10 * noise(p, 0.012, 3) - 0.8 * np.clip(fine, -0.1, 0.1) * (1 - edge)
    rough = rough * (1 - wool) + 0.95 * wool
    if name.startswith("kael_head"):
        glass = smooth(1.588, 1.60, p[:, 2]) * smooth(-0.055, -0.065, p[:, 1]) * smooth(0.80, 0.88, b / r)
        # Oily along the forehead, nose and chin, drier on the cheeks, moist lips
        middle = np.exp(-(p[:, 0] / 0.017) ** 2)
        lips = smooth(0.045, 0.085, (r - g) - canvas_blur(canvas, r - g, 40)) * (abs(p[:, 2] - 1.487) < 0.016) * (p[:, 1] < -0.05)
        oily = 0.60 - 0.10 * middle - 0.17 * lips + 0.07 * noise(p, 0.0012, 2) + 0.05 * noise(p, 0.012, 2)
        rough = rough * (1 - skin) + oily * skin
        rough, skin = rough * (1 - wet) + (0.38 - 0.32 * gloss) * wet, skin * (1 - wet)
    else:
        rough = rough * (1 - skin) + 0.6 * skin
    rough = rough * (1 - 0.35 * brass) * (1 - glass) + 0.07 * glass

    # Fine relief: what is darker than its surroundings lies deeper (stitches, creases, pores), plus pores finer than the picture shows
    depth = 0.0011 * np.clip(fine, -0.12, 0.12) * trust * (1 - 0.55 * skin) + 0.0014 * np.clip(grey - canvas_blur(canvas, grey, 2), -0.1, 0.1) * trust * skin
    pores = -np.clip(noise(p, 0.00055, 1) - 0.25, 0, 1) * 0.000035 - np.clip(noise(p, 0.0011, 2), 0, 1) * 0.00003
    slope = canvas.slope(depth + pores * skin) * (1 - wet)[:, None] + canvas.slope(bulge) * wet[:, None]
    bumps = sculpt.relief(rows(baked["NORMAL"]), canvas.normal_map(canvas.n - slope)[canvas.mask])

    bumps = bumps + (np.array([0.5, 0.5, 1.0]) - bumps) * 0.75 * brow[:, None]  # the sculpt's brows are raised slabs
    hollow = np.clip(rows(baked["AO"])[:, 0] * 1.1, 0, 1)
    hollow = hollow + (1 - hollow) * 0.6 * skin  # the picture already holds the shade of her eye sockets and nostrils
    orm = np.c_[hollow, np.clip(rough, 0.05, 1), 0.75 * brass]
    from creatures.paint import save
    folder = rigging.WORK
    maps = {
        # The game reads where skin is from the transparency, kept above one half so that no colour is lost to compression
        "colour": save(folder / f"{name}_colour.png", canvas.spread(colour), canvas.spread(0.5 + 0.5 * skin), limit=TEXTURE),
        "normal": save(folder / f"{name}_normal.png", canvas.spread(bumps), limit=TEXTURE),
        "orm": save(folder / f"{name}_orm.png", canvas.spread(orm), limit=TEXTURE),
    }
    skin_material = rigging.material(name, maps)
    corner = v[f]
    solid = np.linalg.norm(np.cross(corner[:, 1] - corner[:, 0], corner[:, 2] - corner[:, 0]), axis=1)
    e, g = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    flat = np.abs(e[:, 0] * g[:, 1] - e[:, 1] * g[:, 0])
    leather = flat > 1e-9
    skin_material["metres"] = float(np.median(np.sqrt(solid[leather] / flat[leather])))
    print(f"{name}: the picture covers {(trust > 0.5).mean():.0%} of the texture")
    return uv, n, skin_material, p, to_linear(colour)


def model():
    common.fresh()
    body, head = joined_sculpt()
    face = lambda v: smooth(0.02, -0.03, v[:, 1]) * smooth(0.10, 0.06, abs(v[:, 0])) * smooth(1.62, 1.60, v[:, 2])
    goggles = lambda v: 0.8 * smooth(1.575, 1.585, v[:, 2]) * smooth(-0.035, -0.05, v[:, 1])
    hands = lambda v: 0.6 * smooth(0.48, 0.52, abs(v[:, 0]))
    parts = [sculpt.lighter(head, BUDGET["head"], lambda v: np.maximum(face(v), goggles(v))), sculpt.lighter(body, BUDGET["body"], hands)]
    unscale = lambda p: (p - BUST_AT) / BUST_SCALE
    bust = sculpt.load("kael_head_base")
    of_head = Projection("kael_head", bust, BUST_CAMERA, "kael_head_three_quarter.jpg", mirror=True)
    whole_body = sculpt.load("kael_base")
    low_z = build.arrays(whole_body)[0][:, 2]
    size = HEIGHT / np.ptp(low_z)
    of_body = Projection("kael_body", whole_body, BODY_CAMERA, "kael_three_quarter.jpg", mirror=True)
    for o in (bust, whole_body):
        bpy.data.objects.remove(o)
    looks = [
        textured("kael_head", head, *parts[0], lambda c: 1 + 2.2 * face(c), of_head, unscale,
                 lambda p: (p[:, 1] < 0.03) * (abs(p[:, 0]) < 0.085) * (p[:, 2] < 1.612) * 1.0, (0.14, 0.20)),
        textured("kael_body", body, *parts[1], lambda c: 1 + 0.4 * (abs(c[:, 0]) > 0.5), of_body, lambda p: p / size + [0, 0, low_z.min()],
                 lambda p: smooth(0.985, 0.965, p[:, 2]) * (abs(p[:, 0]) > 0.48), (0.07, 0.11)),
    ]
    v = np.concatenate([p[0] for p in parts])
    f = np.concatenate([parts[0][1], parts[1][1] + len(parts[0][0])])
    of_bust = np.arange(len(v)) < len(parts[0][0])
    whole = sculpt.joined([body, head])
    hairs, hair_faces, hair_normals = hair.strands(of_head, BUST_SCALE)
    hairs = hairs * BUST_SCALE + BUST_AT
    dark = bpy.data.materials.new("hair")
    dark.use_nodes = True
    dark.use_backface_culling = False
    dark.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = common.srgb("#4d382c")
    dark.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.75
    low = rigging.make_mesh("kael_bare", v, f, np.concatenate([l[0] for l in looks]), np.concatenate([l[1] for l in looks]),
                            material_ids=np.r_[np.zeros(len(parts[0][1]), int), np.ones(len(parts[1][1]), int)], materials=[l[2] for l in looks])
    texels, colours = np.concatenate([l[3] for l in looks]), np.concatenate([l[4] for l in looks])

    bones = skeleton()
    lines = weight_lines(bones)
    solid = sculpt.load("kael_base", HEIGHT, clean=False)  # still has its inner walls, so it is watertight
    points, faces = build.arrays(solid)
    bpy.data.objects.remove(solid)
    volume = Volume(points, faces, lines, {b: BLUR[b.removesuffix("_L").removesuffix("_R")] for b in lines}, gaps=1)
    rig = rigging.armature("kael_rig", bones)

    def weigh(v, n, bust):
        w = volume.at(v, n)
        # The thighs nearly touch. Below the crotch neither leg may pull at the other, or the trousers web between them
        free = smooth(0.79, 0.87, v[:, 2])
        for j, bone in enumerate(volume.names):
            if bone.startswith(("thigh", "shin", "foot", "toe")):
                own = smooth(-0.006, 0.006, v[:, 0] * (1 if bone.endswith("L") else -1))
                w[:, j] *= free + (1 - free) * own
        stiff = np.where(bust, smooth(-0.02, 0.0, collar(v)), 0)  # helmet and face are rigid
        stiff = stiff[:, None]
        return rigging.trim(w * (1 - stiff) + stiff * np.eye(len(volume.names))[volume.names.index("head")])

    full = rigging.make_mesh("kael_LOD0", np.concatenate([v, hairs]), np.concatenate([f, hair_faces + len(v)]),
                             np.concatenate([*(l[0] for l in looks), np.zeros((len(hair_faces), 3, 2))]), np.concatenate([*(l[1] for l in looks), hair_normals]),
                             material_ids=np.r_[np.zeros(len(parts[0][1]), int), np.ones(len(parts[1][1]), int), np.full(len(hair_faces), 2)], materials=[*(l[2] for l in looks), dark])
    levels = [full]
    middle = low.copy()
    middle.data, middle.name = low.data.copy(), "kael_LOD1"
    bpy.context.scene.collection.objects.link(middle)
    levels += [rigging.reduce(middle, LODS[0]), sculpt.far_model("kael_LOD2", volume, LODS[1], texels[::11], colours[::11])]
    bpy.data.objects.remove(low)
    near = cKDTree(v)
    for o in levels:
        p, t, _ = rigging.read_mesh(o)
        rigging.bind(o, rig, volume.names, weigh(p, sculpt.normals(p, t), of_bust[near.query(p)[1]]))
        print(o.name, len(t))
    bpy.data.objects.remove(whole)
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(sculpt.CACHE / "kael_model.blend"))


def animate(only=None, looks=()):
    bpy.ops.wm.open_mainfile(filepath=str(sculpt.CACHE / "kael_model.blend"))
    rig = bpy.data.objects["kael_rig"]
    bones = skeleton()
    person = Person(bones)
    for name, (seconds, _, pose, _) in CLIPS.items():
        if only and name not in only:
            continue
        reach = [0.0]

        def solve(t):
            turns = person.solve(pose(t))
            reach[0] = max(reach[0], person.short)
            return turns
        action = finish.key_clip(rig, name, seconds, solve, "hips")
        if reach[0] > 0.012:
            print(f"{name}: a foot is {reach[0] * 100:.1f} cm out of reach")
        for azimuth in looks:
            seat = name.startswith("ride")
            finish.strip(rig, bpy.data.objects["kael_LOD1"], name, action, seconds, "kael_clips", azimuth, target=(0, 0, 0.1 if seat else 0.85))
    if only:
        return
    palm = {s: (person.head[f"hand_{s}"] * 0.42 + person.tail[f"hand_{s}"] * 0.58) + person.palm[s] * 0.028 for s in "LR"}
    grip = lambda s: (f"hand_{s}", palm[s], person.spread[s], person.way[f"hand_{s}"])
    sockets = finish.add_sockets(rig, {
        "hand_R": grip("R"), "hand_L": grip("L"), "back": ("spine_03", (0, 0.165, 1.29), (0, 0, 1), (0, -1, 0)), "belt": ("hips", (-0.19, 0.03, 1.0), (0, 0, 1), (0, -1, 0)),
    })
    finish.tell(rig, CLIPS)
    common.export([rig, *faces.open_up("kael"), *(bpy.data.objects[f"kael_LOD{i}"] for i in range(3)), *sockets], "kael", animations=True)


if __name__ == "__main__":
    if "--model" in sys.argv or not (sculpt.CACHE / "kael_model.blend").exists():
        model()
    if "--clips" in sys.argv:  # strips of frames to look at: --clips walk,run 90,0
        wanted, angles = sys.argv[sys.argv.index("--clips") + 1:][:2]
        animate(wanted.split(","), [int(a) for a in angles.split(",")])
    else:
        animate()
