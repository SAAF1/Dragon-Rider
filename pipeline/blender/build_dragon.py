"""Builds a dragon: sculpt, UVs, painted maps, levels of detail, skeleton, growth stages and gear sockets.

    /opt/bvenv/bin/python pipeline/blender/build_dragon.py vael [--preview] [--render-only]
"""
import sys
import time
from pathlib import Path

import bpy
import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).parent))
import common
import dragon_skin as skin
from dragon_shape import Dragon
from dragon_traces import VAEL

SKIN, HORN, CLAW, TOOTH, FINGER, LID, BLADE = range(7)
KINDS = {"horn": HORN, "claw": CLAW, "tooth": TOOTH, "finger": FINGER, "lid_upper": LID, "lid_lower": LID, "blade": BLADE}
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
    V, F, N, K, A, Name = [v], [f], [normals], [np.zeros(len(f), int)], [np.zeros(len(v))], [np.full(len(v), "skin", object)]
    start = len(v)
    centre = [(a, b[(a[b][:, :, 0] >= -1e-6).all(1)], c) for a, b, c in dragon.back_spines()]
    for pv, pf, kind in centre + dragon.spikes() + dragon.teeth() + dragon.finger_tubes() + dragon.tail_ribs() + dragon.eyelids() + dragon.blades(scales):
        far = np.linalg.norm(pv - pv[:6].mean(0), axis=1)
        V.append(pv)
        F.append(pf + start)
        N.append(vertex_normals(pv, pf))
        K.append(np.full(len(pf), KINDS[kind]))
        A.append(far / far.max())
        Name.append(np.full(len(pv), kind, object))
        start += len(pv)
    v, f = np.concatenate(V), np.concatenate(F)
    used, index = np.unique(f, return_inverse=True)
    pick = lambda x: np.concatenate(x)[used]
    return {"v": v[used], "f": index.reshape(-1, 3), "n": pick(N), "kind": np.concatenate(K), "along": pick(A), "part": pick(Name)}


def unwrap(half):
    """UVs for each triangle corner."""
    obj = new_object("unwrap", half["v"], half["f"])
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=np.radians(62), island_margin=0.0015, area_weight=0.3)
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.empty(len(obj.data.loops) * 2)
    obj.data.uv_layers.active.data.foreach_get("uv", uv)
    corner = np.empty(len(obj.data.loops), int)
    obj.data.loops.foreach_get("vertex_index", corner)
    assert (corner.reshape(-1, 3) == half["f"]).all()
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
    slit = (np.abs(v[:, 2] - line) < 0.012) & (v[:, 1] < m[-1, 1]) & (np.abs(half["n"][:, 2]) > 0.7)
    bone = np.isin(half["part"], ["finger"]).astype(float)  # wing fingers get the same leathery skin as the arm
    return {
        "head": w["head"] + w["jaw"], "arm": np.maximum(w["arm"], bone), "arc": dragon.arc_at(v),
        "arc_way": np.c_[np.zeros(len(v)), dragon.tangent[i]],
        "scute": skin.smoothstep(-0.52, -0.70, up / h) * skin.smoothstep(0.45, 0.75, w["tube"] + 0.6 * w["jaw"]) * (1 - bone),
        "mouth": slit.astype(float), "ao": occlusion(dragon, v, half["n"]),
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
        sheets.append({"v": v, "f": f, "n": n, "across": across, "name": name, "a": a, "b": b, "rim": v[-len(np.unique(across)):]})
        if name != "sail":  # the sail's other side comes from mirroring
            sheets.append({**sheets[-1], "v": v - n * 0.004, "f": f[:, ::-1], "n": -n, "name": "wing_under" if name == "wing" else name})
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
        warm.inputs[7].default_value = (3.4, 1.9, 1.0, 1)
        tree.links.new(base.outputs[0], warm.inputs[6])
        tree.links.new(warm.outputs[2], glow.inputs[0])
        tree.links.new(split.outputs[2], thin.inputs[0])
        thin.inputs["To Min"].default_value, thin.inputs["To Max"].default_value = 0.75, 0.0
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


def assemble(name, dragon, half, uv, sheets, groups, mats):
    """One mesh with three materials: solid skin, thin skin, eyes."""
    eye_v, eye_f, way = dragon.shell(1.0, (-np.pi, np.pi), (0.02, np.pi - 0.02), 21, 13)
    _, corner, up = dragon.eye_axes()
    eye_uv = 0.5 + 0.5 * np.c_[way @ corner, way @ up]
    starts = np.cumsum([0] + [len(s["v"]) for s in sheets])
    sv, sn, suv = (np.concatenate([s[k] for s in sheets]) for k in ("v", "n", "uv"))
    sf = np.concatenate([s["f"] + o for s, o in zip(sheets, starts)])
    parts = [(half["v"], half["f"], uv, half["n"]), (sv, sf, suv[sf], sn), (eye_v, eye_f, eye_uv[eye_f], way)]
    V, F, UV, N, M, start = [], [], [], [], [], 0
    for slot, part in enumerate(parts):
        v, f, u, n, _ = mirrored(*part)
        V.append(v), F.append(f + start), UV.append(u), N.append(n), M.append(np.full(len(f), slot))
        start += len(v)
    obj = new_object(name, np.concatenate(V), np.concatenate(F))
    mesh = obj.data
    mesh.uv_layers.new(name="UVMap").data.foreach_set("uv", np.concatenate(UV).ravel())
    for m in mats:
        mesh.materials.append(m)
    mesh.polygons.foreach_set("material_index", np.concatenate(M))
    mesh.polygons.foreach_set("use_smooth", np.ones(len(mesh.polygons), bool))
    mesh.normals_split_custom_set_from_vertices(np.concatenate(N).tolist())
    return obj


def main():
    traces = {"vael": VAEL}[sys.argv[1]]
    preview = "--preview" in sys.argv
    folder = common.ROOT / ".cache" / traces["name"]
    folder.mkdir(parents=True, exist_ok=True)
    common.fresh()
    dragon = Dragon(traces)
    high = dragon.body(0.012)
    log("sculpted", len(high[1]), "triangles")
    scales = skin.Scales(dragon, *high)
    log(len(scales.r), "scales,", int((scales.raised > 0).sum()), "raised")
    half = solid_half(dragon, high, scales, 14000)
    uv = unwrap(half)
    log("unwrapped", len(half["f"]), "triangles for one side")
    sheets, groups = lay_out_sheets(dragon)
    size = 2048 if preview else 4096
    solid = paint_solid(dragon, scales, half, uv, size, folder)
    thin = paint_sheets(dragon, sheets, groups, 2048, folder)
    eye = save(folder, "eye", skin.paint_eye())
    mats = [material(f"{traces['name']}_skin", solid), material(f"{traces['name']}_membrane", thin, True), material(f"{traces['name']}_eye", [eye])]
    obj = assemble(f"{traces['name']}_LOD0", dragon, half, uv, sheets, groups, mats)
    log("LOD0 has", common.triangles(obj), "triangles")
    small = (960, 600)
    common.turntable([obj], traces["name"], {"front34": (35, 14), "back34": (150, 28)}, 20, small, target=(0, 0.6, 1.4), distance=23)
    common.turntable([obj], traces["name"], {"side": (90, 4)}, 20, small, target=(0, 0.6, 1.2), distance=17)
    common.turntable([obj], traces["name"], {"head": (50, 6)}, 28, small, target=(0, -1.95, 2.3), distance=4.4)
    log("rendered")


main()
