"""Vael just hatched, on the bones of the grown dragon, but in the hatchling's own shape and stance.

    .venv/bin/python pipeline/blender/characters/hatchling.py [--draft]

The sculpt stands on four short legs with half folded wings. That stays the rest pose: unfolding it into the grown dragon's would
stretch a skin that is seen from an arm's length. So poses for this model start from there, see src/story/hatchling.ts.
The left side is the one in the picture. It is kept and mirrored. The mouth is cut open and gets an inside, the painted eyes make
way for eyeballs with lids. Everything is measured in the sculpt's own size (1 from nose to tail, facing -y) and enlarged at the end.
"""
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import bpy
import bmesh  # only exists once bpy is loaded
import numpy as np
from scipy import ndimage
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import build_dragon as build
import common
import import_sculpt as importer
import sculpt
from weights import sculpts
from creatures import build as rigging
from creatures.paint import Canvas, Noise, save, smooth, to_srgb
from head_graft import Graft
from photo import Camera, Projection, canvas_blur, matched
from weights import Volume

NAME = "vael_hatchling"
SIZE = 6.95       # makes it as long as a scout, which the game then shrinks to 0.13
MIDDLE = -0.008   # x of its middle
CAMERA = Camera(42.0996, 4.213, -0.66, 2.6, 1.6956, -0.0703, -0.0124)
TRIANGLES = 19500  # of one side
TEXTURE = 2048
WING = 9000        # triangles of one wing
SKIN, CELL = 0.0021, 0.0015  # half the thickness of its skin, and how finely it is measured
TAIL = np.array([[0.10, 0.008], [0.15, 0.025], [0.20, 0.040], [0.25, 0.065], [0.30, 0.090], [0.35, 0.112], [0.40, 0.137], [0.45, 0.190], [0.50, 0.245]])  # y, x of its bent tail
LEAN = 0.052      # its front stands a little lower than its rear: how much to raise it for each length ahead
# The mouth is a smile: the height of the lips by x, read off a straight view of the sculpt once its feet are level
LIP = lambda x: np.interp(np.abs(x), [0, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.10, 0.12], [-0.0315, -0.0315, -0.0305, -0.028, -0.023, -0.0165, -0.008, 0, 0.007, 0.013, 0.024])
CORNER = -0.385

SPINE = {"pelvis": (0, 0.075, -0.10), "spine_01": (0, 0.045, -0.095), "spine_02": (0, -0.01, -0.085), "spine_03": (0, -0.065, -0.075), "spine_04": (0, -0.115, -0.065),
         "neck_01": (0, -0.160, -0.045), "neck_02": (0, -0.185, -0.022), "neck_03": (0, -0.208, 0.003), "neck_04": (0, -0.228, 0.028), "head": (0, -0.248, 0.050)}
TAIL_AT = [(0.10, -0.115), (0.15, -0.140), (0.20, -0.162), (0.25, -0.180), (0.30, -0.192), (0.355, -0.190), (0.41, -0.170), (0.47, -0.135), (0.545, -0.095)]
LIMBS = (
    (("wing_shoulder", "wing_elbow", "wing_wrist"), ((0.075, -0.095, 0.010), (0.135, -0.050, 0.055), (0.180, -0.135, 0.185), (0.195, -0.11, 0.185)), "spine_04"),
    (("leg_front", "leg_front_lower", "leg_front_foot"), ((0.105, -0.150, -0.075), (0.120, -0.125, -0.175), (0.128, -0.195, -0.250), (0.130, -0.265, -0.275)), "spine_04"),
    (("leg_rear", "leg_rear_lower", "leg_rear_hock", "leg_rear_foot"), ((0.095, 0.065, -0.090), (0.118, -0.005, -0.170), (0.112, 0.080, -0.215), (0.130, 0.050, -0.252), (0.138, -0.015, -0.265)), "pelvis"),
)
WRIST = (0.183, -0.130, 0.185)
FINGERS = ((0.285, 0.305, -0.025), (0.245, 0.235, 0.050), (0.210, 0.190, 0.000), (0.155, 0.115, -0.005), (0.110, 0.030, 0.020))
TALONS = {"front": ((0.085, -0.285, -0.283), (0.115, -0.300, -0.283), (0.150, -0.292, -0.283), (0.180, -0.255, -0.283)),
          "rear": ((0.092, -0.035, -0.270), (0.125, -0.045, -0.270), (0.160, -0.035, -0.270), (0.190, 0.000, -0.270))}
BLUR = {"head": 0.014, "jaw": 0.010, "neck": 0.020, "spine": 0.030, "pelvis": 0.030, "tail": 0.022, "wing_shoulder": 0.022, "wing": 0.012, "leg_front_foot": 0.012, "leg_rear_foot": 0.012, "leg": 0.022, "talon": 0.005}


def straight(p):
    """Lay the tail into the middle, and stand all four feet on one level."""
    p = p.copy()
    walk = np.r_[0, np.cumsum(np.linalg.norm(np.diff(TAIL, axis=0), axis=1))]
    s = np.linspace(0, walk[-1], 400)
    line = np.c_[np.interp(s, walk, TAIL[:, 1]), np.interp(s, walk, TAIL[:, 0])]
    way = np.gradient(line, axis=0)
    way /= np.linalg.norm(way, axis=1, keepdims=True)
    i = cKDTree(line).query(p[:, :2])[1]
    off = p[:, :2] - line[i]
    aside, ahead = off[:, 0] * way[i, 1] - off[:, 1] * way[i, 0], (off * way[i]).sum(1)
    tail = (p[:, 1] > 0.10) & (np.abs(aside) < 0.102) & ((p[:, 2] < 0.03) | (np.abs(aside) < 0.05))
    laid = np.c_[aside, TAIL[0, 0] + s[i] + ahead]
    much = (tail * smooth(0.10, 0.17, p[:, 1]))[:, None]
    p[:, 0] -= MIDDLE
    p[:, :2] = p[:, :2] * (1 - much) + laid * much
    p[:, 2] -= LEAN * (p[:, 1] + 0.23)
    return p


class Smile(Graft):
    """The grown dragon's mouth, in a head whose lips curve up to the sides."""

    def __init__(self):
        self.scale = 0.245  # of the parts inside, which are made for a much larger head
        self.lips = np.array([[-0.492, -0.031], [-0.475, -0.029], [-0.460, -0.021], [-0.440, -0.007], [-0.420, 0.003], [-0.400, 0.011], [CORNER, 0.016]])
        self.corner = self.lips[-1]

    def above_lips(self, p):
        return p[:, 2] - LIP(p[:, 0])

    def open_lips(self, mesh):
        there = lambda v: v.co.y < CORNER + 0.004 and v.co.z < 0.05
        faces = [f for f in mesh.faces if all(there(v) for v in f.verts)]
        part = [*{v for f in faces for v in f.verts}, *{e for f in faces for e in f.edges}, *faces]
        for v in mesh.verts:
            v.co.z -= float(LIP(v.co.x))
        made = bmesh.ops.bisect_plane(mesh, geom=part, dist=3e-5, plane_co=(0, 0, 0), plane_no=(0, 0, 1))["geom_cut"]
        for v in mesh.verts:
            v.co.z += float(LIP(v.co.x))
        edges = [e for e in made if isinstance(e, bmesh.types.BMEdge) and all(v.co.y <= CORNER for v in e.verts)]
        bmesh.ops.split_edges(mesh, edges=edges)
        bmesh.ops.triangulate(mesh, faces=mesh.faces)

    def on_lips(self, v):
        return (v[:, 1] <= CORNER + 1e-4) & (np.abs(self.above_lips(v)) < 2e-4)

    def rims(self, v, f):
        edge = np.sort(f[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), 1)
        edge, count = np.unique(edge, axis=0, return_counts=True)
        edge = edge[count == 1]
        rim = np.unique(edge[self.on_lips(v)[edge].all(1)])
        lower = self.lower_side(v, f)[rim] > 0.5
        ends = rim[v[rim, 1].argmax()]
        # From the corner round to the middle of the snout: x falls all the way
        order = lambda ids: ids[np.argsort(-np.arctan2(v[ids, 0], -(v[ids, 1] + 0.40)))]
        return [np.r_[ends, order(rim[(lower == side) & (rim != ends)])] for side in (False, True)]

    def jaw(self, p, lower):
        y, _ = self.corner
        ahead = smooth(y + 0.045, y - 0.012, p[:, 1])
        below = np.clip(-self.above_lips(p), 0, None)
        clear = np.hypot(np.maximum(y - p[:, 1], 0), below)
        return ahead * smooth(0.0, 0.014, clear) * lower


def find_eye(v, n, colours):
    """Middle and size of a ball that fills the opening of the sculpted left eye, and the way it looks."""
    near = (v[:, 0] > 0.025) & (v[:, 1] < -0.39) & (v[:, 2] > 0.02) & (v[:, 2] < 0.12)
    amber = near & (colours[:, 0] > 0.35) & (colours[:, 0] - colours[:, 2] > 0.22)
    # The ring of the iris is wider on one side in the sculpt: go by its extent
    low, high = np.percentile(v[amber], [4, 96], axis=0)
    spot = (low + high) / 2
    way = n[near & (np.linalg.norm(v - spot, axis=1) < 0.022)].mean(0)
    way /= np.linalg.norm(way)
    size = 0.041
    surface = np.median((v[near & (np.linalg.norm(v - spot, axis=1) < 0.012)] - spot) @ way)
    middle = spot + way * (surface - size)
    print(f"eye at {middle.round(3)}, looking {way.round(2)}, opening {(high - low).round(3)} at {spot.round(3)}")
    return middle, size, way


def ball(middle, size, gaze, rows=18, columns=30):
    """The eyeball: vertices, triangles, normals and where each point is on the picture of the eye."""
    across = np.cross([0, 0, 1.0], gaze)
    across /= np.linalg.norm(across)
    up = np.cross(gaze, across)
    a, b = np.linspace(0, np.pi * 0.72, rows), np.linspace(0, 2 * np.pi, columns, endpoint=False)
    aa, bb = np.meshgrid(a, b, indexing="ij")
    way = np.cos(aa)[..., None] * gaze + np.sin(aa)[..., None] * (np.cos(bb)[..., None] * across + np.sin(bb)[..., None] * up)
    # The cornea bulges out of the ball
    bulge = 1 + 0.075 * smooth(0.62, 0.0, aa)
    v = middle + (way * (size * bulge)[..., None] if np.ndim(size) else way * size * bulge[..., None])
    i = np.arange(rows * columns).reshape(rows, columns)
    j = np.roll(i, -1, 1)
    f = np.concatenate([np.stack([i[:-1], i[1:], j[1:]], -1).reshape(-1, 3), np.stack([i[:-1], j[1:], j[:-1]], -1).reshape(-1, 3)])
    v, way = v.reshape(-1, 3), way.reshape(-1, 3)
    f = f[np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1) > 1e-12]
    outwards = (np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]) * (v[f].mean(1) - middle)).sum(1) > 0
    f = np.where(outwards[:, None], f, f[:, ::-1])
    flat = np.stack([np.cos(bb) * aa, np.sin(bb) * aa], -1).reshape(-1, 2) / (np.pi * 0.72) * 0.40
    return v, f, sculpt.normals(v, f), 0.5 + flat, across


def lid(middle, size, gaze, across, rows=9, columns=17):
    """The upper lid: a slice of a slightly larger ball, wound back into the brow. Turning it about `across` by CLOSING closes the eye."""
    up = np.cross(gaze, across)
    a, b = np.radians(np.linspace(52, 168, rows)), np.linspace(-1, 1, columns)
    aa, bb = np.meshgrid(a, b, indexing="ij")
    side = bb * np.radians(84)
    way = np.sin(side)[..., None] * across + np.cos(side)[..., None] * (np.cos(aa)[..., None] * gaze + np.sin(aa)[..., None] * up)
    thick = 1.095 + 0.035 * np.exp(-((aa - a[0]) / 0.10) ** 2)  # a fleshy rim
    v = (middle + way * (size * thick)[..., None]).reshape(-1, 3)
    i = np.arange(rows * columns).reshape(rows, columns)
    f = np.concatenate([np.stack([i[:-1, :-1], i[1:, :-1], i[1:, 1:]], -1).reshape(-1, 3), np.stack([i[:-1, :-1], i[1:, 1:], i[:-1, 1:]], -1).reshape(-1, 3)])
    outwards = (np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]) * (v[f].mean(1) - middle)).sum(1) > 0
    f = np.where(outwards[:, None], f, f[:, ::-1])
    return v, f, sculpt.normals(v, f), np.c_[bb.ravel(), (aa.ravel() - a[0]) / (a[-1] - a[0])]


def eye_picture(size=1024):
    """Amber iris with a tall pupil. The corners of the picture hold the colours of gums (left) and teeth (right)."""
    noise = Noise(7)
    y, x = np.mgrid[:size, :size]
    x, y = (x + 0.5) / size - 0.5, 0.5 - (y + 0.5) / size
    r, turn = np.hypot(x, y) / 0.40 * 0.72 * 180, np.arctan2(y, x)  # degrees from the middle
    ring = np.stack([np.cos(turn), np.sin(turn)], -1)
    look = lambda p, scale, n=3: noise(p.reshape(-1, 3).astype(np.float32), scale, n).reshape(size, size)
    fibre = look(np.dstack([ring * 1.0, r / 90]), 0.05) * 0.6 + look(np.dstack([ring * 1.0, r / 300]), 0.018) * 0.55
    fleck = look(np.dstack([x * 6, y * 6, 0 * x]), 0.16)
    iris = 47.0
    share = r / iris
    warm = np.array([0.97, 0.56, 0.08]) * (1 + 0.22 * fibre)[..., None]
    warm = warm * (1 - 0.45 * smooth(0.25, 0.75, fleck)[..., None] * [0.35, 0.65, 0.8])
    gold = np.exp(-((share - 0.42) / 0.16) ** 2)[..., None]
    colour = warm * (1 - 0.5 * gold) + np.array([1.0, 0.80, 0.30]) * 0.5 * gold * (1 + 0.15 * fibre)[..., None]
    colour = colour * (1 - 0.75 * smooth(0.72, 1.0, share + 0.03 * fibre))[..., None]
    white = np.array([0.16, 0.09, 0.05]) * (1 + 0.3 * fibre)[..., None]
    rim = smooth(0.97, 1.05, share)[..., None]
    colour = colour * (1 - rim) + white * rim
    # The pupil: tall, round at its ends, wide open as in a young animal
    wide, tall = 11.0, 23.0
    px, py = r * np.cos(turn) / wide, r * np.sin(turn) / tall
    inside = np.sqrt(px ** 2 + np.abs(py) ** 2.2) + 0.03 * fibre
    colour = colour * smooth(0.92, 1.10, inside)[..., None] * (0.55 + 0.45 * smooth(1.0, 1.5, inside))[..., None] + 0.008
    for corner, tone in ((x < -0.42) & (y < -0.42), (0.42, 0.17, 0.16)), ((x > 0.42) & (y < -0.42), (0.86, 0.80, 0.68)):
        colour[corner] = tone
    return np.clip(colour, 0, 1)


def skeleton(eye):
    middle, size, gaze, across = eye
    bones = {"root": ((0, 0, -0.29), (0, 0, -0.25), None)}
    names = list(SPINE)
    for i, b in enumerate(names):
        after = SPINE[names[i + 1]] if i + 1 < len(names) else (0, -0.40, 0.055)
        bones[b] = (SPINE[b], after if b != "pelvis" else SPINE["spine_01"], "root" if i == 0 else names[i - 1])
    for i in range(8):
        bones[f"tail_0{i + 1}"] = ((0, *TAIL_AT[i]), (0, *TAIL_AT[i + 1]), f"tail_0{i}" if i else "pelvis")
    bones["jaw"] = ((0, -0.350, 0.006), (0, -0.47, -0.042), "head")
    left = {"eyelid": (middle, middle + across * size, "head"), "eye": (middle, middle + gaze * size, "head")}
    for row, points, parent in LIMBS:
        for i, b in enumerate(row):
            left[b] = (points[i], points[i + 1], f"{row[i - 1]}_L" if i else parent)
    for i, tip in enumerate(FINGERS):
        left[f"wing_finger_{i + 1}"] = (WRIST, tip, "wing_wrist_L")
    for leg, tips in TALONS.items():
        foot = np.array(left[f"leg_{leg}_foot"][0], float)
        for i, tip in enumerate(tips):
            left[f"talon_{leg}_{i + 1}"] = (foot + (np.array(tip) - foot) * 0.55, tip, f"leg_{leg}_foot_L")
    for side, sign in (("L", 1), ("R", -1)):
        for b, (a, z, parent) in left.items():
            bones[f"{b}_{side}"] = (np.array(a) * [sign, 1, 1], np.array(z) * [sign, 1, 1], parent[:-1] + side if parent.endswith("_L") else parent)
    out = {}
    drop = lambda p: np.array(p, float) - [0, 0, LEAN * (p[1] + 0.23)]
    for b, (a, z, parent) in bones.items():
        out[b] = (np.array(a, float), np.array(z, float), parent) if b.startswith(("eye", "root")) else (drop(a), drop(z), parent)
    return out


def weigh(solid_v, solid_f, bones, v, n, mouth, lower):
    """Skin weights of the left half: (points, bones)."""
    names = list(bones)
    lines = {b: [(a, z)] for b, (a, z, _) in bones.items() if b != "root" and not b.startswith(("eye", "jaw"))}
    head = bones["head"][0]
    for side in (1, -1):
        lines["head"] += [(head, (0.10 * side, -0.34, 0.06)), ((0.06 * side, -0.36, 0.10), (0.11 * side, -0.27, 0.25)), ((0.09 * side, -0.33, 0.05), (0.16 * side, -0.24, 0.11)), ((0.05 * side, -0.33, -0.01), (0.09 * side, -0.29, 0.0))]
        lines["spine_04"] += [((0.02 * side, -0.13, -0.07), (0.07 * side, -0.13, -0.05))]
        lines["pelvis"] += [((0.02 * side, 0.06, -0.10), (0.06 * side, 0.06, -0.09))]
    lines["head"] += [(head, (0, -0.30, 0.17)), ((0, -0.40, 0.0), (0, -0.44, 0.10))]
    kind = lambda b: next(BLUR[k] for k in sorted(BLUR, key=len, reverse=True) if b.startswith(k))
    volume = Volume(solid_v, solid_f, lines, {b: kind(b) for b in lines}, cell=0.0052, gaps=1)
    found = volume.at(v, n)
    w = np.zeros((len(v), len(names)))
    for j, b in enumerate(volume.names):
        w[:, names.index(b)] = found[:, j]
    skull = smooth(-0.022, 0.022, (v - [0, -0.232, 0.0]) @ np.array([0, -0.86, 0.51])) * (1 - w[:, [names.index(b) for b in names if b.startswith(("leg", "wing", "talon"))]].sum(1))
    w = w * (1 - skull[:, None]) + np.eye(len(names))[names.index("head")] * skull[:, None]
    drop = mouth.jaw(v, lower) * w[:, names.index("head")]
    w[:, names.index("jaw")] += drop
    w[:, names.index("head")] -= drop
    swap = np.array([names.index(b[:-1] + {"L": "R", "R": "L"}[b[-1]]) if b.endswith(("_L", "_R")) else names.index(b) for b in names])
    middle = np.abs(v[:, 0]) < 1e-7
    w[middle] = (w[middle] + w[middle][:, swap]) / 2
    return rigging.trim(w), swap


def wrapped(v, f, centres, wing):
    """A closed skin round the wing of the full sculpt, SKIN metres off it on every side. centres, wing: triangles of the light model, and which of them are wing."""
    mine = f[(v[f][:, :, 0] > 0.0).all(1)]
    at = v[mine].mean(1)
    # A little of the body as well, so that no gap opens where they meet
    mine = mine[wing[cKDTree(centres).query(at, workers=-1)[1]] | (cKDTree(centres[wing]).query(at, workers=-1)[0] < 0.011)]
    points = np.r_[v[np.unique(mine)], sculpts.scatter(v, mine, 900_000)[2]]
    low = points.min(0) - 5 * CELL
    shape = np.ceil((points.max(0) - low) / CELL).astype(int) + 6
    close = np.zeros(shape, bool)
    close[tuple(((points - low) / CELL).astype(int).T)] = True
    at = np.argwhere(ndimage.binary_dilation(close, iterations=3))
    d = np.full(shape, 3 * CELL, np.float32)
    d[tuple(at.T)] = cKDTree(points).query(low + (at + 0.5) * CELL, workers=-1)[0]
    d -= SKIN
    # Arm and fingers are hollow in the sculpt
    air = ndimage.label(d > 0)[0]
    d[(d > 0) & (air != air[0, 0, 0])] = -CELL
    d = ndimage.gaussian_filter(d, 0.8)
    nv, nf, _, _ = marching_cubes(d, 0, spacing=(CELL,) * 3)
    nv = nv + low + 0.5 * CELL
    piece = connected_components(coo_matrix((np.ones(len(nf) * 2), (nf[:, [0, 1]].ravel(), nf[:, [1, 2]].ravel())), shape=(len(nv),) * 2))[1]
    count = np.bincount(piece[nf[:, 0]])
    nf = nf[count[piece[nf[:, 0]]] > 0.02 * len(nf)]
    used, index = np.unique(nf, return_inverse=True)
    nv, nf = nv[used], index.reshape(-1, 3)
    a, b, c = nv[nf].transpose(1, 0, 2)
    if (np.cross(b - a, c - a) * a).sum() < 0:  # facing inwards
        nf = nf[:, ::-1]
    obj = build.new_object("wing", nv * SIZE, nf)
    mod = obj.modifiers.new("cut", "DECIMATE")
    mod.ratio = WING / len(nf)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier="cut")
    out, faces = build.arrays(obj)
    bpy.data.objects.remove(obj)
    print(f"wing wrapped: {len(mine)} triangles of the sculpt, {len(nf)} round them, {len(faces)} kept, in {(count > 0.02 * count.sum()).sum()} pieces")
    return out / SIZE, faces


def painted(label, source, v, f, share, view, back, wing_deep=None):
    """One texture set: the sculpt's surface with the picture on it, stored the way the dragon's materials read it."""
    uv, n, baked = sculpt.surface(f"{NAME}_{label}", source, v, f, share, TEXTURE, 0.0055)
    canvas = Canvas(TEXTURE, v, n, f, uv)
    rows = lambda image: image[canvas.mask]
    p, noise = canvas.p, Noise(4)
    base = np.clip(to_srgb(rows(baked["DIFFUSE"])), 0, 1)
    photo, trust = np.zeros_like(base), np.zeros(len(p))
    for loose in (False, True):
        for colour, t, _ in view.look(back(p), canvas.n, 0.004, loose=loose):
            t = np.minimum(canvas_blur(canvas, t, 4), smooth(0, 0.3, t)) * (1 - trust)
            photo = (photo * trust[:, None] + colour * t[:, None]) / np.maximum(trust + t, 1e-6)[:, None]
            trust = trust + t
    calm = matched(base, photo, trust, p, np.zeros(len(p)), near=600, tint=0.10)
    colour = calm * (1 - trust[:, None]) + photo * trust[:, None]
    # Growing skin is uneven: every few scales a little lighter or darker
    colour = np.clip(colour * (1 + 0.10 * noise(p, 0.03, 3) + 0.06 * noise(p, 0.005, 2))[:, None], 0, 1)
    if wing_deep is None:  # a newborn's scales are soft: lighter than the grown dragon's, warm, and without its hard dark grooves
        around = np.stack([canvas_blur(canvas, colour[:, k], 9) for k in range(3)], 1)
        colour = np.clip((around + 0.62 * (colour - around)) * [0.90, 0.85, 0.79] + 0.02, 0, 1)
    grey = colour @ (0.3, 0.59, 0.11)
    fine = grey - canvas_blur(canvas, grey, 6)
    bumps = sculpt.relief(rows(baked["NORMAL"]), canvas.normal_map(canvas.n - canvas.slope(0.0016 * np.clip(fine, -0.12, 0.12)))[canvas.mask])
    hollow = np.clip(rows(baked["AO"])[:, 0] * 1.05, 0, 1)
    rough = np.clip(rows(baked["ROUGHNESS"])[:, 1], 0.45, 0.85) - 0.6 * np.clip(fine, -0.1, 0.1)
    if wing_deep is None:
        orm = np.c_[np.clip(0.28 + 0.72 * hollow * (0.84 + 2.6 * fine), 0.05, 1), np.clip(rough, 0.3, 1), np.zeros(len(p))]
    else:
        deep = np.einsum("ij,ij->i", canvas.bary[canvas.mask], wing_deep[f[canvas.t]])
        thin_colour = smooth(0.10, 0.24, colour[:, 0] - colour[:, 2])
        bony = np.maximum(smooth(0.011, 0.022, deep), 1 - canvas_blur(canvas, thin_colour, 3))
        orm = np.c_[np.clip(-fine * 7, 0, 1) * (1 - bony), np.clip(rough, 0.45, 1), bony]
    folder = rigging.WORK
    # The names tell compress.mjs to keep them large
    paths = [folder / f"{NAME}_{label}" / f"{label}_{kind}.png" for kind in ("colour", "normal", "orm")]
    paths[0].parent.mkdir(parents=True, exist_ok=True)
    for path, values in zip(paths, (colour, bumps, orm)):
        save(path, canvas.spread(values), limit=TEXTURE)
    print(f"{label}: the picture covers {(trust > 0.5).mean():.0%}")
    return uv, n, paths


def main():
    common.fresh()
    clean = sculpt.load("hatchling_base", turn=-np.pi / 2)
    view = Projection("hatchling", clean, CAMERA, "hatchling_three_quarter.jpg", mirror=True, grey=True, margin=4)
    was, _ = build.arrays(clean)
    now = straight(was)
    sculpt.move(clean, now)
    tree, moved = cKDTree(now), was - now

    def back(p):
        far, near = tree.query(p, k=4, workers=-1)
        share = 1 / (far + 1e-5)
        return p + np.einsum("ij,ijk->ik", share / share.sum(1, keepdims=True), moved[near])

    # Smooth normals of the full sculpt, for every lighter piece of it
    whole_n = build.vertex_normals(now, build.arrays(clean)[1])
    close = cKDTree(now).query(now, k=6, distance_upper_bound=1e-5, workers=-1)[1]
    same = np.r_[whole_n, np.zeros((1, 3))][close]
    whole_n = (same * ((same * whole_n[:, None]).sum(2) > 0.2)[..., None]).sum(1)
    whole_n /= np.maximum(np.linalg.norm(whole_n, axis=1, keepdims=True), 1e-9)
    plain, sides = sculpt.normals, cKDTree(importer.oriented(now * SIZE, whole_n))
    from_whole = lambda v, f: whole_n[sides.query(importer.oriented(v * SIZE, plain(v, f)), workers=-1)[1]]
    colours = importer.vertex_colours(clean)
    middle, size, gaze = find_eye(now, whole_n, colours)
    _, f = build.arrays(clean)
    first, index = importer.welded(now, f)
    half = importer.one_side(now[first] * SIZE, index[f])  # it and the reduction below expect a dragon of several metres
    sculpt.move(half, build.arrays(half)[0] / SIZE)
    mouth = Smile()
    mesh = bmesh.new()
    mesh.from_mesh(half.data)
    mouth.open_lips(mesh)
    # The two skins of a wing touch each other. Where they share an edge nothing can be simplified, so they are taken apart
    bmesh.ops.split_edges(mesh, edges=[e for e in mesh.edges if len(e.link_faces) > 2])
    mesh.to_mesh(half.data)
    mesh.free()

    # Fewer triangles, most of them left on the face
    v, f = build.arrays(half)
    bpy.context.view_layer.objects.active = half
    group = half.vertex_groups.new(name="keep")
    # Blender never touches edges between points of weight 0, and is slower to simplify the lower the weight
    free = np.where((v[:, 0] == 0) | mouth.on_lips(v), 0, np.round(1 - 0.9 * smooth(-0.22, -0.36, v[:, 1]), 2))
    for value in np.unique(free):
        group.add(np.flatnonzero(free == value).tolist(), float(value), "REPLACE")
    mod = half.modifiers.new("cut", "DECIMATE")
    mod.ratio, mod.vertex_group, mod.vertex_group_factor = min(1, TRIANGLES / len(f)), "keep", 1.5e-5
    sculpt.move(half, v * SIZE)
    bpy.ops.object.modifier_apply(modifier="cut")
    v, f = build.arrays(half)
    v = v / SIZE
    v[np.abs(v[:, 0]) < 3e-4, 0] = 0
    a, b, c = v[f].transpose(1, 0, 2)
    f = f[(np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-12) & ~(v[f][:, :, 0] == 0).all(1)]
    used, index = np.unique(f, return_inverse=True)
    v, f = v[used], index.reshape(-1, 3)
    bpy.data.objects.remove(half)
    print(f"one side has {len(f)} triangles")
    if "--shape" in sys.argv:  # only look at the light model
        low = build.new_object("low", v, f)
        common.turntable([low], "hatchling_shape", {"side": (90, 4), "front": (20, 4), "back": (200, 25)}, samples=6, size=(620, 520), target=(0, 0, -0.02), distance=2.6)
        return
    # The painted eye steps back behind the real one
    n = from_whole(v, f)
    from_eye = v - middle
    far = np.linalg.norm(from_eye, axis=1)
    painted_eye = (far < size * 1.12) & (from_eye @ gaze > 0.55 * size)
    v = np.where(painted_eye[:, None], middle + from_eye / far[:, None] * np.minimum(far, size * 0.95)[:, None], v)

    inner = mouth.inside(v, f)
    lower = mouth.lower_side(v, f)
    eye_v, eye_f, eye_n, eye_uv, across = ball(middle, size * 1.004, gaze)
    bones = skeleton((middle, size, gaze, across))
    names = list(bones)
    solid = sculpt.load("hatchling_base", turn=-np.pi / 2, clean=False)
    sv, sf = build.arrays(solid)
    bpy.data.objects.remove(solid)
    sv = straight(sv)
    keep = (sv[sf][:, :, 0] > -0.002).all(1)
    sf = sf[keep]
    both_v, both_f = np.r_[sv, sv * [-1, 1, 1]], np.r_[sf, sf[:, ::-1] + len(sv)]
    w, swap = weigh(both_v, both_f, bones, v, n, mouth, lower)

    # Wing skin is a material of its own
    wings = w[:, [names.index(b) for b in names if b.startswith("wing_") and not b.startswith("wing_shoulder")]].sum(1)
    wing = importer.tidy(wings[f].mean(1) > 0.5, f, 100)
    deep = importer.thickness(both_v * SIZE, both_f, v * SIZE, n) / SIZE
    deep = np.where(deep > 0.05, 0, deep)  # a ray that starts inside a skin of no thickness meets nothing
    # The sculpt's wing is frayed: skins without thickness, full of slits, that pass through each other when it moves and that no lighter model can be
    # made of. A closed one is wrapped round it
    nv, nf = wrapped(now, build.arrays(clean)[1], v[f].mean(1), wing)
    nn = plain(nv, nf)
    nw, _ = weigh(both_v, both_f, bones, nv, nn, mouth, np.zeros(len(nv)))
    near = cKDTree(nv).query(nv, k=24, distance_upper_bound=3.2 * SKIN, workers=-1)[1]  # both sides of the skin move as one
    nw = np.r_[nw, np.zeros((1, nw.shape[1]))][near].sum(1)
    nw = rigging.trim(nw / nw.sum(1, keepdims=True))
    nd = importer.thickness(nv * SIZE, nf, nv * SIZE, nn) / SIZE
    f, wing = np.r_[f[~wing], nf + len(v)], np.r_[np.zeros((~wing).sum(), bool), np.ones(len(nf), bool)]
    v, n, w, deep = np.r_[v, nv], np.r_[n, nn], np.r_[w, nw], np.r_[deep, np.where(nd > 0.05, 0, nd)]
    print("wing thickness", np.quantile(deep[np.unique(f[wing])], [0.1, 0.3, 0.5, 0.7, 0.9]).round(4))
    out = {k: [] for k in ("v", "f", "uv", "n", "w", "slot", "slot_v")}
    start = 0

    def add(pv, pf, puv, pn, pw, slot):
        nonlocal start
        mv, mf, mu, mn, mid = build.mirrored(pv, pf, puv, pn)
        for k, x in (("v", mv), ("f", mf + start), ("uv", mu), ("n", mn), ("w", np.r_[pw, pw[~mid][:, swap]]), ("slot", np.full(len(mf), slot)), ("slot_v", np.full(len(mv), slot))):
            out[k].append(x)
        start += len(mv)
    materials = []
    head_first = lambda c: 1 + 1.5 * smooth(-0.24, -0.34, c[:, 1])
    for used, faces, slot in importer.split(v, f, wing):
        pv, pf = v[used], faces - faces.min()
        sculpt.normals = plain if slot else from_whole
        label = ("skin", "membrane")[slot]
        uv, _, paths = painted(label, clean, pv, pf, (lambda c: np.ones(len(c))) if slot else head_first, view, back, deep[used] if slot else None)
        materials.append(build.material(f"{NAME}_{label}", paths, bool(slot)))
        add(pv, pf, uv, n[used], w[used], slot)
        if not slot:
            skin_v, skin_f, skin_uv = pv, pf, uv
    sculpt.normals = plain
    only = lambda count, bone: np.tile(np.eye(len(names))[names.index(bone)], (count, 1))
    # Lids wear a bit of the fine skin beside the nose
    lv, lf, ln, at = lid(middle, size, gaze, across)
    centres = cKDTree(skin_v[skin_f].mean(1))
    patch = np.array([0.070, -0.452, 0.026]) + at[:, :1] * across * 0.026 + (at[:, 1:] - 0.4) * np.array([0, 0.01, 0.050])
    corner = patch[lf]
    tri = centres.query(corner.mean(1))[1]
    a, b, c = skin_v[skin_f[tri]].transpose(1, 0, 2)
    m = np.stack([b - a, c - a], 2)
    share = np.einsum("nij,nkj->nki", np.linalg.pinv(m), corner - a[:, None])
    ua, ub, uc = skin_uv[tri].transpose(1, 0, 2)
    lid_uv = ua[:, None] + share[..., :1] * (ub - ua)[:, None] + share[..., 1:] * (uc - ua)[:, None]
    add(lv, lf, lid_uv, ln, only(len(lv), "eyelid_L"), 0)
    # Mouth and eyes share the wet material
    iv, jaw = inner.v.copy(), inner.lower
    # The chin is thin and runs back under the lip: keep the floor of the mouth shallow, and out of the very front
    level = np.interp(iv[:, 1], mouth.lips[:, 0], mouth.lips[:, 1])
    under = (jaw > 0.5) & (inner.kind != 3) & (iv[:, 2] < level - 0.0008)
    iv[under, 2] = level[under] + (iv[under, 2] - level[under]) * 0.45 * smooth(-0.482, -0.445, iv[under, 1])
    # Milk teeth: they hardly show in a shut mouth. The tongue is broad and flat
    teeth = np.flatnonzero(inner.kind == 3).reshape(-1, 6)  # five points round the foot, and the tip
    iv[teeth[:, 5]] = iv[teeth[:, :5]].mean(1) * 0.6 + iv[teeth[:, 5]] * 0.4
    iv[teeth.ravel(), 2] += np.where(jaw[teeth.ravel()] < 0.5, 0.0028, -0.0028)
    tongue = np.arange(len(iv)) >= len(iv) - 45
    iv[tongue, 0] *= 4.0
    iv[tongue, 2] = level[tongue] - 0.0050 + (iv[tongue, 2] - iv[tongue, 2].min()) * 0.25
    iv[under, 1] += 0.012 * smooth(-0.44, -0.48, iv[under, 1])
    iw = only(len(iv), "head") * (1 - jaw)[:, None] + only(len(iv), "jaw") * jaw[:, None]
    tone = np.where((inner.kind == 3)[:, None], [0.96, 0.04], [0.04, 0.04])
    keep_middle = iv.copy()
    keep_middle[np.abs(iv[:, 0]) < 1e-7, 0] = 0
    f_in = inner.f - inner.f.min()
    f_in = f_in[~((inner.kind[f_in] == 3) & (jaw[f_in] > 0.5)).all(1)]  # the lower ones have not come through yet
    add(keep_middle, f_in, (tone + 0.01 * np.sin(np.arange(len(iv)))[:, None])[f_in], inner.n, iw, 2)
    add(eye_v, eye_f, eye_uv[eye_f], eye_n, only(len(eye_v), "eye_L"), 2)
    out = {k: np.concatenate(x) for k, x in out.items()}
    path = rigging.WORK / f"{NAME}_eye" / "eye.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    save(path, eye_picture())
    materials.append(build.material(f"{NAME}_eye", [path]))

    # Enlarge, feet on the ground
    ground = np.percentile(out["v"][:, 2], 0.4)
    grow = lambda p: (np.asarray(p, float) - [0, 0, ground]) * SIZE
    out["v"] = grow(out["v"])
    bones = {b: (grow(a), grow(z), parent) for b, (a, z, parent) in bones.items()}
    bones["root"] = ((0, 0, 0), (0, 0, 0.3), None)
    ahead = {b: np.array(bones[b][0]) for b in bones}
    sockets = {"socket_saddle": ("spine_03", grow((0, -0.06, 0.0))), "socket_rider_hip": ("spine_03", grow((0, -0.06, 0.02))), "socket_winch": ("spine_02", grow((0, 0, 0.0))),
               "socket_lantern": ("neck_01", ahead["neck_01"]), "socket_tail_fin": ("tail_07", ahead["tail_07"]), "socket_breath_origin": ("jaw", grow((0, -0.485, -0.034)))}
    # It has one shape only: no growth stages, no shape keys
    nothing = {s: {"size": 1.0, "bones": {}} for s in build.STAGES}
    build.STAGES = nothing
    out |= {s: np.zeros((len(out["v"]), 1)) for s in nothing}
    attach = build.attach
    build.attach = lambda obj, data, rig, arm, growth=True: attach(obj, data, rig, arm, False)
    if "--draft" in sys.argv:
        run = subprocess.run
        common.subprocess = SimpleNamespace(run=lambda command, **k: run(["cp", command[-2], command[-1]], **k))
    if "--no-render" not in sys.argv:
        sys.argv.append("--no-render")
    print("triangles", len(out["f"]), "size", np.ptp(out["v"], axis=0).round(2))
    build.finish(NAME, SimpleNamespace(bones=bones, names=names, sockets=lambda: sockets), out, materials)


if __name__ == "__main__":
    main()
