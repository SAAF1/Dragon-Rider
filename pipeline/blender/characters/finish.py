"""Last steps shared by every character: clips onto the skeleton, sockets, the .glb, and strips of frames to look at."""
import json
import math

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

import common
from creatures import build as rigging

FPS = 30


def key_clip(rig, name, seconds, solve, moving):
    """solve(t in seconds) returns ({bone: turn in model space}, offset of the `moving` bone). ("move", bone) in the turns slides that bone on its parent."""
    bpy.context.scene.render.fps = FPS
    rig.animation_data_create()
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    rig.animation_data.action = action
    rest = {b.name: np.array(b.matrix_local.to_3x3()) for b in rig.data.bones}
    frames = round(seconds * FPS)
    last = {}
    sliding = {k[1] for frame in range(frames + 1) for k in solve(seconds * frame / frames)[0] if isinstance(k, tuple)}
    for frame in range(frames + 1):
        turns, offset = solve(seconds * frame / frames)
        for b in rig.data.bones:
            up = turns.get(b.parent.name, np.eye(3)) if b.parent else np.eye(3)
            q = Matrix((rest[b.name].T @ up.T @ turns.get(b.name, up) @ rest[b.name]).tolist()).to_quaternion()
            if b.name in last and last[b.name].dot(q) < 0:
                q = Quaternion((-q.w, -q.x, -q.y, -q.z))
            last[b.name] = q
            bone = rig.pose.bones[b.name]
            bone.rotation_quaternion = q
            bone.keyframe_insert("rotation_quaternion", frame=frame)
            if b.name == moving:
                bone.location = Vector((rest[b.name].T @ np.asarray(offset, float)).tolist())
                bone.keyframe_insert("location", frame=frame)
            elif b.name in sliding:
                bone.location = Vector((rest[b.name].T @ np.asarray(turns.get(("move", b.name), (0, 0, 0)), float)).tolist())
                bone.keyframe_insert("location", frame=frame)
    rigging.rest_pose(rig)
    return action


def add_sockets(rig, sockets):
    """sockets: {name: (bone, position, y axis, z axis)} at rest, in model space. Named socket_<name> in the file."""
    out = []
    for name, (bone, at, y, z) in sockets.items():
        y, z = np.asarray(y, float), np.asarray(z, float)
        y /= np.linalg.norm(y)
        z = z - y * (z @ y)
        z /= np.linalg.norm(z)
        # The exporter turns Blender's axes into the game's: what is Z here is Y there, and -Y here is Z there
        turn = np.stack([np.cross(y, z), -z, y], 1)
        o = bpy.data.objects.new(f"socket_{name}", None)
        o.empty_display_size = 0.05
        bpy.context.scene.collection.objects.link(o)
        o.parent, o.parent_type, o.parent_bone = rig, "BONE", bone
        bpy.context.view_layer.update()
        o.matrix_world = Matrix([[*turn[i], float(at[i])] for i in range(3)] + [[0, 0, 0, 1]])
        out.append(o)
    return out


def tell(rig, clips):
    rig["clips"] = json.dumps({name: {"seconds": round(seconds * FPS) / FPS, "loop": loop, **facts} for name, (seconds, loop, _, facts) in clips.items()})


def strip(rig, level, name, action, seconds, folder, azimuth=60, count=8, size=(300, 400), target=(0, 0, 0.85), distance=4.6, samples=4, elevation=6, extra=()):
    """Frames of a clip side by side."""
    from PIL import Image
    rig.animation_data_create()
    rig.animation_data.action = action
    if hasattr(rig.animation_data, "action_slot") and action.slots:
        rig.animation_data.action_slot = action.slots[0]
    out = []
    for i in range(count):
        bpy.context.scene.frame_set(round(seconds * FPS * i / (count - 1)))
        common.turntable([level, *extra], f"{folder}/_", {"f": (azimuth, elevation)}, samples=samples, size=size, target=target, distance=distance)
        out.append(Image.open(common.RENDERS / folder / "_" / "f.png").convert("RGB"))
    sheet = Image.new("RGB", (size[0] * count, size[1]))
    for i, image in enumerate(out):
        sheet.paste(image, (size[0] * i, 0))
    path = common.RENDERS / folder / f"{name}_{azimuth}.jpg"
    sheet.save(path, quality=88)
    rigging.rest_pose(rig)
    bpy.context.scene.frame_set(0)
    return path
