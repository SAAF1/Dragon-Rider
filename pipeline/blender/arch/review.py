"""Review renders. Each set is one assembled scene, so the critic sees parts the way the game combines them."""
import math

import bpy

import common
from . import aether, mesh, skarhold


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


def render(name, angles=None, samples=48):
    common.fresh()
    if name in skarhold.ASSETS:
        objects = [_place({}, skarhold.ASSETS[name], name, "timber")]
        views = {"front34": (35, 12), "side": (90, 5)}
    elif name in aether.ASSETS:
        objects = [_place({}, aether.ASSETS[name], name, "stone", ao=aether.AO.get(name, 4.0))]
        views = {"front34": (35, 12), "side": (90, 5)}
    else:
        objects, views = SETS[name]()
    if angles:
        views = {k: v for k, v in views.items() if k in angles}
    bpy.context.view_layer.update()
    radius = max(o.dimensions.length for o in objects) / 2 if len(objects) == 1 else None
    common.turntable(objects, name, angles=views, samples=samples, distance=radius and radius * 5.4)


SETS = {}
