"""Clean-up of generated sculpts, shared by every character."""
import hashlib
import sys
from pathlib import Path

import bpy
import bmesh  # only exists once bpy is loaded
import numpy as np
from scipy import ndimage
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build_dragon as build
import common
import import_sculpt as sculpts
from creatures import build as rigging

CACHE = common.ROOT / ".cache" / "characters"
RAYS = 48
DETAIL = 1.5e-5  # how strongly lighter() holds on to marked places, against the shape error it causes elsewhere


def only(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def openness(obj):
    """Share of the sky each triangle sees from its front."""
    scene, mesh = bpy.context.scene, obj.data
    scene.render.engine, scene.cycles.device, scene.cycles.samples = "CYCLES", "CPU", RAYS
    scene.world = scene.world or bpy.data.worlds.new("world")
    scene.world.light_settings.distance = 1000
    light = mesh.color_attributes.new("light", "FLOAT_COLOR", "CORNER")
    mesh.color_attributes.active_color = light
    only(obj)
    scene.render.bake.target, scene.render.bake.use_selected_to_active = "VERTEX_COLORS", False
    bpy.ops.object.bake(type="AO")
    scene.render.bake.target = "IMAGE_TEXTURES"
    lit = np.empty(len(mesh.loops) * 4, np.float32)
    light.data.foreach_get("color", lit)
    mesh.color_attributes.remove(light)
    return lit.reshape(-1, 3, 4)[..., 0].mean(1)


def edit(obj, change):
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    mesh.faces.ensure_lookup_table()
    change(mesh)
    mesh.to_mesh(obj.data)
    mesh.free()


def delete_faces(obj, mask):
    edit(obj, lambda m: bmesh.ops.delete(m, geom=[m.faces[i] for i in np.flatnonzero(mask)], context="FACES"))


def escapes(obj, faces, off=0.0015, rays=24):
    """Which of these triangles can see out from a little above their front. Settles walls that lie on top of each other."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    v, f = build.arrays(obj)
    tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
    a, b, c = v[f[faces]].transpose(1, 0, 2)
    n = np.cross(b - a, c - a)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    start = (a + b + c) / 3 + n * off * np.ptp(v, axis=0).max()
    ways = np.random.default_rng(0).normal(size=(rays, 3))
    ways /= np.linalg.norm(ways, axis=1, keepdims=True)
    out = np.zeros(len(faces), bool)
    for i, (p, up) in enumerate(zip(start, n)):
        origin = Vector(p)
        side = ways @ up
        for way, s in zip(ways, side):
            if abs(s) > 0.15 and tree.ray_cast(origin, Vector(way if s > 0 else -way))[0] is None:
                out[i] = True
                break
    return out


def outer_skin(obj):
    """Remove the inner walls that nobody can see, and turn round the parts that the generator left inside out.

    import_sculpt.drop_lining() looks from the front of each triangle only, which cuts holes where a sculpt is inside out.
    """
    if obj.data.has_custom_normals:
        only(obj)
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    front = openness(obj)
    obj.data.flip_normals()
    back = openness(obj)
    obj.data.flip_normals()
    _, f = build.arrays(obj)
    _, index = sculpts.welded(*build.arrays(obj))
    wrong = sculpts.tidy(back > front + 0.02, index[f], 40)
    seen = np.where(wrong, back, front)
    hidden = seen < 0.03
    doubt = np.flatnonzero(hidden)
    hidden[doubt] = ~escapes(obj, doubt)
    doubt = np.flatnonzero(hidden)
    hidden[doubt] = ~escapes(obj, doubt, 0.004)  # walls that lie a little further apart
    hidden = sculpts.tidy(hidden, index[f], 60) & (seen < 0.03)
    edit(obj, lambda m: bmesh.ops.reverse_faces(m, faces=[m.faces[i] for i in np.flatnonzero(wrong & ~hidden)]))
    delete_faces(obj, hidden)
    print(f"{obj.name}: {hidden.mean():.0%} inner wall removed, {(wrong & ~hidden).sum()} triangles turned round")


def cleaned(name):
    """The visible skin of assets/raw/<name>.glb. The result is kept in .cache, because it takes half a minute."""
    kept, raw = CACHE / f"{name}.blend", common.RAW / f"{name}.glb"
    newest = max(raw.stat().st_mtime, Path(__file__).stat().st_mtime if "--clean" in sys.argv else 0)
    if kept.exists() and kept.stat().st_mtime > newest:
        with bpy.data.libraries.load(str(kept)) as (_, into):
            into.objects = [name]
        obj = into.objects[0]
        bpy.context.scene.collection.objects.link(obj)
        return obj
    obj = sculpts.load(raw)
    obj.name = name
    outer_skin(obj)
    sculpts.drop_crumbs(obj, 0.0004)
    CACHE.mkdir(parents=True, exist_ok=True)
    bpy.data.libraries.write(str(kept), {obj}, fake_user=True)
    return obj


def load(name, height=None, turn=0.0, clean=True):
    """The sculpt, turned to face -Y, with its lowest point at the ground. height is in metres."""
    obj = cleaned(name) if clean else sculpts.load(common.RAW / f"{name}.glb")
    obj.name = name
    v, _ = build.arrays(obj)
    c, s = np.cos(turn), np.sin(turn)
    v = v @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])
    if height:
        v = (v - [0, 0, v[:, 2].min()]) * height / np.ptp(v[:, 2])
    move(obj, v)
    return obj


def move(obj, v):
    obj.data.vertices.foreach_set("co", np.asarray(v, np.float32).ravel())
    obj.data.update()


def joined(objects):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    return objects[0]


def lighter(obj, target, detail=None, pull=DETAIL):
    """A copy cut down to about target triangles, as (vertices, triangles). detail(v) in 0..1 says where to keep more of them."""
    v, f = build.arrays(obj)
    first, index = sculpts.welded(v, f)
    v, f = v[first], index[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])]
    f = f[np.unique(np.sort(f, 1), axis=0, return_index=True)[1]]
    low = build.new_object("low", v, f)
    mod = low.modifiers.new("cut", "DECIMATE")
    mod.ratio = min(1, target / len(f))
    if detail:
        group = low.vertex_groups.new(name="keep")
        for i, k in enumerate(detail(v)):
            group.add([i], float(1 - k), "REPLACE")
        mod.vertex_group, mod.vertex_group_factor = "keep", pull
    only(low)
    bpy.ops.object.modifier_apply(modifier="cut")
    v, f = build.arrays(low)
    bpy.data.objects.remove(low)
    a, b, c = v[f].transpose(1, 0, 2)
    f = f[np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-10]
    used, index = np.unique(f, return_inverse=True)
    return v[used], index.reshape(-1, 3)


def normals(v, f):
    """Smooth vertex normals, weighted by angle-free triangle area."""
    n = np.zeros_like(v)
    cross = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for k in range(3):
        np.add.at(n, f[:, k], cross)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def spread_badly(v, f, uv, piece):
    """Pieces that the unwrapper squashed or folded, which happens to rings and tubes."""
    area = np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1)
    (x1, y1), (x2, y2) = (uv[:, 1] - uv[:, 0]).T, (uv[:, 2] - uv[:, 0]).T
    flat = x1 * y2 - y1 * x2
    whole = np.maximum(np.bincount(piece, area), 1e-12)
    way = np.sign(np.bincount(piece, flat))[piece]
    scale = np.maximum(np.bincount(piece, np.abs(flat)) / whole, 1e-12)[piece]
    density = flat * way / np.maximum(area, 1e-12) / scale
    # An island that lost its size altogether shows up against the others
    lost = scale < 0.3 * np.median(scale)
    bad = (density < 0.12) | (density > 7) | lost
    return np.bincount(piece, area * bad) / whole > 0.03


def halved(v, f, piece, bad):
    """Cut the bad pieces across their longest side."""
    a, b, _ = sculpts.neighbours(f)
    c, side = v[f].mean(1), np.zeros(len(f), int)
    for i in np.flatnonzero(bad):
        mine = piece == i
        q = c[mine] - c[mine].mean(0)
        way = np.linalg.svd(q, full_matrices=False)[2][0]
        side[mine] = q @ way > np.median(q @ way)
    label = piece * 2 + side
    same = label[a] == label[b]
    return connected_components(csr_matrix((np.ones(same.sum()), (a[same], b[same])), shape=(len(f),) * 2), directed=False)[1]


def unwrap(v, f, share=None, smallest=40):
    """UVs per corner: one island per nearly flat piece. share(centres) enlarges pieces that deserve more texture."""
    piece = sculpts.flat_pieces(v, f, smallest)
    a, b, edge = sculpts.neighbours(f)
    obj = build.new_object("unwrap", v, f)
    mesh = obj.data
    ends = np.empty(len(mesh.edges) * 2, int)
    mesh.edges.foreach_get("vertices", ends)
    key = lambda e: np.sort(e, 1) @ [len(v), 1]
    ends = key(ends.reshape(-1, 2))
    uv = np.empty(len(mesh.loops) * 2, np.float32)
    for _ in range(9):
        mesh.edges.foreach_set("use_seam", np.isin(ends, key(edge[piece[a] != piece[b]])))
        only(obj)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.unwrap(method="CONFORMAL", margin=0)
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.average_islands_scale()
        bpy.ops.object.mode_set(mode="OBJECT")
        mesh.uv_layers.active.data.foreach_get("uv", uv)
        bad = spread_badly(v, f, uv.reshape(-1, 3, 2), piece)
        if not bad.any():
            break
        piece = halved(v, f, piece, bad)
    size = np.ones(piece.max() + 1)
    if share:
        size = np.bincount(piece, share(v[f].mean(1))) / np.bincount(piece)
    area = np.bincount(piece, np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1))
    e, g = np.moveaxis(uv.reshape(-1, 3, 2)[:, 1:] - uv.reshape(-1, 3, 2)[:, :1], 1, 0)
    size *= np.sqrt(area / np.maximum(np.bincount(piece, np.abs(e[:, 0] * g[:, 1] - e[:, 1] * g[:, 0])), 1e-9))
    mesh.uv_layers.active.data.foreach_set("uv", (uv.reshape(-1, 3, 2) * size[piece][:, None, None]).astype(np.float32).ravel())
    only(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=0.0015, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    bpy.data.objects.remove(obj)
    uv = uv.reshape(-1, 3, 2).astype(float)
    e, g = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    print(f"unwrapped into {piece.max() + 1} pieces, {bad.sum()} poor, using {np.abs(e[:, 0] * g[:, 1] - e[:, 1] * g[:, 0]).sum() / 2:.0%} of the texture")
    return uv


def closed(volume, target):
    """One skin round the whole body with about target triangles. Survives simplifying where layered fur would tear."""
    from fast_simplification import simplify
    v, f = volume.surface()
    v, f = simplify(v.astype(np.float32), f.astype(np.int32), target_count=target)
    return v.astype(float), f.astype(int)


def far_model(name, volume, target, points, colours):
    """The level of detail for far away: a closed skin with colours on its corners instead of a texture."""
    v, f = closed(volume, target)
    # Average the texture over roughly the size of a triangle
    near = cKDTree(points).query(v, k=200)[1]
    obj = rigging.make_mesh(name, v, f, None, normals(v, f), colours[near].mean(1))
    if "far" not in bpy.data.materials:
        mat = bpy.data.materials.new("far")
        mat.use_nodes = True
        mat.use_backface_culling = True
        tint = mat.node_tree.nodes.new("ShaderNodeVertexColor")
        tint.layer_name = "Tint"
        bsdf = mat.node_tree.nodes["Principled BSDF"]
        mat.node_tree.links.new(tint.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.75
    obj.data.materials.append(bpy.data.materials["far"])
    return obj


def bake(sculpt, low, size, reach=0.012, near=0.5):
    """The sculpt's colour, roughness, surface detail and hollows on the light model: images with the top row first."""
    scene = bpy.context.scene
    scene.render.engine, scene.cycles.device = "CYCLES", "CPU"
    settings = scene.render.bake
    settings.use_selected_to_active, settings.target = True, "IMAGE_TEXTURES"
    settings.cage_extrusion, settings.max_ray_distance, settings.margin = reach, reach * 2, size // 128
    mat = bpy.data.materials.new("target")
    mat.use_nodes = True
    low.data.materials.clear()
    low.data.materials.append(mat)
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    mat.node_tree.nodes.active = node
    bpy.ops.object.select_all(action="DESELECT")
    sculpt.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    scene.world = scene.world or bpy.data.worlds.new("world")
    scene.world.light_settings.distance = near
    out = {}
    for kind, samples, extra in (("DIFFUSE", 4, {"pass_filter": {"COLOR"}}), ("ROUGHNESS", 4, {}), ("NORMAL", 8, {}), ("AO", 24, {})):
        scene.cycles.samples = samples
        image = bpy.data.images.new(kind, size, size, alpha=True, float_buffer=True)
        image.generated_color = (0, 0, 0, 0)
        node.image = image
        bpy.ops.object.bake(type=kind, **extra)
        pixels = np.empty(size * size * 4, np.float32)
        image.pixels.foreach_get(pixels)
        out[kind] = pixels.reshape(size, size, 4)[::-1, :, :3].copy()
        out["seen"] = pixels.reshape(size, size, 4)[::-1, :, 3] > 0.5
        bpy.data.images.remove(image)
    bpy.data.materials.remove(mat)
    return out


def mended(obj, x, z, cell=0.004):
    """Close a hole that the generator left, seen from ahead between x and z: a patch that lies a little under its rim, bent like what is round it."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    v, f = build.arrays(obj)
    tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
    xs, zs = np.arange(*x, cell), np.arange(*z, cell)
    depth, inside, seen = np.zeros((len(xs), len(zs))), np.zeros((len(xs), len(zs)), bool), np.zeros((len(xs), len(zs)), int)
    for i, a in enumerate(xs):
        for j, b in enumerate(zs):
            hit, normal, seen[i, j], _ = tree.ray_cast(Vector((a, -2, b)), Vector((0, 1, 0)))
            depth[i, j], inside[i, j] = hit.y, normal.y > 0.05
    label, count = ndimage.label(inside)
    inside = label == 1 + np.argmax(np.bincount(label.ravel())[1:])
    rim = ndimage.binary_dilation(inside, iterations=3) & ~inside
    # The rim is the deepest cloth around, not the straps that lie on it
    sheet = np.where(inside, np.quantile(depth[rim], 0.8), depth)
    sheet[rim] = np.maximum(depth[rim], np.quantile(depth[rim], 0.4))
    for _ in range(400):
        sheet[inside] = ndimage.uniform_filter(sheet, 3)[inside]
    sheet = np.where(inside, sheet + 0.002, sheet + 0.004)
    cells = inside | rim
    index = np.full(cells.shape, -1)
    index[cells] = np.arange(cells.sum())
    i, j = np.nonzero(cells)
    points = np.c_[xs[i], sheet[cells], zs[j]]
    quads = np.stack([index[:-1, :-1], index[1:, :-1], index[1:, 1:], index[:-1, 1:]], -1).reshape(-1, 4)
    quads = quads[(quads >= 0).all(1)]
    # Its leather is that of one spot on the rim
    spot = obj.data.polygons[int(np.median(seen[rim]))]
    old = obj.data.uv_layers.active
    at = np.mean([old.data[k].uv for k in spot.loop_indices], 0) if old else (0, 0)
    patch = build.new_object("patch", points, np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]]))
    for slot in obj.data.materials:
        patch.data.materials.append(slot)
    layer = patch.data.uv_layers.new(name=old.name if old else "UVMap")
    for loop in layer.data:
        loop.uv = at
    for face in patch.data.polygons:
        face.material_index, face.use_smooth = spot.material_index, True
    print(f"{obj.name}: a hole of {inside.sum() * cell * cell * 1e4:.0f} square centimetres mended")
    return joined([obj, patch])


# Metres from which things darken each other on people. Any further, and the shade between a hanging arm and the body stays when the arm is lifted
LIMBS_APART = 0.06


def surface(name, sculpted, v, f, share, size, reach=0.012, near=0.5):
    """UVs, normals and the baked maps of a light model. Kept in .cache until its shape or its share of the texture changes."""
    n = normals(v, f)
    mark = hashlib.sha1(v.tobytes() + f.tobytes() + np.asarray(share(v[f].mean(1)), float).tobytes() + (b"" if near == 0.5 else str(near).encode())).hexdigest()[:12]
    kept = CACHE / f"{name}_{mark}.npz"
    if kept.exists():
        baked = dict(np.load(kept))
        return baked.pop("uv"), n, baked
    uv = unwrap(v, f, share)
    low = rigging.make_mesh(f"{name}_bake", v, f, uv, n)
    baked = bake(sculpted, low, size, reach, near)
    bpy.data.objects.remove(low)
    for old in CACHE.glob(f"{name}_????????????.npz"):
        old.unlink()
    np.savez(kept, uv=uv, **{k: x.astype(np.float16) if x.dtype != bool else x for k, x in baked.items()})
    return uv, n, baked


def relief(baked_normal, detail):
    """Lay fine relief over the baked one. Both are tangent space, 0..1."""
    a, b = baked_normal * 2 - 1, detail * 2 - 1
    out = np.c_[a[:, :2] + b[:, :2], a[:, 2] * b[:, 2]]
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-6) * 0.5 + 0.5


def coarser(obj, target, name, smallest=0.0015):
    """The next level of detail, with the same texture. Loose tufts go first: they cannot be simplified, only left out."""
    out = obj.copy()
    out.data, out.name = obj.data.copy(), name
    bpy.context.scene.collection.objects.link(out)
    v, f = build.arrays(out)
    f = sculpts.welded(v, f)[1][f]
    bit = sculpts.bits(f, len(v))
    area = np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1)
    share = np.bincount(bit, area) / area.sum()
    delete_faces(out, share[bit] < smallest)
    for _ in range(4):
        if common.triangles(out) > target * 1.02:
            rigging.reduce(out, target)
    return out
