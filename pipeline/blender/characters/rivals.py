"""The rival dragons, on Vael's skeleton, so that the game flies them with the same code: Dragon.load('crimson_drake').

    .venv/bin/python pipeline/blender/characters/rivals.py crimson_drake cinder_blood [--draft]

import_sculpt.py does the work it does for Vael. What differs is the paint: the pictures are laid on the sculpts' own textures first, and
those colours are kept, where Vael gets his scales painted. Joints that the fit cannot find are in assets/raw/<name>_base.marks.json.
--draft skips the slow texture compression.
"""
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import bpy
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import build_dragon as build
import common
import dragon_skin as skin
import import_sculpt as importer
import sculpt
from creatures.paint import Canvas, smooth
from weights import Volume
from photo import Camera, Projection, canvas_blur, matched

SIZE = 4096  # of the raw sculpt's texture once the picture is on it
# file: camera (photo.guessed() and photo.fitted()), picture, whether its backdrop is plain grey
SIGHTS = {
    "crimson_drake_base": (Camera(31.3766, 8.3105, 0.0257, 2.6, 2.5309, -0.0488, -0.0233), "crimson_drake_three_quarter.jpg", True),
    "crimson_drake_head_base": (Camera(43.3462, -1.3408, -0.1267, 2.6, 2.5464, -0.1052, 0.0431), "crimson_drake_head_three_quarter.jpg", True),
    "cinder_blood_base": (Camera(39.7463, -1.8997, 1.5522, 2.6, 2.7160, -0.1348, 0.0305), "cinder_blood_three_quarter.jpg", False),
}
WINGS = {"crimson_drake_base": 0.13, "cinder_blood_base": 0.12}  # further out than this there is only wing
# How dark the upper side of the wings is, and what colour the skin around the veins has
LOOK = {"crimson_drake": (0.55, "#3a0a08"), "cinder_blood": (0.72, "#4a1c0a")}
# Where the five wing fingers end on the left, from the leading edge inwards, in the sculpt's own coordinates. The crimson drake has only
# four, so the skeleton's second lies in the skin between the first two.
TIPS = {
    "crimson_drake": ((0.4676, -0.2648, 0.1503), (0.4352, -0.2263, 0.1276), (0.4973, -0.1648, 0.0088), (0.3580, -0.1038, -0.0198), (0.2376, -0.0905, -0.0187)),
    "cinder_blood": ((0.3715, -0.3552, 0.2378), (0.4984, -0.3218, 0.1801), (0.4773, -0.2614, 0.0613), (0.3494, -0.2501, -0.0122), (0.2376, -0.2519, -0.0375)),
}
# Middle of the painted left eye, seen from the side in the sculpt's own coordinates (y, z), and the radius of the eyeball in metres. It
# lies deep under a brow that serves as its lid. Others get the eyes and lids that the importer makes.
EYES = {"cinder_blood": ((-0.4531, 0.0985), 0.030)}
read = importer.load


class Rival(str):
    """A name that import_sculpt.main() takes for Vael when it looks up the drawing that the skeleton comes from."""

    def __hash__(self):
        return hash("vael")

    def __eq__(self, other):
        return other == "vael" or str.__eq__(self, other)


def pixels(image):
    out = np.empty(image.size[0] * image.size[1] * 4, np.float32)
    image.pixels.foreach_get(out)
    return out.reshape(image.size[1], image.size[0], 4)[::-1, :, :3]


def pictured(path):
    """The colour texture of a raw sculpt with its picture on it, as an image file. Kept in .cache."""
    out = sculpt.CACHE / f"{path.stem}_pictured.png"
    if out.exists() and out.stat().st_mtime > max(path.stat().st_mtime, Path(__file__).stat().st_mtime if "--paint" in sys.argv else 0):
        return out
    camera, picture, grey = SIGHTS[path.stem]
    common.fresh()
    clean = sculpt.load(path.stem)
    view = Projection(path.stem, clean, camera, picture, mirror=False, grey=grey, margin=4)
    bpy.data.objects.remove(clean)
    obj = read(path)
    v, f = build.arrays(obj)
    uv = np.empty(len(obj.data.loops) * 2, np.float32)
    obj.data.uv_layers.active.data.foreach_get("uv", uv)
    canvas = Canvas(SIZE, v, sculpt.normals(v, f), f, uv.reshape(-1, 3, 2).astype(float))
    own = pixels(next(n.image for n in obj.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE" and n.image.colorspace_settings.name == "sRGB"))
    grid = [np.arange(SIZE) * own.shape[0] / SIZE] * 2
    own = np.stack([ndimage.map_coordinates(own[..., k], np.meshgrid(*grid, indexing="ij"), order=1, mode="nearest") for k in range(3)], 2)
    base, p = own[canvas.mask], canvas.p
    photo, trust = np.zeros_like(base), np.zeros(len(p), np.float32)
    # The left side is the one the game shows, mirrored
    left = p[:, 0] > -0.02
    wing = np.abs(p[:, 0]) > WINGS.get(path.stem, 9)
    for loose, back in ((False, False), (True, False), (False, True)):
        some = np.flatnonzero(left & (trust < 0.98) & (wing if back else True))
        if not len(some):
            continue
        # A wing is a thin sheet with the same struts on both sides, so its back can wear the picture of its front
        n = canvas.n[some] * (-1 if back else 1)
        colour, t, _ = view.look(p[some], n, 0.03 if back else 0.004, loose=loose)[0]
        full = np.zeros(len(p), np.float32)
        full[some] = t
        t = np.minimum(canvas_blur(canvas, full, 3)[some], smooth(0, 0.3, t)) * (1 - trust[some])
        photo[some] = (photo[some] * trust[some, None] + colour * t[:, None]) / np.maximum(trust[some] + t, 1e-6)[:, None]
        trust[some] += t
    calm = matched(base, photo, trust, p, np.zeros(len(p)), near=600, tint=0.12)
    colour = calm * (1 - trust[:, None]) + photo * trust[:, None]
    print(f"{path.stem}: the picture covers {(trust[left] > 0.5).mean():.0%} of the left side")
    Image.fromarray((np.clip(canvas.spread(colour), 0, 1) * 255).astype(np.uint8)).save(out)
    return out


def load(path):
    """import_sculpt.load(), with the picture on."""
    if path.stem not in SIGHTS:
        return read(path)
    image = sculpt.CACHE / f"{path.stem}_pictured.png"  # made by make()
    obj = read(path)
    node = next(n for n in obj.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE" and n.image.colorspace_settings.name == "sRGB")
    node.image = bpy.data.images.load(str(image))
    return obj


class Fit(importer.Fit):
    """The importer's fit, told where the wing fingers end instead of having to find out."""

    ends = ()

    def copy(self):
        out = super().copy()
        out.__class__ = Fit
        return out

    def begin(self, pose):
        for side in "LR":
            for i, tip in enumerate(self.ends, 1):  # from the start: once the fingers have bunched up, nothing pulls them apart again
                self.tips[f"wing_finger_{i}_{side}"] = (np.array(tip) * [1 if side == "L" else -1, 1, 1] - self.middle) * self.unit
        return super().begin(pose)

    def full_wings(self, log=print):
        super().full_wings(log)
        self.grow[[b.startswith("wing_") for b in self.names]] *= self.span

    def find_fingers(self, v, f, side, log=print):
        for bone, tip in self.tips.items():
            if bone.endswith(side):
                log(f"  {bone} ends {np.linalg.norm(self.end(bone) - tip):.2f} m from its strut")


class Grin(importer.Graft):
    """A head whose teeth are sculpted shut. There are no lips to cut open, so the jaw stays still and no mouth is built behind it."""

    def open_lips(self, mesh):
        pass

    def inside(self, v, f):
        nothing = np.zeros((0, 3))
        return SimpleNamespace(v=nothing, f=nothing.astype(int), n=nothing, kind=np.zeros(0), lower=np.zeros(0))

    def jaw(self, p, lower):
        return np.zeros(len(p))


plain = importer.paint


def paint(rival, baked, uv, v, f, n, deep, slot, folder, coat=None, wing=None):
    """import_sculpt.paint() without the charcoal and rust that belong to Vael."""
    if not slot:
        colour = baked["DIFFUSE"]
        # What is darker than its surroundings lies deeper: scales, creases, the grain of the horns
        grey = colour.mean(2)
        fine = np.clip(ndimage.gaussian_filter(grey, 0.8) - ndimage.gaussian_filter(grey, 7), -0.12, 0.12)
        dy, dx = np.gradient(fine)
        normal = baked["NORMAL"]
        slope = np.dstack([(normal[..., :2] - 0.5) / np.maximum(normal[..., 2:] - 0.5, 0.12), np.ones_like(grey)])
        slope[..., 0] -= 5.0 * dx
        slope[..., 1] -= 5.0 * dy  # rows run upwards here, as UVs do
        rough = np.clip(baked["ROUGHNESS"], 0.45, 0.9) - 0.8 * fine[..., None]
        changed = {**baked, "DIFFUSE": np.clip(colour * 1.12, 0, 1), "NORMAL": slope / np.linalg.norm(slope, axis=2, keepdims=True) / 2 + 0.5, "ROUGHNESS": np.clip(rough, 0.3, 1)}
        return plain(changed, uv, v, f, n, deep, slot, folder, None)
    # Torn spots of the sculpt measure as thin as wing skin and would glow with the light behind them. An arm is never thin
    for a, z in ARM:
        t = np.clip((v - a) @ (z - a) / ((z - a) @ (z - a)), 0, 1)
        deep = np.maximum(deep, 1.2 * importer.THIN[1] * smooth(0.30, 0.17, np.linalg.norm(v - a - t[:, None] * (z - a), axis=1)))
    paths = plain(baked, uv, v, f, n, deep, slot, folder, None)  # for its veins, thickness and surface
    dark, vein_colour = LOOK[rival]
    size = len(baked["DIFFUSE"])
    covering, corner = skin.rasterise(uv, size)
    on = covering >= 0
    share = np.c_[1 - corner[on].sum(1), corner[on]]
    blend = lambda x: np.einsum("ij,ijk->ik", share, x[f[covering[on]]])
    data = np.array(Image.open(folder / "membrane_orm.png"), np.float32)[::-1] / 255
    vein, thick = data[..., 0][on][:, None], data[..., 2][on][:, None]
    colour = baked["DIFFUSE"].copy()
    own = skin.to_lin(np.clip(colour[on], 0, 1))
    own = skin.mix(own, skin.lin(vein_colour), 0.45 * vein[:, 0] * (1 - thick[:, 0]))
    above = skin.smoothstep(-0.25, 0.35, blend(n)[:, 2])[:, None]
    colour[on] = skin.to_srgb(own * (1 - (1 - dark) * above)) * (0.65 + 0.35 * baked["AO"][..., 1][on])[:, None]
    colour, = skin.fill_gaps([colour], on)
    build.save(folder, "membrane_colour", np.clip(colour, 0, 1))
    return paths


BLUR = {"spine": 0.16, "pelvis": 0.16, "tail": 0.16, "leg_front": 0.11, "leg_rear": 0.13, "leg_front_lower": 0.07, "leg_rear_lower": 0.08, "leg_rear_hock": 0.06, "leg_front_foot": 0.05, "leg_rear_foot": 0.05, "talon": 0.03}


ARM = []  # upper arm and forearm of the left wing in the rest pose, from reweigh()


def reweigh(v, n, f, w, bones, rig):
    """Weights of trunk and legs, measured through the body. Taken from the nearest point of the template, the thighs got hold of the belly
    and tore it when the legs fold back. Neck, head, wings and the rest of the tail keep theirs."""
    joints = [np.asarray(bones[f"wing_{b}_L"][0], float) for b in ("shoulder", "elbow", "wrist")]
    ARM[:] = zip(joints, joints[1:])
    ours = [b for b in rig.names if b.startswith(("spine", "pelvis", "leg_", "talon_", "tail_01"))]
    lines = {b: [bones[b][:2]] for b in ours}
    other = np.flatnonzero(v[:, 0] > 0)
    index = np.arange(len(v))
    index[other] = len(v) + np.arange(len(other))
    whole = np.concatenate([v, v[other] * [-1, 1, 1]]), np.concatenate([f, index[f][:, ::-1]])
    # The trunk is far wider than its bones: ribs, belly and back get lines of their own
    trunk = [b for b in ours if b.startswith(("spine", "pelvis", "tail_01"))]
    middle = v[(v[:, 0] < 0.08)]
    for b in trunk:
        a, z = np.asarray(bones[b][0], float), np.asarray(bones[b][1], float)
        ends = []
        for p in (a, z):
            here = middle[abs(middle[:, 1] - p[1]) < 0.12]
            low = np.percentile(here[:, 2], 3) if len(here) else p[2] - 0.4
            ends.append((p, max(p[2] - low, 0.1)))
        for x, down in ((0, 0.75), (0.30, 0.70), (0.50, 0.40), (0, -0.30), (0.25, -0.22)):
            for side in (1, -1):
                lines[b].append(tuple(p + np.array([side * x * deep, 0, -down * deep]) for p, deep in ends))
    kind = lambda b: next(BLUR[k] for k in sorted(BLUR, key=len, reverse=True) if b.startswith(k))
    volume = Volume(*whole, lines, {b: kind(b) for b in lines}, cell=0.032, gaps=2)
    new, col = volume.at(v, n), [rig.column[b] for b in volume.names]
    out = w.copy()
    out[:, col] = w[:, col].sum(1, keepdims=True) * new / np.maximum(new.sum(1, keepdims=True), 1e-6)
    return out


def narrow_eyes(name):
    """Put the eyeballs where the picture has the eyes, without lids."""
    (y, z), radius = EYES[name]
    seen, fitted, parts = {}, importer.fitted, importer.eye_parts

    def remember(rig, data, v, *rest):
        seen["v"] = v / Fit.unit + Fit.middle
        return fitted(rig, data, v, *rest)

    def find(v, n, *_):
        at = seen["v"]
        near = np.flatnonzero((np.hypot(at[:, 1] - y, at[:, 2] - z) < 0.004) & (at[:, 0] > 0))
        near = near[at[near, 0] > at[near, 0].max() - 0.006]
        middle, way = v[near].mean(0), n[near].mean(0)
        print(f"  eye at {middle.round(3)} from {len(near)} points")
        return middle, way / np.linalg.norm(way), radius / 1.25

    importer.fitted, importer.find_eye = remember, find
    importer.eye_parts = lambda dragon, middle, way, size: (part for part in parts(dragon, middle - way * size * 0.45, way, size) if part[0] == "eye")


def make(name):
    for path in (common.RAW / f"{name}_base.glb", common.RAW / f"{name}_head_base.glb"):
        if path.exists():
            pictured(path)
    common.fresh()
    v, _ = build.arrays(read(common.RAW / f"{name}_base.glb"))
    Fit.ends, Fit.middle = TIPS[name], (v.min(0) + v.max(0)) / 2
    Fit.unit = importer.LENGTH_M * 1.5 / np.linalg.norm(np.ptp(v, axis=0))
    Fit.span = {"crimson_drake": 0.8}.get(name, 1.0)  # thick arms and few fingers make his wings too large otherwise
    importer.Fit, importer.Graft = Fit, Grin
    importer.WingBones = None  # their pictures already show slender, painted fingers
    importer.load = load
    importer.reweigh = reweigh
    if name in EYES:
        narrow_eyes(name)
    importer.scaly = lambda *_: None
    importer.paint = lambda *rest, **more: paint(name, *rest, **more)
    if "--draft" in sys.argv:
        run = subprocess.run
        common.subprocess = SimpleNamespace(run=lambda command, **k: run(["cp", command[-2], command[-1]], **k))
    importer.main(Rival(name), common.RAW / f"{name}_base.glb")


if __name__ == "__main__":
    for name in sys.argv[1:]:
        if name in LOOK:
            make(name)
