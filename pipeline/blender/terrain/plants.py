"""Photo-scanned CC0 plants from Poly Haven, photographed once into cards the game can draw by the thousand."""
import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import bpy
import numpy as np
from mathutils import Vector
from PIL import Image
from scipy import ndimage

import common

AGENT = {"User-Agent": "asset-build-script"}


def fetch(slug, resolution="1k"):
    """Download a Poly Haven model once and return the path of its .gltf."""
    folder = common.ROOT / ".cache" / "models" / f"{slug}_{resolution}"
    folder.mkdir(parents=True, exist_ok=True)
    listing = folder / "files.json"
    if not listing.exists():
        with urllib.request.urlopen(urllib.request.Request(f"https://api.polyhaven.com/files/{slug}", headers=AGENT), timeout=60) as r:
            listing.write_bytes(r.read())
    entry = json.loads(listing.read_text())["gltf"][resolution]["gltf"]
    jobs = [(entry["url"], folder / f"{slug}.gltf")] + [(v["url"], folder / k) for k, v in entry["include"].items()]

    def get(job):
        url, path = job
        if not path.resolve().is_relative_to(folder.resolve()):
            raise ValueError(f"{slug}: unexpected path {path}")
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=180) as r:
                path.write_bytes(r.read())

    with ThreadPoolExecutor(6) as pool:
        list(pool.map(get, jobs))
    return folder / f"{slug}.gltf"


def load(slug):
    """The meshes of a model: [(object, width, height)], one per variant in the file."""
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(fetch(slug)))
    return [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"]


ATLAS = 2048
# name, model, object, view azimuth, (x, y, width, height) in the atlas from its top left. The order is the card number.
CARDS = [
    ("tree_a", "island_tree_01", "island_tree_01_LOD0", 0, (0, 0, 512, 512)),
    ("tree_b", "island_tree_02", "island_tree_02_LOD0", 0, (512, 0, 512, 512)),
    ("tree_c", "island_tree_01", "island_tree_01_LOD0", 100, (1024, 0, 512, 512)),
    ("tree_d", "searsia_burchellii", "searsia_burchellii_large_LOD0", 0, (1536, 0, 512, 512)),
    ("bush_a", "searsia_burchellii", "searsia_burchellii_medium_LOD0", 0, (0, 512, 512, 512)),
    ("bush_b", "searsia_lucida", "searsia_lucida_a_LOD0", 0, (512, 512, 512, 512)),
    ("bush_c", "searsia_lucida", "searsia_lucida_b_LOD0", 60, (1024, 512, 512, 512)),
    ("bush_d", "shrub_02", "shrub_02_a", 0, (1536, 512, 512, 512)),
    ("grass", "grass_medium_01", "*", 0, (0, 1024, 512, 512)),
    ("bush_f", "wild_rooibos_bush", "wild_rooibos_bush_a", 0, (512, 1024, 512, 512)),
    ("fern_a", "fern_02", "fern_02_b", 0, (0, 1536, 512, 512)),
    ("swag", "periwinkle_plant", "swag", 0, (512, 1536, 512, 512)),
    ("vine_a", "periwinkle_plant", None, 0, (1024, 1024, 256, 1024)),
    ("vine_b", "periwinkle_plant", None, 1, (1280, 1024, 256, 1024)),
    ("vine_c", "periwinkle_plant", None, 2, (1536, 1024, 256, 1024)),
    ("vine_d", "periwinkle_plant", None, 3, (1792, 1024, 256, 1024)),
]


def _curtain(parts, seed):
    """Strands of creeper hanging in a sheet 1 unit wide and 4 tall, leaves thinning towards the tips."""
    rng, stem, made = np.random.default_rng(900 + seed), _stem(), []
    t = np.linspace(0, 1, 40)
    for i in range(6 + seed):
        x, length = rng.uniform(-0.36, 0.36), rng.uniform(1.1, 3.8) if i else 3.85
        sway = ndimage.gaussian_filter1d(np.cumsum(rng.normal(0, 0.03, 40)), 3)
        path = np.stack([np.clip(x + sway, -0.44, 0.44), rng.uniform(-0.1, 0.1) + sway * 0.4, 4 - t * length], 1)
        _strand(parts, rng, path, length, lambda s: 1.1 - 0.6 * s, made, stem)
    return made


def _strand(parts, rng, path, length, size, made, stem, thick=0.006):
    """One creeper along a path of points, with leaves that thin out towards its end."""
    t = np.linspace(0, 1, len(path))
    curve = bpy.data.curves.new("strand", "CURVE")
    curve.dimensions, curve.bevel_depth = "3D", thick
    line = curve.splines.new("POLY")
    line.points.add(len(path) - 1)
    line.points.foreach_set("co", np.c_[path, np.ones(len(path))].ravel())
    curve.materials.append(stem)
    strand = bpy.data.objects.new("strand", curve)
    bpy.context.collection.objects.link(strand)
    made.append(strand)
    s = 0.0
    while s < length:
        leaf = parts[rng.integers(len(parts))].copy()
        bpy.context.collection.objects.link(leaf)
        leaf.hide_render, leaf.parent = False, None
        leaf.location = [np.interp(s / length, t, path[:, k]) for k in range(3)]
        leaf.scale = (rng.uniform(0.55, 1.15) * size(s / length),) * 3
        leaf.rotation_mode = "XYZ"
        leaf.rotation_euler = (np.radians(rng.uniform(120, 235)), rng.uniform(-0.6, 0.6), rng.uniform(0, 6.28))
        made.append(leaf)
        s += rng.uniform(0.012, 0.045) * (1 + s / length)


def _stem():
    stem = bpy.data.materials.new("stem")
    stem.use_nodes = True
    stem.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.05, 0.045, 0.02, 1)
    return stem


def _swag(parts):
    """Creepers slung in loops between two anchor points, 1 wide and 1 tall."""
    rng, stem, made = np.random.default_rng(55), _stem(), []
    t = np.linspace(0, 1, 40)
    for left, right, sag in ((-0.46, 0.44, 0.78), (-0.4, 0.12, 0.42), (-0.05, 0.46, 0.5)):
        x = left + (right - left) * t
        path = np.stack([x, rng.uniform(-0.05, 0.05) + 0 * t, 0.99 - sag * (1 - (2 * t - 1) ** 2)], 1)
        _strand(parts, rng, path, 1.5, lambda s: 0.34, made, stem, 0.0022)
    for x, drop in ((-0.2, 0.3), (0.2, 0.22), (0.05, 0.4)):
        z = 0.99 - 0.78 * (1 - (2 * ((x + 0.46) / 0.9) - 1) ** 2)
        path = np.stack([x + 0 * t, 0 * t, np.maximum(z - drop * t, 0.01)], 1)
        _strand(parts, rng, path, drop, lambda s: 0.28 * (1.1 - 0.6 * s), made, stem, 0.0018)
    return made


def _sward(parts):
    """A ragged strip of tall and short tufts, 0.8 wide."""
    rng = np.random.default_rng(77)
    made = []
    for i in range(34):
        kind = [p for p in parts if ("tall" if i % 3 else "large") in p.name]
        tuft = kind[rng.integers(len(kind))].copy()
        bpy.context.collection.objects.link(tuft)
        tuft.hide_render, tuft.parent = False, None
        x = rng.uniform(-0.31, 0.31)
        tuft.location = (x, rng.uniform(-0.1, 0.1), 0)
        tuft.rotation_mode = "XYZ"
        tuft.rotation_euler = (0, rng.uniform(-0.15, 0.3), rng.uniform(0, 6.28))
        tuft.scale = (rng.uniform(1.1, 1.7) * (1.25 - abs(x) * 2),) * 3
        made.append(tuft)
    return made


def photograph(only=None):
    """Render every card to .cache/cards with its colour times ambient occlusion, on a transparent background."""
    out = common.ROOT / ".cache" / "cards"
    out.mkdir(parents=True, exist_ok=True)
    for slug in dict.fromkeys(c[1] for c in CARDS):
        if only and slug not in only:
            continue
        common.fresh()
        parts = load(slug)
        scene = bpy.context.scene
        world = scene.world = bpy.data.worlds.new("white")
        world.use_nodes = True
        world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
        scene.render.engine = "CYCLES"
        scene.cycles.samples, scene.cycles.use_denoising = 32, False
        scene.cycles.max_bounces, scene.cycles.transparent_max_bounces = 3, 32
        scene.render.film_transparent = True
        scene.view_settings.view_transform = "Standard"
        camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
        camera.data.type = "ORTHO"
        scene.collection.objects.link(camera)
        scene.camera = camera
        for name, model, part, view, (_, _, w, h) in CARDS:
            if model != slug:
                continue
            for o in parts:
                o.hide_render = o.name != part
            if part is None:
                made = _curtain(parts, view)
                bpy.context.view_layer.update()
                centre, side, a, e = Vector((0, 0, 2)), 4.0, 0.0, 0.0
            elif part == "swag":
                made = _swag(parts)
                bpy.context.view_layer.update()
                centre, side, a, e = Vector((0, 0, 0.5)), 1.0, 0.0, 0.0
            elif part == "*":
                made = _sward(parts)
                bpy.context.view_layer.update()
                centre, side, a, e = Vector((0, 0, 0.4)), 0.82, 0.0, 0.0
            else:
                made = []
                o = bpy.data.objects[part]
                bpy.context.view_layer.update()
                box = np.array([o.matrix_world @ Vector(c) for c in o.bound_box])
                low, high = box.min(0), box.max(0)
                a, e = np.radians(view), np.radians(9)
                wide = np.abs(high - low)[:2] @ np.abs([np.cos(a), np.sin(a)])
                side = max(wide, (high - low)[2]) * 1.07
                centre = Vector(((low + high)[0] / 2, (low + high)[1] / 2, low[2] + side * 0.485))
            camera.data.ortho_scale = side
            camera.location = centre + Vector((np.sin(a) * np.cos(e), -np.cos(a) * np.cos(e), np.sin(e))) * 20
            camera.rotation_euler = (centre - camera.location).to_track_quat("-Z", "Y").to_euler()
            scene.render.resolution_x, scene.render.resolution_y = w, h
            scene.render.filepath = str(out / f"{name}.png")
            bpy.ops.render.render(write_still=True)
            for o in made:
                bpy.data.objects.remove(o)


def assemble():
    """Pack the cards into one texture, with leaf colour spread under the transparent parts so edges stay green."""
    sheet = np.zeros((ATLAS, ATLAS, 4), np.float32)
    for name, _, _, _, (x, y, w, h) in CARDS:
        card = np.asarray(Image.open(common.ROOT / ".cache" / "cards" / f"{name}.png").convert("RGBA"), np.float32) / 255
        alpha = card[..., 3:]
        solid = alpha[..., 0] > 0.6
        nearest = ndimage.distance_transform_edt(~solid, return_distances=False, return_indices=True)
        rgb = np.where(solid[..., None], card[..., :3], card[..., :3][tuple(nearest)])
        # Scans vary in exposure and hue. Pull each towards the plate's damp, slightly olive green.
        grey = rgb.mean(2, keepdims=True)
        green = 0.8 if name.startswith("vine") else 0.5  # The creeper scan is full of pink flowers.
        rgb = (1 - green) * rgb + green * grey * np.array([0.86, 1.12, 0.46])
        rgb *= (grey / np.percentile(grey[solid], 85) + 0.05) ** -0.3  # Opens up leaves that scanned nearly black.
        rgb *= np.array([0.36, 0.42, 0.22]).mean() / rgb[solid].mean()
        # Keep a clear border, so mipmaps of neighbouring cards do not touch.
        alpha[:3] = alpha[:, :3] = alpha[:, -3:] = 0
        sheet[y:y + h, x:x + w] = np.concatenate([rgb, alpha], 2)
    path = common.PROCESSED / "terrain_plants.webp"
    Image.fromarray((np.clip(sheet, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=86, method=6, exact=True)
    return path
