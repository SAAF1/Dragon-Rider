"""Shared helpers for every Blender build script. See pipeline/blender/README.md for the conventions."""
import json
import math
import subprocess
import sys
import urllib.request
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "assets" / "raw"
PROCESSED = ROOT / "assets" / "processed"
RENDERS = ROOT / "renders" / "assets"
CACHE = ROOT / ".cache" / "textures"
SPEC = json.loads((ROOT / "art_bible" / "art_bible_spec.json").read_text("utf-8"))


def fresh():
    """Empty scene in metres."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"


def srgb(hex_colour):
    """'#rrggbb' to the linear RGBA that Blender materials and vertex colours expect."""
    c = np.array([int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return (*map(float, lin), 1.0)


def swatch(name):
    """Linear RGBA of a measured art bible colour."""
    return srgb(SPEC["swatches"][name]["hex"])


def polyhaven(slug, maps=("Diffuse", "nor_gl", "Rough"), resolution="2k"):
    """Download CC0 textures from Poly Haven once and return {map: path}. The cache is not committed."""
    folder = CACHE / f"{slug}_{resolution}"
    folder.mkdir(parents=True, exist_ok=True)
    listing = folder / "files.json"
    agent = {"User-Agent": "asset-build-script"}
    if not listing.exists():
        with urllib.request.urlopen(urllib.request.Request(f"https://api.polyhaven.com/files/{slug}", headers=agent), timeout=60) as r:
            listing.write_bytes(r.read())
    files = json.loads(listing.read_text())
    out = {}
    for m in maps:
        url = files[m][resolution]["jpg"]["url"]
        path = folder / url.rsplit("/", 1)[1]
        if not path.exists():
            with urllib.request.urlopen(urllib.request.Request(url, headers=agent), timeout=120) as r:
                path.write_bytes(r.read())
        out[m] = path
    return out


def polyhaven_model(slug, resolution="1k"):
    """Download a CC0 model from Poly Haven once and return the path of its .gltf. The cache is not committed."""
    folder = ROOT / ".cache" / "models" / slug
    agent = {"User-Agent": "asset-build-script"}
    fetch = lambda url: urllib.request.urlopen(urllib.request.Request(url, headers=agent), timeout=120).read()
    found = list(folder.glob("*.gltf"))
    if found:
        return found[0]
    entry = json.loads(fetch(f"https://api.polyhaven.com/files/{slug}"))["gltf"][resolution]["gltf"]
    for name, url in [(name, f["url"]) for name, f in entry["include"].items()] + [(entry["url"].rsplit("/", 1)[1], entry["url"])]:
        path = (folder / name).resolve()
        if folder.resolve() not in path.parents:
            raise ValueError(f"{name} would be written outside {folder}")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(fetch(url))
    return path


def triangles(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def make_lods(obj, ratios=(1.0, 0.35, 0.1)):
    """Return [LOD0, LOD1, LOD2], named <name>_LOD0.. . LOD0 is the object itself.

    The Decimate modifier cannot be applied to a mesh with shape keys, so build those LODs separately.
    """
    if obj.data.shape_keys:
        raise ValueError(f"{obj.name} has shape keys: decimate before adding them")
    base = obj.name
    lods = []
    for i, ratio in enumerate(ratios):
        o = obj if i == 0 else obj.copy()
        if i:
            o.data = obj.data.copy()
            bpy.context.collection.objects.link(o)
            mod = o.modifiers.new("lod", "DECIMATE")
            mod.ratio = ratio
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_move_to_index(modifier="lod", index=0)
            bpy.ops.object.modifier_apply(modifier="lod")
        lods.append(o)
    for i, o in enumerate(lods):
        o.name = f"{base}_LOD{i}"
    return lods


def export(objects, name, animations=False):
    """Write assets/processed/<name>.glb, compressed with Meshopt and WebP."""
    PROCESSED.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.hide_set(False)
        o.select_set(True)
    raw = ROOT / ".cache" / f"{name}.glb"
    raw.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(raw), export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
        export_animations=animations, export_morph=True,
        export_morph_normal=False,  # Blender derives these without our custom normals, which leaves patches of wrong shading
        export_skins=True, export_extras=True,
        export_vertex_color="ACTIVE", export_all_vertex_colors=True,
    )
    out = PROCESSED / f"{name}.glb"
    subprocess.run(["node", str(ROOT / "pipeline/blender/compress.mjs"), str(raw), str(out)], check=True)
    return out


def _look_at(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def turntable(objects, name, angles=None, samples=48, size=(960, 720), backlight=False, lens=70, target=None, distance=None):
    """Render review stills to renders/assets/<name>/<angle>.png in neutral studio light.

    angles maps a label to (azimuth, elevation) in degrees; azimuth 0 looks at the front (the -Y side).
    """
    angles = angles or {"front34": (35, 12), "side": (90, 5), "back34": (215, 18), "top": (0.01, 80)}
    scene = bpy.context.scene
    shown = {o.name for o in objects}
    for o in scene.objects:
        o.hide_render = o.type == "MESH" and o.name not in shown

    bpy.context.view_layer.update()
    corners = np.array([o.matrix_world @ Vector(c) for o in objects if o.type == "MESH" for c in o.bound_box])
    centre = Vector(target) if target else Vector((corners.min(0) + corners.max(0)) / 2)
    radius = float(np.linalg.norm(corners - np.array(centre), axis=1).max())

    world = scene.world or bpy.data.worlds.new("studio")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.32, 0.34, 0.37, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.7
    lights = []
    for azimuth, elevation, power, tint, spread in (
        (-40, 45, 4.0, (1, 0.93, 0.84), 6), (60, 20, 1.0, (0.8, 0.88, 1), 25), (170, 35, 7.0 if backlight else 2.5, (1, 0.9, 0.75), 8),
    ):
        data = bpy.data.lights.new("review", "SUN")
        data.energy, data.color, data.angle = power, tint, math.radians(spread)
        light = bpy.data.objects.new("review", data)
        scene.collection.objects.link(light)
        a, e = math.radians(azimuth), math.radians(elevation)
        light.location = centre + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * radius * 3
        _look_at(light, centre)
        lights.append(light)

    cam_data = bpy.data.cameras.new("review")
    cam_data.lens = lens
    cam_data.clip_end = radius * 50
    cam = bpy.data.objects.new("review", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.view_settings.view_transform = "AgX"
    fit = distance or radius / math.sin(math.atan(18 * size[1] / size[0] / lens)) * 0.8
    out = RENDERS / name
    out.mkdir(parents=True, exist_ok=True)
    for label, (azimuth, elevation) in angles.items():
        a, e = math.radians(azimuth), math.radians(elevation)
        cam.location = centre + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * fit
        _look_at(cam, centre)
        scene.render.filepath = str(out / f"{label}.png")
        bpy.ops.render.render(write_still=True)
    for o in (*lights, cam):
        bpy.data.objects.remove(o)
    for o in scene.objects:
        o.hide_render = False
    print(f"rendered {out.relative_to(ROOT)}", file=sys.stderr)
    return out
