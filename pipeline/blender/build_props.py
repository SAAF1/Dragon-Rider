"""Barrels, crates, tubs, baskets and lantern boxes from CC0 scans, packed into one file with one set of textures.

    .venv/bin/python pipeline/blender/build_props.py

Every prop stands on z = 0 at the origin. Vertex colour holds the same masks as the building kits: AO, moss, tint.
"""
import sys
from pathlib import Path

import bpy
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
import common
from arch import mesh

# name: (Poly Haven model, corner of its picture in the atlas, side of its picture, size in the game, triangles per level, colour)
W, H = 4096, 2048
PROPS = {
    "barrel": ("wine_barrel_01", (0, 0), 1024, 1.12, (3000, 700, 90), (0.92, 0.95, 1.0)),
    "chest": ("wooden_crate_01", (1024, 0), 1024, 1.0, (2600, 500, 60), (0.95, 0.95, 0.95)),
    "crate": ("wooden_crate_02", (0, 1024), 1024, 0.85, (2400, 500, 60), (0.86, 0.90, 0.95)),
    "tub": ("wooden_bucket_02", (1024, 1024), 1024, 1.15, (2600, 600, 80), (0.80, 0.86, 0.94)),
    "bucket": ("wooden_bucket_01", (2048, 0), 1024, 0.95, (2200, 500, 70), (0.78, 0.84, 0.92)),
    "basket": ("wicker_basket_01", (3072, 0), 1024, 1.7, (5200, 1100, 60), (0.95, 0.95, 0.95)),
    "stool": ("wooden_stool_01", (2048, 1024), 512, 0.95, (1600, 400, 60), (0.9, 0.86, 0.8)),
    "lamp": ("wooden_lantern_01", (2560, 1024), 512, 0.85, (2400, 500, 60), (0.75, 0.75, 0.78)),
    "axe": ("wooden_axe_02", (2048, 1536), 512, 1.1, (700, 250, 40), (0.9, 0.9, 0.9)),
    "mallet": ("wooden_hammer_01", (2560, 1536), 512, 1.1, (600, 200, 40), (0.9, 0.9, 0.9)),
}


def picture(material, wanted):
    """The image that feeds an input of the material, whatever stands between them."""
    node = material.node_tree.nodes["Principled BSDF"].inputs[wanted]
    todo = [link.from_node for link in node.links]
    while todo:
        n = todo.pop()
        if n.type == "TEX_IMAGE":
            return n.image
        todo += [link.from_node for i in n.inputs for link in i.links]
    return None


def pixels(image, side, mode):
    path = Path(bpy.path.abspath(image.filepath))
    return np.asarray(Image.open(path).convert(mode).resize((side, side), Image.LANCZOS), np.float32) / 255


def main():
    common.fresh()
    sheet = {"colour": np.full((H, W, 3), 0.3, np.float32), "normal": np.zeros((H, W, 3), np.float32) + (0.5, 0.5, 1.0), "orm": np.zeros((H, W, 3), np.float32) + (1.0, 0.8, 0.0)}
    models = {}
    for name, (slug, (left, top), side, size, _, tone) in PROPS.items():
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(common.polyhaven_model(slug)))
        parts = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
        area = (slice(top, top + side), slice(left, left + side))
        solid = next(m for o in parts for m in o.data.materials if m and picture(m, "Base Color"))
        # The panes of the lantern are left out: the flame behind them should be seen
        for o in parts:
            if len(o.data.materials) > 1:
                glass = {i for i, m in enumerate(o.data.materials) if m is not solid and m.name != solid.name}
                import bmesh
                bm = bmesh.new()
                bm.from_mesh(o.data)
                bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in glass], context="FACES")
                bm.to_mesh(o.data)
                bm.free()
        sheet["colour"][area] = pixels(picture(solid, "Base Color"), side, "RGB") * tone
        sheet["normal"][area] = pixels(picture(solid, "Normal"), side, "RGB")
        arm = pixels(picture(solid, "Roughness"), side, "RGB")
        sheet["orm"][area] = np.dstack([np.ones((side, side)), arm[..., 1], arm[..., 2]])
        bpy.ops.object.select_all(action="DESELECT")
        for o in parts:
            o.select_set(True)
        bpy.context.view_layer.objects.active = parts[0]
        bpy.ops.object.join()
        whole = parts[0]
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        me = whole.data
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        co -= [(co[:, 0].min() + co[:, 0].max()) / 2, (co[:, 1].min() + co[:, 1].max()) / 2, co[:, 2].min()]
        me.vertices.foreach_set("co", (co * size).ravel())
        layer = me.uv_layers[0]
        uv = np.empty(len(me.loops) * 2, np.float32)
        layer.data.foreach_get("uv", uv)
        uv = np.clip(uv.reshape(-1, 2), 0.002, 0.998)
        uv = np.stack([(left + uv[:, 0] * side) / W, 1 - (top + (1 - uv[:, 1]) * side) / H], 1)
        layer.data.foreach_set("uv", uv.ravel())
        layer.name = "UVMap"
        for other in list(me.uv_layers)[1:]:
            me.uv_layers.remove(other)
        for old in list(me.color_attributes):
            me.color_attributes.remove(old)
        models[name] = whole
        for o in [o for o in bpy.data.objects if o not in before and o is not whole]:
            bpy.data.objects.remove(o)

    folder = common.ROOT / ".cache" / "sheets"
    folder.mkdir(parents=True, exist_ok=True)
    paths = {}
    for kind, data in sheet.items():
        paths[kind] = str(folder / f"props_{kind}.png")
        Image.fromarray((np.clip(data, 0, 1) * 255 + 0.5).astype(np.uint8)).save(paths[kind])
    material = mesh.export_material("props", paths)

    out = []
    for name, whole in models.items():
        whole.data.materials.clear()
        whole.data.materials.append(material)
        whole.data.polygons.foreach_set("material_index", np.zeros(len(whole.data.polygons), np.int32))
        full = common.triangles(whole)
        lods = []
        for i, goal in enumerate(PROPS[name][4]):
            o = whole.copy()
            o.data = whole.data.copy()
            bpy.context.scene.collection.objects.link(o)
            mod = o.modifiers.new("lod", "DECIMATE")
            mod.ratio = min(1, goal / full)
            bpy.ops.object.select_all(action="DESELECT")
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier="lod")
            o.name = o.data.name = f"{name}_LOD{i}"
            lods.append(o)
        bpy.data.objects.remove(whole)
        for o in lods:
            shade = mesh.bake_ao(o, 0.5, 32, 0.0)
            colour = o.data.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
            n = len(shade)
            colour.data.foreach_set("color", np.stack([shade, np.zeros(n), np.full(n, 0.5), np.ones(n)], 1).astype(np.float32).ravel())
            o.data.color_attributes.active_color = colour
        print(f"{name:10}", [common.triangles(o) for o in lods], [round(d, 2) for d in lods[0].dimensions])
        out += lods
    common.export(out, "arch_props")


if __name__ == "__main__":
    main()
