"""A small mesh builder. Assets are written as functions of the level of detail, so every LOD is built on purpose
instead of being decimated: fewer planks, no bevels, then flat panels with the same trim sheet.

Vertex colour carries four masks that the game's material and the review material both read:
R ambient occlusion (baked), G where moss may grow, B tint of this piece (0.5 is neutral, chamfers are brighter: worn).
"""
import hashlib
import math
import os

import bpy
import numpy as np
from mathutils import Matrix, Vector

import common
from . import sheets

UP = Vector((0, 0, 1))


class Kit:
    def __init__(self, sheet, lod=0, seed=1):
        self.sheet, self.lod, self.seed = sheet, lod, seed
        self.paths, self.bands, self.metres = sheets.load(sheet)
        self.verts, self.faces, self.uvs, self.smooth, self.masks = [], [], [], [], []
        self.stack = [Matrix.Identity(4)]

    # --- placing -------------------------------------------------------------------------------------------------
    def at(self, location=(0, 0, 0), turn=0.0, scale=1.0, tilt=(0.0, 0.0)):
        """with kit.at((x, y, z), turn): builds everything inside in that frame. Angles in radians."""
        m = Matrix.Translation(location) @ Matrix.Rotation(turn, 4, "Z") @ Matrix.Rotation(tilt[0], 4, "X") @ Matrix.Rotation(tilt[1], 4, "Y")
        if scale != 1.0:
            m = m @ (Matrix.Diagonal((*scale, 1)) if isinstance(scale, tuple) else Matrix.Scale(scale, 4))
        return _Frame(self, m)

    def random(self, name):
        """A generator that depends on the part, not on how much was built before it, so LODs match."""
        return np.random.default_rng([self.seed, *name.encode()])

    # --- raw faces -----------------------------------------------------------------------------------------------
    def add(self, verts, faces, uvs, smooth=False, moss=0.0, tint=0.5):
        """uvs holds one (u, v) per corner per face. moss and tint may be per face."""
        base = len(self.verts)
        m = self.stack[-1]
        flip = m.determinant() < 0
        self.verts.extend(tuple(m @ Vector(v)) for v in verts)
        for i, (f, uv) in enumerate(zip(faces, uvs)):
            f = [base + k for k in f]
            self.faces.append(f[::-1] if flip else f)
            self.uvs.extend(uv[::-1] if flip else uv)
            self.smooth.append(smooth)
            g = moss[i] if hasattr(moss, "__len__") else moss
            b = tint[i] if hasattr(tint, "__len__") else tint
            self.masks.extend([(g, b)] * len(f))

    def lane(self, strip, r=None, lanes=4, inset=0.05):
        """The (v0, v1) of one plank in a strip, or of the whole strip."""
        v0, v1 = self.bands[strip]
        if r is None:
            return v0, v1
        k = int(r.integers(lanes))
        h = (v1 - v0) / lanes
        return v0 + h * (k + inset), v0 + h * (k + 1 - inset)

    # --- shapes --------------------------------------------------------------------------------------------------
    def beam(self, a, b, width, height, r, up=UP, strip="wood", bevel=0.12, taper=1.0, tint=None, moss=0.0, ends=True,
             bow=0.0, lanes=4, sides=(1, 1, 1, 1), band=None, uv_scale=1.0):
        """A squared timber or stone bar from a to b. height is measured along up. sides: +up, right, -up, left."""
        a, b = Vector(a), Vector(b)
        along = b - a
        length = along.length
        if length < 1e-4:
            return
        along /= length
        right = along.cross(Vector(up))
        if right.length < 1e-3:
            right = along.cross(Vector((0, 1, 0)))
        right.normalize()
        top = right.cross(along)
        tint = 0.5 + r.uniform(-0.17, 0.17) if tint is None else tint
        band = band or self.lane(strip, r if strip in ("wood", "deck") else None, lanes)
        u0, s = r.uniform(0, 1), 1 / (self.metres * uv_scale)
        w, h = width / 2, height / 2
        c = min(w, h) * bevel * 2 if self.lod == 0 else 0
        # The cross-section goes round clockwise seen from b, starting on top. Each entry: x, z, is it a chamfer after it.
        if c:
            ring = [(-w + c, h), (w - c, h), (w, h - c), (w, -h + c), (w - c, -h), (-w + c, -h), (-w, -h + c), (-w, h - c)]
            keep = [sides[0], 1, sides[1], 1, sides[2], 1, sides[3], 1]
        else:
            ring = [(-w, h), (w, h), (w, -h), (-w, -h)]
            keep = list(sides)
        cuts = [0, 1] if not (bow and self.lod == 0) else [0, 0.33, 0.67, 1]
        verts, faces, uvs, tints = [], [], [], []
        for t in cuts:
            k = 1 + (taper - 1) * t
            off = (right * r.normal() + top * r.normal()) * bow if 0 < t < 1 else Vector()
            verts += [a + along * (length * t) + off + right * (x * k) + top * (z * k) for x, z in ring]
        n = len(ring)
        v0, v1 = band
        for j in range(len(cuts) - 1):
            ua, ub = u0 + cuts[j] * length * s, u0 + cuts[j + 1] * length * s
            for i in range(n):
                if not keep[i]:
                    continue
                k = (i + 1) % n
                faces.append((j * n + i, (j + 1) * n + i, (j + 1) * n + k, j * n + k))
                chamfer = c and i % 2
                va, vb = (v1, v1 - (v1 - v0) * 0.1) if chamfer else (v1, v0) if i in (0, 2 if c else 1) else (v0, v1)
                uvs.append([(ua, va), (ub, va), (ub, vb), (ua, vb)])
                tints.append(min(1, tint + 0.2) if chamfer else tint)
        if ends and self.lod < 2:
            e0, e1 = self.bands["end"] if "end" in self.bands else band
            for base, order in ((0, range(n)), ((len(cuts) - 1) * n, range(n - 1, -1, -1))):
                order = list(order)
                faces.append([base + i for i in order])
                q = (e1 - e0) if "end" in self.bands else s * width
                uvs.append([((ring[i][0] / width + 0.5) * q, e0 + (ring[i][1] / height + 0.5) * (e1 - e0)) for i in order])
                tints.append(tint)
        self.add(verts, [f[::-1] for f in faces], [q[::-1] for q in uvs], False, moss, tints)

    def post(self, x, y, z0, z1, size, r, **more):
        self.beam((x, y, z0), (x, y, z1), size, size, r, up=(0, 1, 0), **more)

    def tube(self, points, radii, strip="wood", sides=8, r=None, tint=0.5, moss=0.0, caps=True, squash=1.0, up=UP, around=1.0, band=None, uv_scale=1.0):
        """A smooth tube through points. Used for ropes, logs, carved necks and round columns."""
        points = [Vector(p) for p in points]
        radii = np.broadcast_to(radii, len(points))
        verts, faces, uvs = [], [], []
        v0, v1 = band or self.lane(strip, r if strip in ("wood", "deck") else None)
        u, us = (r.uniform(0, 1) if r is not None else 0), []
        for i, p in enumerate(points):
            d = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
            x = d.cross(Vector(up))
            if x.length < 1e-3:
                x = d.cross(Vector((0, 1, 0)))
            x.normalize()
            y = x.cross(d)
            if i:
                u += (p - points[i - 1]).length / (self.metres * uv_scale)
            us.append(u)
            for k in range(sides):
                t = 2 * math.pi * k / sides
                verts.append(p + x * math.sin(t) * radii[i] * squash + y * math.cos(t) * radii[i])
        # Up one side of the band and down the other, so there is no jump at the join.
        level = lambda k: v0 + (v1 - v0) * (1 - abs(2 * ((k * around / sides) % 1) - 1))
        for i in range(len(points) - 1):
            for k in range(sides):
                q = (k + 1) % sides
                faces.append((i * sides + k, (i + 1) * sides + k, (i + 1) * sides + q, i * sides + q))
                uvs.append([(us[i], level(k)), (us[i + 1], level(k)), (us[i + 1], level(k + 1)), (us[i], level(k + 1))])
        self.add(verts, [f[::-1] for f in faces], [q[::-1] for q in uvs], True, moss, tint)
        if caps:
            e0, e1 = self.bands.get("end", (v0, v1))
            for i, order in ((0, list(range(sides))), (len(points) - 1, list(range(sides - 1, -1, -1)))):
                uv = [(0.5 * (e1 - e0) * (1 + math.sin(2 * math.pi * k / sides)), (e0 + e1) / 2 + (e1 - e0) / 2 * math.cos(2 * math.pi * k / sides)) for k in order]
                self.add(verts[i * sides:(i + 1) * sides], [order[::-1]], [uv[::-1]], False, moss, tint)

    def sheet_grid(self, points, strip, u, v, moss=0.0, tint=0.5, smooth=True, flip=False):
        """A grid of points[row][column] with u per column (metres) and v per row (0 to 1 inside the strip)."""
        rows, cols = len(points), len(points[0])
        v0, v1 = self.bands[strip] if isinstance(strip, str) else strip
        verts = [p for row in points for p in row]
        faces, uvs, tints = [], [], []
        per = hasattr(tint, "__len__")
        for i in range(rows - 1):
            for j in range(cols - 1):
                f = [i * cols + j, i * cols + j + 1, (i + 1) * cols + j + 1, (i + 1) * cols + j]
                uv = [(u[j] / self.metres, v0 + (v1 - v0) * v[i]), (u[j + 1] / self.metres, v0 + (v1 - v0) * v[i]),
                      (u[j + 1] / self.metres, v0 + (v1 - v0) * v[i + 1]), (u[j] / self.metres, v0 + (v1 - v0) * v[i + 1])]
                faces.append(f[::-1] if flip else f)
                uvs.append(uv[::-1] if flip else uv)
                tints.append(tint[i][j] if per else tint)
        self.add(verts, faces, uvs, smooth, moss, tints)

    def quad(self, corners, strip, r, tint=0.5, moss=0.0, turn=False, uv_scale=1.0):
        """A flat panel. U runs along the first edge, or along the second when turn is set."""
        a, b, c, d = (Vector(p) for p in corners)
        v0, v1 = self.bands[strip]
        across, up = (b - a).length / self.metres / uv_scale, (d - a).length / self.metres / uv_scale
        u = r.uniform(0, 1)
        # Strips repeat only along U, so V always fills the strip once.
        uv = [(u, v0), (u + across, v0), (u + across, v1), (u, v1)] if not turn else [(u, v0), (u, v1), (u + up, v1), (u + up, v0)]
        self.add((a, b, c, d), [(0, 1, 2, 3)], [uv], False, moss, tint)

    def rock(self, centre, size, r, strip="fieldstone", tint=None, moss=0.4, turn=None):
        """A rough boulder or squared stone: a cube with every corner cut and jittered."""
        verts, faces = _chipped_cube()
        s = np.array(size) / 2
        a = r.uniform(0, math.pi) if turn is None else turn
        c, sn = math.cos(a), math.sin(a)
        jitter = 1 + r.uniform(-0.16, 0.1, verts.shape)
        p = verts * s * jitter
        p = np.stack([p[:, 0] * c - p[:, 1] * sn, p[:, 0] * sn + p[:, 1] * c, p[:, 2]], 1) + centre
        v0, v1 = self.bands[strip]
        mid, half, u0 = (v0 + v1) / 2, (v1 - v0) / 2 * 0.95, r.uniform(0, 1)
        lo = r.uniform(-0.6, 0.6)
        uvs = []
        for f in faces:
            q = p[list(f)]
            n = np.abs(np.cross(q[1] - q[0], q[2] - q[0]))
            axis = int(np.argmax(n))
            x, y = [(1, 2), (0, 2), (0, 1)][axis]
            if self.sheet == "house":  # seen from close by: the picture keeps its proportions, and each face lies whole within the strip
                mx, my = q[:, x].mean(), q[:, y].mean()
                fit = min(1.0, (v1 - v0) * 0.96 / max(np.ptp(q[:, y]) / self.metres, 1e-6))
                at = np.clip(mid + lo * half, v0 + np.ptp(q[:, y]) / self.metres * fit * 0.55, v1 - np.ptp(q[:, y]) / self.metres * fit * 0.55)
                uvs.append([(u0 + (w[x] - mx) / self.metres * fit, float(np.clip(at + (w[y] - my) / self.metres * fit, v0, v1))) for w in q])
                continue
            uvs.append([(u0 + (w[x] - centre[x]) / self.metres, float(np.clip(mid + half * (lo + (w[y] - centre[y]) / max(size) * 0.8), v0, v1))) for w in q])
        self.add([tuple(v) for v in p], faces, uvs, False, moss, 0.5 + r.uniform(-0.2, 0.2) if tint is None else tint)

    # --- finishing -----------------------------------------------------------------------------------------------
    def occlusion(self, o, *settings):
        """Baked once per shape: the result is kept in .cache until the geometry or the settings change."""
        shape = hashlib.sha256(np.array(self.verts, np.float32).tobytes())
        shape.update(repr((settings, self.faces)).encode())
        store = common.CACHE.parent / "ao" / f"{shape.hexdigest()[:24]}.npy"
        if store.exists():
            return np.load(store)
        shade = bake_ao(o, *settings)
        store.parent.mkdir(parents=True, exist_ok=True)
        part = store.with_suffix(f".{os.getpid()}.npy")
        np.save(part, shade)
        part.replace(store)
        return shade

    def build(self, name, ao=4.0, samples=32, ground=None):
        """Turn what was added into a Blender object with baked vertex ambient occlusion."""
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.verts, [], self.faces)
        me.polygons.foreach_set("use_smooth", self.smooth)
        me.uv_layers.new(name="UVMap").data.foreach_set("uv", np.array(self.uvs, np.float32).ravel())
        me.set_sharp_from_angle(angle=math.radians(42))
        colour = me.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
        o = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        me.materials.append(export_material(self.sheet, self.paths))
        shade = self.occlusion(o, ao, samples, ground) if ao else np.ones(len(me.loops))
        masks = np.array(self.masks, np.float32)
        colour.data.foreach_set("color", np.stack([shade, masks[:, 0], np.clip(masks[:, 1], 0, 1), np.ones(len(shade))], 1).astype(np.float32).ravel())
        me.color_attributes.active_color = colour
        return o


class _Frame:
    def __init__(self, kit, matrix):
        self.kit, self.matrix = kit, matrix

    def __enter__(self):
        self.kit.stack.append(self.kit.stack[-1] @ self.matrix)

    def __exit__(self, *_):
        self.kit.stack.pop()


_cube = None


def _chipped_cube():
    global _cube
    if _cube is None:
        import bmesh
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=2)
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.28, segments=1, affect="EDGES")
        bm.verts.ensure_lookup_table()
        _cube = np.array([v.co for v in bm.verts]), [[v.index for v in f.verts] for f in bm.faces]
        bm.free()
    return _cube


def bake_ao(o, distance, samples, ground):
    """Cycles ambient occlusion per face corner.

    It is measured on a copy whose corners are pulled in towards the middle of each face: a corner buried inside a
    neighbouring beam would read as black and stain the whole face.
    """
    scene = bpy.context.scene
    hidden = [x for x in scene.objects if x is not o and not x.hide_render]
    for x in hidden:
        x.hide_render = True
    floor = None
    if ground is not None:
        size = max(o.dimensions) * 2
        me = bpy.data.meshes.new("ground")
        me.from_pydata([(-size, -size, ground), (size, -size, ground), (size, size, ground), (-size, size, ground)], [], [(0, 1, 2, 3)])
        floor = bpy.data.objects.new("ground", me)
        scene.collection.objects.link(floor)
    scene.world = scene.world or bpy.data.worlds.new("w")
    scene.world.light_settings.distance = distance
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    me = o.data
    n = len(me.loops)
    co, normal = np.empty(n * 3, np.float32), np.empty(len(me.polygons) * 3, np.float32)
    centre, total, index = np.empty_like(normal), np.empty(len(me.polygons), int), np.empty(n, int)
    points = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", points)
    me.loops.foreach_get("vertex_index", index)
    me.polygons.foreach_get("normal", normal)
    me.polygons.foreach_get("center", centre)
    me.polygons.foreach_get("loop_total", total)
    owner = np.repeat(np.arange(len(total)), total)
    at, mid = points.reshape(-1, 3)[index], centre.reshape(-1, 3)[owner]
    pulled = at + (mid - at) * 0.3 + normal.reshape(-1, 3)[owner] * 0.004 * distance
    ends = np.cumsum(total)
    probe = bpy.data.meshes.new("probe")
    probe.from_pydata(pulled, [], [range(e - t, e) for e, t in zip(ends, total)])
    probe.materials.append(me.materials[0])
    o = bpy.data.objects.new("probe", probe)
    scene.collection.objects.link(o)
    # The bake writes to the active colour attribute.
    target = o.data.color_attributes.new("ao", "FLOAT_COLOR", "CORNER")
    o.data.color_attributes.active_color = target
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
    out = np.empty(len(o.data.loops) * 4, np.float32)
    o.data.color_attributes["ao"].data.foreach_get("color", out)
    bpy.data.objects.remove(o)
    if floor:
        bpy.data.objects.remove(floor)
    for x in hidden:
        x.hide_render = False
    ao = np.clip(out.reshape(-1, 4)[:, 0], 0, 1)
    return 0.22 + 0.78 * ao ** 0.8


def _image(path, colour):
    image = bpy.data.images.load(path, check_existing=True)
    image.colorspace_settings.name = "sRGB" if colour else "Non-Color"
    return image


def export_material(sheet, paths):
    """A plain material that the glTF exporter understands. The game adds the masks in src/world/architecture.ts."""
    name = f"arch_{sheet}"
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes["Principled BSDF"]
    texture = {}
    for kind in ("colour", "normal", "orm"):
        texture[kind] = nodes.new("ShaderNodeTexImage")
        texture[kind].image = _image(paths[kind], kind == "colour")
    links.new(texture["colour"].outputs[0], bsdf.inputs["Base Color"])
    bump = nodes.new("ShaderNodeNormalMap")
    links.new(texture["normal"].outputs[0], bump.inputs["Color"])
    links.new(bump.outputs[0], bsdf.inputs["Normal"])
    split = nodes.new("ShaderNodeSeparateColor")
    links.new(texture["orm"].outputs[0], split.inputs[0])
    links.new(split.outputs[1], bsdf.inputs["Roughness"])
    links.new(split.outputs[2], bsdf.inputs["Metallic"])
    return mat


def review_material(sheet, paths, bands, moss_colour="#5d6130"):
    """The game's shading (masks, moss, glow) rebuilt in Blender nodes, so that review renders show what the player sees."""
    mat = export_material(sheet, paths).copy()
    mat.name = f"review_{sheet}"
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes["Principled BSDF"]
    base = next(l.from_node for l in links if l.to_socket == bsdf.inputs["Base Color"])
    orm = next(n for n in nodes if n.type == "TEX_IMAGE" and "orm" in n.image.name)

    def math_node(op, a, b=0.0, c=None):
        n = nodes.new("ShaderNodeMath")
        n.operation = op
        for i, x in enumerate((a, b, c)):
            if x is None:
                continue
            if hasattr(x, "links"):
                links.new(x, n.inputs[i])
            else:
                n.inputs[i].default_value = x
        return n.outputs[0]

    masks = nodes.new("ShaderNodeSeparateColor")
    attribute = nodes.new("ShaderNodeVertexColor")
    attribute.layer_name = "Color"
    links.new(attribute.outputs[0], masks.inputs[0])
    baked = nodes.new("ShaderNodeSeparateColor")
    links.new(orm.outputs[0], baked.inputs[0])
    geometry = nodes.new("ShaderNodeNewGeometry")
    normal = nodes.new("ShaderNodeSeparateXYZ")
    links.new(geometry.outputs["Normal"], normal.inputs[0])
    patch = nodes.new("ShaderNodeTexNoise")
    patch.inputs["Scale"].default_value = 0.45 if sheet == "timber" else 0.12
    patch.inputs["Detail"].default_value = 5
    links.new(geometry.outputs["Position"], patch.inputs["Vector"])

    gain = math_node("MULTIPLY", math_node("ADD", 0.25, math_node("MULTIPLY", masks.outputs[2], 1.9)),
                     math_node("MULTIPLY", masks.outputs[0], baked.outputs[0]))
    gain = math_node("MULTIPLY", gain, math_node("ADD", 0.6, math_node("MULTIPLY", patch.outputs[0], 0.8)))
    # Every stone and board has its own tint value; a second use of that number gives it its own hue as well.
    swing = math_node("SINE", math_node("MULTIPLY", masks.outputs[2], 61.0))
    hue = nodes.new("ShaderNodeCombineXYZ")
    amount_ = 0.075 if sheet == "stone" else 0.06
    for i, sign in enumerate((1, 0.1, -1.3)):
        links.new(math_node("MULTIPLY_ADD", swing, amount_ * sign, 1.0), hue.inputs[i])
    varied = nodes.new("ShaderNodeVectorMath")
    varied.operation = "MULTIPLY"
    links.new(base.outputs[0], varied.inputs[0])
    links.new(hue.outputs[0], varied.inputs[1])
    # Rain streaks: noise that is stretched downwards.
    squash = nodes.new("ShaderNodeVectorMath")
    squash.operation = "MULTIPLY"
    thin = 1.3 if sheet == "timber" else 0.35
    squash.inputs[1].default_value = (thin, thin, thin * 0.07)
    links.new(geometry.outputs["Position"], squash.inputs[0])
    rain = nodes.new("ShaderNodeTexNoise")
    rain.inputs["Scale"].default_value = 1.0
    rain.inputs["Detail"].default_value = 3
    links.new(squash.outputs[0], rain.inputs["Vector"])
    gain = math_node("MULTIPLY", gain, math_node("ADD", 0.68, math_node("MULTIPLY", rain.outputs[0], 0.64)))
    shaded = nodes.new("ShaderNodeVectorMath")
    shaded.operation = "SCALE"
    # Sun and salt bleach exposed timber to silver, in the same downward streaks. AO keeps it out of the corners.
    silver = nodes.new("ShaderNodeMix")
    silver.data_type = "RGBA"
    dull = nodes.new("ShaderNodeRGBToBW")
    links.new(varied.outputs[0], dull.inputs[0])
    pale = nodes.new("ShaderNodeCombineXYZ")
    for i, k in enumerate((1.36, 1.3, 1.18)):
        links.new(math_node("MULTIPLY", dull.outputs[0], k), pale.inputs[i])
    worn_by = math_node("MULTIPLY", math_node("MULTIPLY_ADD", rain.outputs[0], 3.2, -1.15), math_node("MULTIPLY", masks.outputs[0], 0.7 if sheet == "timber" else 0.35))
    clamp = nodes.new("ShaderNodeClamp")
    links.new(worn_by, clamp.inputs[0])
    links.new(clamp.outputs[0], silver.inputs[0])
    links.new(varied.outputs[0], silver.inputs[6])
    links.new(pale.outputs[0], silver.inputs[7])
    links.new(silver.outputs[2], shaded.inputs[0])
    links.new(gain, shaded.inputs["Scale"])
    facing = math_node("MULTIPLY_ADD", normal.outputs[2], 0.45, 0.55)
    grow = math_node("ADD", math_node("MULTIPLY", masks.outputs[1], facing), math_node("MULTIPLY_ADD", patch.outputs[0], 1.6, -0.8))
    amount = nodes.new("ShaderNodeMapRange")
    amount.interpolation_type = "SMOOTHSTEP"
    amount.inputs["From Min"].default_value, amount.inputs["From Max"].default_value = 0.38, 0.72
    links.new(grow, amount.inputs["Value"])
    green = nodes.new("ShaderNodeVectorMath")
    green.operation = "SCALE"
    green.inputs[0].default_value = common.srgb(moss_colour)[:3]
    grey = nodes.new("ShaderNodeRGBToBW")
    links.new(base.outputs[0], grey.inputs[0])
    links.new(math_node("MULTIPLY", math_node("MULTIPLY_ADD", grey.outputs[0], 4.0, 0.35), masks.outputs[0]), green.inputs["Scale"])
    mix = nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    has_moss = math_node("GREATER_THAN", masks.outputs[1], 0.02)
    links.new(math_node("MULTIPLY", math_node("MULTIPLY", amount.outputs[0], has_moss), 0.85), mix.inputs[0])
    links.new(shaded.outputs[0], mix.inputs[6])
    links.new(green.outputs[0], mix.inputs[7])
    links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    uv = nodes.new("ShaderNodeUVMap")
    v = nodes.new("ShaderNodeSeparateXYZ")
    links.new(uv.outputs[0], v.inputs[0])
    lit = math_node("LESS_THAN", v.outputs[1], bands["glow"][1] + 0.002)
    links.new(base.outputs[0], bsdf.inputs["Emission Color"])
    links.new(math_node("MULTIPLY", lit, 4.0), bsdf.inputs["Emission Strength"])
    return mat
