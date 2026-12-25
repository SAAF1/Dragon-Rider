"""Crag lynx and crag ram, from their sculpts.

    .venv/bin/python pipeline/blender/characters/animal.py crag_lynx|crag_ram [--model]
"""
import sys
from pathlib import Path
from types import SimpleNamespace

import bpy
import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import animal_clips
import build_dragon as build
import common
import finish
import sculpt
from creatures import build as rigging
from creatures.paint import Canvas, Noise, save, smooth, to_linear, to_srgb
from photo import Camera, Projection, canvas_blur, matched
from weights import Volume

TEXTURE = 2048


def mirrored(bones):
    """Bones named .L get a twin on the other side."""
    out = {}
    for name, (a, b, parent) in bones.items():
        out[name] = (np.array(a, float), np.array(b, float), parent)
    for name in [n for n in out if n.endswith(".L")]:
        a, b, parent = out[name]
        out[name[:-2] + ".R"] = (a * [-1, 1, 1], b * [-1, 1, 1], parent.replace(".L", ".R"))
    return out


def chain(names, points, parent):
    """Bones that follow each other through the points."""
    out = {}
    for name, a, b in zip(names, points, points[1:]):
        out[name] = (a, b, parent)
        parent = name
    return out


def lynx_fur(p, n, colour, blurred):
    """How long the hair grows, 0..1: none on the face, so that eyes, nose and mouth show, and none on the stone plates. The ruff on the cheeks is the longest."""
    x, y, z = abs(p[:, 0]), p[:, 1], p[:, 2]
    head = smooth(-0.44, -0.50, y) * smooth(0.55, 0.62, z)
    ruff = smooth(-0.62, -0.53, y) * smooth(0.055, 0.10, x) * smooth(0.76, 0.70, z) * smooth(0.58, 0.63, z)
    legs, paws = smooth(0.46, 0.34, z), smooth(0.12, 0.06, z)
    under = smooth(-0.2, -0.8, n[:, 2]) * smooth(0.40, 0.46, z)
    long = 0.50 + 0.30 * under
    long = long * (1 - legs) + 0.20 * legs
    long = long * (1 - paws) + 0.10 * paws
    long = long * (1 - head) + head * np.maximum(0.0, ruff)
    # The plates are grey, the coat is brown
    warm = blurred(np.clip((colour[:, 0] - colour[:, 2]) / np.maximum(colour.max(1), 0.05), 0, 1), 6)
    along = np.maximum(smooth(0.10, 0.05, x) * smooth(0.60, 0.68, z) * smooth(-0.42, -0.36, y), smooth(0.5, 0.56, y))  # back and tail
    shoulder = smooth(0.06, 0.09, x) * smooth(-0.14, -0.20, y) * smooth(-0.46, -0.40, y)
    plates = smooth(0.17, 0.10, warm) * np.maximum(along, shoulder)
    return np.clip(long * (1 - plates), 0, 1)


EYES = ((-0.017, 0.765), (0.101, 0.768))  # across and up on the sculpt, whose head is turned a little


def lynx_markings(p, n, colour, noise):
    """Dark spots in rows along the flanks and down the legs, a pale belly and brighter eyes. The insides of the legs, which no picture shows, came out white."""
    grey = colour.mean(1, keepdims=True)
    pale = smooth(0.12, 0.05, colour.max(1) - colour.min(1)) * smooth(0.30, 0.40, grey[:, 0]) * smooth(0.50, 0.42, p[:, 2]) * smooth(0.0, 0.1, p[:, 1])
    colour = colour + pale[:, None] * (np.minimum(grey, 0.40) * [1.04, 0.95, 0.82] - colour)
    # Spots: one near each corner of a skewed grid that lies on the side of the body, longer than high
    side = np.c_[p[:, 1] * 0.9 + 0.35 * p[:, 2], p[:, 2]] / [0.062, 0.050]
    cell = np.floor(side)
    near = np.full(len(p), 9.0)
    for step in np.ndindex(3, 3):
        at = cell + step - 1
        seed = np.sin(at @ [127.1, 311.7] + 40.0 * np.sign(p[:, 0])) * 43758.5453
        seed = np.c_[seed % 1, (seed * 7.13) % 1, (seed * 3.77) % 1]
        away = side - (at + 0.2 + 0.6 * seed[:, :2])
        near = np.minimum(near, np.hypot(away[:, 0] * 0.8, away[:, 1]) / (0.20 + 0.13 * seed[:, 2]))
    spot = smooth(1.15, 0.55, near + 0.35 * noise(p, 0.010, 3))
    where = smooth(-0.40, -0.30, p[:, 1]) * smooth(0.10, 0.2, p[:, 2]) * smooth(0.95, 0.75, abs(n[:, 1])) * smooth(0.54, 0.48, p[:, 1]) * smooth(0.10, 0.17, (colour[:, 0] - colour[:, 2]) / np.maximum(colour[:, 0], 0.05))
    colour = colour * (1 - (0.5 * spot * where)[:, None])
    away = np.min([np.hypot(p[:, 0] - x, p[:, 2] - z) for x, z in EYES], 0)
    ahead = smooth(-0.55, -0.58, p[:, 1]) * smooth(0.0, -0.2, n[:, 1])
    gold = smooth(0.06, 0.12, colour[:, 1] - colour[:, 2])
    iris = smooth(0.024, 0.019, away) * ahead
    colour = colour * (1 + iris * gold * [[0.75], [0.75], [0.25]]).T
    return np.clip(colour, 0, 1), smooth(0.019, 0.015, away) * ahead


# Everything below is measured on the sculpt at a height of 1, facing -y, before it is scaled to `size`.
LYNX = SimpleNamespace(
    size=1.39, turn=0.0, middle=-0.064, camera=Camera(43.4968, -0.2753, -0.3842, 3.7426, 2.5135, -0.0375, 0.5269),
    budget=(14000, 6000, 1000),
    bones=mirrored({
        "root": ((0, 0.28, 0.64), (0, 0.18, 0.64), None),
        **chain(["spine1", "spine2", "chest", "neck1", "neck2", "head"], [(0, 0.28, 0.64), (0, 0.10, 0.64), (0, -0.08, 0.64), (0, -0.30, 0.65), (0, -0.40, 0.71), (0, -0.49, 0.755), (0, -0.66, 0.71)], "root"),
        "jaw": ((0, -0.53, 0.69), (0, -0.65, 0.645), "head"), "ear.L": ((0.095, -0.53, 0.865), (0.145, -0.53, 0.985), "head"),
        "hips": ((0, 0.28, 0.64), (0, 0.44, 0.66), "root"),
        **chain(["tail1", "tail2", "tail3", "tail4", "tail5"], [(0, 0.47, 0.67), (0, 0.575, 0.61), (0.005, 0.615, 0.49), (0.03, 0.618, 0.37), (0.09, 0.61, 0.23), (0.38, 0.58, 0.21)], "hips"),
        **chain(["scapula.L", "humerus.L", "radius.L", "paw.L"], [(0.10, -0.25, 0.72), (0.125, -0.36, 0.53), (0.135, -0.25, 0.41), (0.137, -0.335, 0.095), (0.140, -0.45, 0.03)], "chest"),
        **chain(["femur.L", "tibia.L", "foot.L", "toes.L"], [(0.09, 0.36, 0.60), (0.125, 0.265, 0.40), (0.112, 0.475, 0.205), (0.135, 0.405, 0.05), (0.145, 0.31, 0.03)], "hips"),
    }),
    wide={"chest": [((0, -0.2, 0.55), (0.10, -0.22, 0.60)), ((0, -0.15, 0.52), (0, -0.28, 0.50))], "spine2": [((0, 0.0, 0.55), (0.12, 0.0, 0.58))], "spine1": [((0, 0.15, 0.55), (0.11, 0.15, 0.58))],
          "head": [((0, -0.52, 0.80), (0.08, -0.52, 0.80))], "hips": [((0, 0.38, 0.62), (0, 0.42, 0.56))]},
    blur={"chest": 0.05, "spine": 0.055, "hips": 0.05, "neck": 0.045, "head": 0.03, "jaw": 0.008, "ear": 0.014, "tail": 0.028, "scapula": 0.045, "humerus": 0.036, "radius": 0.022, "paw": 0.014, "femur": 0.045, "tibia": 0.028, "foot": 0.016, "toes": 0.012, "cannon": 0.014},
    # Lower jaw: under the mouth line and ahead of its corner
    jaw=lambda p: smooth(0.004, -0.004, p[:, 2] - np.interp(p[:, 1], [-0.68, -0.63, -0.55], [0.682, 0.680, 0.688])) * smooth(-0.545, -0.575, p[:, 1]),
    face=lambda p: smooth(-0.42, -0.50, p[:, 1]),
    fine=lambda p: smooth(-0.42, -0.50, p[:, 1]), paws=0.4, closed=False,
    fur=lynx_fur, markings=lynx_markings, clips=animal_clips.lynx, mouth=((0, -0.665, 0.675), "jaw"),
)
RAM = SimpleNamespace(
    size=1.24, turn=-np.pi / 2, middle=0.0, camera=Camera(38.0866, 4.1109, 0.1673, 6.4615, 5.0189, -0.0435, 0.5125),
    budget=(12000, 4000, 1000),
    bones=mirrored({
        "root": ((0, 0.34, 0.56), (0, 0.24, 0.56), None),
        **chain(["spine1", "spine2", "chest", "neck1", "neck2", "head"], [(0, 0.34, 0.56), (0, 0.17, 0.56), (0, 0.0, 0.565), (0, -0.20, 0.59), (0, -0.29, 0.68), (0, -0.37, 0.79), (0, -0.57, 0.70)], "root"),
        "jaw": ((0, -0.43, 0.70), (0, -0.56, 0.635), "head"), "ear.L": ((0.095, -0.385, 0.845), (0.165, -0.38, 0.857), "head"),
        "hips": ((0, 0.34, 0.56), (0, 0.48, 0.60), "root"), "tail1": ((0, 0.54, 0.66), (0, 0.575, 0.53), "hips"),
        **chain(["scapula.L", "humerus.L", "radius.L", "cannon.L", "paw.L"], [(0.09, -0.12, 0.68), (0.115, -0.22, 0.49), (0.115, -0.125, 0.385), (0.100, -0.155, 0.205), (0.110, -0.145, 0.075), (0.115, -0.21, 0.02)], "chest"),
        **chain(["femur.L", "tibia.L", "foot.L", "toes.L"], [(0.09, 0.38, 0.55), (0.13, 0.32, 0.37), (0.110, 0.54, 0.265), (0.116, 0.515, 0.075), (0.122, 0.45, 0.02)], "hips"),
    }),
    wide={"chest": [((0, -0.1, 0.45), (0.12, -0.1, 0.55)), ((0, -0.1, 0.42), (0, -0.28, 0.45))], "spine2": [((0, 0.08, 0.45), (0.15, 0.08, 0.55))], "spine1": [((0, 0.24, 0.45), (0.14, 0.24, 0.55))],
          # The horns are part of the head all the way round
          "head": [((0.05 * s, -0.40, 0.93), (0.15 * s, -0.36, 0.97)) for s in (1, -1)] + [((0.15 * s, -0.36, 0.97), (0.27 * s, -0.27, 0.86)) for s in (1, -1)] + [((0.27 * s, -0.27, 0.86), (0.25 * s, -0.36, 0.70)) for s in (1, -1)] + [((0.25 * s, -0.36, 0.70), (0.33 * s, -0.50, 0.82)) for s in (1, -1)]},
    blur={"chest": 0.055, "spine": 0.06, "hips": 0.05, "neck": 0.05, "head": 0.02, "jaw": 0.008, "ear": 0.012, "tail": 0.018, "scapula": 0.05, "humerus": 0.04, "radius": 0.022, "paw": 0.012, "femur": 0.045, "tibia": 0.03, "foot": 0.016, "toes": 0.010, "cannon": 0.014},
    jaw=lambda p: smooth(0.004, -0.004, p[:, 2] - np.interp(p[:, 1], [-0.60, -0.55, -0.47], [0.664, 0.664, 0.690])) * smooth(-0.475, -0.51, p[:, 1]) * smooth(0.07, 0.06, abs(p[:, 0])),
    face=lambda p: smooth(-0.40, -0.45, p[:, 1]),
    closed=True,  # its wool is hundreds of loose layers, which tear when simplified
    fur=None, markings=None, clips=animal_clips.ram, mouth=((0, -0.575, 0.655), "jaw"),
)
ANIMALS = {"crag_lynx": LYNX, "crag_ram": RAM}


def scaled(a):
    return {name: (h * a.size, t * a.size, parent) for name, (h, t, parent) in a.bones.items()}


def model(name, a):
    common.fresh()
    whole = sculpt.load(f"{name}_base", 1.0, a.turn, clean=not a.closed)
    v, _ = build.arrays(whole)
    sculpt.move(whole, v - [a.middle, (v[:, 1].min() + v[:, 1].max()) / 2, 0])
    picture = Projection(name, whole, a.camera, f"{name}_three_quarter.jpg", mirror=True, grey=True)

    lines = {b: [(h, t)] for b, (h, t, _) in a.bones.items() if b != "root"}
    for bone, more in a.wide.items():
        for start, end in more:
            lines[bone] += [(start, end), (np.multiply(start, [-1, 1, 1]), np.multiply(end, [-1, 1, 1]))]
    lines.pop("jaw")
    kind = lambda b: b.split(".")[0].rstrip("0123456789")
    points, faces = build.arrays(whole)
    volume = Volume(points, faces, lines, {b: a.blur[kind(b)] for b in lines}, cell=0.0055 if a.closed else 0.0065)

    paws = lambda p: smooth(0.24, 0.18, p[:, 2])
    v, f = sculpt.closed(volume, a.budget[0]) if a.closed else sculpt.lighter(whole, a.budget[0], lambda v: np.maximum(a.fine(v), a.paws * paws(v)))
    uv, n, baked = sculpt.surface(name, whole, v, f, lambda c: 1 + 0.9 * a.face(c), TEXTURE, 0.022 if a.closed else 0.012)
    canvas = Canvas(TEXTURE, v, n, f, uv)
    rows = lambda image: image[canvas.mask]
    p, noise = canvas.p, Noise(3)
    base = np.clip(to_srgb(rows(baked["DIFFUSE"])), 0, 1)
    views = picture.look(p, canvas.n)
    trusts = [np.minimum(canvas_blur(canvas, t, 6), smooth(0, 0.4, t)) for _, t, _ in views]
    photo, trust = views[0][0], trusts[0]
    # The head is turned towards the camera, so its mirror image would not fit it
    trust = np.maximum(trust, smooth(0.0, 0.2, views[0][1]) * a.face(p))
    second = trusts[1] * (1 - trust) * (1 - a.face(p))
    photo = (photo * trust[:, None] + views[1][0] * second[:, None]) / np.maximum(trust + second, 1e-6)[:, None]
    trust = trust + second
    calm = matched(base, photo, trust, p, np.zeros(len(p)))
    calm = calm * (1 + 0.14 * noise(p, 0.012, 3) + 0.10 * noise(p, 0.003, 2))[:, None]
    colour = calm * (1 - trust[:, None]) + photo * trust[:, None]
    wet = np.zeros(len(p))
    if "--study" in sys.argv:
        np.savez(sculpt.CACHE / f"{name}_study.npz", p=p, n=canvas.n, colour=colour)
    if a.markings:
        colour, wet = a.markings(p, canvas.n, colour, noise)
    grey = colour @ (0.3, 0.59, 0.11)
    fine = grey - canvas_blur(canvas, grey, 5)
    depth = 0.0016 * np.clip(fine, -0.12, 0.12)
    bumps = sculpt.relief(rows(baked["NORMAL"]), canvas.normal_map(canvas.n - canvas.slope(depth))[canvas.mask])
    rough = np.clip(rows(baked["ROUGHNESS"])[:, 1], 0.6, 0.95) + 0.05 * noise(p, 0.01, 2)
    orm = np.c_[np.clip(rows(baked["AO"])[:, 0] * 1.1, 0, 1), np.clip(rough, 0.45, 1) * (1 - wet) + 0.08 * wet, a.fur(p, canvas.n, colour, lambda x, r: canvas_blur(canvas, x, r)) if a.fur else np.zeros(len(p))]
    folder = rigging.WORK
    maps = {"colour": save(folder / f"{name}_colour.png", canvas.spread(colour), limit=TEXTURE),
            "normal": save(folder / f"{name}_normal.png", canvas.spread(bumps), limit=TEXTURE),
            "orm": save(folder / f"{name}_orm.png", canvas.spread(orm), limit=TEXTURE)}
    print(f"{name}: the picture covers {(trust > 0.5).mean():.0%} of the texture")
    coat = rigging.material(name, maps, double=True)

    names = [*volume.names, "jaw"]

    def weigh(v, n):
        w = np.c_[volume.at(v, n), np.zeros(len(v))]
        low = a.jaw(v)[:, None]
        return rigging.trim(w * (1 - low) + low * (np.arange(len(names)) == len(names) - 1))

    levels = [rigging.make_mesh(f"{name}_LOD0", v, f, uv, n, materials=[coat])]
    levels += [sculpt.coarser(levels[0], a.budget[1], f"{name}_LOD1"), sculpt.far_model(f"{name}_LOD2", volume, a.budget[2], p[::9], to_linear(colour[::9]))]
    rig = rigging.armature(f"{name}_rig", scaled(a))
    for o in levels:
        q, t, _ = rigging.read_mesh(o)
        w = weigh(q, sculpt.normals(q, t))
        sculpt.move(o, q * a.size)
        rigging.bind(o, rig, names, w)
        print(o.name, len(t))
    bpy.data.objects.remove(whole)
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(sculpt.CACHE / f"{name}_model.blend"))


def animate(name, a):
    bpy.ops.wm.open_mainfile(filepath=str(sculpt.CACHE / f"{name}_model.blend"))
    rig = bpy.data.objects[f"{name}_rig"]
    clips = a.clips(scaled(a))
    for clip, (seconds, _, pose, _) in clips.items():
        finish.key_clip(rig, clip, seconds, lambda t: pose(t / seconds), "root")
    at, bone = a.mouth
    sockets = finish.add_sockets(rig, {"mouth": (bone, np.multiply(at, a.size), (0, 0, 1), (0, -1, 0))})
    finish.tell(rig, clips)
    common.export([rig, *(bpy.data.objects[f"{name}_LOD{i}"] for i in range(3)), *sockets], name, animations=True)


if __name__ == "__main__":
    for name in [n for n in ANIMALS if n in sys.argv[1:]] or ANIMALS:
        if "--model" in sys.argv or not (sculpt.CACHE / f"{name}_model.blend").exists():
            model(name, ANIMALS[name])
        animate(name, ANIMALS[name])
