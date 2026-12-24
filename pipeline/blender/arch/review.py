"""Review renders. Each set is one assembled scene, so the critic sees parts the way the game combines them."""
import math

import bpy

import common
from . import aether, court, mesh, near, skarhold


def _place(kits, make, name, sheet, at=(0, 0, 0), turn=0.0, lod=0, ao=4.0):
    """Build an asset once and instance it."""
    key = (sheet, name, lod)
    if key not in kits:
        kit = mesh.Kit(sheet, lod)
        make(kit)
        o = kit.build(f"{name}_{lod}", ao=ao, samples=24)
        o.data.materials[0] = _material(kit)
        kits[key] = o.data
        bpy.data.objects.remove(o)
    o = bpy.data.objects.new(name, kits[key])
    o.location, o.rotation_euler = at, (0, 0, turn)
    bpy.context.scene.collection.objects.link(o)
    return o


def _material(kit):
    name = f"review_{kit.sheet}"
    return bpy.data.materials.get(name) or mesh.review_material(kit.sheet, kit.paths, kit.bands)


def _flame(at, size, colour=(1.0, 0.55, 0.16), tip=(0.25, 0.5, 1.0)):
    """A stand-in for the fire that the game draws with its own shader."""
    mat = bpy.data.materials.get("flame") or bpy.data.materials.new("flame")
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    out, emit = nodes.new("ShaderNodeOutputMaterial"), nodes.new("ShaderNodeEmission")
    clear, mix = nodes.new("ShaderNodeBsdfTransparent"), nodes.new("ShaderNodeMixShader")
    ramp, coord, split = nodes.new("ShaderNodeMix"), nodes.new("ShaderNodeTexCoord"), nodes.new("ShaderNodeSeparateXYZ")
    edge, noise = nodes.new("ShaderNodeLayerWeight"), nodes.new("ShaderNodeTexNoise")
    ramp.data_type = "RGBA"
    ramp.inputs[6].default_value, ramp.inputs[7].default_value = (*colour, 1), (*tip, 1)
    edge.inputs[0].default_value = 0.35
    noise.inputs["Scale"].default_value = 3.0
    links.new(coord.outputs["Generated"], split.inputs[0])
    links.new(split.outputs[2], ramp.inputs[0])
    links.new(ramp.outputs[2], emit.inputs[0])
    emit.inputs[1].default_value = 1.6
    fade = nodes.new("ShaderNodeMath")
    fade.operation = "MAXIMUM"
    links.new(edge.outputs["Facing"], fade.inputs[0])
    links.new(split.outputs[2], fade.inputs[1])
    links.new(fade.outputs[0], mix.inputs[0])
    links.new(emit.outputs[0], mix.inputs[1])
    links.new(clear.outputs[0], mix.inputs[2])
    links.new(mix.outputs[0], out.inputs[0])
    kit = mesh.Kit("stone", 0, seed=int(size * 10))
    r = kit.random("flame")
    for i in range(7):
        x, y, h = r.uniform(-0.8, 0.8), r.uniform(-0.8, 0.8), r.uniform(1.6, 4.2)
        kit.tube([(x, y, 0), (x * 0.9, y * 0.9, h * 0.25), (x * 0.4 + 0.2, y * 0.4, h * 0.6), (x * 0.2 - 0.1, y * 0.2, h)], [0.35, 0.55, 0.3, 0.01], "raw", sides=12, r=r, caps=False)
    o = kit.build("flame", ao=0)
    o.data.materials[0] = mat
    o.location, o.scale = at, (size,) * 3
    return o


def skarhold_set():
    """One terrace of the village, laid out as in the game."""
    kits, out = {}, []
    T = lambda name, at, turn=0.0, scale=(1, 1, 1): out.append(_place(kits, skarhold.ASSETS[name], name, "timber", at, math.radians(turn))) or setattr(out[-1], "scale", scale)
    for i in range(5):
        T("deck", (i * 12 - 24, -3 - (0, 1.1, 0.3, -0.9, 0.6)[i], (-1.4, 0, 0, 0, 1.4)[i]))
        T("deck", (i * 12 - 24, 9.9, (-1.4, 0, 0, 0, 1.4)[i] - 0.02))
    T("hall", (-10, 6, 0), 4)
    T("longhouse", (23.5, 2, 1.4), -5)
    T("props", (6, -6, 0))
    T("props", (-25, -4, -1.4), 60)
    T("shed", (-24, 4, -1.4), 10)
    T("crane", (31, -5, 1.4))
    T("rack", (3.5, -7.2, 0), 8)
    for x in (-21, 1, 11, 25):
        T("lantern", (x, -8.0, -1.4 if x < -18 else 1.4 if x > 18 else 0))
    for i in range(15):
        x = -28 + i * 4.05
        if abs(x - 31) > 3:
            k = min(4, max(0, round((x + 24) / 12)))
            T("rail", (x, -9.1 - (0, 1.1, 0.3, -0.9, 0.6)[k], (-1.4, 0, 0, 0, 1.4)[k]))
    T("rail", (-29.8, -7, -1.4), 90)
    for x in (-19.2, 16.8):
        T("stair", (x, -6.3, -1.4 if x < 0 else 0), 0, (0.2, 1, 0.155))
    for k in (1, 2):
        T("stair", (-30 - 12 * k, -2.6, -9 * k - 1.4))
    T("deck", (-42, -1.2, -10.45), 0, (0.24, 0.5, 1))
    T("bridge_post", (29.5, -5, 1.4), 180)
    for i in range(6):
        t = (i + 0.5) / 12
        T("bridge", (32 + i * 4, -5, 1.4 - 9 * 4 * t * (1 - t) * 0.35), 0)
        out[-1].rotation_euler.y = math.atan(9 * 4 * (1 - 2 * t) / 48 * 0.35)
    T("flagpole", (27.5, -8.0, 1.4))
    T("flag", (27.5, -8.0, 10), 25)
    return out, {"front34": (28, 14), "front": (-24, 6), "close": (18, 9)}


def aether_set():
    """An arc of one ring with the citadel's buildings at its foot, at the game's scales."""
    kits, out = {}, []
    T = lambda name, at, turn=0.0, size=1.0: out.append(_place(kits, aether.ASSETS[name], name, "stone", at, math.radians(turn), ao=aether.AO.get(name, 4.0))) or setattr(out[-1], "scale", (size,) * 3)
    for i in range(24):
        T("ring_gallery" if i == 0 else "ring_clasp" if i % 3 == 0 else "ring", (0, 60, 200))
        out[-1].rotation_euler = (0, math.radians(15 * i), 0)
    T("tower", (-330, -5, 20), 10, 3.4)
    T("tower", (330, -5, 20), -10, 3.4)
    for x in (-1, 1):  # One long arch each way from the middle pier.
        T("span", (x * 152, 45, 190), 0, 2.0)
        out[-1].scale = (4.45, 2.4, 3.2)
    for i in range(7):
        T("amphitheatre", (0, 10, -40), (i - 3) * 20, 1.9)
    T("stairs", (-330, -75, 6), 0, 2.0)
    for x, y in ((-270, -75), (270, -75), (0, -60)):
        T("brazier", (x, y, 6 if x else -40), 0, 3.0)
        out.append(_flame((x, y, 21.6 if x else -24.4), 3.0))
    for a in (-0.62, -0.31, 0.31, 0.62):
        T("banner", (math.sin(a) * 296, 40, 200 + math.cos(a) * 296), 0, 2.6)
    return out, {"front34": (24, 7), "front": (0, 4), "close": (20, 9)}


def beacon_set(ice=False):
    def make():
        out = [_place({}, aether.ASSETS["beacon"], "beacon", "stone", ao=aether.AO["beacon"])]
        if ice:
            frost = _place({}, aether.ASSETS["beacon_ice"], "beacon_ice", "stone", ao=0)
            mat = bpy.data.materials.new("ice")
            mat.use_nodes = True
            b = mat.node_tree.nodes["Principled BSDF"]
            b.inputs["Base Color"].default_value, b.inputs["Roughness"].default_value = (0.5, 0.72, 0.85, 1), 0.15
            b.inputs["Transmission Weight"].default_value = 0.5
            frost.data.materials[0] = mat
            out.append(frost)
        return out, {"front34": (28, 8), "back34": (205, 14), "close": (20, 12)}
    return make


def near_set():
    """A stretch of the fishers' deck, seen from eye height."""
    kits, out = {}, []
    T = lambda name, at, turn=0.0: out.append(_place(kits, near.ASSETS[name], name, "near", at, math.radians(turn), ao=near.AO.get(name, 0.7)))
    for x in (-12, 0, 12):
        T("deck", (x, 0, 0))
    for i in range(8):
        T("rail", (-14 + i * 4.05, -6.1, 0))
    for name, at, turn in (("boat", (-4, 1.5, 0), 6), ("coil", (0.2, -3.6, 0), 0), ("sacks", (2.6, -2.2, 0), 0), ("table", (3.4, 0.6, 0), 20), ("bench", (3.4, 2.0, 0), 10), ("tar", (-0.6, -0.6, 0), 0), ("rack", (8.5, 1.5, 0), -20),
                           ("lantern", (1.4, -5.6, 0), 180), ("oars", (-0.6, 5.0, 0), 0), ("floats", (-5, -6.0, 0.95), 0), ("net_heap", (-5.2, -3.6, 0), 0), ("laundry", (6, 5, 0), 0), ("washing", (6, 5, 2.2), 0), ("crane", (-13, 0, 0), 0), ("drum", (-13, 0.95, 1.6), 0),
                           ("load", (-13, -9.7, 1.6), 0), ("stair", (13, -3, 0), 0)):
        T(name, at, turn)
    return out, {"close": (12, 6), "front34": (35, 14)}


def court_set():
    """The row of buildings with a piece of the court before it."""
    kits, out = {}, []
    T = lambda name, x, y=0.0, z=0.0, turn=0.0: out.append(_place(kits, court.ASSETS[name], name, "court", (x, y, z), math.radians(turn), ao=court.AO.get(name, 0.8)))
    T("court", 0)
    for i, fill in enumerate(("stall", "stall", "mess", "mess", "forge")):
        T("bay", (i - 2) * 7)
        T(fill, (i - 2) * 7)
    for x in (-7, 0, 7):
        T("standard", x + 3.5, -1.4)
        T("pennon", x + 3.5, -0.7, 7.4)
    T("stand", 11, -2.2, 0, 30)
    return out, {"close": (24, 5)}


SETS = {"court": court_set, "near": near_set, "skarhold": skarhold_set, "aether": aether_set, "beacon_lit": beacon_set(), "beacon_dormant": beacon_set(True)}
# Where each set's close view looks, and from how far.
CLOSE = {"court": ((0, 0, 2.6), 36), "near": ((0.5, 0, 0.8), 17), "skarhold": ((-8, -6, 7), 42), "aether": ((-290, -60, 92), 520), "beacon_lit": ((0, -10, 175), 260), "beacon_dormant": ((0, -10, 165), 260)}
FRAME = {"court": ((0, -10, 2), 90), "near": ((-2, 0, 1.5), 34), "skarhold": ((-6, 0, 4), 158), "aether": ((0, 0, 195), 1980), "beacon_lit": ((0, 0, 126), 920), "beacon_dormant": ((0, 0, 126), 920)}


def render(name, angles=None, samples=48):
    common.fresh()
    if name in SETS:
        objects, views = SETS[name]()
        for label in angles or views:
            target, distance = (CLOSE if label == "close" else FRAME)[name]
            common.turntable(objects, name, {label: views[label]}, samples, size=(1280, 800), target=target, distance=distance)
        return
    sheet, assets = ("timber", skarhold.ASSETS) if name in skarhold.ASSETS else ("stone", aether.ASSETS)
    objects = [_place({}, assets[name], name, sheet, ao=aether.AO.get(name, 4.0))]
    views = {"front34": (35, 12), "side": (90, 5)}
    common.turntable(objects, name, {k: v for k, v in views.items() if not angles or k in angles}, samples, distance=objects[0].dimensions.length * 2.7)
