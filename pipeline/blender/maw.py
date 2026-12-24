"""A mouth that opens, for any sculpted dragon head: the common piece that Vael, the rivals and Ignis-Maw can share.

Maw takes the place of head_graft.Graft in import_sculpt.new_head(). It reads the same <head>.marks.json, with these additions, all in the
bust's own coordinates, facing -y:

    "mouth"   points [y, z] from the front to the corner, halfway between the lips (as before)
    "hinge"   [y, z] that the jaw turns about. Close to the corner of the mouth, so that the skin there hardly moves
    "jaws"    [y, z] twice: a spot well up in the snout and one well down in the chin, to tell the two apart
    "gaze"    [x, y, z] that the left eye looks along, and "eye_size", the radius of its ball. With these no eye has to be found by its colour,
              and the ball lies in the sculpted socket with lids that shut over it: see eye_parts()
    "throat"  how far back the mouth reaches behind its corner, in the bust's units
    "floor"   with built teeth: how deep the floor of the mouth lies, as a share of the usual, for a thin jaw
    "teeth"   "sculpted" (default) keeps the sculpt's own; "built" cuts closed lips along "mouth" and puts gums and teeth behind them

Sculpted teeth stand past each other, so no single line parts the jaws. The cut is therefore the cheapest one that parts snout from chin
along the surface (a minimum cut): it goes through the back of the mouth, and through the tips of any teeth that the sculptor fused.
"""
from types import SimpleNamespace

import bmesh
import numpy as np
from mathutils import Vector
from PIL import Image
from scipy import ndimage
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import breadth_first_order, connected_components, maximum_flow
from scipy.spatial import cKDTree

import build_dragon as build
from dragon_skin import smoothstep
from head_graft import Graft

SINK = 0.80    # how deep the middle of an eyeball lies under the sculpted eye, in its own radii
COLUMNS = 15  # of the lining, from the corner of the mouth to its middle
SKIN, LINING, TONGUE, TOOTH = 0, 1, 2, 3


def cheapest_cut(v, f, upper, lower, dear):
    """Which triangles stay with `upper` when it is parted from `lower` along the least possible length of edge, times `dear` there."""
    edge = np.sort(f[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), 1)
    face = np.repeat(np.arange(len(f)), 3)
    order = np.lexsort(edge.T)
    edge, face = edge[order], face[order]
    same = (edge[1:] == edge[:-1]).all(1)
    a, b, edge = face[:-1][same], face[1:][same], edge[1:][same]
    middle = v[edge].mean(1)
    price = np.linalg.norm(v[edge[:, 0]] - v[edge[:, 1]], axis=1) * dear(middle)
    price = np.maximum(np.round(price / price.max() * 1e6), 1).astype(np.int32)
    n, lots = len(f), np.int32(2 ** 30)
    up, down = np.flatnonzero(upper), np.flatnonzero(lower)
    rows = np.r_[a, b, np.full(len(up), n), down]
    cols = np.r_[b, a, up, np.full(len(down), n + 1)]
    graph = csr_matrix((np.r_[price, price, np.full(len(up) + len(down), lots)].astype(np.int32), (rows, cols)), shape=(n + 2,) * 2)
    flow = maximum_flow(graph, n, n + 1).flow
    left = graph - flow
    left.data[left.data < 0] = 0
    left.eliminate_zeros()
    kept = np.zeros(n + 2, bool)
    kept[breadth_first_order(left, n, return_predecessors=False)] = True
    return kept[:n]


class Maw(Graft):
    latest = None

    def __init__(self, notes, joints, col):
        super().__init__(notes, joints, col)
        self.built = notes.get("teeth", "sculpted") == "built"
        self.hinge = self.place(np.array([[0, *notes.get("hinge", notes["mouth"][-1])]]))[0]
        self.joints, self.jaw_at = joints, col["jaw"]
        joints[col["jaw"]] = self.hinge  # the skeleton opens the mouth about the same place as the weights do
        self.full, self.outer = None, None
        Maw.latest = self

    def depth(self, p):
        """How far into the mouth a point is, 0 at the lips to 1 in the throat, and whether it is in there at all. For whoever paints it."""
        k, front, back = self.scale, self.lips[0, 0], self.corner[0]
        level = self.above_lips(p)
        within = smoothstep(0.085, 0.065, np.abs(p[:, 0]) / k) * smoothstep(0.09, 0.07, np.abs(level) / k) * smoothstep(front + 0.02 * k, front + 0.05 * k, p[:, 1]) * (p[:, 1] < back + 0.02 * k)
        return smoothstep(front + 0.04 * k, back + 0.12 * k, p[:, 1]), within

    # Parting the jaws -------------------------------------------------------------------------------------------------

    def open_lips(self, mesh):
        if self.built:
            super().open_lips(mesh)
            return
        bmesh.ops.triangulate(mesh, faces=mesh.faces)
        mesh.verts.index_update(), mesh.faces.ensure_lookup_table()
        v = np.array([p.co for p in mesh.verts])
        f = np.array([[p.index for p in q.verts] for q in mesh.faces])
        middle, k = v[f].mean(1), self.scale
        back = self.corner[0]
        front = middle[:, 1] < back
        level = self.above_lips(middle)
        snout, chin = (self.place(np.array([[0, *p]]))[0] for p in self.notes["jaws"])
        ahead = middle[:, 1] < back - 0.03 * k
        upper = front & ahead & (middle[:, 2] > np.interp(middle[:, 1], self.lips[:, 0], self.lips[:, 1]) + (snout[2] - np.interp(snout[1], *self.lips.T)))
        lower = front & ahead & (level < chin[2] - np.interp(chin[1], *self.lips.T))
        # So is the floor of the mouth from its palate: where teeth are fused all along the lips, the cut would run round outside them otherwise
        up = self.facing(v, f)[:, 2]
        within = ahead & (middle[:, 0] < 0.05 * k) & (middle[:, 1] > self.lips[0, 0] + 0.04 * k)
        lower |= within & (up > 0.55) & (level > -0.07 * k) & (level < 0.012 * k)
        upper |= within & (up < -0.55) & (level < 0.07 * k) & (level > -0.012 * k)
        ids = np.flatnonzero(front)
        # Outside, the cut keeps to the marked line; inside the mouth it may go where it likes
        dear = lambda p: 0.25 + np.minimum(np.abs(self.above_lips(p)) / (0.05 * k), 3)
        kept = np.zeros(len(f), bool)
        kept[ids] = cheapest_cut(v, f[ids], upper[ids], lower[ids], dear)
        below = front & ~kept
        # Bits that are joined to neither go with the side of the line that they are on
        seam = []
        for e in mesh.edges:
            if len(e.link_faces) == 2 and all(front[q.index] for q in e.link_faces) and below[e.link_faces[0].index] != below[e.link_faces[1].index]:
                seam.append(e)
        ends = np.array([p.co for e in seam for p in e.verts])
        self.seam = np.unique(np.round(ends, 6), axis=0)
        print(f"jaws parted along {sum(e.calc_length() for e in seam):.2f} m of surface, {len(seam)} edges, {below.sum()} triangles on the lower one", flush=True)
        # Take the lower jaw off altogether, since tooth tips may touch in a single point, and join it on again behind the corner
        cut = {p for e in seam for p in e.verts}
        joined = [p.co.copy() for p in mesh.verts if p not in cut and {0, 1} <= {int(below[q.index]) for q in p.link_faces} and any(not front[q.index] for q in p.link_faces)]
        bmesh.ops.split(mesh, geom=[mesh.faces[i] for i in np.flatnonzero(below)])
        hold = cKDTree(np.array(joined))
        bmesh.ops.remove_doubles(mesh, verts=[p for p in mesh.verts if hold.query(np.array(p.co))[0] < 1e-7], dist=1e-7)
        self.cap(mesh)
        self.full = (cKDTree(np.c_[middle, self.facing(v, f) * 0.02 * k]), below.astype(float), k)

    def cap(self, mesh):
        """Close the little rings where fused teeth were cut: a point for the tooth, a dimple in the gum that it stood in."""
        seam = cKDTree(self.seam)
        rings = [e for e in mesh.edges if len(e.link_faces) == 1 and all(seam.query(np.array(p.co))[0] < 1e-6 for p in e.verts)]
        made = bmesh.ops.holes_fill(mesh, edges=rings, sides=0)["faces"]
        for q in made:
            q.normal_update()
            around = np.array([p.co for p in q.verts])
            wide, away = np.linalg.norm(around - around.mean(0), axis=1).mean(), np.array(q.normal)
            tooth = away[2] < 0  # it looks down, so it belongs to the upper jaw
            tip = bmesh.ops.poke(mesh, faces=[q])["verts"][0]
            tip.co = tip.co + Vector(away * wide * (1.1 if tooth else -0.5))
        print(f"{len(made)} fused teeth cut free", flush=True)

    @staticmethod
    def facing(v, f):
        n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)

    def on_lips(self, v):
        if self.built:
            return super().on_lips(v)
        return cKDTree(self.seam).query(v)[0] < 1e-4

    def lower_side(self, v, f):
        if self.built:
            return super().lower_side(v, f)
        tree, below, k = self.full
        side = below[tree.query(np.c_[v[f].mean(1), self.facing(v, f) * 0.02 * k], k=5)[1]].mean(1)
        # Whatever hangs together in front of the corner is on one side
        front = np.flatnonzero((v[f][:, :, 1] < self.corner[0]).all(1))
        q = f[front]
        joined = csr_matrix((np.ones(2 * len(q)), (np.r_[q[:, 0], q[:, 1]], np.r_[q[:, 1], q[:, 2]])), shape=(len(v),) * 2)
        part = connected_components(joined, directed=False)[1][q[:, 0]]
        mean = np.bincount(part, side[front]) / np.maximum(np.bincount(part), 1)
        side[front] = np.where(np.abs(mean[part] - 0.5) > 0.2, mean[part] > 0.5, side[front])
        total, count = np.zeros(len(v)), np.zeros(len(v))
        for i in range(3):
            np.add.at(total, f[:, i], side), np.add.at(count, f[:, i], 1)
        return (total / np.maximum(count, 1) > 0.5).astype(float)

    def jaw(self, p, lower):
        """How much each point follows the lower jaw."""
        if self.built:
            return super().jaw(p, lower)
        out = self.follow(p, lower)
        out[self.outer:] = lower[self.outer:]  # the lining already knows
        return out

    def follow(self, p, lower):
        k, (y, z) = self.scale, self.corner
        # Behind the corner the cheek and the angle of the jaw stretch between the two
        below = smoothstep(0.03 * k, -0.06 * k, p[:, 2] - z - 0.35 * (p[:, 1] - y))
        behind = below * smoothstep(y + 0.20 * k, y - 0.01 * k, p[:, 1]) * smoothstep(0.10, 0.32, self.past(p))  # and lets go before the neck joins on
        near = smoothstep(y - 0.05 * k, y, p[:, 1])
        return np.where(p[:, 1] < y, lower * (1 - near) + near * np.where(lower > 0.5, np.maximum(below, 0.5 * lower), below * 0.5), behind)

    # The inside -------------------------------------------------------------------------------------------------------

    def rim(self, v, f):
        """The two edges that the cut left, each from the corner of the mouth to its middle, as positions."""
        edge = np.sort(f[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), 1)
        edge, count = np.unique(edge, axis=0, return_counts=True)
        edge = edge[(count == 1)]
        edge = edge[(cKDTree(self.seam).query(v[edge].mean(1))[0] < 0.012 * self.scale) & ~(v[edge][:, :, 0] < 1e-6).all(1)]
        side = self.lower_side(v, f)
        out = []
        for low in (0, 1):
            mine = edge[(side[edge] == low).all(1)]
            graph = csr_matrix((np.ones(len(mine)), (mine[:, 0], mine[:, 1])), shape=(len(v),) * 2)
            part = connected_components(graph, directed=False)[1]
            size = np.bincount(part[mine[:, 0]], np.linalg.norm(v[mine[:, 0]] - v[mine[:, 1]], axis=1), len(v))
            some = np.flatnonzero(part == size.argmax())
            # From the outermost to the innermost, along the line of steepest descent in x
            p = v[some][np.argsort(-v[some, 0])]
            out.append(p)
        return out

    def inside(self, v, f):
        if self.built:
            out = super().inside(v, f)
            line = np.interp(out.v[:, 1], *self.lips.T)
            down = out.v[:, 2] < line
            out.v[down, 2] = line[down] + (out.v[down, 2] - line[down]) * self.notes.get("floor", 1)
            return out
        k, start = self.scale, len(v)
        self.outer = start
        out = SimpleNamespace(v=[], f=[], n=[], kind=[], lower=[])

        def add(grid, facing, kind, lower, outside=False):
            nonlocal start
            rows, cols = grid.shape[:2]
            i = np.arange(rows * cols).reshape(rows, cols)
            quads = np.stack([i[:-1, :-1], i[1:, :-1], i[1:, 1:], i[:-1, 1:]], -1).reshape(-1, 4)
            faces, p = np.r_[quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]], grid.reshape(-1, 3)
            n = np.cross(p[faces[:, 1]] - p[faces[:, 0]], p[faces[:, 2]] - p[faces[:, 0]])
            if ((n * facing(p[faces].mean(1))).sum() < 0) != outside:
                faces = faces[:, ::-1]
            faces = faces[np.linalg.norm(n, axis=1) > 1e-10]
            out.v.append(p), out.f.append(faces + start), out.n.append(build.vertex_normals(p, faces))
            out.kind.append(np.full(len(p), kind)), out.lower.append(np.broadcast_to(lower, grid.shape[:2]).ravel().astype(float))
            start += len(p)

        # The throat: a bag hung between the two edges of the cut, that narrows as it goes down into the neck
        edges, across = self.rim(v, f), np.linspace(0, 1, COLUMNS)
        wide = max(e[:, 0].max() for e in edges)
        lines = []
        for e, up in zip(edges, (1, -1)):
            x = wide * (1 - across)
            x[0] += 0.004 * k
            order = np.argsort(e[:, 0])
            smooth = lambda c: np.interp(x, e[order, 0], np.convolve(np.pad(e[order, c], 2, "edge"), np.ones(5) / 5, "valid"))
            line = np.c_[x, smooth(1) - 0.012 * k, smooth(2) + up * 0.012 * k]  # tucked a little into the flesh of either jaw
            lines.append(line)
        rows, deep = 13, self.notes.get("throat", 0.16) * k
        t = np.linspace(0, 1, rows)[:, None]
        round_ = np.sin(np.pi * t)
        roomy = np.sqrt(np.clip(1 - (lines[0][:, 0] / wide) ** 2, 0, 1))[None]
        grid = lines[0][None] * (1 - t[..., None]) + lines[1][None] * t[..., None]
        grid[..., 1] += deep * round_ ** 0.7 * (0.12 + 0.88 * roomy)
        grid[..., 0] *= 1 - 0.45 * round_
        grid[..., 2] -= 0.35 * deep * round_ ** 2 * roomy
        middle = np.array([0, grid[..., 1].min() - 0.05 * k, grid[..., 2].mean()])
        hang = np.broadcast_to(smoothstep(0.1, 0.9, t), (rows, COLUMNS))
        add(grid, lambda p: middle - p, LINING, hang)
        # In an open mouth the cheeks are seen from outside as well
        cheek = grid[:, :COLUMNS * 2 // 3]
        add(cheek + [0, 0.002 * k, 0], lambda p: middle - p, LINING, hang[:, :COLUMNS * 2 // 3], outside=True)

        # The tongue lies on the floor of the lower jaw, thick at the root, with a furrow along its middle
        front, back = self.lips[0, 0] + 0.055 * k, lines[1][-1, 1] + 0.3 * deep
        low = v[self.lower_side(v, f) > 0.5]
        n = 15
        along = np.linspace(0, 1, n)
        y = back + along * (front - back)
        inner = low[low[:, 0] < 0.05 * k]
        floor = np.array([np.percentile(q[:, 2], 97) if len(q := inner[np.abs(inner[:, 1] - at) < 0.02 * k]) > 3 else np.nan for at in y])
        rim_z = np.interp(y, *self.lips.T)
        known = ~np.isnan(floor)
        floor = np.interp(along, along[known], np.minimum(floor, rim_z - 0.012 * k)[known]) if known.any() else rim_z - 0.03 * k
        half = 0.043 * k * (1 - 0.35 * along) * np.sqrt(np.clip(1 - np.clip((along - 0.6) / 0.41, 0, 1) ** 2, 0.0, 1))
        turn = np.linspace(0, np.pi / 2 + 0.35, 7)[None]
        lift = 0.010 * k * np.sin(np.pi * along) + 0.012 * k * along ** 3
        thick = 0.62 * half * (1 - 0.35 * along)
        x = np.sin(turn) * half[:, None]
        z = floor[:, None] + lift[:, None] + thick[:, None] * np.cos(turn) - 0.22 * thick[:, None] * np.exp(-(x / (0.25 * np.maximum(half, 1e-4))[:, None]) ** 2)
        tongue = np.stack([x, np.repeat(y[:, None], 7, 1), z], -1)
        add(tongue, lambda p: np.array([0.3, 0, 1.0]), TONGUE, 1)
        return SimpleNamespace(**{key: np.concatenate(x) for key, x in vars(out).items()})


# Eyes -----------------------------------------------------------------------------------------------------------------


def marked_eye(notes, find):
    """import_sculpt.find_eye() for a head with "gaze" and "eye_size" in its marks. find is used for those without."""
    if "gaze" not in notes:
        return find

    def eye(v, n, colours, near, radius):
        gaze = np.array(notes["gaze"], float)
        return v[np.linalg.norm(v - near, axis=1).argmin()], gaze / np.linalg.norm(gaze), notes["eye_size"] * notes["scale"]
    return eye


def eye_parts(dragon, middle, gaze, ball):
    """The eyeball in its socket and two lids that lie close on it, mostly under the sculpted ones until they shut."""
    was, r = dragon.eyeball
    axes = dragon.eye_axes()
    corner = np.cross([0, 0, 1.0], gaze)
    corner /= np.linalg.norm(corner)
    turned = np.array([gaze, corner, np.cross(gaze, corner)])
    place = lambda p, size=1.0: middle - gaze * ball * SINK + (p - was) @ axes.T @ turned * size * ball / r
    v, f, way = dragon.shell(1.0, (-np.pi, np.pi), (0.02, np.pi - 0.02), 25, 17)
    yield "eye", place(v), f, way @ axes.T @ turned, 0.5 + 0.5 * (way @ axes.T)[:, 1:]
    for angles, name in (((0.62, 2.3), "lid_upper"), ((-2.2, -0.60), "lid_lower")):
        v, f, way = dragon.shell(1.0, angles, (0.10, np.pi - 0.10), 9, 14)
        a = np.linspace(*angles, 9)
        edge = np.repeat(np.exp(-((a - angles[0 if name == "lid_upper" else 1]) / 0.16) ** 2), 14)  # a thick, rounded rim
        v = was + (v - was) * (1.045 + 0.05 * edge)[:, None]
        yield name, place(v), f, way @ axes.T @ turned, (v - was) @ axes.T[:, 1:] / r


def dress_lids(out, picture, grain):
    """Let the lids wear the most ordinary bit of skin near the eye, not a pale spike or a dark fold. out: what import_sculpt.main() hands to
    build.finish(), where the lids come last, after the eyes. picture: the colours of the hide."""
    eyes = np.flatnonzero(out["slot"] == 2)
    lids, hide = np.arange(eyes[-1] + 1, len(out["slot"])), np.arange(eyes[0])
    hide = hide[out["slot"][hide] == 0]
    ball = out["v"][np.unique(out["f"][eyes])]
    ball = ball[ball[:, 0] > 0]
    middle, r = ball.mean(0), np.ptp(ball[:, 2]) / 2
    far = np.linalg.norm(out["v"][out["f"][hide]].mean(1) - middle, axis=1)
    near = hide[(far > 1.3 * r) & (far < 4 * r)]
    grey = np.asarray(Image.open(picture).convert("L"), np.float32)[::-1] / 255  # rows run upwards, as UVs do
    size, wide = len(grey), max(2, round(grain * len(grey)))
    even = ndimage.uniform_filter(grey, 2 * wide + 1)
    rough = np.sqrt(np.maximum(ndimage.uniform_filter(grey ** 2, 2 * wide + 1) - even ** 2, 0))
    spot = out["uv"][near].mean(1)
    x, y = np.clip((spot * size).astype(int), 0, size - 1).T
    best = (np.abs(even[y, x] - np.median(even[y, x])) + 0.7 * rough[y, x]).argmin()
    out["uv"][lids] += spot[best] - out["uv"][lids].reshape(-1, 2).mean(0)
