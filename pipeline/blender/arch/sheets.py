"""The two shared 2K trim sheets: 'timber' for Skarhold, 'stone' for the Aether Ring and the Wind-Beacon.

Every strip repeats along U, and is a fixed band in V, so any length of plank, thatch or masonry course can use it.
Colours come from CC0 Poly Haven scans. Dressed stone, knotwork and rope are modelled as displaced meshes and baked
to normal and ambient occlusion maps with Cycles.
"""
import hashlib
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from PIL import Image
from scipy import ndimage

import common

SIZE = 2048
PAD = 12
OUT = common.CACHE.parent / "sheets"


class Sheet:
    """metres is the real width of one repeat. bands maps a strip to its (v0, v1)."""

    def __init__(self, name, metres):
        self.name, self.metres = name, metres
        self.colour = np.full((SIZE, SIZE, 3), 0.3)
        self.normal = np.dstack([np.full((SIZE, SIZE), 0.5)] * 2 + [np.ones((SIZE, SIZE))])
        self.orm = np.dstack([np.ones((SIZE, SIZE)), np.full((SIZE, SIZE), 0.8), np.zeros((SIZE, SIZE))])
        self.bands = {}
        self.row = 0

    def add(self, name, colour, normal=None, rough=0.85, ao=1.0, metal=0.0):
        h = colour.shape[0]
        if name == "glow":  # Always the bottom strip: the game recognises it by its position.
            self.row = max(self.row, SIZE - h - PAD)
        if self.row + h + PAD > SIZE:
            raise ValueError(f"{self.name} sheet is full at {name}")
        flat = np.zeros((h, SIZE, 3)) + (0.5, 0.5, 1.0)
        orm = np.dstack([np.broadcast_to(np.asarray(x, float), (h, SIZE)) for x in (ao, rough, metal)])
        # Repeat the first and last row into the gutter, so mipmaps do not pick up the neighbouring strip.
        pad = lambda a: np.pad(a, ((PAD // 2, PAD // 2), (0, 0), (0, 0)), mode="edge")
        rows = slice(self.row, self.row + h + PAD)
        self.colour[rows], self.normal[rows], self.orm[rows] = pad(colour), pad(flat if normal is None else normal), pad(orm)
        top = self.row + PAD // 2
        self.bands[name] = (1 - (top + h) / SIZE, 1 - top / SIZE)
        self.row += h + PAD

    def save(self):
        OUT.mkdir(parents=True, exist_ok=True)
        paths = {}
        for kind in ("colour", "normal", "orm"):
            paths[kind] = OUT / f"{self.name}_{kind}.png"
            image = Image.fromarray((np.clip(getattr(self, kind), 0, 1) * 255 + 0.5).astype(np.uint8))
            if kind == "orm":  # Half size: roughness and AO need less detail than colour, and it saves 16 MB of memory.
                image = image.resize((SIZE // 2, SIZE // 2), Image.BOX)
            image.save(paths[kind])
        return paths


def scan(slug, width_px, turn=False, crop=None):
    """A Poly Haven scan as float arrays, resized so its full width is width_px. turn makes vertical grain horizontal."""
    files = common.polyhaven(slug, maps=("Diffuse", "nor_gl", "Rough", "AO"))
    size = (width_px, width_px)
    get = lambda m, mode: np.asarray(Image.open(files[m]).convert(mode).resize(size, Image.LANCZOS), float) / 255
    c, n, r, a = get("Diffuse", "RGB"), get("nor_gl", "RGB"), get("Rough", "L"), get("AO", "L")
    if turn:
        c, r, a = (np.rot90(x) for x in (c, r, a))
        n = np.rot90(n)
        # Rotating the picture a quarter turn left also rotates the vectors in it.
        n = np.dstack([1 - n[..., 1], n[..., 0], n[..., 2]])
    if crop:
        c, n, r, a = (x[crop[0]:crop[1]] for x in (c, n, r, a))
    # Whole repeats across the sheet, even when the width does not divide exactly.
    w = c.shape[1]
    columns = (np.arange(SIZE) * (round(SIZE / w) * w / SIZE)).astype(int) % w
    tile = lambda x: x[:, columns]
    return tile(c), tile(n), tile(r), tile(a)


def grade(colour, target, contrast=1.0, saturation=1.0):
    """Move a scan's average colour to target (screen '#rrggbb'), and adjust its contrast and saturation."""
    goal = np.array([int(target[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    grey = colour.mean(2, keepdims=True)
    c = grey + (colour - grey) * saturation
    c = c / c.mean((0, 1)) * goal
    return np.clip(goal + (c - goal) * contrast, 0, 1)


def noise(shape, scale, seed, stretch=1.0):
    """Smooth noise in about [-1, 1] that repeats in both directions. scale is the feature size in pixels."""
    rand = np.random.default_rng(seed).standard_normal(shape)
    out = ndimage.gaussian_filter(rand, (scale, scale * stretch), mode="wrap")
    return out / (out.std() * 2.2)


def bake(height, metres_wide, name):
    """Displace a dense mesh by height (metres, repeating in U) and bake its normals and AO onto a flat plane."""
    common.fresh()
    h, w = height.shape
    step = metres_wide / w
    extra = w // 8  # Real neighbours past both ends, so the bake repeats without a seam.
    z = np.concatenate([height[:, -extra:], height, height[:, :extra]], 1)
    if z.shape[1] > 1400:
        z, step = z[::2, ::2], step * 2
    gh, gw = z.shape
    x = (np.arange(gw) + 0.5) * step - extra * metres_wide / w
    y = (h * metres_wide / w) - (np.arange(gh) + 0.5) * step
    co = np.stack([np.tile(x, gh), np.repeat(y, gw), z.ravel()], 1)
    i = np.arange(gh * gw).reshape(gh, gw)
    quads = np.stack([i[1:, :-1], i[1:, 1:], i[:-1, 1:], i[:-1, :-1]], -1).reshape(-1, 4)
    high = bpy.data.meshes.new("high")
    high.from_pydata(co, [], quads)
    high.shade_smooth()
    high_o = bpy.data.objects.new("high", high)
    top = float(height.max()) + 0.05
    low = bpy.data.meshes.new("low")
    hm = h * metres_wide / w
    low.from_pydata([(0, 0, top), (metres_wide, 0, top), (metres_wide, hm, top), (0, hm, top)], [], [(0, 1, 2, 3)])
    low.uv_layers.new().data.foreach_set("uv", [0, 0, 1, 0, 1, 1, 0, 1])
    low_o = bpy.data.objects.new("low", low)
    scene = bpy.context.scene
    for o in (high_o, low_o):
        scene.collection.objects.link(o)
    mat = bpy.data.materials.new("bake")
    mat.use_nodes = True
    low.materials.append(mat)
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    mat.node_tree.nodes.active = node
    scene.render.engine = "CYCLES"
    scene.world = bpy.data.worlds.new("w")
    scene.world.light_settings.distance = max(0.4, float(np.ptp(height)) * 3)
    high_o.select_set(True)
    low_o.select_set(True)
    bpy.context.view_layer.objects.active = low_o
    result = []
    for kind, samples in (("NORMAL", 4), ("AO", 48)):
        image = bpy.data.images.new(name + kind, w, h, float_buffer=True)
        image.colorspace_settings.name = "Non-Color"
        node.image = image
        scene.cycles.samples = samples
        bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=0.02,
                            max_ray_distance=float(np.ptp(height)) + 0.3, margin=0)
        px = np.empty(w * h * 4, np.float32)
        image.pixels.foreach_get(px)
        result.append(px.reshape(h, w, 4)[::-1, :, :3].astype(float))
    return result[0], ndimage.gaussian_filter(result[1][..., 0], 1.0, mode=("nearest", "wrap"))


def masonry(shape, metres_wide, courses, widths, seed, joint=0.035, depth=0.11):
    """Height, block number and joint mask for coursed stone blocks that repeat in U."""
    h, w = shape
    px = w / metres_wide
    r = np.random.default_rng(seed)
    xx = (np.arange(w) + 0.5) / px
    yy = (np.arange(h) + 0.5) / px
    wobble = noise(shape, 26, seed) * 0.02
    height, ident = np.zeros(shape), np.zeros(shape, int)
    edges = np.concatenate([[0], np.cumsum(courses)]) * (h / px) / sum(courses)
    count = 0
    for top, bottom in zip(edges[:-1], edges[1:]):
        cuts = [r.uniform(0, 1)]
        while cuts[-1] < cuts[0] + metres_wide - widths[1]:
            cuts.append(cuts[-1] + r.uniform(*widths))
        cuts.append(cuts[0] + metres_wide)
        rows = (yy >= top) & (yy < bottom)
        for a, b in zip(cuts[:-1], cuts[1:]):
            count += 1
            x = (xx - a) % metres_wide
            cols = x < b - a
            sx = np.minimum(x, b - a - x)[cols][None, :]
            sy = np.minimum(yy - top, bottom - yy)[rows][:, None]
            area = np.ix_(rows, cols)
            k = 5.0  # Rounded corners: a smooth minimum of the distance to each edge.
            edge = -np.log(np.exp(-k * sx / 0.12) + np.exp(-k * sy / 0.12)) / k * 0.12 + wobble[area]
            face = np.clip((edge - joint) / 0.07, 0, 1) ** 0.5
            tilt = (x[cols][None, :] / (b - a) - 0.5) * r.uniform(-0.025, 0.025)
            height[area] = face * (depth + r.uniform(-0.03, 0.03)) + face * tilt
            ident[area] = count
    return height, ident


def knotwork(shape, strands, waves, seed, thickness=0.17):
    """Interlaced ribbons between two beads, 0 to 1."""
    h, w = shape
    u = (np.arange(w) + 0.5) / w * waves * 2 * math.pi
    v = np.linspace(-1, 1, h)[:, None]
    out = np.zeros(shape)
    for s in range(strands):
        phase = s * 2 * math.pi / strands
        centre = np.sin(u + phase) * 0.55
        slope = np.abs(np.cos(u + phase)) * 0.55 * waves * 2 * math.pi / w * h / 2
        d = np.abs(v - centre) / np.sqrt(1 + slope ** 2) / thickness
        ribbon = np.clip(1 - d ** 4, 0, 1) * (0.62 + 0.3 * np.cos(2 * (u + phase) + s * math.pi))
        ribbon -= np.exp(-(d / 0.18) ** 2) * 0.16 * (d < 1)
        out = np.maximum(out, ribbon)
    for edge in (-0.88, 0.88):
        out = np.maximum(out, np.clip(1 - ((v - edge) / 0.1) ** 2, 0, 1) ** 0.5 * np.ones(shape) * 0.8)
    return out + noise(shape, 5, seed) * 0.03


def cloth(shape, base, mark, seed, worn=0.35):
    """A faded pennant with a coiled-serpent roundel, frayed dark towards the free end (right)."""
    h, w = shape
    y, x = np.mgrid[0:h, 0:w]
    u, v = x / w, (y - h / 2) / h
    base, mark = (np.array(common.srgb(c)[:3]) ** (1 / 2.2) for c in (base, mark))
    cx = 0.34 * w / h
    px, py = x / h - cx, v
    rad, ang = np.hypot(px, py), np.arctan2(py, px)
    spiral = np.abs(((rad * 9.0 - ang / math.pi) % 2) - 1)
    emblem = ((spiral < 0.5) & (rad < 0.36) & (rad > 0.05)) | (np.abs(rad - 0.41) < 0.022)
    border = (np.abs(v) > 0.44) | ((np.abs(v) < 0.40) & (np.abs(v) > 0.375))
    mask = ndimage.gaussian_filter((emblem | border).astype(float), 0.8) * (0.85 + 0.2 * noise(shape, 3, seed))
    c = base * (1 - mask[..., None]) + mark * mask[..., None]
    c = c * 0.72 + c.mean(2, keepdims=True) * 0.28  # Sun-bleached
    fade = 1 + noise(shape, 22, seed + 1) * 0.16 + noise(shape, 3, seed + 2) * 0.07 - worn * np.clip(u - 0.72, 0, 1) * 1.6
    weave = 1 + 0.06 * np.sin(x * math.pi / 1.5) * np.sin(y * math.pi / 1.5)
    return np.clip(c * (fade * weave)[..., None], 0, 1)


def side_by_side(*images):
    out = np.concatenate(images, 1)
    return np.tile(out, (1, math.ceil(SIZE / out.shape[1]), 1))[:, :SIZE]


def plain(height, target, seed, slug="rust_coarse_01"):
    c, n, r, a = scan(slug, SIZE // 2, crop=(200, 200 + height))
    return grade(c, target, 0.9, 0.5), n, r, a


def planks(image, colour, height, count=4):
    """Cut the widest boards out of a scan with horizontal boards, each scaled to the same height, gaps left out."""
    rows = colour.mean((1, 2))
    dark = rows - ndimage.uniform_filter1d(rows, 61, mode="wrap")
    gaps = [i for i in ndimage.minimum_filter1d(dark, 41, mode="constant").nonzero()[0] if dark[i] == dark[max(0, i - 20):i + 21].min() and dark[i] < dark.std() * -1.2]
    boards = sorted(((b - a, a, b) for a, b in zip(gaps[:-1], gaps[1:])), reverse=True)[:count]
    if len(boards) < count:
        raise ValueError(f"found only {len(boards)} boards")
    out = []
    for size, a, b in boards:
        trim = max(3, size // 14)
        take = np.linspace(a + trim, b - trim, height).astype(int)
        out.append(image[take])
    return out


def timber():
    s = Sheet("timber", 6.0)
    # Four planks from each scan: the band is divided into equal lanes by the mesh builder.
    for name, slug, tone, contrast, saturation, height in (
        ("wood", "wood_planks_grey", "#9c7c5d", 1.35, 1.0, 303), ("deck", "old_planks_02", "#a08a6d", 1.5, 0.45, 364),
    ):
        c, n, r, a = scan(slug, 1024 if name == "wood" else 2048 // 3, turn=True)
        c, n, r, a = (np.concatenate(planks(x, c, height // 4)) for x in (c, n, r, a))
        warm = c.mean(2, keepdims=True) * np.array([1.18, 0.98, 0.78]) if name == "wood" else c
        s.add(name, grade(warm, tone, contrast, saturation), n, r, a)
    c, n, r, a = scan("reed_roof_04", 1024, crop=(160, 560))
    # Broad weathering from one roof, individual straws from another.
    straw_c, straw_n = scan("thatch_roof_angled", 512, crop=(0, 400))[:2]
    straw = straw_c.mean(2, keepdims=True) / straw_c.mean()
    n = np.dstack([(n[..., :2] - 0.5) * 0.6 + (straw_n[..., :2] - 0.5) * 1.3 + 0.5, n[..., 2]])
    s.add("thatch", np.clip(grade(c, "#8b7959", 1.2, 0.8) * (0.3 + 0.7 * straw ** 1.3), 0, 1), n, r, a)
    c, n, r, a = scan("roof_slates_02", 1024, crop=(86, 297)  # Five whole rows
                      )
    s.add("shingle", grade(c, "#7d6f5d", 1.35, 0.9), n, r, a)
    c, n, r, a = scan("castle_wall_slates", 1024, crop=(300, 530))
    s.add("fieldstone", grade(c, "#857d6e", 1.15, 0.6), n, r, a)
    knot = knotwork((110, SIZE // 2), 3, 9, 5)
    n, ao = bake(knot * 0.03, 3.0, "carving")
    wood = scan("wood_planks_grey", 1024, turn=True)[0][90:200, :SIZE // 2] * np.array([1.18, 0.98, 0.78])
    worn = 0.72 + 0.5 * np.clip(knot, 0, 1)[..., None]
    s.add("carved", np.tile(grade(wood, "#957552", 1.1) * worn * (0.4 + 0.6 * ao[..., None]), (1, 2, 1)), np.tile(n, (1, 2, 1)), 0.7, np.tile(ao, (1, 2)))
    s.add("cloth", side_by_side(cloth((110, 512), "#7d3427", "#c9a877", 1), cloth((110, 512), "#39505a", "#c4b189", 2)), rough=0.95)
    # Three-ply rope, 0.12 m across the band.
    yy, xx = np.mgrid[0:40, 0:SIZE // 4]
    ply = np.abs(np.sin((xx / (SIZE / 4) * 16 + yy / 40 * 1.0) * math.pi))
    n, ao = bake(ply ** 0.6 * 0.02, 1.5, "rope")
    rope = np.array([0.52, 0.42, 0.29]) * (0.45 + 0.65 * ply + 0.1 * noise(ply.shape, 1.5, 3))[..., None]
    s.add("rope", np.tile(rope, (1, 4, 1)), np.tile(n, (1, 4, 1)), 0.95, np.tile(ao, (1, 4)))
    c, n, r, a = plain(36, "#4a4541", 3)
    s.add("iron", c, n, 0.6, a, 0.4)
    # Sawn ends: growth rings, one per square.
    yy, xx = np.mgrid[0:64, 0:64] / 32 - 1
    rings = np.sin(np.hypot(xx + 0.15, yy - 0.1) * 26 + noise((64, 64), 7, 9) * 1.5)
    end = np.array([0.50, 0.39, 0.27]) * (0.78 + 0.16 * rings - 0.25 * (np.abs(np.arctan2(yy, xx) - 0.7) < 0.05))[..., None]
    s.add("end", np.tile(end, (1, SIZE // 64, 1)), rough=0.9)
    s.add("glow", np.tile(np.array([1.0, 0.62, 0.26]) * (0.8 + 0.25 * noise((24, SIZE), 5, 4, 3))[..., None], (1, 1, 1)), rough=1.0)
    return s


def limestone(shape, seed, tone="#b5a88e"):
    """Bare weathered stone: fine cracks from one scan, broad lichen stains from another."""
    h, w = shape
    c = np.tile(scan("sandstone_cracks", 1024)[0], (2, 1, 1))[seed * 37 % 700:][:h, :w]
    stain = np.tile(scan("large_sandstone_blocks_01", 1024)[0], (2, 1, 1))[seed * 91 % 700:][:h, :w]
    stain = ndimage.gaussian_filter(stain, (5, 5, 0), mode=("nearest", "wrap", "nearest"))
    fine = c.mean(2, keepdims=True) / c.mean()
    out = grade(stain, tone, 1.0, 0.55) * (0.45 + 0.55 * fine ** 1.5)
    spots = np.clip(noise(shape, 9, seed + 20) * 1.4 - 0.75, 0, 1)[..., None]
    pale = np.clip(noise(shape, 5, seed + 21) * 1.5 - 1.0, 0, 1)[..., None]
    out = out * (1 - 0.28 * spots) + np.array([0.70, 0.69, 0.60]) * 0.35 * pale
    return np.clip(out, 0, 1)


def stone():
    s = Sheet("stone", 12.0)
    c, n, r, a = scan("sandstone_cracks", 1024, crop=(100, 640))
    s.add("raw", limestone((540, SIZE), 1), n, 0.9, a)
    shape = (1000, SIZE)
    h, ident = masonry(shape, 12.0, [1.25, 0.95, 1.3, 1.05, 1.2], (1.3, 3.0), 3)
    rough_face = noise(shape, 14, 5) * 0.016 + noise(shape, 4, 6) * 0.006 + noise(shape, 1.6, 7) * 0.0025
    chips = np.clip(noise(shape, 11, 8) - 0.62, 0, 1) * 0.12
    n, ao = bake(h + (rough_face - chips) * (h > 0.02), 12.0, "ashlar")
    tone = np.random.default_rng(4).uniform(0.84, 1.12, ident.max() + 1)[ident]
    warm = np.random.default_rng(5).uniform(-0.035, 0.035, ident.max() + 1)[ident]
    joint = np.clip(h / 0.07, 0, 1)
    colour = limestone(shape, 2) * (tone * (0.66 + 0.34 * joint))[..., None] * np.dstack([1 + warm, np.ones(shape), 1 - warm])
    streak = 1 - 0.28 * np.clip(noise(shape, 60, 9, 0.12) * 1.1, 0, 1)
    s.add("ashlar", colour * streak[..., None], n, 0.9, ao)
    knot = knotwork((190, SIZE // 2), 3, 5, 6)
    n, ao = bake(knot * 0.09 + noise(knot.shape, 6, 2) * 0.004, 6.0, "frieze")
    relief = limestone((190, SIZE // 2), 3) * (0.78 + 0.34 * np.clip(knot, 0, 1))[..., None] * (0.6 + 0.4 * ao[..., None])
    s.add("frieze", np.tile(relief, (1, 2, 1)), np.tile(n, (1, 2, 1)), 0.88, np.tile(ao, (1, 2)))
    s.add("cloth", side_by_side(cloth((150, 600), "#3e4d66", "#d9b978", 3, 0.2), cloth((150, 424), "#75302a", "#d8bd86", 4, 0.2)), rough=0.95)
    c, n, r, a = plain(48, "#7d7354", 4)
    s.add("bronze", c, n, 0.5, a, 0.55)
    s.add("glow", np.tile(np.array([1.0, 0.72, 0.34]) * np.ones((24, SIZE, 1)), (1, 1, 1)), rough=1.0)
    return s


SHEETS = {"timber": (timber, 6.0), "stone": (stone, 12.0)}


def load(name):
    """Return (paths, bands, metres), building the sheet only when this file, or the one that describes the sheet, has changed since the last build."""
    make, metres = SHEETS[name]
    record = OUT / f"{name}.json"
    stamp = hashlib.sha256(Path(__file__).read_bytes() + Path(make.__code__.co_filename).read_bytes()).hexdigest()
    if not (record.exists() and json.loads(record.read_text())["stamp"] == stamp):
        sheet = make()
        paths = sheet.save()
        record.write_text(json.dumps({"stamp": stamp, "bands": sheet.bands, "paths": {k: str(p) for k, p in paths.items()}}))
    data = json.loads(record.read_text())
    return data["paths"], data["bands"], metres


if __name__ == "__main__":
    load(sys.argv[1])
