"""Field to mesh to LODs, and the normal and occlusion bake."""
import hashlib
import sys
import time
from pathlib import Path

import bpy
import numpy as np
from fast_simplification import simplify
from numba import njit, prange
from scipy import ndimage
from skimage.measure import marching_cubes

from . import rock
from .shapes import SHAPES


def log(*args):
    print(f"[{time.strftime('%X')}]", *args, file=sys.stderr, flush=True)


class Sculpt:
    """A finished formation: its field, a dense mesh and blurred solidity for occlusion."""

    def __init__(self, name, mesh=True):
        rng = np.random.default_rng(sum(map(ord, name)))
        self.name = name
        self.shape = shape = SHAPES[name](rng)
        self.rows, self.seed = shape.masses, shape.seed
        low, high = self._bounds()
        if shape.floor is not None:
            low[2] = shape.floor - 6 * shape.step
        self.beds = rock.bedding(rng, low[2], high[2], shape.columnar, slabs=shape.slabs,
                                 turf_from=-1e9 if shape.floor is None else 26.0)
        if not mesh:
            return  # Only the field is wanted, to place plants and water.
        size = np.ceil((high - low) / shape.step).astype(int)
        grid = self._field(low, size)
        if shape.floor is not None:
            z = low[2] + np.arange(size[2]) * shape.step
            np.maximum(grid, (shape.floor - z).astype(np.float32), out=grid)
        # Rock cannot stand as a sheet two metres thin: take off every tab and spike narrower than this.
        width = max(3, int(round(4.6 / shape.step)) | 1)
        np.maximum(grid, ndimage.minimum_filter(ndimage.maximum_filter(grid, width), width), out=grid)
        # Half a voxel of blur: hard steps in the field would otherwise mesh as staircases.
        grid = ndimage.gaussian_filter(grid, 0.6)
        grid[[0, -1]] = grid[:, [0, -1]] = grid[:, :, [0, -1]] = 5
        # Fracture can cut chips loose. Drop everything not joined to the main body.
        labels, count = ndimage.label(grid < 0)
        if count > 1:
            sizes = np.bincount(labels.ravel())
            sizes[0] = 0
            grid[(labels > 0) & (labels != sizes.argmax())] = 1
        verts, faces, _, _ = marching_cubes(grid, 0, step_size=1, allow_degenerate=False)
        self.verts, self.faces = (verts * shape.step + low).astype(np.float32), faces.astype(np.int32)
        self._occlusion_volumes(grid, low)
        log(f"{name}: grid {tuple(size)}, {len(faces)} triangles sculpted")

    def _field(self, low, size):
        """The sampled field. Kept in .cache until the masses, the beds or rock.py change."""
        code = (Path(__file__).with_name("rock.py")).read_bytes()
        key = hashlib.sha1(code + self.rows.tobytes() + self.beds.tobytes() + low.tobytes() + size.tobytes()).hexdigest()[:16]
        path = Path(__file__).resolve().parents[3] / ".cache" / "fields" / f"{self.name}.npz"
        if path.exists():
            with np.load(path) as kept:
                if str(kept["key"]) == key:
                    return kept["grid"].astype(np.float32)
        grid = rock.fill(low, self.shape.step, tuple(map(int, size)), self.rows, self.beds, self.seed)
        path.parent.mkdir(parents=True, exist_ok=True)
        np.savez(path, key=key, grid=np.clip(grid, -60, 60).astype(np.float16))
        return grid

    def _bounds(self):
        m = self.rows
        low, high = np.full(3, 1e9), np.full(3, -1e9)
        for r in m:
            if r[0] == rock.PRISM:
                reach = r[-1] * 1.12
                a = (r[1] - reach + min(r[7], 0), r[2] - reach + min(r[8], 0), r[3])
                b = (r[1] + reach + max(r[7], 0), r[2] + reach + max(r[8], 0), r[4] + reach * (abs(r[5]) + abs(r[6])))
            elif r[0] == rock.TUBE:
                w = r[10:14].max()
                a, b = np.minimum(r[1:4], r[4:7]) - w, np.maximum(r[1:4], r[4:7]) + w
            else:
                continue
            low, high = np.minimum(low, a), np.maximum(high, b)
        return low - 24, high + 20

    def _occlusion_volumes(self, grid, low):
        k = 2
        n = [s // k * k for s in grid.shape]
        solid = (grid[:n[0], :n[1], :n[2]] < 0).astype(np.float32)
        solid = solid.reshape(n[0] // k, k, n[1] // k, k, n[2] // k, k).mean((1, 3, 5))
        self.blur = []
        for metres in (2.6, 8.0, 26.0):
            shrink = max(1, int(metres / (self.shape.step * k * 2.5)))
            v = ndimage.gaussian_filter(solid, metres / (self.shape.step * k))[::shrink, ::shrink, ::shrink]
            self.blur.append((metres, v, low + self.shape.step * (k - 1) / 2, self.shape.step * k * shrink))

    def occlusion(self, points, normals):
        """1 is open to the sky, 0 is buried. Compares nearby rock with what a flat wall would have."""
        out = np.ones(len(points), np.float32)
        for (metres, volume, low, step), strength in zip(self.blur, (0.55, 0.75, 0.8)):
            at = ((points + normals * metres - low) / step).T
            solid = ndimage.map_coordinates(volume, at, order=1, mode="constant", cval=0)
            out *= 1 - strength * np.clip((solid - 0.17) / 0.55, 0, 1)
        return out

    def lods(self):
        """Blender meshes [LOD0 to LOD3] that share one UV layout."""
        v, f = self.verts, self.faces
        target = self.shape.triangles
        v = loupe(v, self.shape.fine)
        if len(f) > target * 12:
            v, f = simplify(v, f, target_count=target * 12, agg=6)
        v, f = simplify(v, f, target_count=target, agg=7)
        v = loupe(v, self.shape.fine, back=True)
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(v.tolist(), [], f.tolist())
        mesh.validate()
        mesh.shade_smooth()
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(obj)
        unwrap(obj)
        import common
        lods = common.make_lods(obj, (1.0, 0.32, 0.085, 0.024))
        for o in lods:
            o.data.validate()
        return lods


def loupe(points, spots, back=False):
    """Swell the space round a few spots, or undo that. A mesh that is simplified meanwhile keeps more triangles there."""
    points = np.asarray(points, np.float64).copy()
    for x, y, z, reach, times in reversed(spots) if back else spots:
        away = points - (x, y, z)
        r = np.linalg.norm(away, axis=1)
        s = np.linspace(0, 1, 4001)
        # How much larger lengths come out: times at the spot, as they were from twice the reach on
        grown = np.concatenate([[0], np.cumsum(1 + (times - 1) * (1 - _step(s[:-1] * 2 - 1)))]) / 4000 * 2 * reach
        plain = s * 2 * reach
        extra = grown[-1] - plain[-1]
        r2 = np.where(r < grown[-1], np.interp(r, grown, plain), r - extra) if back else np.where(r < plain[-1], np.interp(r, plain, grown), r + extra)
        points = np.array((x, y, z)) + away * (r2 / np.maximum(r, 1e-6))[:, None]
    return points


def _step(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def unwrap(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=np.radians(72), island_margin=0.0015, rotate_method="AXIS_ALIGNED", area_weight=0.3)
    bpy.ops.object.mode_set(mode="OBJECT")


def arrays(obj):
    """Corner positions, normals and UVs, shaped (triangles, 3, n)."""
    mesh = obj.data
    mesh.calc_loop_triangles()
    count = len(mesh.loop_triangles)
    loops, verts = np.empty(count * 3, np.int32), np.empty(count * 3, np.int32)
    mesh.loop_triangles.foreach_get("loops", loops)
    mesh.loop_triangles.foreach_get("vertices", verts)
    co, no = np.empty(len(mesh.vertices) * 3, np.float32), np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", co)
    mesh.vertices.foreach_get("normal", no)
    uv = np.empty(len(mesh.loops) * 2, np.float32)
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    return co.reshape(-1, 3)[verts].reshape(-1, 3, 3), no.reshape(-1, 3)[verts].reshape(-1, 3, 3), uv.reshape(-1, 2)[loops].reshape(-1, 3, 2)


@njit(cache=True)
def rasterise(co, no, uv, size):
    """Position and normal of the surface under every covered texel."""
    pos, nor = np.zeros((size, size, 3), np.float32), np.zeros((size, size, 3), np.float32)
    hit = np.zeros((size, size), np.bool_)
    for t in range(uv.shape[0]):
        a, b, c = uv[t, 0] * size - 0.5, uv[t, 1] * size - 0.5, uv[t, 2] * size - 0.5
        area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(area) < 1e-9:
            continue
        x0, x1 = int(np.floor(min(a[0], b[0], c[0]))), int(np.ceil(max(a[0], b[0], c[0])))
        y0, y1 = int(np.floor(min(a[1], b[1], c[1]))), int(np.ceil(max(a[1], b[1], c[1])))
        for y in range(max(y0, 0), min(y1, size - 1) + 1):
            for x in range(max(x0, 0), min(x1, size - 1) + 1):
                u = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area
                v = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area
                w = 1 - u - v
                if min(u, v, w) < -0.02:
                    continue
                hit[y, x] = True
                for k in range(3):
                    pos[y, x, k] = u * co[t, 0, k] + v * co[t, 1, k] + w * co[t, 2, k]
                    nor[y, x, k] = u * no[t, 0, k] + v * no[t, 1, k] + w * no[t, 2, k]
    return pos, nor, hit


def bake(sculpt, obj, size):
    """RGBA texture: RGB is the normal in the model's own space (glTF axes), A is occlusion. First row is the top."""
    pos, nor, hit = rasterise(*arrays(obj), size)
    p, n = pos[hit].astype(np.float64), nor[hit].astype(np.float64)
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
    on, normal = rock.settle(p, n, sculpt.rows, sculpt.beds, sculpt.seed, 3.5)
    # A crack much narrower than the mesh is a line on its surface, not a hole. Read from its floor, its shade and
    # its tilt would smear into a black blot, so the bake eases back to the mesh wherever the floor lies deep below.
    depth = -((on - p) * n).sum(1, keepdims=True)
    deep = np.clip((depth - 0.8) / 1.8, 0, 1)
    normal = normal * (1 - 0.8 * deep) + n * 0.8 * deep
    normal /= np.linalg.norm(normal, axis=1, keepdims=True) + 1e-9
    ao = sculpt.occlusion(np.where(depth > 0, p, on), n)
    # Blender (x, y, z) is glTF (x, z, -y).
    game = np.stack([normal[:, 0], normal[:, 2], -normal[:, 1]], 1)
    image = np.zeros((size, size, 4), np.float32)
    image[hit] = np.concatenate([game * 0.5 + 0.5, np.clip(ao, 0.12, 1)[:, None]], 1)
    # Grow every island outwards, so mipmaps never blend in empty texels.
    nearest = ndimage.distance_transform_edt(~hit, return_distances=False, return_indices=True)
    image = image[tuple(nearest)]
    return (image[::-1] * 255 + 0.5).astype(np.uint8)
