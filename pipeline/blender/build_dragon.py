"""Builds a dragon: sculpt, UVs, painted maps, levels of detail, skeleton, growth stages and gear sockets.

    /opt/bvenv/bin/python pipeline/blender/build_dragon.py vael [--4k] [--no-render] [--no-export] [--code-built]

When a finished sculpt is waiting in assets/raw, it is imported instead (see import_sculpt.py), unless --code-built is given.
"""
import json
import sys
import time
from pathlib import Path

import bpy
import bmesh  # only exists once bpy is loaded
import numpy as np
from mathutils import Matrix, Vector
from PIL import Image
from scipy.sparse import csr_matrix, diags
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).parent))
import common
import dragon_skin as skin
from dragon_rig import STAGES, Rig
from dragon_shape import Dragon
from dragon_traces import VAEL

SKIN, HORN, CLAW, TOOTH, FINGER, LID, BLADE = range(7)
KINDS = {"horn": HORN, "claw": CLAW, "tooth": TOOTH, "finger": FINGER, "lid_upper": LID, "lid_lower": LID, "blade": BLADE, "spine": BLADE, "rib": FINGER,
         **{f"finger{i}": FINGER for i in range(1, 6)}}
started = time.time()


def log(*words):
    print(f"[{time.time() - started:5.1f}s]", *words, flush=True)


def new_object(name, verts, faces):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(np.asarray(verts).tolist(), [], np.asarray(faces).tolist())
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def arrays(obj):
    """Vertices and triangles of a mesh object."""
    mesh = obj.data
    mesh.calc_loop_triangles()
    v = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", v)
    f = np.empty(len(mesh.loop_triangles) * 3, int)
    mesh.loop_triangles.foreach_get("vertices", f)
    return v.reshape(-1, 3), f.reshape(-1, 3)


def decimated_half(verts, faces, target):
    """The +x half of the body with about `target` triangles, its cut edge exactly on the middle plane."""
    keep = (verts[faces][:, :, 0] >= -1e-6).all(1)
    used, index = np.unique(faces[keep], return_inverse=True)
    obj = new_object("half", verts[used], index.reshape(-1, 3))
    mod = obj.modifiers.new("d", "DECIMATE")
    mod.ratio = target / keep.sum()
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier="d")
    v, f = arrays(obj)
    bpy.data.objects.remove(obj)
    edges = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1)
    pairs, count = np.unique(edges, axis=0, return_counts=True)
    v[np.unique(pairs[count == 1]), 0] = 0
    return v, f


def vertex_normals(v, f):
    n = np.zeros_like(v)
    face = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for i in range(3):
        np.add.at(n, f[:, i], face)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def solid_half(dragon, high, scales, target):
    """Everything opaque on the +x side, as one set of arrays."""
    verts, faces = high
    v, f = decimated_half(verts, faces, target)
    normals = vertex_normals(verts, faces)[cKDTree(verts).query(v)[1]]
    count = len(v)
    V, F, N, K, A, Name, Root = [v], [f], [normals], [np.zeros(len(f), int)], [np.zeros(count)], [np.full(count, "skin", object)], [np.full((count, 3), np.nan)]
    start = count
    centre = [(a, b[(a[b][:, :, 0] >= -1e-6).all(1)], c) for a, b, c in dragon.back_spines()]
    for pv, pf, part in centre + dragon.spikes() + dragon.teeth() + dragon.finger_tubes() + dragon.tail_ribs() + dragon.eyelids() + dragon.blades():
        root = pv[:5].mean(0)
        far = np.linalg.norm(pv - root, axis=1)
        V.append(pv)
        F.append(pf + start)
        N.append(vertex_normals(pv, pf))
        K.append(np.full(len(pf), KINDS[part]))
        A.append(far / far.max())
        Name.append(np.full(len(pv), part, object))
        Root.append(np.tile(root, (len(pv), 1)))
        start += len(pv)
    v, f = np.concatenate(V), np.concatenate(F)
    used, index = np.unique(f, return_inverse=True)
    pick = lambda x: np.concatenate(x)[used]
    half = {"v": v[used], "f": index.reshape(-1, 3), "n": pick(N), "kind": np.concatenate(K), "along": pick(A), "part": pick(Name), "root": pick(Root)}
    half["kind_v"] = np.array([KINDS.get(q, SKIN) for q in half["part"]])
    return half


def softened(rig, half, w, rounds=40):
    """Spread weights along the skin, so it stretches over a wide area where the legs and wings leave the body."""
    skin_v = half["part"] == "skin"
    f = half["f"][skin_v[half["f"]].all(1)]
    a, b = np.concatenate([f, f[:, ::-1]])[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2).T
    near = csr_matrix((np.ones(len(a)), (a, b)), shape=(len(w), len(w)))
    near.data[:] = 1
    mean = diags(1 / np.maximum(near.sum(1).A1, 1)) @ near
    crisp = [i for n, i in rig.column.items() if n.startswith(("head", "jaw", "talon")) or n.endswith(("foot_L", "foot_R"))]
    loose = (skin_v * (1 - w[:, crisp].sum(1)))[:, None]  # lips and toes keep their clean borders
    out = w.copy()
    for _ in range(rounds):
        out += 0.5 * loose * (mean @ out - out)
    middle = half["v"][:, 0] < 1e-6
    out[middle] = (out[middle] + out[middle][:, rig.mirror]) / 2
    return out


def half_weights(rig, half):
    """Skin bends smoothly. Horns, teeth, claws and raised scales move stiffly with the skin at their root."""
    at = np.where(np.isfinite(half["root"]), half["root"], half["v"])
    at[:, 0] = np.maximum(at[:, 0], 0)
    w = softened(rig, half, rig.body(at))
    bare = np.flatnonzero(half["part"] == "skin")
    rooted = np.flatnonzero(half["part"] != "skin")
    w[rooted] = w[bare[cKDTree(half["v"][bare]).query(at[rooted])[1]]]
    for part in np.unique(half["part"].astype(str)):
        mine = half["part"] == part
        if part.startswith("finger"):
            w[mine] = rig.only(at[mine], f"wing_finger_{part[-1]}_L")
        elif part == "rib":
            w[mine] = rig.tube(at[mine])
        elif part in ("lid_upper", "lid_lower"):
            w[mine] = rig.only(at[mine], "eyelid_L" if part == "lid_upper" else "head")
    return rig.trimmed(w)


def unwrap(half):
    """UVs for each triangle corner."""
    obj = new_object("unwrap", half["v"], half["f"])
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=np.radians(62), island_margin=0.0015, area_weight=0.3)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=0.0012, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.empty(len(obj.data.loops) * 2)
    obj.data.uv_layers.active.data.foreach_get("uv", uv)
    corner = np.empty(len(obj.data.loops), int)
    obj.data.loops.foreach_get("vertex_index", corner)
    assert (corner.reshape(-1, 3) == half["f"]).all()
    a, b, c = uv.reshape(-1, 3, 2).transpose(1, 0, 2)
    (ux, uy), (vx, vy) = (b - a).T, (c - a).T
    log(f"unwrapped, using {np.abs(ux * vy - uy * vx).sum() / 2:.0%} of the texture")
    bpy.data.objects.remove(obj)
    return uv.reshape(-1, 3, 2)


def occlusion(dragon, v, n):
    """How open each point is to the sky around it, from the body's distance field."""
    rng = np.random.default_rng(1)
    ways = rng.normal(size=(20, 3))
    ways /= np.linalg.norm(ways, axis=1, keepdims=True)
    blocked = np.zeros(len(v))
    for w in ways:
        way = n + 0.95 * w
        way /= np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-6)
        hit = np.zeros(len(v))
        for reach in (0.035, 0.10, 0.28):
            q = v + n * 0.008 + way * reach
            q[:, 0] = np.abs(q[:, 0])
            hit = np.maximum(hit, np.clip(-dragon.distance(q) / 0.012, 0, 1))
        blocked += hit / len(ways)
    return 1 - 0.85 * blocked


def surface_fields(dragon, half):
    """Values the painter needs at each vertex."""
    v = half["v"]
    w, _ = skin.Scales.weights(dragon, v)
    _, up, h, _ = dragon.body_frame(v)
    _, i = dragon.tree.query(v[:, 1:3])
    m = dragon.mouth
    line = np.interp(v[:, 1], m[:, 1], m[:, 2])
    shoulder, elbow, _ = dragon.wing_joints()
    leathery = skin.smoothstep(shoulder[0] + 0.15, elbow[0], v[:, 0])  # body scales run on over the upper arm
    bone = np.array([str(q).startswith(("finger", "rib")) for q in half["part"]], float)  # wing fingers get the same leathery skin as the arm
    return {
        "head": w["head"] + w["jaw"], "arm": np.maximum(w["arm"] * leathery, bone), "arc": dragon.arc_at(v),
        "arc_way": np.c_[np.zeros(len(v)), dragon.tangent[i]],
        "scute": skin.smoothstep(-0.52, -0.70, up / h) * skin.smoothstep(0.45, 0.75, w["tube"] + 0.6 * w["jaw"]) * (1 - bone),
        "mouth": skin.smoothstep(-0.008, -0.022, dragon.blended(v)) * (half["kind_v"] == SKIN) * (v[:, 1] < m[-1, 1] + 0.02) * skin.smoothstep(0.075, 0.045, np.abs(v[:, 2] - line)),
        "lip": np.exp(-(((np.abs(v[:, 2] - line) - 0.012) / 0.016) ** 2)) * skin.smoothstep(m[-1, 1] + 0.04, m[-1, 1] - 0.02, v[:, 1]) * (w["head"] + w["jaw"]),
        "ao": occlusion(dragon, v, half["n"]),
    }


def save(folder, name, pixels):
    """Rows run bottom to top, as UVs do."""
    path = folder / f"{name}.png"
    Image.fromarray((np.clip(pixels[::-1], 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, compress_level=1)
    return path


def paint_solid(dragon, scales, half, uv, size, folder):
    fields = surface_fields(dragon, half)
    f = half["f"]
    corners = {"uv": uv, "p": half["v"][f], "n": half["n"][f], "kind": half["kind"], "along": half["along"][f], **{k: x[f] for k, x in fields.items()}}
    colour, normal, orm = skin.SkinPainter(dragon, scales).paint(corners, size)
    log("painted skin at", size)
    return [save(folder, f"skin_{n}", x) for n, x in (("colour", colour), ("normal", normal), ("orm", orm))]


def lay_out_sheets(dragon):
    """Thin skin parts, each doubled into two single-sided layers, with UVs.

    Every group is a flat map: wings from above, tail fin from above, frill and neck sail from the side.
    """
    sheets = []
    for v, f, across, name, a, b in dragon.membranes():
        n = vertex_normals(v, f)
        facing = n[:, 2].mean() if name in ("wing", "fin") else n[:, 0].mean()
        if facing < 0:
            f, n = f[:, ::-1], -n
        sheets.append({"v": v, "f": f, "n": n, "across": across, "name": name, "a": a, "b": b, "root": np.tile(v[:len(np.unique(across))], (len(v) // len(np.unique(across)), 1)), "rim": v[-len(np.unique(across)):]})
        if name != "sail":  # the sail's other side comes from mirroring
            # Bound to the skeleton exactly like the top layer, or the two would cross when the wing bends
            sheets.append({**sheets[-1], "bind": v, "v": v - n * 0.006, "f": f[:, ::-1], "n": -n, "name": "wing_under" if name == "wing" else name})
    # Axes that become u and v, lower-left corner on the map, and width on the map
    spots = {"wing": (0, 1, 0.0, 0.0, 0.90), "wing_under": (0, 1, 0.0, 0.5, 0.90), "fin": (0, 1, 0.905, 0.0, 0.093), "frill": (1, 2, 0.905, 0.42, 0.093), "sail": (1, 2, 0.905, 0.62, 0.093)}
    groups = {}
    for name, (a, b, u0, v0, width) in spots.items():
        flat = np.concatenate([s["v"] for s in sheets if s["name"] == name])[:, [a, b]]
        lo, hi = flat.min(0) - 0.02, flat.max(0) + 0.02
        k = min(width / (hi - lo)[0], 0.495 / (hi - lo)[1])
        groups[name] = {"axes": [a, b], "lo": lo, "hi": hi, "k": k, "at": np.array([u0, v0])}
    for s in sheets:
        g = groups[s["name"]]
        s["uv"] = (s["v"][:, g["axes"]] - g["lo"]) * g["k"] + g["at"]
    return sheets, groups


def paint_sheets(dragon, sheets, groups, size, folder):
    shoulder, elbow, wrist = dragon.wing_joints()
    colour = np.full((size, size, 3), 0.3, np.float32)
    normal = np.tile(np.array([0.5, 0.5, 1], np.float32), (size, size, 1))
    orm = np.tile(np.array([1, 0.6, 0.5], np.float32), (size, size, 1))
    noise = skin.Noise(11)

    def dense(path, n=24):
        return np.concatenate([np.linspace(a, b, n) for a, b in zip(path, path[1:])])

    wing = np.concatenate([dense(f) for f in dragon.fingers()] + [dense(np.array([wrist, elbow, shoulder]))])
    bones = {
        "wing": wing, "wing_under": wing,
        "fin": np.concatenate([dense(np.array([dragon.tail_top(*a), dragon.tail_top(*b)])) for a, b in dragon.t["tail_ribs"]] + [dense(np.array([dragon.tail_top(652, 795), dragon.tail_top(652, 905)]))]),
        "frill": np.concatenate([dense(line, 60) for line in dragon.webbed()]),
        "sail": np.concatenate([dense(line, 40) for line in dragon.spine_lines[: dragon.t["webbed_spines"]]]),
    }
    for name, g in groups.items():
        first = np.round(g["at"] * size).astype(int)
        count = np.minimum(np.ceil((g["hi"] - g["lo"]) * g["k"] * size).astype(int), size - first)
        x = g["lo"][0] + (np.arange(count[0]) + 0.5) / size / g["k"]
        y = g["lo"][1] + (np.arange(count[1]) + 0.5) / size / g["k"]
        a = g["axes"]
        mine = [s for s in sheets if s["name"] == name]
        rim = np.concatenate([dense(s["rim"][:, a], 12) for s in mine if s["a"] != "lead"])
        flat = np.concatenate([s["v"] for s in mine])[:, a]
        c, n, o = skin.paint_membrane(np.stack(np.meshgrid(x, y), -1), flat, bones[name][:, a], rim, wrist[a], size, noise, name == "wing")
        if name not in ("wing", "wing_under"):
            o[..., 2] = np.maximum(o[..., 2], 0.5)
        window = np.s_[first[1]:first[1] + count[1], first[0]:first[0] + count[0]]
        colour[window], normal[window], orm[window] = c, n, o
    log("painted membranes at", size)
    return [save(folder, f"membrane_{n}", x) for n, x in (("colour", colour), ("normal", normal), ("orm", orm))]


def material(name, maps, translucent=False):
    mat = bpy.data.materials.new(name)
    mat.use_backface_culling = True
    tree = mat.node_tree
    shader = tree.nodes["Principled BSDF"]
    colour, normal, orm = (*maps, None, None)[:3]

    def image(path, data):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(str(path), check_existing=True)
        node.image.colorspace_settings.name = "Non-Color" if data else "sRGB"
        return node

    base = image(colour, False)
    tree.links.new(base.outputs[0], shader.inputs["Base Color"])
    if normal:
        node = tree.nodes.new("ShaderNodeNormalMap")
        tree.links.new(image(normal, True).outputs[0], node.inputs["Color"])
        tree.links.new(node.outputs[0], shader.inputs["Normal"])
        split = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(image(orm, True).outputs[0], split.inputs[0])
        tree.links.new(split.outputs[1], shader.inputs["Roughness"])
    else:
        shader.inputs["Roughness"].default_value = 0.08
    if translucent:
        # Review renders only: light passes through where the thickness channel is low.
        glow, blend, thin = (tree.nodes.new(f"ShaderNode{k}") for k in ("BsdfTranslucent", "MixShader", "MapRange"))
        warm = tree.nodes.new("ShaderNodeMix")
        warm.data_type, warm.blend_type = "RGBA", "MULTIPLY"
        warm.inputs["Factor"].default_value = 1
        warm.inputs[7].default_value = (2.1, 1.5, 1.05, 1)
        tree.links.new(base.outputs[0], warm.inputs[6])
        tree.links.new(warm.outputs[2], glow.inputs[0])
        tree.links.new(split.outputs[2], thin.inputs[0])
        thin.inputs["To Min"].default_value, thin.inputs["To Max"].default_value = 0.55, 0.0
        tree.links.new(thin.outputs[0], blend.inputs[0])
        tree.links.new(shader.outputs[0], blend.inputs[1])
        tree.links.new(glow.outputs[0], blend.inputs[2])
        tree.links.new(blend.outputs[0], tree.nodes["Material Output"].inputs[0])
    return mat


def mirrored(v, f, uv, n):
    """Both halves. Points on the middle plane are shared, so the join is smooth."""
    middle = np.abs(v[:, 0]) < 1e-6
    other = np.where(middle, np.arange(len(v)), 0)
    other[~middle] = len(v) + np.arange((~middle).sum())
    n = n.copy()
    n[middle, 0] = 0
    return (np.r_[v, v[~middle] * [-1, 1, 1]], np.r_[f, other[f][:, ::-1]], np.r_[uv, uv[:, ::-1]], np.r_[n, n[~middle] * [-1, 1, 1]], middle)


def assemble(dragon, rig, half, uv, sheets):
    """All vertex data for both sides: solid skin, thin skin and eyes, each with its own material slot."""
    eye_v, eye_f, way = dragon.shell(1.0, (-np.pi, np.pi), (0.02, np.pi - 0.02), 21, 13)
    _, corner, up = dragon.eye_axes()
    eye_uv = 0.5 + 0.5 * np.c_[way @ corner, way @ up]
    starts = np.cumsum([0] + [len(s["v"]) for s in sheets])
    sv, sn, suv, sroot = (np.concatenate([s[k] for s in sheets]) for k in ("v", "n", "uv", "root"))
    sf = np.concatenate([s["f"] + o for s, o in zip(sheets, starts)])
    label = {"sail": "spine", "frill": "horn", "fin": "fin"}
    spart = np.concatenate([np.full(len(s["v"]), label.get(s["name"], "wing"), object) for s in sheets])
    sroot[np.isin(spart, ["wing", "fin"])] = np.nan
    parts = [
        (half["v"], half["f"], uv, half["n"], half_weights(rig, half), half["root"], half["part"]),
        (sv, sf, suv[sf], sn, rig.trimmed(np.concatenate([rig.sheet(s) for s in sheets])), sroot, spart),
        (eye_v, eye_f, eye_uv[eye_f], way, rig.only(eye_v, "head"), np.full_like(eye_v, np.nan), np.full(len(eye_v), "eye", object)),
    ]
    out = {k: [] for k in ("v", "f", "uv", "n", "w", "slot", "slot_v", *STAGES)}
    start = 0
    for slot, (pv, pf, puv, pn, pw, root, part) in enumerate(parts):
        v, f, u, n, middle = mirrored(pv, pf, puv, pn)
        for k, x in (("v", v), ("f", f + start), ("uv", u), ("n", n), ("w", np.r_[pw, pw[~middle][:, rig.mirror]]), ("slot", np.full(len(f), slot)), ("slot_v", np.full(len(v), slot))):
            out[k].append(x)
        for stage in STAGES:
            moved = pv if stage == "tier_1_scout" else rig.growth(stage, pv, root, part, pw)
            moved = moved.copy()
            moved[middle, 0] = 0
            out[stage].append(np.r_[moved, moved[~middle] * [-1, 1, 1]] - v)
        start += len(v)
    return {k: np.concatenate(x) for k, x in out.items()}


def mesh_object(name, data, mats):
    obj = new_object(name, data["v"], data["f"])
    mesh = obj.data
    mesh.uv_layers.new(name="UVMap").data.foreach_set("uv", data["uv"].ravel())
    for m in mats:
        mesh.materials.append(m)
    mesh.polygons.foreach_set("material_index", data["slot"])
    mesh.polygons.foreach_set("use_smooth", np.ones(len(mesh.polygons), bool))
    mesh.validate()
    return obj


def lower_detail(obj, data, name, ratio):
    """A decimated copy. Weights, growth and normals come from the nearest points of the full model that face the same way:
    on a thin wing the nearest point of all is as often on the other side, and its normal would light the skin from behind."""
    # Each material by itself: a wing as thin as paper gives way last, and the body would pay for it. As meshes of their own, not by weights:
    # those spoil Blender's judgement of which points matter, and the result pokes through the skin whose shadow it casts
    limit, pieces = ratio * len(obj.data.polygons), []
    for part in sorted(np.unique(data["slot_v"]), reverse=True):  # the body last: it gets what the others leave
        piece = obj.copy()
        piece.data = obj.data.copy()
        bpy.context.collection.objects.link(piece)
        work = bmesh.new()
        work.from_mesh(piece.data)
        bmesh.ops.delete(work, geom=[x for x in work.faces if x.material_index != part], context="FACES")
        # Where more than two triangles share an edge nothing gives way, and the rest of the part would be simplified out of existence
        bmesh.ops.split_edges(work, edges=[e for e in work.edges if len(e.link_faces) > 2])
        bmesh.ops.dissolve_degenerate(work, edges=work.edges, dist=1e-4)
        work.to_mesh(piece.data)
        work.free()
        mine, area = len(piece.data.polygons), sum(x.area for x in piece.data.polygons)
        goal = ratio * mine if part else np.clip(limit - sum(len(x.data.polygons) for x in pieces), 0.6 * ratio * mine, ratio * mine)
        piece.modifiers.new("lod", "DECIMATE").ratio = goal / mine
        bpy.context.view_layer.objects.active = piece
        bpy.ops.object.modifier_apply(modifier="lod")
        left = sum(x.area for x in piece.data.polygons) / area
        if left < 0.85:
            raise SystemExit(f"{name}: only {left:.0%} of the {obj.data.materials[part].name} is left, something has gone missing")
        pieces.append(piece)
    bpy.ops.object.select_all(action="DESELECT")
    for piece in pieces:
        piece.select_set(True)
    small = pieces[-1]
    bpy.context.view_layer.objects.active = small
    bpy.ops.object.join()
    small.name = name
    v, f = arrays(small)
    log(name, "triangles by material", np.bincount([poly.material_index for poly in small.data.polygons]))
    slot = np.empty(len(small.data.polygons), int)
    small.data.polygons.foreach_get("material_index", slot)
    slot_v = np.zeros(len(v), int)
    slot_v[f.ravel()] = np.repeat(slot, 3)
    pick = np.zeros(len(v), int)
    flat = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    facing = np.stack([np.bincount(f.ravel(), np.repeat(flat[:, k], 3), len(v)) for k in range(3)], 1)
    facing /= np.maximum(np.linalg.norm(facing, axis=1, keepdims=True), 1e-12)
    turn = 0.02 * np.ptp(data["v"], axis=0).max()  # facing the other way counts for as much as twice this distance
    whole = np.c_[data["v"], data["n"] * turn]
    for s in range(3):
        rows, mine = np.flatnonzero(data["slot_v"] == s), slot_v == s
        if not mine.any():
            continue
        pick[mine] = rows[cKDTree(whole[rows]).query(np.c_[v, facing * turn][mine])[1]]
    return small, {k: data[k][pick] for k in ("n", "w", *STAGES)} | {"v": v}


def armature(rig, name):
    arm = bpy.data.objects.new(f"{name}_rig", bpy.data.armatures.new(f"{name}_rig"))
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for bone, (a, b, parent) in rig.bones.items():
        e = arm.data.edit_bones.new(bone)
        e.head, e.tail = Vector(a), Vector(b)
        if parent:
            e.parent = arm.data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    arm["stages"] = json.dumps(STAGES)
    return arm


def corner_normals(v, f, n):
    """One normal for each corner of each triangle: that of its point, but where two skins meet in an edge as thin as a wing's rim, each side gets its own.
    A shared one would face away from one of them, and light that side from behind."""
    flat = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    size = np.maximum(np.linalg.norm(flat, axis=1, keepdims=True), 1e-12)
    out, face = n[f].copy(), flat / size
    wrong = np.einsum("ijk,ik->ij", out, face) < 0.1
    around = {}
    for t, k in np.argwhere(np.isin(f, f[wrong])):
        around.setdefault(f[t, k], []).append(t)
    for t, k in np.argwhere(wrong):
        near = np.array(around[f[t, k]])
        same = near[face[near] @ face[t] > 0.3]  # always holds the triangle itself, unless it has no area
        out[t, k] = flat[same].sum(0) / max(np.linalg.norm(flat[same].sum(0)), 1e-12) if len(same) else n[f[t, k]]
    return out.reshape(-1, 3)


def attach(obj, data, rig, arm, growth=True):
    """Bind to the skeleton, add the growth shape keys, then restore the sculpt's smooth normals."""
    for i, bone in enumerate(rig.names):
        group = obj.vertex_groups.new(name=bone)
        rows = np.flatnonzero(data["w"][:, i])
        for value in np.unique(weights := np.round(data["w"][rows, i], 2)):
            if value:
                group.add(rows[weights == value].tolist(), float(value), "REPLACE")
    obj.data.normals_split_custom_set(corner_normals(*arrays(obj), data["n"]).tolist())
    obj.parent = arm
    obj.modifiers.new("rig", "ARMATURE").object = arm
    if growth:
        obj.shape_key_add(name="Basis")
        for stage in STAGES:
            key = obj.shape_key_add(name=stage, from_mix=False)
            key.data.foreach_set("co", (data["v"] + data[stage]).ravel())


def add_sockets(rig, arm):
    out = []
    for name, (bone, at) in rig.sockets().items():
        empty = bpy.data.objects.new(name, None)
        bpy.context.collection.objects.link(empty)
        empty.empty_display_size = 0.1
        empty.parent, empty.parent_type, empty.parent_bone = arm, "BONE", bone
        bpy.context.view_layer.update()
        empty.matrix_world = Matrix.Translation(Vector(at))
        out.append(empty)
    return out


def pose(arm, turns, scales=None):
    """Turn bones about world axes from the rest pose. turns: {bone: (axis, degrees)}, applied from the root outwards."""
    for b in arm.pose.bones:
        b.matrix_basis = Matrix()
    bpy.context.view_layer.update()
    for bone in arm.data.bones:
        b = arm.pose.bones[bone.name]
        for axis, degrees in turns.get(bone.name, []):
            pivot = Matrix.Translation(b.matrix.to_translation())
            b.matrix = pivot @ Matrix.Rotation(np.radians(degrees), 4, Vector(axis)) @ pivot.inverted() @ b.matrix
            bpy.context.view_layer.update()
        if scales and bone.name in scales:
            b.scale = (scales[bone.name],) * 3
            bpy.context.view_layer.update()


def both(name, axis, degrees):
    """The same turn on the left and right."""
    x, y, z = axis
    return {f"{name}_L": [(axis, degrees)], f"{name}_R": [((x, -y, -z), degrees)]}


# Wings raised in a V and mouth shut, like the three-quarter plate
STANDING = {**both("wing_shoulder", (0, 1, 0), -34), **both("wing_elbow", (0, 1, 0), 6), "jaw": [((1, 0, 0), -3.5)]}
ROAR = {**both("wing_shoulder", (0, 1, 0), 26), **both("wing_elbow", (0, 1, 0), 12), "jaw": [((1, 0, 0), 24)], "neck_03": [((1, 0, 0), 14)], "head": [((1, 0, 0), 6)],
        "tail_02": [((0, 0, 1), 12)], "tail_04": [((0, 0, 1), 16)], **both("leg_front", (1, 0, 0), 18)}


def model(traces, textured=True):
    """The dragon's shape, skeleton and skin weights, not yet painted."""
    dragon = Dragon(traces)
    high = dragon.body()
    log("sculpted", len(high[1]), "triangles")
    scales = skin.Scales(dragon, *high)
    log(len(scales.r), "scales")
    half = solid_half(dragon, high, scales, 12200)
    uv = unwrap(half) if textured else np.zeros((len(half["f"]), 3, 2))
    log("unwrapped", len(half["f"]), "triangles for one side")
    sheets, groups = lay_out_sheets(dragon)
    rig = Rig(dragon)
    return dragon, scales, half, uv, sheets, groups, rig, assemble(dragon, rig, half, uv, sheets)


def main():
    sculpt = common.ROOT / "assets/raw" / {"vael": "dragon_base.glb"}[sys.argv[1]]
    if sculpt.exists() and "--code-built" not in sys.argv:
        import import_sculpt
        return import_sculpt.main(sys.argv[1], sculpt)
    traces = {"vael": VAEL}[sys.argv[1]]
    name = traces["name"]
    size = 4096 if "--4k" in sys.argv else 2048
    folder = common.ROOT / ".cache" / name
    folder.mkdir(parents=True, exist_ok=True)
    common.fresh()
    dragon, scales, half, uv, sheets, groups, rig, data = model(traces)
    solid = paint_solid(dragon, scales, half, uv, size, folder)
    thin = paint_sheets(dragon, sheets, groups, 2048, folder)
    eye = save(folder, "eye", skin.paint_eye())
    finish(name, rig, data, [material(f"{name}_skin", solid), material(f"{name}_membrane", thin, True), material(f"{name}_eye", [eye])])


def as_one(data, reach=0.075):
    """Let the two skins of a wing move as one: points that lie close together, on whichever side, share their weights. Otherwise the skins
    pass through each other where the wing folds tightly. Where the wing meets the body everything stays as it is, or a gap would open there."""
    wing = np.flatnonzero(data["slot_v"] == 1)
    if not len(wing):
        return data
    v = data["v"][wing]
    far, near = cKDTree(v).query(v, k=40, distance_upper_bound=reach, workers=-1)
    share = np.where(np.isfinite(far), np.exp(-(np.minimum(far, reach) / (0.5 * reach)) ** 2), 0)
    old = data["w"][wing]
    new = np.einsum("ij,ijk->ik", share, np.r_[old, np.zeros((1, old.shape[1]))][near]) / share.sum(1, keepdims=True)
    cut = np.sort(new, axis=1)[:, -4][:, None]
    new = np.where(new >= cut, new, 0)
    new /= new.sum(1, keepdims=True)
    away = cKDTree(data["v"][data["slot_v"] == 0]).query(v, workers=-1)[0][:, None]
    keep = np.clip(1 - away / (2 * reach), 0, 1)
    out = data["w"].copy()
    out[wing] = old * keep + new * (1 - keep)
    log("the skins of the wings share their weights, which moved by", (np.abs(out[wing] - old).sum(1) / 2).mean().round(3))
    return data | {"w": out}


def finish(name, rig, data, mats):
    """Levels of detail, skeleton, sockets, review pictures and the exported file."""
    data = as_one(data)
    lods = [(mesh_object(f"{name}_LOD0", data, mats), data)]
    lods += [lower_detail(lods[0][0], data, f"{name}_LOD{i}", ratio) for i, ratio in ((1, 0.35), (2, 0.09))]
    arm = armature(rig, name)
    for i, (obj, d) in enumerate(lods):
        attach(obj, d, rig, arm, growth=i < 2)
        log(obj.name, "has", common.triangles(obj), "triangles")
    sockets = add_sockets(rig, arm)

    if "--no-render" not in sys.argv:
        hero = lods[0][0]
        small = (960, 600)
        pose(arm, STANDING)
        common.turntable([hero], name, {"front34": (35, 14), "back34": (150, 28)}, 20, small, target=(0, 0.6, 1.9), distance=22)
        common.turntable([hero], name, {"side": (90, 4)}, 20, small, target=(0, 0.6, 1.5), distance=17)
        common.turntable([hero], name, {"head": (50, 6)}, 28, small, target=(0, -1.95, 2.3), distance=4.4)
        pose(arm, ROAR)
        common.turntable([hero], f"{name}_poses", {"roar": (55, 12)}, 16, small, target=(0, 0.2, 1.6), distance=18)
        for stage in ("stage_0_hatchling", "tier_3_storm_apex"):
            hero.data.shape_keys.key_blocks[stage].value = 1
            pose(arm, STANDING, STAGES[stage]["bones"])
            common.turntable([hero], f"{name}_poses", {stage: (40, 12)}, 16, small, target=(0, 0.2, 1.7), distance=22 if stage[0] == "t" else 14)
            hero.data.shape_keys.key_blocks[stage].value = 0
        log("rendered")
    pose(arm, {})
    for mat in mats:  # the export only understands the plain shader
        nodes = mat.node_tree.nodes
        mat.node_tree.links.new(nodes["Principled BSDF"].outputs[0], nodes["Material Output"].inputs[0])
        split = nodes.get("Separate Color")
        if split:  # with both linked the data map goes out as it is. Otherwise the exporter fills red and blue with 1, and every scale shines like a worn crown
            mat.node_tree.links.new(split.outputs[2], nodes["Principled BSDF"].inputs["Metallic"])
    if "--no-export" not in sys.argv:
        common.export([*(o for o, _ in lods), arm, *sockets], name)
        log("exported")


if __name__ == "__main__":
    main()
