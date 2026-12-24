"""Turntables of a finished formation, dressed as in the game: LOD0, baked maps, tiling rock, plants and water."""
import json

import bpy
import numpy as np

import common

from . import textures
from .plants import ATLAS, CARDS
from .scatter import GLOW

VIEWS = {
    "stack": {"front34": (25, 6), "back34": (205, 14), "side": (110, -2), "above": (300, 38)},
    "isle": {"front34": (20, 4), "back34": (200, 12), "below": (120, -28), "above": (300, 36)},
    "arch": {"front": (0, 0), "front34": (32, 10), "below": (-24, -20), "back34": (200, 20)},
}
VIEWS["spire"] = VIEWS["stack"]
# Target as a share of the size from the centre, distance as a share of the largest side, and angles.
CLOSE = {
    "stack": ((0, -0.2, 0.28), 0.95, {"close_top": (20, 14)}),
    "spire": ((0, -0.2, 0.3), 0.8, {"close_top": (20, 10)}),
    "isle": ((0, -0.2, 0.18), 1.0, {"close_top": (-20, 10)}),
    "arch": ((-0.4, 0, 0.02), 0.62, {"close_left": (18, 6)}),
}


class Nodes:
    def __init__(self, material):
        material.use_nodes = True
        self.tree = material.node_tree
        self.shader = self.tree.nodes["Principled BSDF"]

    def add(self, kind, inputs=(), **settings):
        node = self.tree.nodes.new(kind)
        for k, v in settings.items():
            setattr(node, k, v)
        for key, value in dict(inputs).items():
            if isinstance(value, bpy.types.NodeSocket):
                self.tree.links.new(value, node.inputs[key])
            else:
                node.inputs[key].default_value = value
        return node

    def maths(self, operation, a, b=0.0, c=0.0, clamp=False):
        return self.add("ShaderNodeMath", {0: a, 1: b, 2: c}, operation=operation, use_clamp=clamp).outputs[0]

    def mix(self, factor, a, b, blend="MIX"):
        return self.add("ShaderNodeMix", {0: factor, 6: a, 7: b}, data_type="RGBA", blend_type=blend).outputs[2]

    def ramp(self, value, low, high):
        return self.add("ShaderNodeMapRange", {0: value, 1: low, 2: high}, interpolation_type="SMOOTHSTEP").outputs[0]

    def image(self, name, tile=None, colour=True):
        image = bpy.data.images.load(str(textures.lossless(name)), check_existing=True)
        image.colorspace_settings.name = "sRGB" if colour else "Non-Color"
        image.alpha_mode = "CHANNEL_PACKED"
        if tile is None:
            return self.add("ShaderNodeTexImage", image=image)
        place = self.add("ShaderNodeVectorMath", {0: self.add("ShaderNodeTexCoord").outputs["Object"], 1: (1 / tile,) * 3}, operation="MULTIPLY")
        return self.add("ShaderNodeTexImage", {0: place.outputs[0]}, image=image, projection="BOX", projection_blend=0.3)


def rock_material(name, wet):
    m = bpy.data.materials.new("rock")
    n = Nodes(m)
    baked = n.image(f"terrain_{name}", colour=False)
    ao = baked.outputs[1]
    split = n.add("ShaderNodeSeparateColor", {0: baked.outputs[0]})
    # The bake is in game axes. Blender's x, y, z are the game's x, -z, y.
    turned = n.add("ShaderNodeCombineColor", {0: split.outputs[0], 1: n.maths("SUBTRACT", 1.0, split.outputs[2]), 2: split.outputs[1]})
    normal = n.add("ShaderNodeNormalMap", {0: 1.0, 1: turned.outputs[0]}, space="OBJECT").outputs[0]
    up = n.add("ShaderNodeSeparateXYZ", {0: normal}).outputs[2]

    broad = n.image("terrain_rock_colour", 64.0)
    grain = n.add("ShaderNodeSeparateColor", {0: n.image("terrain_grain", 7.0, False).outputs[0]}).outputs[2]
    where = n.add("ShaderNodeTexCoord").outputs["Object"]
    patch = n.add("ShaderNodeTexNoise", {0: where, 2: 0.022, 3: 5.0}).outputs[0]
    # Beds differ in tone, and rain draws long stains down the face.
    def drawn(scale, detail):
        squash = n.add("ShaderNodeVectorMath", {0: where, 1: scale}, operation="MULTIPLY").outputs[0]
        return n.add("ShaderNodeTexNoise", {0: squash, 2: 1.0, 3: detail}).outputs[0]
    bands, stains = drawn((0.004, 0.004, 0.075), 3.0), drawn((0.07, 0.07, 0.006), 4.0)
    rock = n.mix(n.ramp(bands, 0.36, 0.64), n.mix(1.0, broad.outputs[0], (0.78, 0.8, 0.84, 1), "MULTIPLY"), n.mix(1.0, broad.outputs[0], (1.42, 1.3, 1.14, 1), "MULTIPLY"))
    rock = n.mix(n.ramp(patch, 0.55, 0.75), rock, (1.3, 1.02, 0.72, 1), "MULTIPLY")
    rock = n.mix(n.maths("MULTIPLY", n.ramp(stains, 0.54, 0.72), 0.6), rock, (0.3, 0.3, 0.3, 1), "MULTIPLY")
    rock = n.mix(0.5, rock, n.add("ShaderNodeCombineColor", {0: grain, 1: grain, 2: grain}).outputs[0], "OVERLAY")
    turf = n.image("terrain_turf", 46.0)
    cover = n.ramp(n.maths("ADD", up, n.maths("MULTIPLY", n.maths("SUBTRACT", patch, 0.5), 0.9)), 0.42, 0.66)
    close = n.image("terrain_turf", 9.0).outputs[0]
    colour = n.mix(cover, rock, n.mix(0.6, turf.outputs[0], n.mix(1.0, turf.outputs[0], n.mix(1.0, close, (6, 6, 6, 1), "MULTIPLY"), "MULTIPLY")))
    colour = n.mix(1.0, colour, n.add("ShaderNodeCombineColor", {k: n.maths("MULTIPLY_ADD", ao, 0.75, 0.25) for k in range(3)}).outputs[0], "MULTIPLY")
    rough = n.maths("SUBTRACT", 0.92, n.maths("MULTIPLY", grain, 0.18))
    spray = n.add("ShaderNodeSeparateColor", {0: n.add("ShaderNodeAttribute", attribute_name="glow").outputs["Color"]}).outputs[1]
    damp = n.maths("MULTIPLY", n.maths("MULTIPLY", spray, n.ramp(stains, 0.36, 0.56)), 0.85)
    if wet:
        height = n.add("ShaderNodeSeparateXYZ", {0: where}).outputs[2]
        damp = n.maths("MAXIMUM", damp, n.maths("SUBTRACT", 1.0, n.ramp(n.maths("ADD", height, n.maths("MULTIPLY", patch, -22)), 2.0, 30.0)))
    colour = n.mix(n.maths("MULTIPLY", damp, 0.62), colour, (0.008, 0.009, 0.009, 1))
    rough = n.maths("SUBTRACT", rough, n.maths("MULTIPLY", damp, 0.5))
    bump = n.add("ShaderNodeBump", {"Strength": 0.7, "Distance": 1.6, "Height": n.add("ShaderNodeSeparateColor", {0: broad.outputs[0]}).outputs[0], "Normal": normal})
    bump = n.add("ShaderNodeBump", {"Strength": 0.6, "Distance": 0.35, "Height": grain, "Normal": bump.outputs[0]})
    glow = n.add("ShaderNodeSeparateColor", {0: n.add("ShaderNodeAttribute", attribute_name="glow").outputs["Color"]}).outputs[0]
    n.tree.links.new(colour, n.shader.inputs["Base Color"])
    n.tree.links.new(rough, n.shader.inputs["Roughness"])
    n.tree.links.new(bump.outputs[0], n.shader.inputs["Normal"])
    n.shader.inputs["Emission Color"].default_value = common.swatch("biolum_turquoise")
    n.tree.links.new(n.maths("MULTIPLY", glow, n.maths("MULTIPLY", n.maths("POWER", glow, 1.6), n.maths("MULTIPLY_ADD", n.ramp(grain, 0.5, 0.75), 1.4, 0.5))), n.shader.inputs["Emission Strength"])
    return m


def plant_material(glowing):
    m = bpy.data.materials.new("plants")
    n = Nodes(m)
    card = n.image("terrain_plants")
    tint = n.add("ShaderNodeAttribute", attribute_name="tint").outputs["Color"]
    colour = n.mix(1.0, card.outputs[0], tint, "MULTIPLY")
    leaf = n.add("ShaderNodeBsdfTranslucent", {0: colour})
    face = n.add("ShaderNodeBsdfDiffuse", {0: colour})
    body = n.add("ShaderNodeMixShader", {0: 0.4, 1: face.outputs[0], 2: leaf.outputs[0]})
    if glowing:
        light = n.add("ShaderNodeEmission", {0: n.mix(1.0, n.add("ShaderNodeRGBToBW", {0: card.outputs[0]}).outputs[0], (0.12, 1.0, 0.92, 1), "MULTIPLY"), 1: 10.0})
        body = n.add("ShaderNodeAddShader", {0: body.outputs[0], 1: light.outputs[0]})
    clear = n.add("ShaderNodeBsdfTransparent")
    cut = n.add("ShaderNodeMixShader", {0: n.maths("GREATER_THAN", card.outputs[1], 0.45), 1: clear.outputs[0], 2: body.outputs[0]})
    n.tree.links.new(cut.outputs[0], n.tree.nodes["Material Output"].inputs[0])
    return m


def water_material():
    m = bpy.data.materials.new("water")
    n = Nodes(m)
    uv = n.add("ShaderNodeSeparateXYZ", {0: n.add("ShaderNodeUVMap").outputs[0]})
    across, down = uv.outputs[0], uv.outputs[1]
    layer = n.add("ShaderNodeAttribute", attribute_name="fade").outputs["Alpha"]

    def torn(across_scale, down_scale, detail, seed):
        at = n.add("ShaderNodeCombineXYZ", {0: n.maths("MULTIPLY", across, across_scale), 1: n.maths("MULTIPLY", down, down_scale), 2: n.maths("MULTIPLY_ADD", layer, 9.0, seed)})
        return n.add("ShaderNodeTexNoise", {0: at.outputs[0], 2: 1.0, 3: detail, 4: 0.6}).outputs[0]
    strands, threads, fray = torn(9, 0.022, 3, 0), torn(34, 0.05, 2, 4), torn(4, 0.018, 3, 8)
    body = n.maths("ADD", n.maths("MULTIPLY", strands, 0.62), n.maths("MULTIPLY", threads, 0.38))
    inside = n.maths("SUBTRACT", 0.5, n.maths("ABSOLUTE", n.maths("SUBTRACT", across, 0.5)))
    rim = n.ramp(n.maths("ADD", inside, n.maths("MULTIPLY_ADD", fray, 0.7, -0.35)), 0.02, 0.36)
    alpha = n.maths("MULTIPLY", n.ramp(body, 0.36, 0.66), rim)
    fade = n.add("ShaderNodeAttribute", attribute_name="fade").outputs["Fac"]
    n.tree.links.new(n.mix(n.ramp(body, 0.42, 0.64), (0.34, 0.55, 0.6, 1), (0.92, 0.96, 0.97, 1)), n.shader.inputs["Base Color"])
    n.shader.inputs["Roughness"].default_value = 0.45
    n.shader.inputs["Emission Color"].default_value = (0.7, 0.8, 0.82, 1)
    n.shader.inputs["Emission Strength"].default_value = 0.18
    n.tree.links.new(n.maths("MULTIPLY", n.maths("MULTIPLY", alpha, fade), 0.93), n.shader.inputs["Alpha"])
    return m


def _mesh(name, verts, faces, uvs, material):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(np.asarray(verts).tolist(), [], np.asarray(faces).tolist())
    layer = mesh.uv_layers.new()
    layer.data.foreach_set("uv", np.asarray(uvs, np.float32)[np.asarray(faces).ravel()].ravel())
    mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def plant_meshes(rows):
    made = []
    for glowing in (False, True):
        verts, uvs, tints = [], [], []
        for card, x, y, z, tall, turn, bright in rows:
            if (card >= GLOW) != glowing:
                continue
            u, v, w, h = CARDS[int(card) % GLOW][4]
            wide = tall * w / h
            for k in range(3 if w == h else 2):
                a = np.radians(turn) + k * (np.pi / 3 if w == h else np.pi / 2)
                dx, dy = np.cos(a) * wide / 2, np.sin(a) * wide / 2
                gx, gy, gz = x, -z, y
                verts += [(gx - dx, gy - dy, gz), (gx + dx, gy + dy, gz), (gx + dx, gy + dy, gz + tall), (gx - dx, gy - dy, gz + tall)]
                s, t = u / ATLAS, 1 - v / ATLAS
                uvs += [(s, t - h / ATLAS), (s + w / ATLAS, t - h / ATLAS), (s + w / ATLAS, t), (s, t)]
                hue = (bright * 7.3) % 1  # Some plants straw-warm, some blue-green. The game does the same.
                tints += [(bright * (0.78 + 0.55 * hue), bright, bright * (1.15 - 0.5 * hue), 1)] * 4
        if verts:
            obj = _mesh("plants", verts, np.arange(len(verts)).reshape(-1, 4), uvs, plant_material(glowing))
            obj.data.color_attributes.new("tint", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.array(tints, np.float32).ravel())
            made.append(obj)
    return made


def water_meshes(falls):
    made = []
    for fall in falls:
        path = np.array(fall["path"])
        path = np.stack([path[:, 0], -path[:, 2], path[:, 1]], 1)
        ahead = path[-1, :2] - path[0, :2]
        side = np.array([-ahead[1], ahead[0], 0]) / np.linalg.norm(ahead)
        run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
        for layer in range(3):
            columns, verts, uvs, fade = 7, [], [], []
            for i, p in enumerate(path):
                wide = fall["width"] * (0.8 + 0.6 * (run[i] / run[-1]) ** 0.7) * (1 + 0.3 * layer)
                for c in range(columns):
                    s = c / (columns - 1)
                    bulge = (1 - (2 * s - 1) ** 2) * wide * 0.12 + layer * 1.5
                    out = np.r_[ahead / np.linalg.norm(ahead), 0] * bulge
                    verts.append(p + side * (s - 0.5) * wide + out)
                    uvs.append((s, run[i]))
                    f = np.clip((run[-1] - run[i]) / (run[-1] * 0.35), 0, 1) * (1, 0.7, 0.4)[layer]
                    fade.append((f, f, f, layer / 2))
            faces = [(r * columns + c, r * columns + c + 1, (r + 1) * columns + c + 1, (r + 1) * columns + c)
                     for r in range(len(path) - 1) for c in range(columns - 1)]
            obj = _mesh("water", verts, faces, uvs, water_material())
            obj.data.color_attributes.new("fade", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.array(fade, np.float32).ravel())
            made.append(obj)
    return made


def _sea():
    """Dark water round a sea stack's foot, which is modelled a little below the surface."""
    m = bpy.data.materials.new("sea")
    n = Nodes(m)
    waves = n.add("ShaderNodeTexNoise", {0: n.add("ShaderNodeTexCoord").outputs["Object"], 2: 0.06, 3: 6.0}).outputs[0]
    n.shader.inputs["Base Color"].default_value = (0.012, 0.03, 0.032, 1)
    n.shader.inputs["Roughness"].default_value = 0.12
    n.tree.links.new(n.add("ShaderNodeBump", {"Strength": 0.8, "Distance": 5.0, "Height": waves}).outputs[0], n.shader.inputs["Normal"])
    return _mesh("sea", [(-4000, -4000, 0), (4000, -4000, 0), (4000, 4000, 0), (-4000, 4000, 0)], [[0, 1, 2, 3]], [(0, 0), (1, 0), (1, 1), (0, 1)], m)


def stills(name, size=(1440, 1080), samples=20):
    bpy.ops.wm.open_mainfile(filepath=str(common.ROOT / ".cache" / f"{name}.blend"))
    rock = bpy.data.objects[f"{name}_LOD0"]
    rock.data.materials.clear()
    rock.data.materials.append(rock_material(name, wet=name.startswith(("stack", "spire", "arch_sea"))))
    data = json.loads((common.PROCESSED / f"terrain_{name}.json").read_text())
    extras = plant_meshes(data["plants"]) + water_meshes(data["falls"])
    if name.startswith(("stack", "spire", "arch_sea")):
        extras.append(_sea())
    bpy.context.scene.cycles.transparent_max_bounces = 24
    bpy.context.scene.cycles.max_bounces = 4
    box = np.array([rock.matrix_world @ v.co for v in rock.data.vertices])
    kind = name.split("_")[0]
    centre, size3 = (box.min(0) + box.max(0)) / 2, box.max(0) - box.min(0)
    common.turntable([rock, *extras], name, {k: v for k, v in VIEWS[kind].items() if k != "side"}, samples=samples, size=size,
                     target=tuple(centre), distance=max(size3[2] * 2.95, np.hypot(size3[0], size3[1]) * (1.6 if kind == "arch" else 2.05)))
    # Two closer looks, at about the distance a rider would pass.
    point, away, views = CLOSE[kind]
    common.turntable([rock, *extras], name, views, samples=samples, size=size, target=tuple(centre + size3 * np.array(point)), distance=size3.max() * away)
