"""Two more people for Skarhold, made of what is there: a young woman in the older one's dress, and a man of middle age in the worker's clothes.
Their heads were Astrid's and Soren's; hair, skin and age are changed, and the game varies both again for every single villager (folk.ts).

    .venv/bin/python pipeline/blender/characters/villagers.py [villager_c villager_d]

Needs .cache/characters/{astrid,soren,villager_a,villager_b}_model.blend, which people.py --model writes.
"""
import sys
from pathlib import Path

import bpy
import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import cadets
import common
import faces
import kael
import people
import people_clips
import sculpt
from creatures import build as rigging
from creatures.paint import save, smooth

SIZE = cadets.SIZE
LEVELS = (10000, 4500, 1150)
CROWD = 2000
FOLK = {
    # neck: metres above the head's joint below which everything on the head's model is somebody else's collar
    "villager_c": dict(body="villager_b", head="astrid", parts=("astrid_head",), neck=-0.115, hair="#4a2c1c", skin=(0.97, 0.90, 0.84), scale=0.97, back=0.0),
    "villager_d": dict(body="villager_a", head="soren", parts=("soren",), neck=-0.085, hair="#3a2a1e", skin=(0.90, 0.83, 0.78), scale=1.0, back=0.0),
}


def image_at(image, uv):
    """The picture's value in the middle of each triangle."""
    at = uv.mean(1)
    h, w = image.shape[:2]
    return image[np.clip(((1 - at[:, 1]) * h).astype(int), 0, h - 1), np.clip((at[:, 0] * w).astype(int), 0, w - 1)]


def level_of(name):
    """(rig, first level, its materials) of a model that is the only thing in Blender."""
    bpy.ops.wm.open_mainfile(filepath=str(sculpt.CACHE / f"{name}_model.blend"))
    rig = bpy.data.objects[f"{name}_rig"]
    bones = [b.name for b in rig.data.bones if b.name != "root"]
    obj = bpy.data.objects[f"{name}_LOD0"]
    skin, materials = faces.read(obj, bones), list(obj.data.materials)
    maps = {m.name: cadets.pictures(m) for m in materials if m.name != "hair"}
    return rig, skin, [m.name for m in materials], maps, bones, np.array(rig.data.bones["head"].head_local)


def make(name):
    who = FOLK[name]
    _, head, slots, maps, order, joint = level_of(who["head"])
    keep = np.isin(head.m, [slots.index(p) for p in who["parts"]])
    middle = head.v[head.f].mean(1) - joint
    main = maps[who["parts"][0]]
    is_skin = image_at(main["colour"], head.uv)[:, 3] > 0.75
    above = head.w[:, [order.index("head"), order.index("neck")]].sum(1)[head.f].mean(1)
    aside = np.hypot(middle[:, 0], middle[:, 1] - 0.0)
    # Skin of the neck down into the collar, and everything from the chin up
    keep &= (middle[:, 2] > who["neck"]) & (above > 0.25) & (aside < 0.16)
    keep &= is_skin | (middle[:, 2] > 0.015) | ((middle[:, 1] < -0.055) & (middle[:, 2] > -0.045))
    head = head.take(keep)

    rig, body, names, own, bones, onto = level_of(who["body"])
    for o in list(bpy.data.objects):
        if o is not rig:
            bpy.data.objects.remove(o)
    rig.name = f"{name}_rig"
    coat = own[who["body"]]
    middle = body.v[body.f].mean(1) - onto
    of_head = body.w[:, bones.index("head")][body.f].mean(1)
    of_neck = body.w[:, [bones.index("head"), bones.index("neck")]].sum(1)[body.f].mean(1)
    bare = image_at(coat["colour"], body.uv)[:, 3] > 0.7
    body = body.take((of_head < 0.5) & ~(bare & (of_neck > 0.3)) & ~((middle[:, 1] < -0.055) & (middle[:, 2] > -0.05) & (abs(middle[:, 0]) < 0.09)))
    # Same bones in the same order, for both have the same skeleton
    head.v = (head.v - joint) * who["scale"] + onto + [0, who["back"], 0]
    head.w = head.w[:, [order.index(b) for b in bones]]

    hair = cadets.rgb(who["hair"])
    face = main["colour"]
    skin = np.clip((face[..., 3:4] - 0.5) * 2, 0, 1)
    grey = face[..., :3] @ np.array([0.3, 0.59, 0.11], np.float32)
    used = grey[(skin[..., 0] < 0.2) & (grey > 0.05)]
    dyed = np.clip(hair * (grey / np.median(used))[..., None] ** 0.9, 0, 0.9)
    left, right = coat["colour"], np.concatenate([dyed * (1 - skin) + face[..., :3] * np.array(who["skin"], np.float32) * skin, face[..., 3:4]], -1)
    wide = lambda key: np.concatenate([coat[key][..., :3], main[key][..., :3]], 1)
    folder = rigging.WORK
    maps = {"colour": save(folder / f"{name}_colour.png", np.concatenate([left[..., :3], right[..., :3]], 1), np.concatenate([left[..., 3], right[..., 3]], 1), limit=SIZE * 2),
            "normal": save(folder / f"{name}_normal.png", wide("normal"), limit=SIZE * 2), "orm": save(folder / f"{name}_orm.png", wide("orm"), limit=SIZE * 2)}
    body.uv = body.uv * [0.5, 1]
    body.m[:] = 0
    body.add(head.v, head.n, head.f, head.uv * [0.5, 1] + [0.5, 0], 0, head.w)
    return rig, bones, body, maps, onto


def build(name):
    rig, bones, whole, maps, joint = make(name)
    seen = faces.in_sight(whole.v, whole.f, joint[2] - 0.05)
    whole = whole.take(seen)
    material = rigging.material(name, maps, double=True)
    corner = whole.v[whole.f]
    solid = np.linalg.norm(np.cross(corner[:, 1] - corner[:, 0], corner[:, 2] - corner[:, 0]), axis=1)
    e, g = whole.uv[:, 1] - whole.uv[:, 0], whole.uv[:, 2] - whole.uv[:, 0]
    flat = np.abs(e[:, 0] * g[:, 1] - e[:, 1] * g[:, 0])
    material["metres"] = float(np.median(np.sqrt(solid[flat > 1e-9] / flat[flat > 1e-9])))
    face = smooth(joint[2] - 0.03, joint[2], whole.v[:, 2]) * smooth(joint[1] - 0.02, joint[1] - 0.05, whole.v[:, 1])
    levels = []
    for label, count in (*((f"LOD{i}", c) for i, c in enumerate(LEVELS)), ("CROWD", CROWD)):
        few = rigging.make_mesh("few", whole.v, whole.f, whole.uv, whole.n, materials=[material])
        rigging.reduce(few, count, keep=0.8 * face)
        levels.append(faces.lighter(few, f"{name}_{label}", whole, rig, bones, whole.w, [material]))
    who = people.PEOPLE[FOLK[name]["body"]]
    cadets.animate(name, rig, who, clips=people_clips.VILLAGER, more=[f"{name}_CROWD"])


if __name__ == "__main__":
    for each in [a for a in sys.argv[1:] if a in FOLK] or FOLK:
        build(each)
