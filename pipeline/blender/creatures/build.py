"""Between numpy arrays and Blender: meshes, materials, LODs, armatures and clips."""
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

import common
from .paint import save

WORK = common.ROOT / ".cache" / "creatures"
# Texture widths in the game; anything not listed ships at 512. All wildlife in one view must fit in 40 MB.
SHIP = {"glimmer_ray": 1024, "crag_lynx": 1024, "crag_ram": 1024}


def make_mesh(name, verts, faces, uvs=None, normals=None, colours=None, material_ids=None, materials=()):
    """faces: triangles (n, 3). uvs: (n, 3, 2). normals and colours: per vertex or per corner (n, 3, k)."""
    verts, faces = np.asarray(verts, float), np.asarray(faces, int)
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts.tolist(), [], faces.tolist())
    if uvs is not None:
        me.uv_layers.new(name="UVMap").data.foreach_set("uv", np.asarray(uvs, np.float32).ravel())
    if colours is not None:
        c = np.asarray(colours, np.float32)
        c = c[faces] if c.ndim == 2 else c
        c = np.concatenate([c, np.ones((*c.shape[:2], 1), np.float32)], -1) if c.shape[-1] == 3 else c
        layer = me.color_attributes.new("Tint", "BYTE_COLOR", "CORNER")
        layer.data.foreach_set("color", c.ravel())
        me.color_attributes.active_color = layer
    for m in materials:
        me.materials.append(m)
    if material_ids is not None:
        me.polygons.foreach_set("material_index", np.asarray(material_ids, np.int32))
    me.polygons.foreach_set("use_smooth", np.ones(len(faces), bool))
    if normals is not None:
        n = np.asarray(normals, float)
        n = n[faces] if n.ndim == 2 else n
        me.normals_split_custom_set(n.reshape(-1, 3).tolist())
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def read_mesh(obj):
    """(verts, triangles, uvs per corner) of an object."""
    me = obj.data
    me.calc_loop_triangles()
    v = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", v)
    t = np.empty(len(me.loop_triangles) * 3, int)
    me.loop_triangles.foreach_get("vertices", t)
    loops = np.empty(len(me.loop_triangles) * 3, int)
    me.loop_triangles.foreach_get("loops", loops)
    uv = None
    if me.uv_layers:
        uv = np.empty(len(me.loops) * 2)
        me.uv_layers.active.data.foreach_get("uv", uv)
        uv = uv.reshape(-1, 2)[loops].reshape(-1, 3, 2)
    return v.reshape(-1, 3), t.reshape(-1, 3), uv


def only(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def reduce(obj, triangles, keep=None):
    """Collapse to a triangle count. keep: per-vertex 0..1, where 1 holds on to detail."""
    only(obj)
    if keep is not None:
        group = obj.vertex_groups.new(name="keep")
        for i, w in enumerate(np.clip(1 - keep, 0, 1)):
            group.add([i], float(w), "REPLACE")
    mod = obj.modifiers.new("reduce", "DECIMATE")
    mod.ratio = min(1, triangles / common.triangles(obj))
    if keep is not None:
        mod.vertex_group = "keep"
        mod.vertex_group_factor = 2.0
    bpy.ops.object.modifier_apply(modifier="reduce")
    if keep is not None:
        obj.vertex_groups.remove(obj.vertex_groups["keep"])
    return obj


def unwrap(obj, angle=66, margin=0.004, weight=None):
    """Automatic charts. weight(centres) scales the texture area each chart gets."""
    only(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=np.radians(angle), island_margin=margin, scale_to_bounds=False)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    if weight is not None:
        _scale_islands(obj, weight)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin=margin, margin_method="FRACTION", shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def _scale_islands(obj, weight):
    v, t, uv = read_mesh(obj)
    # Corners that share a vertex and a UV are the same chart point; union them into islands.
    keys = np.column_stack([t.ravel(), np.round(uv.reshape(-1, 2) * 1e5)]).astype(np.int64)
    _, point = np.unique(keys, axis=0, return_inverse=True)
    point = point.reshape(-1, 3)
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    a, b = np.r_[point[:, 0], point[:, 1]], np.r_[point[:, 1], point[:, 2]]
    _, label = connected_components(coo_matrix((np.ones(len(a)), (a, b)), shape=(point.max() + 1,) * 2))
    island = label[point[:, 0]]
    w = weight(v[t].mean(1))
    out = uv.copy()
    for i in range(island.max() + 1):
        pick = island == i
        c = uv[pick].reshape(-1, 2).mean(0)
        out[pick] = c + (uv[pick] - c) * w[pick].mean()
    obj.data.uv_layers.active.data.foreach_set("uv", out.astype(np.float32).ravel())


def material(name, maps, alpha=None, emission=0.0, normal=1.0, tinted=False, coat=0.0, double=False):
    """maps: file paths for colour, normal, orm and optionally glow. alpha: None, 'BLEND' or 'MASK'."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not double
    nodes, links = m.node_tree.nodes, m.node_tree.links
    bsdf = nodes["Principled BSDF"]

    def image(path, data):
        n = nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(str(path), check_existing=False)
        if data:
            n.image.colorspace_settings.name = "Non-Color"
        return n

    colour = image(maps["colour"], False)
    out = colour.outputs["Color"]
    if tinted:
        tint = nodes.new("ShaderNodeVertexColor")
        tint.layer_name = "Tint"
        mul = nodes.new("ShaderNodeMix")
        mul.data_type, mul.blend_type = "RGBA", "MULTIPLY"
        mul.inputs[0].default_value = 1
        links.new(out, mul.inputs[6])
        links.new(tint.outputs["Color"], mul.inputs[7])
        out = mul.outputs[2]
    links.new(out, bsdf.inputs["Base Color"])
    if alpha == "BLEND":
        links.new(colour.outputs["Alpha"], bsdf.inputs["Alpha"])
    elif alpha == "MASK":
        cut = nodes.new("ShaderNodeMath")
        cut.operation = "GREATER_THAN"
        cut.inputs[1].default_value = 0.4
        links.new(colour.outputs["Alpha"], cut.inputs[0])
        links.new(cut.outputs[0], bsdf.inputs["Alpha"])
    orm = image(maps["orm"], True)
    split = nodes.new("ShaderNodeSeparateColor")
    links.new(orm.outputs["Color"], split.inputs[0])
    links.new(split.outputs["Green"], bsdf.inputs["Roughness"])
    links.new(split.outputs["Blue"], bsdf.inputs["Metallic"])
    group = bpy.data.node_groups.get("glTF Material Output")
    if not group:
        group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        group.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    extra = nodes.new("ShaderNodeGroup")
    extra.node_tree = group
    links.new(split.outputs["Red"], extra.inputs["Occlusion"])
    bump = nodes.new("ShaderNodeNormalMap")
    bump.inputs["Strength"].default_value = normal
    links.new(image(maps["normal"], True).outputs["Color"], bump.inputs["Color"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    if "glow" in maps:
        links.new(image(maps["glow"], False).outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission
    if coat:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.05
    return m


def write_maps(name, colour, normal, orm, alpha=None, glow=None):
    """Save the texture set as PNG in the cache and return the paths for material(). Colour is linear."""
    from .paint import to_srgb
    size = SHIP.get(name, 512)
    maps = {
        "colour": save(WORK / f"{name}_colour.png", to_srgb(colour), alpha, limit=size),
        "normal": save(WORK / f"{name}_normal.png", normal, limit=size),
        "orm": save(WORK / f"{name}_orm.png", orm, limit=size),
    }
    if glow is not None:
        maps["glow"] = save(WORK / f"{name}_glow.png", to_srgb(glow), limit=512)
    return maps


# --- Rigging -----------------------------------------------------------------------------------------------------

def armature(name, bones):
    """bones: {name: (head, tail, parent or None)}. All rolls are set so that local X is the creature's side axis."""
    data = bpy.data.armatures.new(name)
    rig = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(rig)
    only(rig)
    bpy.ops.object.mode_set(mode="EDIT")
    for key, (head, tail, parent) in bones.items():
        b = data.edit_bones.new(key)
        b.head, b.tail = Vector(head), Vector(tail)
        side = Vector((1, 0, 0))
        y = (b.tail - b.head).normalized()
        b.align_roll(side.cross(y))
        if parent:
            b.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return rig


def bind(obj, rig, names, weights):
    """weights: (vertices, len(names)), rows already normalised."""
    groups = [obj.vertex_groups.new(name=n) for n in names]
    for j, g in enumerate(groups):
        for i in np.flatnonzero(weights[:, j] > 0.004):
            g.add([int(i)], float(weights[i, j]), "REPLACE")
    obj.parent = rig
    mod = obj.modifiers.new("rig", "ARMATURE")
    mod.object = rig


def bone_weights(p, bones, radius, sharp=4.0, limit=4):
    """Weights from the distance to each bone segment, in units of that bone's radius of influence.

    radius: {bone: metres}. Bones absent from radius get no weight. Sided bones (.L/.R) only affect their own side.
    """
    names = list(radius)
    w = np.zeros((len(p), len(names)))
    for j, name in enumerate(names):
        a, b = np.array(bones[name][0], float), np.array(bones[name][1], float)
        ab = b - a
        t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
        d = np.linalg.norm(p - a - t[:, None] * ab, axis=1) / radius[name]
        w[:, j] = 1 / (d ** 2 + 0.02) ** (sharp / 2)
        if name.endswith((".L", ".R")):
            x = p[:, 0] * (1 if name.endswith(".L") else -1)
            w[:, j] *= np.clip(x / 0.03 + 0.5, 0, 1)
    return names, trim(w, limit)


def trim(w, limit=4):
    cut = np.sort(w, axis=1)[:, -limit][:, None]
    w = np.where(w >= cut, w, 0)
    w = w / np.maximum(w.sum(1, keepdims=True), 1e-12)
    w[w < 0.02] = 0
    return w / np.maximum(w.sum(1, keepdims=True), 1e-12)


def relax(w, tris, rounds=6):
    """Average weights between neighbours, so joints bend smoothly."""
    from scipy.sparse import coo_matrix, diags
    n = len(w)
    a = np.r_[tris[:, 0], tris[:, 1], tris[:, 2], tris[:, 1], tris[:, 2], tris[:, 0]]
    b = np.r_[tris[:, 1], tris[:, 2], tris[:, 0], tris[:, 0], tris[:, 1], tris[:, 2]]
    m = (coo_matrix((np.ones(len(a)), (a, b)), shape=(n, n)).tocsr() > 0).astype(float)
    m = diags(1 / np.maximum(np.asarray(m.sum(1)).ravel(), 1)) @ m
    for _ in range(rounds):
        w = 0.5 * w + 0.5 * (m @ w)
    return trim(w)


def bake_clip(rig, name, frames, pose, fps=30):
    """Key a clip. pose(t in 0..1) returns ({bone: 3x3 rotation from rest, in model space}, root offset).

    Bones that are left out follow their parent.
    """
    bpy.context.scene.render.fps = fps
    rig.animation_data_create()
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    rig.animation_data.action = action
    rest = {b.name: np.array(b.matrix_local.to_3x3()) for b in rig.data.bones}
    last = {}
    for f in range(frames + 1):
        turns, offset = pose(f / frames)
        world = {}
        for b in rig.data.bones:  # parents come first
            up = world[b.parent.name] if b.parent else np.eye(3)
            world[b.name] = turns.get(b.name, up)
            local = rest[b.name].T @ up.T @ world[b.name] @ rest[b.name]
            q = Matrix(local.tolist()).to_quaternion()
            if b.name in last and last[b.name].dot(q) < 0:
                q = Quaternion((-q.w, -q.x, -q.y, -q.z))
            last[b.name] = q
            pb = rig.pose.bones[b.name]
            pb.rotation_quaternion = q
            pb.keyframe_insert("rotation_quaternion", frame=f)
            if not b.parent:
                pb.location = Vector((rest[b.name].T @ np.asarray(offset, float)).tolist())
                pb.keyframe_insert("location", frame=f)
    rest_pose(rig)
    return action


def rest_pose(rig):
    if rig.animation_data:
        rig.animation_data.action = None
    for pb in rig.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
