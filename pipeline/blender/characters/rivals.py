"""The rival dragons, on Vael's skeleton, so that the game flies them with the same code: Dragon.load('crimson_drake').

    .venv/bin/python pipeline/blender/characters/rivals.py crimson_drake cinder_blood [--draft]

import_sculpt.py does the work it does for Vael. What differs is the paint: the pictures are laid on the sculpts' own textures first, and
those colours are kept, where Vael gets his scales painted. Joints that the fit cannot find are in assets/raw/<name>_base.marks.json.
--draft skips the slow texture compression.
"""
import hashlib
import json
import pickle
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
import head_graft
import import_sculpt as importer
import sculpt
from creatures.paint import Canvas, smooth
from maw import Maw, eye_parts, marked_eye
from photo import Camera, Projection, canvas_blur, matched

SIZE = 4096  # of the raw sculpt's texture once the picture is on it
# file: camera (photo.guessed() and photo.fitted()), picture, whether its backdrop is plain grey
SIGHTS = {
    "crimson_drake_base": (Camera(31.3766, 8.3105, 0.0257, 2.6, 2.5309, -0.0488, -0.0233), "crimson_drake_three_quarter.jpg", True),
    "crimson_drake_head_base": (Camera(43.3462, -1.3408, -0.1267, 2.6, 2.5464, -0.1052, 0.0431), "crimson_drake_head_three_quarter.jpg", True),
    "cinder_blood_base": (Camera(39.7463, -1.8997, 1.5522, 2.6, 2.7160, -0.1348, 0.0305), "cinder_blood_three_quarter.jpg", False),
    "ignis_maw_base": (Camera(40.585, 1.4765, 0.4177, 2.6, 2.7332, -0.0167, 0.0058), "ignis_maw_three_quarter.jpg", True),
    "ignis_maw_head_base": (Camera(44.2687, -1.0109, -0.6492, 2.6, 2.2766, -0.0328, 0.0254), "ignis_maw_head_three_quarter.jpg", True),
}
# import_sculpt.drop_lining() cuts holes where a sculpt is inside out. These are cleaned by sculpt.outer_skin() instead
CLEAN = ("ignis_maw", "crimson_drake")
WINGS = {"crimson_drake_base": 0.13, "cinder_blood_base": 0.12, "ignis_maw_base": 0.2}  # further out than this there is only wing
# How dark the upper side of the wings is, and what colour the skin around the veins has
LOOK = {"crimson_drake": (0.55, "#3a0a08"), "cinder_blood": (0.72, "#4a1c0a"), "ignis_maw": (0.5, "#2a0705")}
# Where the five wing fingers end on the left, from the leading edge inwards, in the sculpt's own coordinates. The crimson drake has only
# four, as has Ignis-Maw, so the skeleton's second lies in the skin between the first two.
TIPS = {
    "crimson_drake": ((0.4676, -0.2648, 0.1503), (0.4352, -0.2263, 0.1276), (0.4973, -0.1648, 0.0088), (0.3580, -0.1038, -0.0198), (0.2376, -0.0905, -0.0187)),
    "cinder_blood": ((0.3715, -0.3552, 0.2378), (0.4984, -0.3218, 0.1801), (0.4773, -0.2614, 0.0613), (0.3494, -0.2501, -0.0122), (0.2376, -0.2519, -0.0375)),
    "ignis_maw": ((0.4650, -0.1450, 0.2650), (0.4000, -0.1000, 0.2500), (0.4900, -0.0200, 0.1600), (0.3620, 0.0000, 0.0500), (0.2250, 0.0100, 0.0000)),
}
# The same on the right, where the sculpt stands askew
RIGHT = {"ignis_maw": ((-0.4650, -0.2000, 0.2750), (-0.4000, -0.1600, 0.2200), (-0.4850, -0.1200, 0.1450), (-0.3550, -0.0500, 0.0450), (-0.2150, 0.0000, 0.0000))}
# How long the wings are, where 1 is the length that Vael's would have on a body this size
SPAN = {"crimson_drake": 0.8, "ignis_maw": 0.74}  # thick arms and few fingers make the wings too large otherwise
# Triangles of one side, and how many of them the head gets. Ignis-Maw fills the screen
BUDGET = {"ignis_maw": (33700, 13400), "crimson_drake": (28700, 9000)}
# The middle of the back seen from above, [x, y] from the neck to the tail, for a sculpt that stands askew
SPINE = {"ignis_maw": ((-0.03, -0.40), (0.012, -0.30), (0.026, -0.20), (0.032, -0.10), (0.042, 0.0), (0.050, 0.10), (0.070, 0.20), (0.113, 0.30), (0.132, 0.37), (0.140, 0.46))}
read = importer.load


def kept(label, facts, make):
    """What make() returns, from .cache if the same was made before. facts: everything that it depends on, next to the code."""
    code = b"".join((common.ROOT / "pipeline/blender" / n).read_bytes() for n in ("dragon_shape.py", "dragon_rig.py", "dragon_traces.py", "sculpt_fit.py", "import_sculpt.py"))
    path = sculpt.CACHE / f"{label}_{hashlib.sha1(code + repr(facts).encode()).hexdigest()[:12]}.pickle"
    if not path.exists():
        made = make()
        path.write_bytes(pickle.dumps(made))
        return made
    print(f"{label}: as before")
    return pickle.loads(path.read_bytes())


class Centre:
    """dragon_rig.Rig.centre, in a form that can be kept in a file."""

    def __init__(self, rig):
        d = rig.d
        self.x, self.spine = d.spine[:, 1] / d.s.k + d.t["side_feet_centre"], d.spine

    def __call__(self, px):
        return np.array([0, *[np.interp(px, self.x, self.spine[:, c]) for c in (1, 2)]])


def template(*a, **k):
    made = model(*a, **k)
    made[6].centre = Centre(made[6])
    return made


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
    image = sculpt.CACHE / f"{path.stem}_pictured.png"  # made by make(), and so is the clean sculpt
    obj = sculpt.cleaned(path.stem) if path.stem.startswith(CLEAN) else read(path)
    node = next(n for n in obj.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE" and n.image.colorspace_settings.name == "sRGB")
    node.image = bpy.data.images.load(str(image))
    return obj


class Fit(importer.Fit):
    """The importer's fit, told where the wing fingers end instead of having to find out."""

    ends = {}
    spine = ()

    def copy(self):
        out = super().copy()
        out.__class__ = Fit
        return out

    def begin(self, pose):
        for side in "LR":
            for i, tip in enumerate(self.ends[side], 1):  # from the start: once the fingers have bunched up, nothing pulls them apart again
                self.tips[f"wing_finger_{i}_{side}"] = (np.array(tip) - self.middle) * self.unit
        return super().begin(pose)

    def full_wings(self, log=print):
        super().full_wings(log)
        self.grow[[b.startswith("wing_") for b in self.names]] *= self.span

    def find_fingers(self, v, f, side, log=print):
        for bone, tip in self.tips.items():
            if bone.endswith(side):
                log(f"  {bone} ends {np.linalg.norm(self.end(bone) - tip):.2f} m from its strut")


    def beside(self, v):
        """How far to the side of the middle of the back a point of the sculpt is, in metres."""
        x, y = ((np.array([(*p, 0) for p in self.spine]) - self.middle) * self.unit).T[:2]
        return v[:, 0] - np.interp(v[:, 1], y, x)

    def carry(self, v, n, f, values, rounds=12):
        out = super().carry(v, n, f, values, rounds)
        if self.spine and out.shape[1] == len(self.names):  # weights: the spikes along the back are no part of the wings, near as they stand
            wing = np.array([b.startswith("wing_") for b in self.names])
            trunk = np.array([b.startswith(("spine", "neck", "pelvis")) for b in self.names])
            keep = smooth(0.030 * self.unit, 0.062 * self.unit, np.abs(self.beside(v)))
            lost = out[:, wing].sum(1) * (1 - keep)
            out[:, wing] *= keep[:, None]
            near = np.exp(-(((v[:, None, 1] - self.pivot[None, trunk, 1]) / 0.6) ** 2)) + 1e-9
            out[:, trunk] += lost[:, None] * near / near.sum(1, keepdims=True)
        return out

    def unfold(self, v, n, w):
        rest, normal = super().unfold(v, n, w)
        if self.spine:  # what is left of the bend in the body goes, so that both halves meet in the middle
            limb = w[:, [b.startswith(("wing_", "leg_")) for b in self.names]].sum(1)
            line = np.flatnonzero((np.abs(self.beside(v)) < 0.006 * self.unit) & (limb < 0.1))
            y = np.linspace(rest[:, 1].min(), rest[:, 1].max(), 60)
            near = np.exp(-(((y[:, None] - rest[line, 1][None]) / 0.35) ** 2)) + 1e-12
            middle = (near * rest[line, 0]).sum(1) / near.sum(1)
            print(f"the back strayed {np.abs(middle).max():.2f} m from the middle")
            rest[:, 0] -= np.interp(rest[:, 1], y, middle) * (1 - limb)
        return rest, normal


class Grin(importer.Graft):
    """A head whose teeth are sculpted shut. There are no lips to cut open, so the jaw stays still and no mouth is built behind it."""

    def open_lips(self, mesh):
        pass

    def inside(self, v, f):
        nothing = np.zeros((0, 3))
        return SimpleNamespace(v=nothing, f=nothing.astype(int), n=nothing, kind=np.zeros(0), lower=np.zeros(0))

    def jaw(self, p, lower):
        return np.zeros(len(p))


HEAD = {"ignis_maw": Maw, "crimson_drake": Maw}
EMBERS = ("ignis_maw",)     # fire shows through their hide
CLUB = ("ignis_maw",)       # a tail that ends in spikes, not in skin like Vael's
plain = importer.paint


def lining(dragon, v, f, uv, n, hints, size):
    """Where the texture shows the inside of the mouth."""
    covering, corner = skin.rasterise(uv, size)
    on = covering >= 0
    share = np.c_[1 - corner[on].sum(1), corner[on]]
    inner = np.zeros((size, size), np.float32)
    inner[on] = (hints[:, importer.MOUTH][f[covering[on]]] * share).sum(1) > 0.5
    return skin.fill_gaps([inner], on)[0]


def flesh(size):
    """Wet, dark meat with folds in it."""
    grain = np.random.default_rng(3).random((size, size)).astype(np.float32)
    even = lambda s: (lambda g: (g - g.mean()) / g.std())(ndimage.gaussian_filter(grain, s, mode="wrap"))
    rough = np.clip(0.5 + 0.16 * even((3, 14)) + 0.12 * even(5) + 0.06 * even(1.2), 0, 1)[..., None]
    return skin.to_srgb(skin.lin("#2a0806") * (1 - rough) + skin.lin("#8a2c22") * rough)


def embers(colour, inner, uv, v, f, n):
    """How deep in the fire each point of the hide lies, 0..1, and the colour with the painted glow put out.

    The picture shows where it glows. Its cracks go on into the dark lines between the plates of throat, chest and shoulders.
    """
    size = len(colour)
    covering, corner = skin.rasterise(uv, size)
    on = covering >= 0
    share = np.c_[1 - corner[on].sum(1), corner[on]]
    blend = lambda x: np.einsum("ij,ijk->ik", share, x[f[covering[on]]]).astype(np.float32)
    p, way = blend(v), blend(n)
    red, green, blue = colour.transpose(2, 0, 1)
    share_of = lambda c: (red - c) / np.maximum(red, 0.05)
    painted = smooth(0.42, 0.68, red) * smooth(0.55, 0.78, share_of(blue)) * smooth(0.28, 0.45, share_of(green))
    painted = np.maximum(painted, 0.8 * ndimage.gaussian_filter(painted, 2))
    grey = colour.mean(2)
    groove = smooth(0.012, 0.055, ndimage.gaussian_filter(grey, 9) - ndimage.gaussian_filter(grey, 1.1))
    # Hottest on throat, chest and belly, then shoulders and flanks; the head, legs and tail stay dark
    noise = skin.Noise()
    under = smooth(-0.1, 0.75, -0.75 * way[:, 2] - 0.65 * way[:, 1])
    trunk = smooth(-2.05, -1.45, p[:, 1]) * smooth(1.1, 0.0, p[:, 1]) * smooth(0.55, 0.95, p[:, 2])
    warm = np.zeros((size, size), np.float32)  # no crack runs into a horn or a claw, whatever colour the shade there has
    neck = smooth(-1.45, -1.2, p[:, 1]) * smooth(2.15, 1.9, p[:, 2]) * smooth(0.50, 0.38, p[:, 0])
    ahead = smooth(-0.75, -0.95, p[:, 1])
    warm[on] = (ahead * neck + (1 - ahead) * smooth(2.3, 2.0, p[:, 2])) * smooth(0.40, 0.75, p[:, 2]) * smooth(1.3, 0.9, p[:, 0]) * smooth(1.6, 0.6, p[:, 1])
    where = np.zeros((size, size), np.float32)
    where[on] = warm[on] * trunk * (0.12 + 0.88 * under) * smooth(0.36, 0.62, noise(p, 2.1, 3) + 0.22 * under)
    deep = np.maximum(painted * warm, 0.85 * groove * where)
    # The back of the mouth is the mouth of the furnace, and its light falls on tongue, gums and the backs of the teeth
    back, within = np.zeros((2, size, size), np.float32)
    back[on], within[on] = Maw.latest.depth(p)
    deep = np.maximum(deep, within * (0.34 + 0.30 * back))
    meat = colour[..., 0] / max(float(colour[..., 0][inner > 0.5].mean()), 0.05) if (inner > 0.5).any() else 1  # folds of the lining stand out against the fire
    deep = np.where(inner > 0.5, (0.24 + 0.72 * back ** 2.6) * np.clip(1.5 - 0.5 * meat, 0.6, 1.25), deep)
    deep, = skin.fill_gaps([deep.astype(np.float32)], on)
    cold = np.clip(grey[..., None] * 0.45, 0.02, 0.16) * np.array([1.0, 0.72, 0.62])
    return np.clip(deep, 0, 1), np.where(inner[..., None] > 0.5, colour, colour + (cold - colour) * np.clip(painted * 1.1, 0, 1)[..., None])


def paint(rival, baked, uv, v, f, n, deep, slot, folder, coat=None):
    """import_sculpt.paint() without the charcoal and rust that belong to Vael."""
    if not slot:
        colour = baked["DIFFUSE"]
        if coat is not None and coat.any():
            colour = np.where(coat[..., None] > 0.5, flesh(len(coat)), colour)
            baked = {**baked, "ROUGHNESS": np.where(coat[..., None] > 0.5, 0.45, baked["ROUGHNESS"]), "NORMAL": np.where(coat[..., None] > 0.5, [0.5, 0.5, 1.0], baked["NORMAL"])}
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
        if rival not in EMBERS:
            return plain(changed, uv, v, f, n, deep, slot, folder, None)
        fire, changed["DIFFUSE"] = embers(changed["DIFFUSE"], coat, uv, v, f, n)
        paths = plain(changed, uv, v, f, n, deep, slot, folder, None)
        data = np.array(Image.open(paths[2]), np.float32)[::-1] / 255
        data[..., 2] = fire
        build.save(folder, "skin_orm", data)
        return paths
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


TARGETS, model, fitted = (importer.TARGET, importer.HEAD_TARGET), build.model, importer.fitted


find_eye, plain_eye, material, unwrap, bake = importer.find_eye, importer.eye_parts, build.material, importer.unwrap, importer.bake


def digest(*things):
    return hashlib.sha1(b"".join(np.ascontiguousarray(x).tobytes() for x in things)).hexdigest()


def baked(high, low, size, folder, name):
    """import_sculpt.bake(), which takes most of the time, only when a shape or a picture has changed."""
    uv = np.empty(len(low.data.loops) * 2, np.float32)
    low.data.uv_layers.active.data.foreach_get("uv", uv)
    pictures = [p.stat().st_mtime for p in sorted(sculpt.CACHE.glob(f"{name}*_pictured.png"))]
    facts = digest(*build.arrays(high), *build.arrays(low), uv), size, pictures
    return kept(f"{name}_bake", facts, lambda: bake(high, low, size, folder, name))


def placed(name, rig, *rest):
    fit, extra, hints = fitted(rig, *rest)
    if name in CLUB:
        extra[:, -1] *= fit.w[:, [b.startswith("wing_") for b in fit.names]].sum(1) > 0.5
    return fit, extra, hints


def marked(mat, fire):
    if fire:
        mat["embers"] = 1  # build_dragon.finish() then exports the third channel of its data map
    return mat


def make(name):
    for path in (common.RAW / f"{name}_base.glb", common.RAW / f"{name}_head_base.glb"):
        if path.exists():
            pictured(path)
    common.fresh()
    v, _ = build.arrays(load(common.RAW / f"{name}_base.glb"))
    Fit.ends = {"L": TIPS[name], "R": RIGHT.get(name, [(-x, y, z) for x, y, z in TIPS[name]])}
    Fit.middle = (v.min(0) + v.max(0)) / 2
    Fit.unit = importer.LENGTH_M * 1.5 / np.linalg.norm(np.ptp(v, axis=0))
    Fit.span, Fit.spine = SPAN.get(name, 1.0), SPINE.get(name, ())
    importer.Fit, importer.Graft = Fit, HEAD.get(name, Grin)
    importer.TARGET, importer.HEAD_TARGET = BUDGET.get(name, TARGETS)
    importer.load = load
    if name in CLEAN:
        importer.drop_lining = lambda obj: None
        importer.LAP = head_graft.LAP = 0.15  # large triangles need a longer overlap, or the neck gapes at the join
    importer.scaly = lining
    marks = common.RAW / f"{name}_base.marks.json"
    facts = name, TIPS[name], RIGHT.get(name), Fit.spine, marks.read_text() if marks.exists() else ""
    build.model = lambda *a, **k: kept("template", (), lambda: template(*a, **k))
    importer.fitted = lambda *a: kept(f"{name}_fit", facts, lambda: placed(name, *a))
    importer.UNWRAP = {"method": "MINIMUM_STRETCH", "iterations": 25} if name in CLEAN else {"method": "ANGLE_BASED"}
    importer.unwrap = lambda v, f: kept(f"{name}_uv", digest(v, f), lambda: unwrap(v, f))
    importer.bake = baked
    head = common.RAW / f"{name}_head_base.marks.json"
    notes = json.loads(head.read_text()) if head.exists() else {}
    importer.find_eye, importer.eye_parts = marked_eye(notes, find_eye), eye_parts if "gaze" in notes else plain_eye
    build.material = lambda label, *a: marked(material(label, *a), name in EMBERS and label.endswith("_skin"))
    importer.paint = lambda *rest, **more: paint(name, *rest, **more)
    if "--draft" in sys.argv:
        run = subprocess.run
        common.subprocess = SimpleNamespace(run=lambda command, **k: run(["cp", command[-2], command[-1] + ".new"], **k) and run(["mv", command[-1] + ".new", command[-1]], **k))
    importer.main(Rival(name), common.RAW / f"{name}_base.glb")


if __name__ == "__main__":
    for name in sys.argv[1:]:
        if name in LOOK:
            make(name)
