"""Turns a sculpt without a skeleton (assets/raw/<file>.glb, from TRELLIS.2) into a dragon the game can fly.

    /opt/bvenv/bin/python pipeline/blender/import_sculpt.py vael assets/raw/dragon_base.glb [--side R] [--4k] [--no-render] [--no-export]

build_dragon.py calls this by itself when assets/raw/dragon_base.glb exists.

1. Fit the code-built dragon's skeleton into the sculpt and fold the sculpt back into the rest pose (sculpt_fit.py).
   If a joint lands in the wrong place, name it in <file>.marks.json next to the sculpt: {"leg_front_L": [x, y, z]}.
2. Keep one side and mirror it: a single picture shows the model only one side well, and the texture goes twice as far.
3. Cut it down to the game's triangle budget, unwrap it, and bake the sculpt's colour, roughness and surface detail onto it.
4. Add the thin wing material, growth stages, gear sockets and levels of detail, exactly as build_dragon.py does.
"""
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import bpy
import bmesh  # only exists once bpy is loaded
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy import ndimage
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).parent))
import build_dragon as build
import common
import dragon_skin as skin
from build_dragon import log
from creatures.paint import Canvas
from dragon_rig import STAGES
from dragon_traces import VAEL
from head_graft import LAP, Graft, around, leaning
from sculpt_fit import Fit, oriented
from wing_bones import WingBones

LENGTH_M = 10.0     # rough size the sculpt is brought to for fitting; the fit finds the real scale
TARGET = 29000      # triangles for one side
HEAD_TARGET = 7600  # of which a separately sculpted head gets this many
UNWRAP = {"method": "ANGLE_BASED"}  # "MINIMUM_STRETCH" where pieces have slits in them, such as parted jaws: these collapse otherwise
LID_GRAIN = 0.002  # how much of the texture beside the eye its lids wear, as a share of the whole for one radius of the eye
THIN = (0.035, 0.10)  # wing skin lets the most light through below the first thickness and none above the second, in metres


def option(name, default=None):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


def load(path):
    """The sculpt as one triangle mesh, z up, with its own materials."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.name = "sculpt"
    for mat in obj.data.materials:  # metal has no diffuse colour, so metallic parts would bake black
        metallic = mat.node_tree.nodes["Principled BSDF"].inputs["Metallic"]
        for link in metallic.links:
            mat.node_tree.links.remove(link)
        metallic.default_value = 0
    if any(len(p.vertices) != 3 for p in obj.data.polygons):
        obj.modifiers.new("t", "TRIANGULATE")
        bpy.ops.object.modifier_apply(modifier="t")
    for o in new:
        if o.name in bpy.data.objects and o != obj:
            bpy.data.objects.remove(o)
    return obj


def welded(v, f):
    """Texture seams split vertices. Join them again, so smoothing can cross the seams. Returns the new index of each vertex."""
    _, first, index = np.unique(np.round(v, 6), axis=0, return_index=True, return_inverse=True)
    return first, index.ravel()


smoothstep = skin.smoothstep


def bits(f, count):
    """Which connected bit of the surface each triangle belongs to."""
    joined = csr_matrix((np.ones(2 * len(f)), (np.r_[f[:, 0], f[:, 1]], np.r_[f[:, 1], f[:, 2]])), shape=(count,) * 2)
    return connected_components(joined, directed=False)[1][f[:, 0]]


def drop_crumbs(obj, share=0.002):
    """Delete loose bits with next to no surface, which sculpts often have floating about."""
    v, f = build.arrays(obj)
    a, b, c = v[f].transpose(1, 0, 2)
    f = welded(v, f)[1][f]
    bit = bits(f, len(v))
    area = np.bincount(bit, np.linalg.norm(np.cross(b - a, c - a), axis=1), len(v))
    crumb = (area <= area.sum() * share)[bit] | (f[:, 0] == f[:, 1]) | (f[:, 1] == f[:, 2]) | (f[:, 2] == f[:, 0])
    if crumb.any():
        mesh = bmesh.new()
        mesh.from_mesh(obj.data)
        mesh.faces.ensure_lookup_table()
        bmesh.ops.delete(mesh, geom=[mesh.faces[i] for i in np.flatnonzero(crumb)], context="FACES")
        mesh.to_mesh(obj.data)
        mesh.free()
        log(f"left out {len(np.unique(bit[crumb]))} loose bits, {crumb.sum()} triangles")


def drop_lining(obj):
    """TRELLIS.2 makes hollow models with an inner wall. Remove what no light can reach from outside."""
    scene, mesh = bpy.context.scene, obj.data
    scene.render.engine, scene.cycles.device, scene.cycles.samples = "CYCLES", "CPU", 64
    scene.world = scene.world or bpy.data.worlds.new("world")
    scene.world.light_settings.distance = 1000
    light = mesh.color_attributes.new("light", "FLOAT_COLOR", "CORNER")
    mesh.color_attributes.active_color = light
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    scene.render.bake.target, scene.render.bake.use_selected_to_active = "VERTEX_COLORS", False
    bpy.ops.object.bake(type="AO")
    scene.render.bake.target = "IMAGE_TEXTURES"
    lit = np.empty(len(mesh.loops) * 4, np.float32)
    light.data.foreach_get("color", lit)
    mesh.color_attributes.remove(light)
    _, f = build.arrays(obj)
    first, index = welded(*build.arrays(obj))
    lit = lit.reshape(-1, 3, 4)[..., 0].mean(1)
    inside = tidy(lit < 0.012, index[f]) & (lit < 0.03)
    work = bmesh.new()
    work.from_mesh(mesh)
    work.faces.ensure_lookup_table()
    bmesh.ops.delete(work, geom=[work.faces[i] for i in np.flatnonzero(inside)], context="FACES")
    work.to_mesh(mesh)
    work.free()
    log(f"removed the inner wall, {inside.mean():.0%} of the triangles")


def scatter(v, f, count, seed=0):
    """Random points spread evenly over a surface: triangle, corner shares, position and facing."""
    a, b, c = v[f].transpose(1, 0, 2)
    cross = np.cross(b - a, c - a)
    area = np.linalg.norm(cross, axis=1)
    rng = np.random.default_rng(seed)
    i = rng.choice(len(f), count, p=area / area.sum())
    u = rng.random((count, 2))
    u = np.where(u.sum(1, keepdims=True) > 1, 1 - u, u)
    share = np.c_[1 - u.sum(1), u]
    return i, share, np.einsum("ij,ijk->ik", share, v[f[i]]), cross[i] / np.maximum(area[i], 1e-12)[:, None]


SIZE, WAY, ARM, SCUTE, HORN, CLAW, ALONG, OWN, MOUTH, TOOTH = 0, slice(1, 4), 4, 5, 6, 7, 8, 9, 10, 11


def skin_hints(dragon, half):
    """What the painter should know at each point of one side: scale size and direction, bare skin, belly plates, horn, claw, how near the tip,
    and, for a separately sculpted head, whether to use the sculpt's own colours, the inside of the mouth, and teeth."""
    v, field = half["v"], build.surface_fields(dragon, half)
    return v, np.c_[skin.Scales.size(dragon, v), skin.Scales.direction(dragon, v), field["arm"], field["scute"], half["kind_v"] == 1, half["kind_v"] == 2, half["along"], np.zeros((len(v), 3))]


def fitted(rig, data, v, f, marks, hints):
    faces = data["f"][data["slot"] < 2]
    i, share, p, _ = scatter(data["v"], faces, 7000, 1)
    blend = lambda x: np.einsum("ij,ijk->ik", share, x[faces[i]])
    n = blend(data["n"])
    fit = Fit(rig, p, n / np.linalg.norm(n, axis=1, keepdims=True), blend(data["w"])).begin(build.STANDING)
    fit.marks = marks
    _, _, q, qn = scatter(v, f, 9000, 2)
    fit.to(q, qn, (v, f), log)
    # What else the template knows about each point: how it moves in every growth stage, and whether it is thin wing skin
    known = hints[1][cKDTree(hints[0]).query(p * np.where(p[:, :1] < 0, [-1, 1, 1], 1))[1]].copy()
    known[p[:, 0] < 0, 1] *= -1
    return fit, np.c_[(*(blend(data[stage]) for stage in STAGES), data["slot"][data["slot"] < 2][i])], known


def one_side(v, f):
    """The left half (+x), cut cleanly along the middle plane so that its mirror image joins on."""
    mesh = bmesh.new()
    made = [mesh.verts.new(p) for p in v]
    for a, b, c in f:
        try:
            mesh.faces.new((made[a], made[b], made[c]))
        except ValueError:
            pass  # the same triangle twice
    bmesh.ops.bisect_plane(mesh, geom=[*mesh.verts, *mesh.edges, *mesh.faces], dist=1e-4, plane_co=(0, 0, 0), plane_no=(1, 0, 0), clear_inner=True)
    bmesh.ops.triangulate(mesh, faces=mesh.faces)
    out = bpy.data.meshes.new("half")
    mesh.to_mesh(out)
    mesh.free()
    obj = bpy.data.objects.new("half", out)
    bpy.context.collection.objects.link(obj)
    v, f = build.arrays(obj)
    v[np.abs(v[:, 0]) < 1e-3, 0] = 0
    out.vertices.foreach_set("co", v.ravel())
    return obj


def reduced(obj, target, keep=lambda v: v[:, 0] == 0):
    bpy.context.view_layer.objects.active = obj
    group = obj.vertex_groups.new(name="middle")
    v, f = build.arrays(obj)
    group.add(np.flatnonzero(keep(v)).tolist(), 1.0, "REPLACE")
    mod = obj.modifiers.new("cut", "DECIMATE")
    mod.ratio = min(1, target / len(f))
    mod.vertex_group, mod.invert_vertex_group, mod.vertex_group_factor = "middle", True, 0.5
    bpy.ops.object.modifier_apply(modifier="cut")
    v, f = build.arrays(obj)
    v[np.abs(v[:, 0]) < 2e-3, 0] = 0
    a, b, c = v[f].transpose(1, 0, 2)
    f = f[(np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-10) & ~(v[f][:, :, 0] == 0).all(1)]
    used, index = np.unique(f, return_inverse=True)
    return v[used], index.reshape(-1, 3)


def neighbours(f):
    """Pairs of triangles that share an edge, with that edge's two vertices."""
    edge = np.sort(f[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), 1)
    face = np.repeat(np.arange(len(f)), 3)
    order = np.lexsort(edge.T)
    edge, face = edge[order], face[order]
    same = (edge[1:] == edge[:-1]).all(1)
    return face[:-1][same], face[1:][same], edge[1:][same]


def touching(f):
    a, b, _ = neighbours(f)
    return a, b, csr_matrix((np.ones(2 * len(a)), (np.r_[a, b], np.r_[b, a])), shape=(len(f),) * 2)


def part_skins(v, n, f, wing, least, rounds=30):
    """Hold the two skins of a thin wing apart. Unfolding and simplifying let them cross, and the far one shows through."""
    ids, (a, b) = np.flatnonzero(wing), f[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2).T
    count = np.maximum(np.bincount(a, minlength=len(v)), 1)
    v = v.copy()
    first = None
    for _ in range(rounds):
        _, other = cKDTree(v[ids]).query(v[ids], k=32, workers=-1)
        other = ids[other]
        across = (n[other] * n[ids][:, None]).sum(2) < -0.5
        there, other = across.any(1), other[np.arange(len(ids)), across.argmax(1)]
        apart = ((v[ids] - v[other]) * n[ids]).sum(1)
        there &= apart > -4 * least  # anything further off is not the same thin wing
        first = np.mean(there & (apart < 0)) if first is None else first
        push = np.zeros(len(v))
        push[ids] = np.where(there, np.maximum(least - apart, 0) / 2, 0)
        push = np.maximum(push, np.bincount(a, push[b], len(v)) / count)  # take the surroundings along
        v += push[:, None] * n * 0.6
    log(f"{first:.1%} of the wing had crossed over to the wrong side, now {np.mean(there & (apart < 0)):.2%}")
    return v


def without(obj, faces):
    """Delete the marked triangles."""
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    mesh.faces.ensure_lookup_table()
    bmesh.ops.delete(mesh, geom=[mesh.faces[i] for i in np.flatnonzero(faces)], context="FACES")
    mesh.to_mesh(obj.data)
    mesh.free()


def new_head(path, notes, sculpt, rig, joints, rest, wf, w, growth, hints):
    """Swap the sculpt's own head for one sculpted by itself (head_graft.py).

    Returns which of the body's vertices are gone, the new head at full detail, and its light half with everything the body has.
    """
    col, graft = rig.column, Graft(json.loads(notes.read_text()), joints, rig.column)
    obj = load(path)
    drop_lining(obj)
    drop_crumbs(obj)
    v, f = build.arrays(obj)
    first, index = welded(v, f)
    limb = w[:, [i for b, i in col.items() if b.startswith(("wing_", "leg_"))]].sum(1)
    v, colours = graft.meet(graft.place(v[first]), rest[limb < 0.3]), vertex_colours(obj)[first]
    obj.data.vertices.foreach_set("co", v[index].ravel())
    f = index[f]
    spare = (graft.past(v) < -LAP)[f].any(1)
    without(obj, spare)
    f = f[~spare]
    n = build.vertex_normals(v, f)
    gone = (limb < 0.5) & (graft.past(rest) > 0)
    without(sculpt, gone[wf].any(1))
    known = np.flatnonzero((limb < 0.3) & (graft.past(rest) > -0.4))
    known = known[np.unique(np.round(rest[known] / 0.03).astype(int), axis=0, return_index=True)[1]]

    half = one_side(v, f)
    mesh = bmesh.new()
    mesh.from_mesh(half.data)
    graft.open_lips(mesh)
    mesh.to_mesh(half.data)
    mesh.free()
    lv, lf = reduced(half, HEAD_TARGET, lambda v: (v[:, 0] == 0) | graft.on_lips(v))
    bpy.data.objects.remove(half)
    inner = graft.inside(lv, lf)
    ln = np.r_[n[cKDTree(oriented(v, n)).query(oriented(lv, build.vertex_normals(lv, lf)))[1]], inner.n]
    lower, count = np.r_[graft.lower_side(lv, lf), inner.lower], len(lv)
    lv, lf = np.r_[lv, inner.v], np.r_[lf, inner.f]
    lw = around(rest[known], w[known], lv)
    lw[:, col["head"]] += lw[:, col["jaw"]]
    lw[:, col["jaw"]] = 0
    lw *= 1 - graft.stiffness(lv)[:, None]
    lw[:, col["head"]] += 1 - lw.sum(1)
    drop = graft.jaw(lv, lower)
    lw[:, col["jaw"]] = lw[:, col["head"]] * drop
    lw[:, col["head"]] *= 1 - drop
    lg = np.c_[leaning(rest[known], growth[known, :-1], lv), np.zeros(len(lv))]
    lh = around(rest[known], hints[known], lv)
    skin_v = np.arange(len(lv)) < count
    lh[:, ARM] = lh[:, HORN] = lh[:, CLAW] = 0
    lh[:, HORN] = graft.horn(lv) * skin_v
    lh[:, OWN] = smoothstep(0.02, 0.24, graft.past(lv)) * skin_v
    lh[count:, MOUTH], lh[count:, TOOTH] = inner.kind != 3, inner.kind == 3
    eye = find_eye(v, n, colours, graft.place(graft.eye[None])[0], 0.018 * graft.scale)
    log(f"new head with {count} points, mouth and teeth with {len(lv) - count}")
    return gone, obj, SimpleNamespace(v=v, colours=colours, f=f), SimpleNamespace(v=lv, f=lf, n=ln, w=lw, g=lg, h=lh), eye


def tidy(choice, f, smallest=150):
    """Smooth the border between two groups of triangles and give small islands to the group around them."""
    a, b, near = touching(f)
    vote = choice.astype(float)
    for _ in range(12):
        vote = (vote * 2 + near @ (vote > 0.5)) / (2 + np.asarray(near.sum(1)).ravel())
    choice = vote > 0.5
    for _ in range(3):
        same = choice[a] == choice[b]
        island = connected_components(csr_matrix((np.ones(same.sum()), (a[same], b[same])), shape=(len(f),) * 2), directed=False)[1]
        choice = choice ^ (np.bincount(island)[island] < smallest)
    return choice


def flat_pieces(v, f, smallest=60):
    """Cut the surface into few, large, nearly flat pieces. Returns the piece of each triangle.

    Every triangle picks one of six directions from the smoothed surface, neighbours vote away stray ones, and
    pieces that stay small join the neighbour they share most of their border with.
    """
    a, b, near = touching(f)
    cross = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    ways = np.r_[np.eye(3), -np.eye(3)]
    for _ in range(12):
        cross = cross + near @ cross / 3
    n = cross / np.maximum(np.linalg.norm(cross, axis=1, keepdims=True), 1e-12)
    like = n @ ways.T
    pick = like.argmax(1)
    for _ in range(25):
        pick = (like + 0.45 * (near @ np.eye(6)[pick])).argmax(1)
    while True:
        same = pick[a] == pick[b]
        piece = connected_components(csr_matrix((np.ones(same.sum()), (a[same], b[same])), shape=(len(f),) * 2), directed=False)[1]
        size = np.bincount(piece)
        border = np.c_[np.r_[piece[a], piece[b]], np.r_[piece[b], piece[a]]]
        border = border[(border[:, 0] != border[:, 1]) & (size[border[:, 0]] < smallest)]
        if not len(border):
            return piece
        pairs, shared = np.unique(border, axis=0, return_counts=True)
        into = np.arange(len(size))
        best = np.lexsort((shared, pairs[:, 0]))
        into[pairs[best, 0]] = pairs[best, 1]
        # Only join upwards in size, so two small pieces never just swap places
        up = (size[into] > size) | ((size[into] == size) & (into > np.arange(len(size))))
        if not up.any():
            return piece
        into = np.where(up, into, np.arange(len(size)))
        while (into != into[into]).any():  # a piece may join one that is itself joining another
            into = into[into]
        pick = into[piece]


def unwrap(v, f):
    """UVs for each triangle corner, one island per nearly flat piece."""
    piece = flat_pieces(v, f)
    a, b, edge = neighbours(f)
    obj = build.new_object("unwrap", v, f)
    mesh = obj.data
    ends = np.empty(len(mesh.edges) * 2, int)
    mesh.edges.foreach_get("vertices", ends)
    key = lambda e: np.sort(e, 1) @ [len(v), 1]
    mesh.edges.foreach_set("use_seam", np.isin(key(ends.reshape(-1, 2)), key(edge[piece[a] != piece[b]])))
    bpy.ops.object.select_all(action="DESELECT")  # edit mode would take every selected mesh along
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(margin=0, **UNWRAP)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=0.003, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.empty(len(mesh.loops) * 2)
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    bpy.data.objects.remove(obj)
    uv = uv.reshape(-1, 3, 2)
    (x1, y1), (x2, y2) = (uv[:, 1] - uv[:, 0]).T, (uv[:, 2] - uv[:, 0]).T
    area = x1 * y2 - y1 * x2
    log(f"unwrapped into {piece.max() + 1} pieces, using {np.abs(area).sum() / 2:.0%} of the texture, {(area < 0).mean():.1%} of triangles folded over")
    return uv


def bake(sculpt, low, size, folder, name):
    """Carry the sculpt's look over to the light model: colour, roughness, surface detail and hollows."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.render.bake.use_selected_to_active = True
    scene.render.bake.cage_extrusion = 0.025
    scene.render.bake.max_ray_distance = 0.06
    scene.render.bake.margin = max(4, size // 256)
    mat = bpy.data.materials.new("target")
    low.data.materials.clear()
    low.data.materials.append(mat)
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    mat.node_tree.nodes.active = node
    bpy.ops.object.select_all(action="DESELECT")
    sculpt.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    out = {}
    for kind, samples, extra in (("DIFFUSE", 2, {"pass_filter": {"COLOR"}}), ("ROUGHNESS", 2, {}), ("NORMAL", 4, {}), ("AO", 24, {})):
        scene.cycles.samples = samples
        image = bpy.data.images.new(kind, size, size, alpha=True, float_buffer=False)
        image.generated_color = (0, 0, 0, 0)
        image.colorspace_settings.name = "sRGB" if kind == "DIFFUSE" else "Non-Color"
        node.image = image
        bpy.ops.object.bake(type=kind, **extra)
        pixels = np.empty(size * size * 4, np.float32)
        image.pixels.foreach_get(pixels)
        out[kind] = pixels.reshape(size, size, 4)[..., :3]
        out["seen"] = pixels.reshape(size, size, 4)[..., 3] > 0.5
        log(f"baked {kind.lower()}")
    return out


def vertex_colours(obj):
    """The sculpt's own colour at each vertex, in the texture's sRGB values."""
    mesh = obj.data
    uv = np.empty(len(mesh.loops) * 2, np.float32)
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    at = np.empty(len(mesh.loops), np.int32)
    mesh.loops.foreach_get("vertex_index", at)
    node = next(n for n in mesh.materials[0].node_tree.nodes if n.type == "TEX_IMAGE" and n.image.colorspace_settings.name == "sRGB")
    wide, high = node.image.size
    pixels = np.empty(wide * high * 4, np.float32)
    node.image.pixels.foreach_get(pixels)
    x, y = (np.clip((uv.reshape(-1, 2) % 1 * [wide, high]).astype(int), 0, [wide - 1, high - 1])).T
    out = np.zeros((len(mesh.vertices), 3), np.float32)
    out[at] = pixels.reshape(high, wide, 4)[y, x, :3]
    return out


def find_eye(v, n, colours, near, radius):
    """Middle, facing and radius of a sculpted eye, which shows as a white or amber spot close to where the template has its own."""
    light, dull = colours.max(1), colours.max(1) - colours.min(1) < 0.12
    amber = (colours[:, 0] > 0.45) & (colours[:, 0] - colours[:, 2] > 0.25)
    spot = np.flatnonzero((np.linalg.norm(v - near, axis=1) < 6 * radius) & (v[:, 0] > 0.3 * near[0]) & (dull & (light > 0.55) | amber))
    if len(spot) < 8:
        log("no eye found on the sculpt, using the template's")
        middle = v[np.linalg.norm(v - near, axis=1).argmin()]
        spot = np.flatnonzero(np.linalg.norm(v - middle, axis=1) < radius)
    for reach in (4, 2.5, 1.8):
        middle = np.median(v[spot], axis=0)
        spot = spot[np.linalg.norm(v[spot] - middle, axis=1) < reach * radius]
    out = n[spot].mean(0)
    size = np.percentile(np.linalg.norm(v[spot] - middle, axis=1), 92)
    log(f"eye at {middle.round(3)}, radius {size:.3f} m, facing {(out / np.linalg.norm(out)).round(2)}, {np.linalg.norm(middle - near):.2f} m from the template's")
    return middle, out / np.linalg.norm(out), size


def eye_parts(dragon, middle, facing, size):
    """An eyeball that sits in the sculpted socket, and its two lids. Each is vertices, triangles, normals and picture coordinates."""
    was, r = dragon.eyeball
    axes = dragon.eye_axes()
    gaze = axes[0] + facing
    gaze /= np.linalg.norm(gaze)
    corner = np.cross([0, 0, 1.0], gaze)
    corner /= np.linalg.norm(corner)
    turned = np.array([gaze, corner, np.cross(gaze, corner)])
    ball = size * 1.25
    centre = middle - facing * ball * 0.45
    place = lambda p: centre + (p - was) @ axes.T @ turned * ball / r
    v, f, way = dragon.shell(1.0, (-np.pi, np.pi), (0.02, np.pi - 0.02), 21, 13)
    yield "eye", place(v), f, way @ axes.T @ turned, 0.5 + 0.5 * (way @ axes.T)[:, 1:]
    for v, f, name in dragon.eyelids():
        n = (v - was) @ axes.T @ turned
        yield name, place(v), f, n / np.linalg.norm(n, axis=1, keepdims=True), (v - was) @ axes.T[:, 1:] / r


def patch(baked, uv, f, v, points, colours, eye):
    """Where the two surfaces are too far apart for the bake, take the colour of the nearest bit of sculpt and leave the surface smooth.

    The painted eye goes the same way, since a real eyeball takes its place.
    """
    covering, corner = skin.rasterise(uv, len(baked["seen"]))
    lost = (covering >= 0) & ~baked["seen"]
    log(f"{lost.sum() / (covering >= 0).sum():.1%} of the skin was missed by the bake")
    # Where the near side of a thin wing is torn, the bake sees the inside of the far side: black, and facing away
    behind = (covering >= 0) & (baked["NORMAL"][..., 2] < 0.5)
    log(f"{behind.sum() / (covering >= 0).sum():.1%} of it saw the inside of the far side")
    behind = (covering >= 0) & ndimage.binary_dilation(behind, iterations=4)
    for kind in ("DIFFUSE", "NORMAL", "ROUGHNESS", "AO"):
        baked[kind], = skin.fill_gaps([baked[kind]], (covering >= 0) & ~lost & ~behind)  # carry on what is around it
    middle, _, size = eye
    share = np.c_[1 - corner[covering >= 0].sum(1), corner[covering >= 0]]
    lost[covering >= 0] |= np.linalg.norm((v[f[covering[covering >= 0]]] * share[..., None]).sum(1) - middle, axis=1) < 1.5 * size
    around = np.linalg.norm(points - middle, axis=1) > 1.6 * size
    points, colours = points[around], colours[around]
    if lost.any():
        known = (covering >= 0) & ~lost
        share = np.c_[1 - corner[lost].sum(1), corner[lost]]
        where = (v[f[covering[lost]]] * share[..., None]).sum(1)
        far, near = cKDTree(points).query(where, k=6)
        weight = 1 / (far + 1e-3)
        fill = (colours[near] * weight[..., None]).sum(1) / weight.sum(1, keepdims=True)
        for kind in ("ROUGHNESS", "AO"):
            baked[kind], = skin.fill_gaps([baked[kind]], known)
        baked["DIFFUSE"][lost] = fill
        baked["NORMAL"][lost] = 0.5, 0.5, 1
    for kind in ("DIFFUSE", "NORMAL", "ROUGHNESS", "AO"):
        baked[kind], = skin.fill_gaps([baked[kind]], covering >= 0)
    return baked


def thickness(v, f, points, normals):
    """How deep the body is under each point, measured straight through it."""
    tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
    out = np.full(len(points), 1.0)
    for i, (p, d) in enumerate(zip(points, -normals)):
        hit = tree.ray_cast(Vector(p + d * 0.004), Vector(d), 1.0)
        if hit[0] is not None:
            out[i] = hit[3]
    return out


def scaly(dragon, v, f, uv, n, hints, size):
    """Paint the template's scales, belly plates, horn and claw onto the sculpted body."""
    tree = cKDTree(v)

    def at(p, columns):
        far, near = tree.query(p, k=3, workers=-1)
        share = 1 / (far + 1e-3)
        return (hints[near][..., columns] * (share / share.sum(1, keepdims=True))[..., None]).sum(1)

    def way(p):
        left = p * np.where(p[:, :1] < 0, [-1, 1, 1], 1)
        out = at(left, slice(1, 4)) * np.where(p[:, :1] < 0, [-1, 1, 1], 1)
        return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-6)

    scales = skin.Scales(dragon, v, f, size=lambda p: at(p, slice(0, 1))[:, 0], way=way)
    log(f"{len(scales.r)} scales")
    kind = np.select([hints[f][:, :, k].mean(1) > 0.5 for k in (HORN, CLAW, TOOTH)], (1, 2, 3), 0)
    spine = np.c_[np.zeros(len(v)), dragon.tangent[dragon.tree.query(v[:, 1:3])[1]]]
    nothing, all_of_it = np.zeros(len(v)), np.ones(len(v))
    fields = {"p": v, "n": n, "along": hints[:, ALONG], "ao": all_of_it, "head": nothing, "arm": hints[:, ARM], "scute": hints[:, SCUTE],
              "arc": dragon.arc_at(v), "arc_way": spine, "mouth": hints[:, MOUTH], "lip": hints[:, MOUTH]}
    covering, corner = skin.rasterise(uv, size)
    on = covering >= 0
    share = np.c_[1 - corner[on].sum(1), corner[on]]
    own, inner = np.zeros((2, size, size), np.float32)
    own[on] = (hints[:, OWN][f[covering[on]]] * share).sum(1)
    inner[on] = (np.maximum(hints[:, MOUTH], hints[:, TOOTH])[f[covering[on]]] * share).sum(1) > 0.5
    return *skin.SkinPainter(dragon, scales).paint({"uv": uv, "kind": kind, **{k: x[f] for k, x in fields.items()}}, size), *skin.fill_gaps([own, inner], on)


def paint(baked, uv, v, f, n, deep, slot, folder, coat=None, wing=None):
    """Save the baked maps the way the game's materials read them. wing: WingBones, where the fingers are to be made slender. Returns colour, normal and data map paths."""
    label = ("skin", "membrane")[slot]
    colour, rough, hollow = baked["DIFFUSE"], baked["ROUGHNESS"][..., 1], baked["AO"][..., 1]
    normal = baked["NORMAL"]
    if coat:  # new scales, with the light and dark of the sculpt's own
        fresh, relief, data, own, inner = coat
        grey = colour.mean(2)
        spread = ndimage.gaussian_filter(grey, len(grey) / 85)
        detail = np.where(inner > 0.5, 1, np.clip(grey / np.maximum(spread, 0.02), 0.6, 1.6) ** 0.7)
        colour = skin.mix(fresh * detail[..., None], colour, own)  # a head sculpted by itself brings good colours of its own
        colour = colour * (1.2 - 0.2 * inner)[..., None]  # plate 1: slate grey, not black, once the game's shade is on it
        hollow = np.where(inner > 0.5, 0.75, hollow)
        slope = sum(k[..., None] * (x[..., :2] - 0.5) / np.maximum(x[..., 2:] - 0.5, 0.12) for x, k in ((normal, 1 - inner), (relief, 0.9 - 0.55 * own)))
        normal = np.dstack([slope, np.ones_like(grey)])
        normal = normal / np.linalg.norm(normal, axis=2, keepdims=True) / 2 + 0.5
        rough, hollow = data[..., 1], hollow * data[..., 0]
    colour = colour * (0.65 + 0.35 * hollow)[..., None]
    third, first = np.zeros_like(rough), hollow
    if slot:
        covering, corner = skin.rasterise(uv, len(rough))
        on = covering >= 0
        share = np.c_[1 - corner[on].sum(1), corner[on]]
        third[on] = skin.smoothstep(*THIN, (deep[f[covering[on]]] * share).sum(1))
        third, = skin.fill_gaps([third], on)
        # The sculpt's speckles make way for veins that grow out of the struts
        rng, spot = np.random.default_rng(5), np.einsum("ij,ijk->ik", share, v[f[covering[on]]]).astype(np.float32)
        firm = deep > THIN[1]
        if wing:
            blend = lambda x: np.einsum("ij,ij->i", share, x[f[covering[on]]]).astype(np.float32)
            bony, horny, lift, groove = wing.paint(spot, blend(deep), skin.Noise(), None if wing.moved is None else np.einsum("ij,ijk->ik", share, wing.moved[f[covering[on]]]).astype(np.float32))
            third[on] = bony
            firm = wing.paint(v.astype(np.float32), deep, skin.Noise())[0] > 0.6
        soft, strut = v[~firm, :2], v[firm, :2]
        targets = soft[rng.choice(len(soft), 2600)] + rng.normal(size=(2600, 2)) * 0.05
        vein, fibre = skin.vein_tree(spot[:, :2], targets, strut[rng.choice(len(strut), 60)], strut[np.abs(strut[:, 0]).argmin()], skin.Noise(), rng)
        first = np.zeros_like(rough)
        first[on] = np.maximum(vein, 0.22 * fibre) * (1 - third[on])
        third[on] = np.maximum(third[on], 0.10 * fibre + 0.22 * vein)
        first, = skin.fill_gaps([first], on)
        smooth = np.dstack([ndimage.gaussian_filter(colour[..., k], 22) for k in range(3)])
        edge = strut
        if wing:  # from the finger as painted, not from its few vertices, which would show as lumps
            edge = spot[third[on] > 0.75][:, :2]
            edge = edge[rng.choice(len(edge), min(len(edge), 80000), replace=False)]
        shade = np.exp(-cKDTree(edge).query(spot[:, :2], workers=-1)[0] / (0.05 if wing else 0.10))[:, None] * (1 - third[on][:, None])
        under = skin.lin("#4a130c")
        colour[on] = skin.to_srgb(skin.mix(skin.mix(skin.to_lin(np.clip(0.75 * smooth + 0.25 * colour, 0, 1))[on], under, (0.62 * vein + 0.10 * fibre) * (1 - third[on])), under, (0.2 if wing else 0.4) * shade[:, 0]))
        grey = colour.mean(2)
        # Seen from above the wings are charcoal, and warm to rust towards the rear edge and the tips (plate 14). No patches: those look like holes against the sky
        blend = lambda x: np.einsum("ij,ijk->ik", share, x[f[covering[on]]]).astype(np.float32)
        above, noise = skin.smoothstep(-0.25, 0.35, blend(n)[:, 2]), skin.Noise()
        far = np.linalg.norm(spot[:, :2] - (wing.wrist[:2] if wing else strut[np.abs(strut[:, 0]).argmin()]), axis=1)
        rust = skin.smoothstep(0.3, 2.6, far + 1.1 * (noise(spot, 0.7, 2) - 0.5)) * (1 - 0.6 * np.exp(-cKDTree(strut).query(spot[:, :2], workers=-1)[0] / 0.16))
        top = skin.mix(skin.mix(skin.lin("#34343a"), skin.lin("#45454b"), noise(spot, 9, 3)), skin.lin("#6a4130"), 0.7 * rust * (1 - third[on]) ** 2)
        top = skin.to_srgb(skin.mix(top, skin.lin("#1d1d22"), 0.85 * third[on]))  # struts and the arm are nearly black
        rough = np.maximum(rough, 0.55 + 0.12 * third)
        detail = np.clip(grey / np.maximum(ndimage.gaussian_filter(grey, 25), 0.02), 0.6, 1.5)[on][:, None]
        colour[on] += above[:, None] * (np.minimum(top * detail, 1) - colour[on])
        if wing:  # skin over bone, pebbled on the arm, stretched along the fingers, and horn towards their tips
            patch = noise(spot, 3.1, 3)[:, None]
            hide = skin.mix(skin.lin("#4b515c"), skin.lin("#5c4a45"), np.clip(1.4 * patch - 0.2, 0, 1)[:, 0])
            finger = np.clip(skin.smoothstep(0.35, 1.1, np.linalg.norm(spot[:, :2] - wing.wrist[:2], axis=1)) * (spot[:, 0] > 1.5), 0, 1)
            hide = skin.mix(hide, skin.lin("#7b5343"), 0.75 * finger)
            hide = hide * (1.12 - 0.50 * groove[:, None])
            horn = skin.mix(skin.lin("#8d785d"), skin.lin("#4a3a2e"), noise(spot * np.float32([1, 1, 4]), 26, 2))
            bone = skin.to_srgb(np.clip(skin.mix(hide, horn, horny), 0, 1)) * (0.65 + 0.35 * hollow[on])[:, None]
            colour[on] += (bone - colour[on]) * bony[:, None]
            rough[on] += (0.78 - 0.30 * horny + 0.10 * groove - rough[on]) * bony
            surface = Canvas(len(rough), v, n, f, uv)
            height = np.zeros_like(rough)
            height[on] = lift
            height, = skin.fill_gaps([height], on)  # no cliffs at the edges of the islands
            bumps = surface.normal_map(surface.n - surface.slope(height[::-1][surface.mask]))[::-1]
            slope = sum((x[..., :2] - 0.5) / np.maximum(x[..., 2:] - 0.5, 0.12) for x in (normal, bumps))
            normal = np.dstack([slope, np.ones_like(rough)])
            normal = normal / np.linalg.norm(normal, axis=2, keepdims=True) / 2 + 0.5
            normal, rough = skin.fill_gaps([normal, rough], on)
        colour, = skin.fill_gaps([colour], on)
    save = lambda kind, x: build.save(folder, f"{label}_{kind}", np.clip(x, 0, 1))
    return save("colour", colour), save("normal", normal), save("orm", np.stack([first, rough, third], -1))


reweigh = None  # other importers can give the light half new weights: (vertices, normals, triangles, weights, bones, rig) -> weights


def split(v, f, wing):
    """Vertices, triangles and material slot, with the vertices along the border between two materials doubled."""
    parts, start = [], 0
    for slot, faces in enumerate((f[~wing], f[wing])):
        used, index = np.unique(faces, return_inverse=True)
        parts.append((used, index.reshape(-1, 3) + start, slot))
        start += len(used)
    return parts


def main(name, path):
    size = 4096 if "--4k" in sys.argv else 2048
    folder = common.ROOT / ".cache" / f"{name}_sculpt"
    folder.mkdir(parents=True, exist_ok=True)
    notes = path.with_suffix(".marks.json")  # joints placed by eye, in the sculpt file's own coordinates, z up
    common.fresh()
    dragon, _, half, *_, rig, data = build.model({"vael": VAEL}[name], textured=False)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    log("template ready")

    # Find the skeleton
    sculpt = load(path)
    drop_lining(sculpt)
    drop_crumbs(sculpt)
    v, f = build.arrays(sculpt)
    log(f"sculpt has {len(f)} triangles")
    middle, unit = (v.min(0) + v.max(0)) / 2, LENGTH_M * 1.5 / np.linalg.norm(np.ptp(v, axis=0))
    v = (v - middle) * unit
    marks = {b: (np.array(p) - middle) * unit for b, p in json.loads(notes.read_text()).items()} if notes.exists() else {}
    first, index = welded(v, f)
    wv, wf = v[first], index[f]
    fit, extra, hints = fitted(rig, data, wv, wf, marks, skin_hints(dragon, half))
    wn = build.vertex_normals(wv, wf)
    colours = vertex_colours(sculpt)[first]
    col = rig.column
    w = fit.carry(wv, wn, wf, fit.w)
    for lid in ("eyelid_L", "eyelid_R"):  # sculpted lids are part of the head
        w[:, col["head"]] += w[:, col[lid]]
        w[:, col[lid]] = 0
    w = rig.trimmed(w)
    growth = fit.carry(wv, wn, wf, extra, 20)
    hints = fit.carry(wv, wn, wf, hints, 8)
    fit.full_wings(log)
    fit.level(wv, wn, w, option("--side", "L"), log)
    rest, rn = fit.unfold(wv, wn, w)
    on_wing = w[:, [i for b, i in col.items() if b.startswith("wing_")]].sum(1) > 0.5
    rest = part_skins(rest, rn, wf, on_wing, 0.012 * np.ptp(rest[:, 1]) / LENGTH_M)
    joints, sizes = fit.joints()

    # Bring it to the same length as the template, with its feet on the ground, and its better side on the left
    scale = np.ptp(data["v"][:, 1]) / np.ptp(rest[:, 1])
    drop = np.array([0, 0, np.percentile(rest[:, 2], 0.05) * scale])
    rest, joints, sizes = rest * scale - drop, joints * scale - drop, sizes * scale
    flip = np.array([-1, 1, 1])
    if option("--side", "L") == "R":
        rest, rn, joints, wf, w = rest * flip, rn * flip, (joints * flip)[rig.mirror], wf[:, ::-1], w[:, rig.mirror]
        sizes = sizes[rig.mirror]
        growth = growth.copy()
        growth[:, :-1] = (growth[:, :-1].reshape(len(growth), -1, 3) * flip).reshape(len(growth), -1)
        hints[:, 1] *= -1
        sculpt.data.flip_normals()
    sculpt.data.vertices.foreach_set("co", rest[index].ravel())
    sculpt.data.update()
    log(f"in the rest pose it measures {np.ptp(rest, axis=0).round(2)} m")

    head = rig.column["head"]
    near = joints[head] + (dragon.eyeball[0] - rig.bones["head"][0]) * sizes[head]
    eye = find_eye(rest, rn, colours, near, dragon.eyeball[1] * sizes[head])

    head_file, extra_head = path.with_name(f"{name}_head_base.glb"), None
    if head_file.exists() and "--own-head" not in sys.argv:
        gone, head_obj, full, extra_head, eye = new_head(head_file, head_file.with_suffix(".marks.json"), sculpt, rig, joints, rest, wf, w, growth, hints)
        wf = wf[~gone[wf].any(1)]
        bpy.ops.object.select_all(action="DESELECT")
        head_obj.select_set(True)
        sculpt.select_set(True)
        bpy.context.view_layer.objects.active = sculpt
        bpy.ops.object.join()

    # One light side, with every property taken from the nearest point of the full sculpt
    half = one_side(rest, wf)
    hv, hf = reduced(half, TARGET - (len(extra_head.f) if extra_head else 0))
    bpy.data.objects.remove(half)
    pick = cKDTree(oriented(rest, rn)).query(oriented(hv, build.vertex_normals(hv, hf)))[1]
    hn, hw, hg, hh, winged = rn[pick].copy(), w[pick], growth[pick], hints[pick], on_wing[pick]
    hv = np.where(hv[:, :1] == 0, hv, part_skins(hv, hn, hf, winged, 0.012))
    if extra_head:
        hf = np.r_[hf, extra_head.f + len(hv)]
        hv, hn, hw, hg, hh = (np.r_[a, getattr(extra_head, k)] for k, a in (("v", hv), ("n", hn), ("w", hw), ("g", hg), ("h", hh)))
        left = ~gone
        wf = np.r_[(np.cumsum(left) - 1)[wf], full.f + left.sum()]
        rest, colours = np.r_[rest[left], full.v], np.r_[colours[left], full.colours]
    at_middle = hv[:, 0] == 0
    hn[at_middle, 0] = 0
    hn[~hn.any(1), 2] = 1  # faced exactly sideways
    hn /= np.linalg.norm(hn, axis=1, keepdims=True)
    hw[at_middle] = (hw[at_middle] + hw[at_middle][:, rig.mirror]) / 2
    hw = rig.trimmed(hw)
    deep = thickness(rest, wf, hv, hn)
    fingers = hw[:, [i for b, i in col.items() if b.startswith("wing_finger")]].sum(1)
    legs = hw[:, [i for b, i in col.items() if b.startswith("leg_")]].sum(1)  # the wing may rest against a thigh
    wing = tidy(((np.maximum(hg[:, -1], fingers) > 0.5) & (legs < 0.2))[hf].sum(1) >= 2, hf)
    log(f"one side has {len(hf)} triangles, {wing.sum()} of them wing")

    np.savez(folder / "half.npz", v=hv, f=hf, wing=wing)

    # The skeleton with the sculpt's own proportions, taken from the left and mirrored
    def proportioned():
        bones = {}
        for b, (a, tail, parent) in rig.bones.items():
            source = col[b[:-2] + "_L"] if b.endswith("_R") else col[b]
            side = flip if b.endswith("_R") else 1
            head = joints[source] * side
            bones[b] = (head, head + (np.array(tail, float) - a) * sizes[source], parent)
        bones["root"] = rig.bones["root"]
        return bones

    if reweigh:
        hw = rig.trimmed(reweigh(hv, hn, hf, hw, proportioned(), rig))

    # Paint
    maps, parts = [], split(hv, hf, wing)
    out = {k: [] for k in ("v", "f", "uv", "n", "w", "slot", "slot_v", *STAGES)}
    start = 0
    for used, faces, slot in parts:
        pv, pf = hv[used], faces - faces.min()
        uv = unwrap(pv, pf)
        low = build.new_object("low", pv, pf)
        low.data.uv_layers.new(name="UVMap").data.foreach_set("uv", uv.ravel())
        low.data.polygons.foreach_set("use_smooth", np.ones(len(pf), bool))
        low.data.normals_split_custom_set_from_vertices(hn[used].tolist())
        baked = patch(bake(sculpt, low, size if slot == 0 else 2048, folder, name), uv, pf, pv, rest, colours, eye)
        bpy.data.objects.remove(low)
        coat = None if slot else scaly(dragon, pv, pf, uv, hn[used], hh[used], size)
        fingers = WingBones(pv, pf, deep[used], proportioned()) if slot and WingBones else None
        if fingers:
            fingers.moved = np.where(pv[:, :1] == 0, pv, fingers.slender(pv, hv[np.intersect1d(used, parts[0][0])]))
        maps.append(paint(baked, uv, pv, pf, hn[used], deep[used], slot, folder, coat, fingers))
        if fingers:  # only now, because the sculpt that was baked still has the thick ones
            pv = fingers.moved
        mv, mf, mu, mn, mid = build.mirrored(pv, pf, uv, hn[used])
        for k, x in (("v", mv), ("f", mf + start), ("uv", mu), ("n", mn), ("w", np.r_[hw[used], hw[used][~mid][:, rig.mirror]]),
                     ("slot", np.full(len(mf), slot)), ("slot_v", np.full(len(mv), slot))):
            out[k].append(x)
        for i, stage in enumerate(STAGES):
            move = hg[used, 3 * i:3 * i + 3].copy()
            move[mid, 0] = 0
            out[stage].append(np.r_[move, move[~mid] * flip])
        start += len(mv)
    # Eyes and lids, which grow with the skin around them
    close = np.flatnonzero(np.linalg.norm(hv - eye[0], axis=1) < 3 * eye[2])
    grid = np.c_[hv[close] - eye[0], np.ones(len(close))]
    grow = np.linalg.lstsq(grid, hg[close, :3 * len(STAGES)], rcond=None)[0]
    above = parts[0][0][np.linalg.norm(hv[parts[0][0]] - eye[0] - [0, 0, 2.2 * eye[2]], axis=1).argmin()]
    skin_uv = out["uv"][0][(hv[parts[0][0]][parts[0][1]] == hv[above]).all(2).any(1).argmax()].mean(0)
    for part, pv, pf, pn, at in eye_parts(dragon, *eye):
        slot, bone = (2, "head") if part == "eye" else (0, "eyelid_L" if part == "lid_upper" else "head")
        uv = at if slot else skin_uv + at * LID_GRAIN
        mv, mf, mu, mn, mid = build.mirrored(pv, pf, uv[pf], pn)
        pw = rig.only(pv, bone)
        move = np.c_[pv - eye[0], np.ones(len(pv))] @ grow
        for k, x in (("v", mv), ("f", mf + start), ("uv", mu), ("n", mn), ("w", np.r_[pw, pw[~mid][:, rig.mirror]]), ("slot", np.full(len(mf), slot)), ("slot_v", np.full(len(mv), slot)),
                     *((s, np.r_[move[:, 3 * i:3 * i + 3], move[~mid, 3 * i:3 * i + 3] * flip]) for i, s in enumerate(STAGES))):
            out[k].append(x)
        start += len(mv)
        if part == "eye":
            joints[col["eyelid_L"]] = (pv.min(0) + pv.max(0)) / 2
    out = {k: np.concatenate(x) for k, x in out.items()}

    bones = proportioned()
    sockets = {s: (b, bones[b][0] + (np.array(at) - rig.bones[b][0]) * sizes[col[b]]) for s, (b, at) in rig.sockets().items()}
    skeleton = SimpleNamespace(bones=bones, names=rig.names, sockets=lambda: sockets)
    build.finish(name, skeleton, out, [build.material(f"{name}_skin", maps[0]), build.material(f"{name}_membrane", maps[1], True),
                                       build.material(f"{name}_eye", [build.save(folder, "eye", skin.paint_eye())])])


if __name__ == "__main__":
    main(sys.argv[1], common.ROOT / sys.argv[2])
