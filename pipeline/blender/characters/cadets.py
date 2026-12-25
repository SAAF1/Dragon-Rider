"""Two riders of the Aether Ring for the background: the academy's coats of Soren and Astrid in its blue, under Kael's helmet with the goggles
pulled down. Nobody sees them from nearer than a few metres, so their first level is what others have as their second.

    .venv/bin/python pipeline/blender/characters/cadets.py [cadet_a cadet_b]

Needs .cache/characters/{kael,astrid,soren}_model.blend, which kael.py and people.py write.
"""
import sys
from pathlib import Path

import bpy
import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import common
import faces
import finish
import kael
import people
import people_clips
import sculpt
from creatures import build as rigging
from creatures.paint import save, smooth
from motion import STAND, Person

SIZE = 1024
LEVELS = (10000, 4200, 1150)
CADETS = {
    # body: whose coat. head: scale of Kael's. dye, scarf and helmet: colours. skin: what the skin is multiplied with
    "cadet_a": dict(body="soren", head=1.05, dye="#4f6484", scarf="#c08a34", helmet="#3b4a63", skin=(0.62, 0.52, 0.46)),
    "cadet_b": dict(body="astrid", head=1.0, dye="#47607c", scarf="#c08a34", helmet="#34435b", skin=(1.0, 0.95, 0.90)),
}
CLIPS = {**people_clips.RIDER, "cheer": people_clips.VILLAGER["cheer"]}
KAEL_HEAD = np.array(kael.L["head"], float)


def rgb(text):
    return np.array([int(text[i:i + 2], 16) for i in (1, 3, 5)]) / 255


def pixels(image):
    """Rows from the top, 0..1, at SIZE."""
    image = image.copy()
    image.scale(SIZE, SIZE)
    out = np.empty(SIZE * SIZE * 4, np.float32)
    image.pixels.foreach_get(out)
    bpy.data.images.remove(image)
    return out.reshape(SIZE, SIZE, 4)[::-1]


def pictures(material):
    """{colour, normal, orm} of a material, as arrays."""
    out = {}
    for node in material.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image:
            for kind in ("colour", "normal", "orm"):
                if f"_{kind}" in node.image.name or node.image.name.startswith(kind):
                    out[kind] = pixels(node.image)
    return out


def dyed(colour, dye, share=0.85):
    """Leather in another colour: its own light and dark, wear and seams, on the new dye."""
    grey = colour @ np.array([0.3, 0.59, 0.11], np.float32)
    level = max(float(np.median(grey[grey > 0.02])), 0.05)
    new = np.clip(rgb(dye) * (grey / level)[..., None] ** 0.8, 0, 0.9)
    return colour * (1 - share) + new * share


def goggles_down(helmet):
    """Kael wears them on the forehead, above 1.607 m. They come down over the eyes, the front of the helmet stretches after them and the face stays."""
    v = helmet.v
    share = smooth(-0.005, -0.045, v[:, 1]) * (v[:, 2] > 1.607) * smooth(1.705, 1.668, v[:, 2])
    whole = np.ptp(share[helmet.f], axis=1) < 0.6
    helmet.v = v + share[:, None] * np.array([0, -0.018, -0.060])
    return helmet.take(whole)


def load(name):
    """(rig, first level as a Skin, its materials) out of a cached model."""
    with bpy.data.libraries.load(str(sculpt.CACHE / f"{name}_model.blend")) as (_, into):
        into.objects = [f"{name}_LOD0"]
    obj = into.objects[0]
    bpy.context.scene.collection.objects.link(obj)
    bones = [b for b in kael.skeleton() if b != "root"]
    skin = faces.read(obj, bones)
    materials = list(obj.data.materials)
    bpy.data.objects.remove(obj)
    return skin, materials, bones


def make(name):
    who = CADETS[name]
    coat = people.PEOPLE[who["body"]]
    bpy.ops.wm.open_mainfile(filepath=str(sculpt.CACHE / f"{who['body']}_model.blend"))
    rig = bpy.data.objects[f"{who['body']}_rig"]
    for o in list(bpy.data.objects):
        if o is not rig and not o.name.startswith(who["body"]):
            bpy.data.objects.remove(o)
    body = faces.read(bpy.data.objects[f"{who['body']}_LOD0"], [b.name for b in rig.data.bones if b.name != "root"])
    body_materials = list(bpy.data.objects[f"{who['body']}_LOD0"].data.materials)
    for i in range(3):
        bpy.data.objects.remove(bpy.data.objects[f"{who['body']}_LOD{i}"])
    rig.name = f"{name}_rig"
    joint = np.array(rig.data.bones["head"].head_local)
    bones = [b.name for b in rig.data.bones if b.name != "root"]
    head_bone, neck_bone = bones.index("head"), bones.index("neck")

    # The coat, without the head it came with
    main = next(i for i, m in enumerate(body_materials) if m.name in (who["body"], f"{who['body']}_body"))
    own = body.w[:, head_bone]
    middle = body.v[body.f].mean(1)
    chin = (middle[:, 2] > joint[2] - 0.07) & (middle[:, 1] < -0.06) & (abs(middle[:, 0]) < 0.09)  # and a beard, which hangs on the neck
    coat_only = body.take((body.m == main) & (own[body.f].mean(1) < 0.5) & ~chin)
    # Kael's helmet and face, and the scarf that hides where the two meet
    hers, materials, order = load("kael")
    to_body = lambda v: (v - KAEL_HEAD) * who["head"] + joint
    helmet = hers.take(hers.m == [m.name for m in materials].index("kael_head"))
    helmet = goggles_down(helmet)
    helmet.v = to_body(helmet.v)
    helmet.w = np.eye(len(bones))[np.full(len(helmet.v), head_bone)]
    wool = lambda p: (np.minimum(0.007 + 0.55 * (p[:, 2] - 1.345), np.where(p[:, 0] < 0, 0.050, 0.062)) > abs(p[:, 0] - 0.003)) & (p[:, 1] < 0.02) & (p[:, 2] > 1.36)
    neck = hers.take((hers.m == [m.name for m in materials].index("kael_body")) & wool(hers.v[hers.f].mean(1)))
    neck.v = to_body(neck.v)
    neck.w = np.eye(len(bones))[np.full(len(neck.v), neck_bone)]

    # Two textures side by side make one: coat on the left, helmet above scarf on the right
    left, right = pictures(body_materials[main]), pictures(materials[[m.name for m in materials].index("kael_head")])
    third = pictures(materials[[m.name for m in materials].index("kael_body")])
    is_skin = lambda image: np.clip((image[..., 3:4] - 0.5) * 2, 0, 1)
    paint = lambda image, dye: dyed(image[..., :3], dye) * (1 - is_skin(image)) + image[..., :3] * np.array(who["skin"], np.float32) * is_skin(image)
    glass = (right["orm"][..., 1:2] < 0.2) | (right["orm"][..., 2:3] > 0.3)
    head_colour = np.where(glass, right["colour"][..., :3], paint(right["colour"], who["helmet"]))
    wide = lambda *images: np.concatenate(images, 1)
    colour = wide(paint(left["colour"], who["dye"]), head_colour, dyed(third["colour"][..., :3], who["scarf"], 0.95))
    alpha = wide(left["colour"][..., 3], right["colour"][..., 3], np.full((SIZE, SIZE), 0.5, np.float32))
    folder = rigging.WORK
    blank = lambda image: image[..., :3]
    maps = {"colour": save(folder / f"{name}_colour.png", np.clip(colour, 0, 1), alpha, limit=SIZE * 3), "normal": save(folder / f"{name}_normal.png", wide(*(blank(x["normal"]) for x in (left, right, third))), limit=SIZE * 3),
            "orm": save(folder / f"{name}_orm.png", wide(*(blank(x["orm"]) for x in (left, right, third))), limit=SIZE * 3)}
    return rig, bones, (coat_only, helmet, neck), maps, coat, joint


def build(name):
    rig, bones, parts, maps, coat, joint = make(name)
    whole = parts[0]
    whole.uv = whole.uv * [1 / 3, 1]
    for i, part in enumerate(parts[1:], 1):
        whole.add(part.v, part.n, part.f, part.uv * [1 / 3, 1] + [i / 3, 0], 0, part.w)
    whole.m[:] = 0
    lap = abs(whole.v[whole.f].mean(1)[:, 2] - rig.data.bones["hips"].head_local[2]) < 0.2  # what the coat hides until they sit down
    seen = faces.in_sight(whole.v, whole.f, 9)
    far, whole = whole.take(seen), whole.take(seen | lap)
    material = rigging.material(name, maps)
    corner = whole.v[whole.f]
    solid = np.linalg.norm(np.cross(corner[:, 1] - corner[:, 0], corner[:, 2] - corner[:, 0]), axis=1)
    e, g = whole.uv[:, 1] - whole.uv[:, 0], whole.uv[:, 2] - whole.uv[:, 0]
    flat = np.abs(e[:, 0] * g[:, 1] - e[:, 1] * g[:, 0])
    material["metres"] = float(np.median(np.sqrt(solid[flat > 1e-9] / flat[flat > 1e-9])))
    for i, (count, whole) in enumerate(zip(LEVELS, (whole, whole, far))):
        on_head = smooth(joint[2] - 0.03, joint[2], whole.v[:, 2])
        few = rigging.make_mesh("few", whole.v, whole.f, whole.uv, whole.n, materials=[material])
        rigging.reduce(few, count, keep=0.5 * on_head)
        faces.lighter(few, f"{name}_LOD{i}", whole, rig, bones, whole.w, [material])
    animate(name, rig, coat)


def animate(name, rig, coat, clips=CLIPS, more=()):
    person, k, told = Person(people.skeleton(coat)), coat["height"] / kael.HEIGHT, {}
    for clip, (seconds, loop, pose, facts) in clips.items():
        told[clip] = (seconds, loop, pose, {**facts, **({"speed": round(facts["speed"] * k, 3)} if "speed" in facts else {})})

        def solve(t):
            turns, offset = person.solve({**STAND, **pose(t)})
            return turns, np.multiply(offset, k)
        action = finish.key_clip(rig, clip, seconds, solve, "hips")
        if "--clips" in sys.argv and clip in ("ride", "cheer", "talk"):
            finish.strip(rig, bpy.data.objects[f"{name}_LOD0"], clip, action, seconds, f"people/{name}", 40, target=(0, 0, 0.1 if clip == "ride" else 0.9))
    palm = {s: (person.head[f"hand_{s}"] * 0.42 + person.tail[f"hand_{s}"] * 0.58) + person.palm[s] * 0.028 for s in "LR"}
    grip = lambda s: (f"hand_{s}", palm[s] * k, person.spread[s], person.way[f"hand_{s}"])
    sockets = finish.add_sockets(rig, {"hand_R": grip("R"), "hand_L": grip("L")})
    finish.tell(rig, told)
    common.export([rig, *(bpy.data.objects[f"{name}_LOD{i}"] for i in range(3)), *(bpy.data.objects[n] for n in more), *sockets], name, animations=True)


if __name__ == "__main__":
    for each in [a for a in sys.argv[1:] if a in CADETS] or CADETS:
        build(each)
