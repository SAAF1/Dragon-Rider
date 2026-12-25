"""Faces that move: cuts eyes and mouth open in a finished model, puts eyeballs, teeth and tongue in, and makes the shapes.

    .venv/bin/python pipeline/blender/characters/faces.py kael [--draft]     (needs .cache/characters/kael_model.blend; --draft only draws sheets)

kael.py and people.py call open_up() on their way out, so a model never ships without its face. What has to be known about each head is in
MARKS, read off straight views of it with marks.py. Everything is in metres in the model's own size; the face looks to -y, +x is its left.

Every shape is a rule that says how far any point in space moves, so skin, lids, lashes, brows and both levels of detail use the same ones.
The lids turn round the middle of the eyeball. The jaw and the eyeballs are bones, everything else is a morph target.
"""
import sys
from dataclasses import dataclass, field
from pathlib import Path

import bpy
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import common
import sculpt
from creatures import build as rigging
from creatures.paint import Canvas, Noise, save, smooth
from marks import MARKS, Marks

MM = 0.001
FINE = (1.7, 6.5)  # length of edges in mm along lids and lips, and over the rest of the face, at the closest level
COARSE = (3.4, 11.0)


# --- Meshes as arrays ---------------------------------------------------------------------------------------------

@dataclass
class Skin:
    v: np.ndarray   # points
    n: np.ndarray   # normals, one per point
    f: np.ndarray   # triangles
    uv: np.ndarray  # (triangles, 3, 2)
    m: np.ndarray   # material of each triangle
    w: np.ndarray   # weights, (points, bones)

    def split(self, cuts):
        """cuts: {(a, b) with a < b: share of the way from a to b}. Puts a point on each of these edges."""
        if not cuts:
            return
        first = len(self.v)
        ends = np.array(list(cuts)), np.array(list(cuts.values()))[:, None]
        a, b = ends[0].T
        mixed = lambda x: x[a] * (1 - ends[1]) + x[b] * ends[1]
        n = mixed(self.n)
        self.v = np.concatenate([self.v, mixed(self.v)])
        self.n = np.concatenate([self.n, n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)])
        self.w = np.concatenate([self.w, mixed(self.w)])
        point = {e: first + i for i, e in enumerate(cuts)}
        e = np.sort(self.f[:, [[0, 1], [1, 2], [2, 0]]], 2)
        marked = np.isin(e[..., 0] * first + e[..., 1], a * first + b)
        touched = np.flatnonzero(marked.any(1))
        f, uv, m = [], [], []
        for i in touched:
            t, tuv = self.f[i], self.uv[i]
            ring, at, new = [], [], []  # corners in order, with the new points between them
            for k in range(3):
                ring.append(t[k]), at.append(tuv[k]), new.append(False)
                if marked[i, k]:
                    p, q = t[k], t[(k + 1) % 3]
                    key = (min(p, q), max(p, q))
                    s = cuts[key] if p < q else 1 - cuts[key]
                    ring.append(point[key]), at.append(tuv[k] * (1 - s) + tuv[(k + 1) % 3] * s), new.append(True)
            idx = list(range(len(ring)))
            pieces = []
            if len(ring) == 6:
                pieces = [(1, 2, 3), (3, 4, 5), (5, 0, 1), (1, 3, 5)]
            elif len(ring) == 4:
                k = new.index(True)
                pieces = [tuple(idx[(k + j) % 4] for j in (0, 1, 2)), tuple(idx[(k + j) % 4] for j in (0, 2, 3))]
            else:  # five: cut off the corner between the two new points, then halve the rest along its shorter way
                k = next(j for j in idx if new[j] and new[(j + 2) % 5])
                q = [(k + j) % 5 for j in range(5)]  # new, corner, new, corner, corner
                pieces = [(q[0], q[1], q[2])]
                far = lambda i_, j_: np.linalg.norm(self.v[ring[i_]] - self.v[ring[j_]])
                pieces += [(q[0], q[2], q[3]), (q[0], q[3], q[4])] if far(q[0], q[3]) < far(q[2], q[4]) else [(q[0], q[2], q[4]), (q[2], q[3], q[4])]
            for tri in pieces:
                f.append([ring[j] for j in tri]), uv.append([at[j] for j in tri]), m.append(self.m[i])
        keep = ~marked.any(1)
        self.f, self.uv, self.m = np.concatenate([self.f[keep], f]).astype(int), np.concatenate([self.uv[keep], uv]), np.concatenate([self.m[keep], m]).astype(int)

    def refine(self, length):
        """Halve edges until none is longer than length(points) in metres."""
        for _ in range(9):
            e = np.unique(np.sort(self.f[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), 1), axis=0)
            a, b = self.v[e[:, 0]], self.v[e[:, 1]]
            long = np.linalg.norm(a - b, axis=1) > length((a + b) / 2) * 1.33
            if not long.any():
                return
            self.split({(int(p), int(q)): 0.5 for p, q in e[long]})

    def cut(self, value, where, snap=0.12 * MM):
        """Put a line of points where value(points) is zero, on edges whose crossing is where(points). Returns the ids of the points on it."""
        s = value(self.v)
        e = np.unique(np.sort(self.f[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), 1), axis=0)
        near = (np.abs(s) < snap) & where(self.v)
        s = np.where(near, 0, s)
        a, b = s[e[:, 0]], s[e[:, 1]]
        cross = a * b < 0
        t = np.where(cross, a / np.where(cross, a - b, 1), 0.5)
        at = self.v[e[:, 0]] * (1 - t)[:, None] + self.v[e[:, 1]] * t[:, None]
        cross &= where(at)
        first = len(self.v)
        self.split({(int(p), int(q)): float(k) for (p, q), k in zip(e[cross], t[cross])})
        on = np.zeros(len(self.v), bool)
        on[:first], on[first:] = near, True
        return on

    def tidy(self):
        used, index = np.unique(self.f, return_inverse=True)
        self.v, self.n, self.w, self.f = self.v[used], self.n[used], self.w[used], index.reshape(-1, 3)
        return used

    def take(self, faces):
        out = Skin(self.v, self.n, self.f[faces], self.uv[faces], self.m[faces], self.w)
        out.tidy()
        return out

    def add(self, v, n, f, uv, m, w):
        f = np.asarray(f, int) + len(self.v)
        self.v, self.n, self.w = np.concatenate([self.v, v]), np.concatenate([self.n, n]), np.concatenate([self.w, w])
        self.f, self.uv, self.m = np.concatenate([self.f, f]), np.concatenate([self.uv, uv]), np.concatenate([self.m, np.full(len(f), m)])


def read(obj, bones):
    me = obj.data
    v, f, uv = rigging.read_mesh(obj)
    n = np.zeros_like(v)
    corner = np.empty(len(me.loops) * 3, np.float32)
    me.corner_normals.foreach_get("vector", corner)
    loops, vert = np.empty(len(me.loops), int), None
    me.loops.foreach_get("vertex_index", loops)
    np.add.at(n, loops, corner.reshape(-1, 3))
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    m = np.empty(len(me.loop_triangles), int)
    me.loop_triangles.foreach_get("material_index", m)
    w = np.zeros((len(v), len(bones)))
    column = {g.index: bones.index(g.name) for g in obj.vertex_groups if g.name in bones}
    for p in me.vertices:
        for g in p.groups:
            if g.group in column:
                w[p.index, column[g.group]] = g.weight
    return Skin(v, n, f, uv, m, w / np.maximum(w.sum(1, keepdims=True), 1e-9))


def open_edges(f):
    """Edges with a triangle on one side only, in the direction in which that triangle runs."""
    e = f[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
    _, index, count = np.unique(np.sort(e, 1), axis=0, return_inverse=True, return_counts=True)
    return e[count[index.ravel()] == 1]


def fill_small_holes(skin, where, longest=10):
    """Close gaps of a few edges in the face, which the clean-up of the sculpt left. They get the colour of one of their corners. The
    bottom of a pocket comes forward to the skin around it."""
    after = {a: b for a, b in open_edges(skin.f) if where(skin.v[[a, b]]).all()}
    at = np.zeros((len(skin.v), 2))
    at[skin.f.ravel()] = skin.uv.reshape(-1, 2)
    slot = np.zeros(len(skin.v), int)
    slot[skin.f.ravel()] = np.repeat(skin.m, 3)
    f, uv, m = [], [], []
    while after:
        first, here = next(iter(after.items()))
        ring = [first]
        del after[first]
        while here != first and here in after and len(ring) <= longest:
            ring.append(here)
            here = after.pop(here)
        if here == first and 3 <= len(ring) <= longest:
            ring = ring[::-1]
            f += [(ring[0], a, b) for a, b in zip(ring[1:], ring[2:])]
            touching = skin.f[np.isin(skin.f, ring).any(1)]
            around = {a: np.setdiff1d(touching[(touching == a).any(1)], ring) for a in ring}
            level = {a: skin.v[o, 1].mean() for a, o in around.items() if len(o)}
            if level and np.mean([skin.v[a, 1] - y for a, y in level.items()]) > 2 * MM:
                rim = np.unique(np.concatenate(list(around.values())))
                for a in ring:
                    skin.v[a, 1] = level.get(a, np.mean(list(level.values())))
                    skin.n[a] = skin.n[rim].mean(0) / np.linalg.norm(skin.n[rim].mean(0))
                # Nobody painted skin inside a pocket, and its edge is smeared: take it from the nearest place outside, on the same piece of the picture
                inner = np.union1d(ring, rim)
                outer = np.setdiff1d(skin.f[np.isin(skin.f, inner).any(1)], inner)
                outer = outer[np.linalg.norm(at[outer] - np.median(at[ring], axis=0), axis=1) < 0.04]
                for a in inner if len(outer) else ():
                    at[a] = at[outer[np.linalg.norm(skin.v[outer] - skin.v[a], axis=1).argmin()]]
                    skin.uv[skin.f == a] = at[a]
                # Nor may a face reach from one edge over the pocket to the other
                within = np.isin(skin.f, inner).all(1)
                skin.uv[within] = skin.uv[within][:, :1]
                together = False
            else:
                together = np.ptp(at[ring], axis=0).max() < 0.02  # in one place of the picture
            uv += [at[[ring[0], a, b]] if together else np.tile(at[ring[0]], (3, 1)) for a, b in zip(ring[1:], ring[2:])]
            m += [slot[ring[0]]] * (len(ring) - 2)
    if f:
        skin.f, skin.uv, skin.m = np.concatenate([skin.f, f]), np.concatenate([skin.uv, uv]), np.concatenate([skin.m, m])


def turned(p, middle, angle):
    """Turn points round the side axis through middle; a positive angle lifts what is in front."""
    q = p - middle
    c, s = np.cos(angle), np.sin(angle)
    return middle + np.stack([q[:, 0], q[:, 1] * c + q[:, 2] * s, q[:, 2] * c - q[:, 1] * s], 1)


# --- One eye -----------------------------------------------------------------------------------------------------

class Eye:
    def __init__(self, marks, side, tree, points):
        """side: "L" or "R". The contour is given as seen from straight ahead; its depth comes from the skin."""
        self.side, self.out = side, 1 if side == "L" else -1
        upper, lower = (np.array(e, float) * MM for e in marks.lids[side])
        dense = lambda e: np.stack([np.interp(np.linspace(0, 1, 90), np.linspace(0, 1, len(e)), e[:, k]) for k in (0, 1)], 1)
        from scipy.interpolate import PchipInterpolator
        def curve(e):
            walk = np.r_[0, np.cumsum(np.linalg.norm(np.diff(e, axis=0), axis=1))]
            return PchipInterpolator(walk / walk[-1], e)(np.linspace(0, 1, 90))
        self.upper, self.lower = curve(upper), curve(lower)
        self.ring = np.concatenate([self.upper, self.lower[::-1][1:-1]])
        self.iris = np.array(marks.iris[side], float) * MM  # x, z
        self.wide = np.ptp(self.ring[:, 0])
        self.size = marks.ball * MM
        self.brow = np.array(sorted(marks.brow_low[side]), float) * MM
        self.tree, self.points = tree, points
        self.near = None

    def inside(self, p):
        """Distance to the contour seen from the front, negative inside."""
        q, r = p[:, [0, 2]], self.ring
        a, b = r, np.roll(r, -1, 0)
        ab = b - a
        t = np.clip(((q[:, None] - a) * ab).sum(2) / np.maximum((ab * ab).sum(1), 1e-18), 0, 1)
        d = np.linalg.norm(q[:, None] - a - ab * t[..., None], axis=2).min(1)
        x, y = q[:, None, 0], q[:, None, 1]
        cross = ((a[:, 1] > y) != (b[:, 1] > y)) & (x < (b[:, 0] - a[:, 0]) * (y - a[:, 1]) / np.where(b[:, 1] == a[:, 1], 1e-12, b[:, 1] - a[:, 1]) + a[:, 0])
        return np.where(cross.sum(1) % 2 == 1, -d, d)

    def here(self, p, reach=0.03):
        return (np.abs(p[:, 0] - self.iris[0]) < reach) & (np.abs(p[:, 2] - self.iris[1]) < reach) & (p[:, 1] < self.deep)

    def settle(self, rim):
        """Lay the ball behind the edge of the lids: middle of the ball from the points of the edge."""
        middle = np.abs(rim[:, 0] - self.iris[0]) < 0.30 * self.wide
        reach = self.size + 0.9 * MM
        off = np.hypot(rim[middle, 0] - self.iris[0], rim[middle, 2] - self.iris[1])
        self.middle = np.array([self.iris[0], np.median(rim[middle, 1] + np.sqrt(np.maximum(reach ** 2 - off ** 2, 0))), self.iris[1]])

    def angles(self, p):
        """Height angle of points as seen from the ball's middle, and the angles of the edges of the lids at the same x."""
        q = p - self.middle
        x = p[:, 0] * self.out
        order = lambda e: (e[np.argsort(e[:, 0] * self.out)])
        up, low = order(self.edge_up), order(self.edge_low)
        at = lambda e: np.interp(x, e[:, 0] * self.out, np.arctan2(e[:, 2] - self.middle[2], self.middle[1] - e[:, 1]))
        return np.arctan2(q[:, 2], -q[:, 1]), at(up), at(low)

    def lids(self, p, upper, lower, side=None):
        """How far the lids turn at points, in radians. upper and lower: share of the way to the other edge that each travels, or (share, angle).
        side: +1 for points known to belong to the upper lid, -1 lower."""
        angle, up, low = self.angles(p)
        gap = np.maximum(up - low, 0)
        # 0 at the corners and beyond them
        x = p[:, 0]
        a, b = np.sort([self.ring[:, 0].min(), self.ring[:, 0].max()])
        within = np.clip((x - a) / (0.10 * (b - a)), 0, 1) * np.clip((b - x) / (0.10 * (b - a)), 0, 1)
        is_up = angle > (up + low) / 2 if side is None else side > 0
        far = np.linalg.norm(p - self.middle, axis=1) / self.size
        fade = np.clip((2.1 - far) / 0.6, 0, 1) * (p[:, 1] < self.middle[1])
        def fall(a, span):
            t = np.clip(a / span, 0, 1)
            return (1 - t) * (1 - smooth(0.7, 1, t) * 0.4) * (t < 1)
        # What the upper lid is made of lies between its edge and the brow, which stays where it is. Below the brow the skin runs far back, so go by height
        brow = np.interp(x, self.brow[:, 0], self.brow[:, 1]) - 0.8 * MM
        order = self.edge_up[np.argsort(self.edge_up[:, 0])]
        edge = np.interp(x, order[:, 0], order[:, 2])
        up_share = np.maximum(p[:, 2] - edge, 0) / np.maximum(brow - edge, 2.5 * MM)
        span_low = np.radians(40)
        by = lambda k: (k[0] * gap + k[1] * within) if isinstance(k, tuple) else k * gap
        turn = np.where(is_up, -by(upper) * fall(up_share, 1.0), by(lower) * fall(np.maximum(low - angle, 0), span_low))
        return turn * fade * within ** 0.35


# --- Shapes ------------------------------------------------------------------------------------------------------

SHAPES = ["blink_L", "blink_R", "blink_mid_L", "blink_mid_R", "wide_L", "wide_R", "look_up", "look_down", "look_left", "look_right", "squint_L", "squint_R", "cheek_L", "cheek_R",
          "brow_up_L", "brow_up_R", "brow_down", "brow_worried", "smile_L", "smile_R", "sneer_L", "sneer_R", "frown", "press", "stretch", "round", "funnel", "lip_up", "tuck", "lower_down"]


class Shapes:
    """How far any point moves in each shape. Points carry what they belong to: lid (+1 upper, -1 lower, 0 unknown) and lip (likewise)."""

    def __init__(self, marks, eyes):
        self.k, self.eyes = marks, eyes
        left, right = marks.corners
        self.half = (left[0] - right[0]) / 2 * MM
        self.mid = (left[0] + right[0]) / 2 * MM
        line = np.array(sorted(marks.lips), float) * MM
        from scipy.interpolate import PchipInterpolator
        self._line, self._ends = PchipInterpolator(line[:, 0], line[:, 1]), (line[0], line[-1])
        self.mouth = float(self._line(self.mid))

    def lip_line(self, x):
        """Height of the closed lips, carried on level past the corners."""
        a, b = self._ends
        return self._line(np.clip(x, a[0], b[0]))

    def jaw(self, p, lip):
        """Share of the jaw bone."""
        k = self.k
        h = p[:, 2] - self.lip_line(p[:, 0])
        over = np.abs(p[:, 0] - self.mid) - self.half
        h = h - 0.25 * np.clip(over, 0, None)  # past the corners the border climbs towards the ear
        easy = smooth(13 * MM, -13 * MM, h)
        apart = np.clip(-over / (17 * MM), 0, 1) ** 0.8 * (np.abs(lip) if np.ndim(lip) else 1)
        sure = np.where(np.asarray(lip) != 0, (np.asarray(lip) < 0) * 1.0, (h < 0) * 1.0)
        w = easy * (1 - apart) + np.where(sure > 0, np.maximum(easy, sure), np.minimum(easy, sure)) * apart
        back, front = k.hinge[0] * MM, (k.front + 45) * MM
        return w * smooth(back - 4 * MM, front, p[:, 1]) * smooth(k.throat * MM - 14 * MM, k.throat * MM, p[:, 2] + 0.35 * np.clip(p[:, 1] - (k.front + 40) * MM, 0, 1))

    def all(self, p, lid=0, lip=0, root=None):
        """{shape: (points, 3) in metres}. root: for hairs, the point that decides for the whole hair."""
        at = p if root is None else root
        k, x, z = self.k, at[:, 0] - self.mid, at[:, 2]
        h = z - self.lip_line(at[:, 0])
        lip = np.broadcast_to(lip, len(at))
        low = np.where(lip != 0, lip < 0, h < 0)
        front = smooth((k.front + 75) * MM, (k.front + 45) * MM, at[:, 1])
        out = {}
        vec = lambda dx, dy, dz: np.stack(np.broadcast_arrays(dx, dy, dz, front)[:3], 1) * MM * front[:, None]
        blob = lambda cx, cz, rx, rz: np.exp(-(((at[:, 0] - cx * MM) / (rx * MM)) ** 2 + ((z - cz * MM) / (rz * MM)) ** 2))
        # Lids
        for e in self.eyes:
            s = e.side
            lid_ = None if np.ndim(lid) == 0 and lid == 0 else np.broadcast_to(lid, len(at))
            here = (np.abs(at[:, 0] - e.iris[0]) < 0.03) & (np.abs(z - e.iris[1]) < 0.035)
            def move(turn, share=1.0):
                turn = np.where(here, turn, 0) * share
                return turned(p, e.middle, turn) - p
            shut = np.where(here, e.lids(at, 0.88, 0.14, lid_), 0)
            out[f"blink_{s}"] = move(shut)
            out[f"blink_mid_{s}"] = move(shut, 0.5) - 0.5 * out[f"blink_{s}"]
            # The skin over the closed lid is thin: the ball shows through it
            out[f"wide_{s}"] = move(e.lids(at, (0, -np.radians(9)), (0, -np.radians(2)), lid_))
            out.setdefault("look_up", 0), out.setdefault("look_down", 0), out.setdefault("look_left", 0), out.setdefault("look_right", 0)
            out["look_up"] = out["look_up"] + move(e.lids(at, (0, -np.radians(11)), (0, np.radians(4)), lid_))
            out["look_down"] = out["look_down"] + move(e.lids(at, (0.34, np.radians(3)), (0, -np.radians(5.5)), lid_))
            around = blob(e.iris[0] / MM, e.iris[1] / MM, 13, 7) * (e.inside(at) > -0.004)
            for way, sign in (("look_left", 1), ("look_right", -1)):
                out[way] = out[way] + vec(0.7 * sign * around, -0.25 * around * smooth(-0.006, 0.006, (at[:, 0] - e.iris[0]) * sign), 0)
            def clear(moved, before=0):
                """Skin that is lifted runs into the ball, which bulges forward there: keep in front of it. before: what another shape has done already."""
                way = p + before + moved - e.middle
                far, need = np.linalg.norm(way, axis=1), np.minimum(np.linalg.norm(p - e.middle, axis=1), e.size + 1.0 * MM)
                return moved + way * (np.where(here & (p[:, 1] < e.middle[1]), np.maximum(need / np.maximum(far, 1e-6) - 1, 0), 0))[:, None]
            squint = move(e.lids(at, 0.10, 0.28, lid_))
            bag = blob(e.iris[0] / MM, e.iris[1] / MM - 11, 14, 6)
            out[f"squint_{s}"] = clear(squint + vec(0, -0.6 * bag, 1.4 * bag))
            # Cheeks
            cx, cz = e.iris[0] / MM + 4 * e.out, (e.iris[1] / MM) * 0.42 + (self.mouth / MM) * 0.58
            puff = blob(cx, cz, 15, 14)
            top = blob(e.iris[0] / MM + 3 * e.out, e.iris[1] / MM - 15, 17, 9)
            out[f"cheek_{s}"] = clear(vec(0.7 * e.out * puff, -2.2 * puff - 1.0 * top, 2.6 * puff + 2.6 * top) + 0.5 * move(e.lids(at, 0.0, 0.30, lid_)), out[f"squint_{s}"])
            # Brows
            bx, bz = k.brows[s][0], k.brows[s][1]
            inner, outer = blob(bx[0], bz[0], 11, 13), blob(bx[1], bz[1], 14, 14)
            mid = blob((bx[0] + bx[1]) / 2, (bz[0] + bz[1]) / 2 + 1, 15, 14)
            out[f"brow_up_{s}"] = vec(0, -0.4 * mid, 2.4 * inner + 4.0 * mid + 3.0 * outer) * (1 - 0.0) + move(e.lids(at, (0, -np.radians(2.5)), 0, lid_))
            out.setdefault("brow_down", 0), out.setdefault("brow_worried", 0)
            out["brow_down"] = out["brow_down"] + vec(-2.3 * e.out * inner - 0.8 * e.out * mid, -1.1 * inner - 0.5 * mid, -4.3 * inner - 3.0 * mid - 0.4 * outer) + 0.6 * move(e.lids(at, (0.07, 0), 0.04, lid_))
            out["brow_worried"] = out["brow_worried"] + vec(-1.5 * e.out * inner, -0.7 * inner, 5.4 * inner + 0.6 * mid - 1.8 * outer) + 0.6 * move(e.lids(at, (0.06, 0), 0, lid_))
        # Mouth. u: 0 in the middle, 1 at a corner
        H = self.half / MM
        u = np.clip(np.abs(x) / self.half, 0, 1)
        past = np.exp(-(np.clip(np.abs(x) - self.half, 0, 1) / (16 * MM)) ** 2)
        zone = lambda up, down: np.exp(-(np.where(h > 0, h / (up * MM), h / (down * MM))) ** 2) * past
        sign = np.sign(x)
        ease = u * u * (3 - 2 * u)
        lipz = zone(9, 11)
        on_up, on_low = (~low) * 1.0, low * 1.0
        corner = np.exp(-(((np.abs(x) - self.half) / (11 * MM)) ** 2 + (h / (11 * MM)) ** 2))
        half_l, half_r = smooth(-3 * MM, 5 * MM, x), smooth(3 * MM, -5 * MM, x)
        for s, half, o in (("L", half_l, 1), ("R", half_r, -1)):
            wide = zone(13, 13)
            nl = blob(self.mid / MM + o * (H + 6), self.mouth / MM + 15, 11, 14)  # the fold beside the nose is pushed up and out
            smile = vec(o * 6.5 * ease * wide, 3.8 * ease * wide, 7.4 * u ** 2.2 * wide) + vec(o * 2.6 * nl, -2.2 * nl, 4.4 * nl)
            thin = vec(0, 0.8, 0) * (zone(6, 8) * (1 - 0.6 * u))[:, None]
            out[f"smile_{s}"] = (smile * k.smile + thin) * half[:, None]
            wing = blob(k.nose[0] + o * 15, k.nose[1] - 3, 7, 9)
            lift = blob(self.mid / MM + o * 0.52 * H, self.mouth / MM + 7, 12, 10) * on_up
            fold = blob(k.nose[0] + o * 21, k.nose[1] + 2, 9, 13)
            out[f"sneer_{s}"] = vec(o * 0.8 * wing, -0.8 * fold, 2.6 * wing + 3.2 * lift + 2.6 * fold)
        out["frown"] = vec(sign * 0.6 * corner, 1.0 * corner, -5.4 * u ** 2 * zone(10, 13)) + vec(0, -1.2, 1.4) * (blob(self.mid / MM, k.chin + 14, 13, 8) + 0)[:, None]
        # Lips pressed together and rolled in a little
        roll = zone(5, 6)
        out["press"] = vec(0, 1.7 * roll * (1 - 0.4 * u), np.where(low, 1.4, -1.4) * zone(8, 9) * (1 - u ** 2)) + vec(0, 0, 0)
        out["stretch"] = vec(sign * 4.0 * ease * zone(13, 14), 2.0 * ease * zone(13, 14), np.where(low, -1.8, 0.6) * zone(6, 8) * (1 - u ** 2) + 0.6 * u ** 2 * lipz)
        pout = zone(10, 11) * (1 - 0.55 * u)
        out["round"] = vec(-sign * 8.5 * ease * zone(15, 16), -5.0 * pout - 2.5 * ease * lipz, np.where(low, -1.4, 0.4) * zone(6, 7) * (1 - u ** 2.5))
        out["funnel"] = vec(-sign * 5.0 * ease * zone(14, 15), -4.4 * pout, np.where(low, -3.4, 2.0) * zone(8, 9) * (1 - u ** 3))
        out["lip_up"] = vec(0, 0.3 * on_up * lipz, on_up * 3.0 * zone(9, 9) * (1 - u ** 2.5))
        out["tuck"] = vec(0, on_low * 3.2 * zone(5, 7) * (1 - u ** 2), on_low * 2.4 * zone(6, 9) * (1 - u ** 2) + on_up * 0.8 * zone(8, 8) * (1 - u ** 2))
        out["lower_down"] = vec(0, 0.4 * on_low * lipz, -on_low * 3.2 * zone(9, 10) * (1 - u ** 2.5))
        return {s: out[s] for s in SHAPES}


# --- Parts that the sculpt does not have ----------------------------------------------------------------------------

def grid(points):
    """(rows, columns, 3) points to a triangle list."""
    r, c = points.shape[:2]
    i = np.arange(r * c).reshape(r, c)
    return np.concatenate([np.stack([i[:-1, :-1], i[1:, :-1], i[1:, 1:]], -1).reshape(-1, 3), np.stack([i[:-1, :-1], i[1:, 1:], i[:-1, 1:]], -1).reshape(-1, 3)])


def facing_out(v, f, away):
    """Turn triangles so that they face away from a point (or towards it, if away is negative)."""
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    return f


def smooth_normals(v, f):
    return sculpt.normals(v, f)


# The picture for eyes and mouth: the eye in the middle, swatches below. (u, v) of the middles of the swatches, v up
TOOTH, GUM, TONGUE, DARK = (0.10, 0.045), (0.35, 0.045), (0.60, 0.045), (0.85, 0.045)
EYE_AT, EYE_R = (0.5, 0.55), 0.42  # the picture shows the ball up to 90 degrees from the pupil


def eye_ball(eye, iris, rows, columns):
    """Vertices, normals, triangles, uvs. The rings lie closer together towards the cornea."""
    a = np.pi * 0.56 * np.linspace(0, 1, rows) ** 1.15
    b = np.linspace(0, 2 * np.pi, columns + 1)
    aa, bb = np.meshgrid(a, b, indexing="ij")
    way = np.stack([np.sin(aa) * np.cos(bb), -np.cos(aa), np.sin(aa) * np.sin(bb)], -1)
    edge = np.arcsin(iris / eye.size)
    bulge = 0.35 * MM * np.clip(1 - (aa / (edge * 1.1)) ** 2, 0, 1)
    v = eye.middle + way * (eye.size + bulge)[..., None]
    uv = np.stack([EYE_AT[0] + EYE_R * aa / (np.pi / 2) * np.cos(bb), EYE_AT[1] + EYE_R * aa / (np.pi / 2) * np.sin(bb)], -1)
    f = grid(v)
    v, way, uv = v.reshape(-1, 3), way.reshape(-1, 3), uv.reshape(-1, 2)
    ok = np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1) > 1e-13
    f = f[ok]
    wrong = (np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]) * way[f[:, 0]]).sum(1) < 0
    f[wrong] = f[wrong][:, ::-1]
    return v, way, f, uv[f]


def eye_picture(marks, eye, size=1024, blind=False):
    noise = Noise(9)
    y, x = np.mgrid[:size, :size]
    u, w = (x + 0.5) / size, 1 - (y + 0.5) / size
    dx, dy = (u - EYE_AT[0]) / EYE_R, (w - EYE_AT[1]) / EYE_R
    away, turn = np.hypot(dx, dy) * np.pi / 2, np.arctan2(dy, dx)
    edge = np.arcsin(marks.iris_size * MM / eye.size)
    r = away / edge  # 1 at the rim of the iris
    ring = np.stack([np.cos(turn), np.sin(turn)], -1)
    look = lambda p, scale, n=3, seed=0: noise((p + seed).reshape(-1, 3).astype(np.float32), scale, n).reshape(size, size)
    fibre = look(np.dstack([ring, r * 0.30]), 0.055) * 0.55 + look(np.dstack([ring, r * 0.12]), 0.020, 2, 5) * 0.65
    base = np.array(marks.eye_colour)
    warm = np.exp(-((r - 0.42) / 0.13) ** 2) * (0.75 + 0.5 * fibre)
    iris = base * (1.0 + 0.42 * fibre)[..., None] * np.interp(r, [0.3, 0.5, 0.75, 1.0], [0.75, 1.15, 1.0, 0.62])[..., None]
    iris = iris * (1 - marks.eye_warm * warm[..., None]) + np.array([0.50, 0.36, 0.20]) * marks.eye_warm * warm[..., None]
    iris = iris * (1 - 0.72 * smooth(0.80, 1.02, r + 0.03 * fibre))[..., None]
    iris = iris * smooth(0.33, 0.385, r + 0.02 * fibre)[..., None] + 0.006
    # The white is never white: bluish near the iris, yellow and pink towards the corners, with fine veins
    white = np.array([0.66, 0.635, 0.615]) * (1 - 0.48 * smooth(1.2, 3.0, r))[..., None]  # hollow sockets get little light from the sides
    white = white * (1 - smooth(1.6, 3.2, r) * 0.45)[..., None] + np.array([0.46, 0.30, 0.27]) * (smooth(1.6, 3.2, r) * 0.45)[..., None]
    vein = np.abs(look(np.dstack([ring * 2.2, r * 0.55]), 0.42, 4, 3))
    veins = smooth(0.05, 0.0, vein) * smooth(1.5, 2.6, r) * (0.5 + 0.5 * smooth(-0.2, 0.4, look(np.dstack([dx * 3, dy * 3, 0 * dx]), 0.5, 2, 8)))
    white = white * (1 - 0.5 * veins[..., None] * np.array([0.15, 0.75, 0.75]))
    if blind:  # clouded over: the iris is only a paler ring in the milk
        milk = np.array([0.50, 0.52, 0.53]) * (1 + 0.10 * fibre)[..., None]
        iris = iris * 0.12 + milk * (0.80 + 0.12 * smooth(0.5, 0.2, r) - 0.22 * np.exp(-((r - 0.93) / 0.12) ** 2))[..., None]
        white = white * np.array([0.95, 0.84, 0.82])
    inside = smooth(1.05, 0.95, r)[..., None]
    colour = white * (1 - inside) + iris * inside
    band = w < 0.09
    for (cu, _), tone, rough in ((TOOTH, marks.teeth, 0.05), (GUM, (0.60, 0.30, 0.28), 0.12), (TONGUE, (0.60, 0.31, 0.30), 0.18), (DARK, (0.13, 0.035, 0.03), 0.1)):
        part = band & (np.abs(u - cu) < 0.125)
        colour[part] = (np.array(tone) * (1 + rough * look(np.dstack([u * 40, w * 40, 0 * u]), 0.5, 3))[..., None])[part]
    return np.clip(colour, 0, 1)


def arch(marks, shapes, t, setback, narrow=1.0):
    """Points along the row of teeth, seen from above. t: -1..1 from the right to the left end."""
    half, deep = 22.0 * narrow, 29.0
    return np.stack([shapes.mid / MM + half * np.sin(np.abs(t) * np.pi / 2) ** 0.95 * np.sign(t), marks.front + marks.lip_depth + setback + deep * (1 - np.cos(t * np.pi / 2)) ** 1.05], -1) * MM


def mouth_parts(marks, shapes, fine):
    """Teeth, gums, tongue and the dark behind them: [(v, n, f, uv, share of the jaw)]."""
    out = []
    centre = np.array([shapes.mid, (marks.front + 40) * MM, shapes.mouth])
    def part(points, uv, share, inwards=False, seen_from=None):
        shape = points.shape[:2]
        f, v = grid(points), points.reshape(-1, 3)
        c = centre if seen_from is None else np.asarray(seen_from)
        n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        out_ = (n * (v[f].mean(1) - c)).sum()
        if (out_ < 0) != bool(inwards):
            f = f[:, ::-1]
        # How much light gets here is kept in the height on the swatch: less with every step behind the front teeth
        deep = v[:, 1] / MM - (marks.front + marks.lip_depth)
        light = np.clip(1 - deep / 26, 0.0, 1) ** 1.6
        at = np.c_[np.full(len(v), uv[0]), 0.008 + 0.066 * light]
        out.append((v, smooth_normals(v, f), f, at[f], np.broadcast_to(share, shape).reshape(-1)))
    lip = shapes.mouth / MM
    # Widths of the teeth from the middle outwards, in mm, and how high each stands
    for upper in (True, False):
        widths = [8.4, 6.6, 7.6, 6.8, 6.6, 9.0] if upper else [5.3, 5.8, 6.6, 6.8, 7.0, 9.6]
        long = [0.0, 0.8, 0.1, 0.9, 1.3, 1.5] if upper else [0.2, 0.1, -0.2, 0.4, 0.7, 0.9]
        total = sum(widths)
        setback = 0.0 if upper else 2.0
        narrow = 1.0 if upper else 0.94
        sign = 1 if upper else -1
        bite = lip + (marks.bite if upper else marks.bite - 0.6)
        jaw = 0.0 if upper else 1.0
        height = 9.6 if upper else 8.4
        grow = (np.pi / 2 * 0.97)
        start = 0.0
        if fine:
            for wide, shorter in zip(widths, long):
                a, b = start / total, (start + wide) / total
                start += wide
                for side in (1, -1):
                    s = np.linspace(-1, 1, 5)
                    t = (a + b) / 2 + (b - a) / 2 * s * 0.965
                    at = arch(marks, shapes, side * t, setback, narrow)
                    way = arch(marks, shapes, side * (t + 0.01), setback, narrow) - arch(marks, shapes, side * (t - 0.01), setback, narrow)
                    normal = np.stack([way[:, 1], -way[:, 0]], 1) * side
                    normal /= np.linalg.norm(normal, axis=1, keepdims=True)
                    # Rows run from the gum over the front to the biting edge and a little up behind it
                    up = np.array([1.0, 0.72, 0.36, 0.10, 0.0, 0.05, 0.5])
                    thick = np.array([0.15, 0.95, 1.0, 0.70, 0.2, -1.2, -2.0])
                    rounded = 1 - 0.55 * np.abs(s) ** 3.2
                    edge = 0.9 * np.abs(s) ** 4 + shorter * 0.8
                    rows = []
                    for q, d in zip(up, thick):
                        z = bite + sign * (edge * (1 - q) + q * height)
                        p = at + normal * ((d * rounded if d > 0 else np.full(5, d)) * MM)[:, None]
                        rows.append(np.c_[p, np.full(5, 0) + z * MM])
                    part(np.array(rows), TOOTH, jaw)
        else:
            t = np.linspace(-1, 1, 15)
            at = arch(marks, shapes, t, setback - 0.7, narrow)
            part(np.array([np.c_[at, np.full(15, (bite + sign * q) * MM)] for q in (height, 0.6)]), TOOTH, jaw)
        t = np.linspace(-1, 1, 25 if fine else 11)
        gum = []
        for q, back in ((height - 2.0, 0.55), (height - 0.2, -0.7), (height + 3, -1.3), (height + 7, 0.5)):
            at = arch(marks, shapes, t, setback + back, narrow)
            scallop = 1.0 * np.abs(np.sin(np.linspace(-1, 1, len(t)) * np.pi * 6)) if q < height else 0
            gum.append(np.c_[at, np.full(len(t), 1) * (bite + sign * (q + scallop)) * MM])
        part(np.array(gum), GUM, jaw)
        lift = np.linspace(0, 1, 5)
    # Tongue: a flat cushion with a furrow, its tip behind the lower teeth
    r, c = (9, 9) if fine else (4, 5)
    s, t = np.meshgrid(np.linspace(0, 1, r), np.linspace(-1, 1, c), indexing="ij")
    wide = 17 * np.sqrt(np.clip(1 - (1 - np.minimum(s / 0.45, 1)) ** 2, 0.02, 1))
    top = lip - 3.5 + 3.5 * np.sin(np.minimum(s * 1.2, 1) * np.pi * 0.6) - 5.5 * np.abs(t) ** 3 - 1.2 * np.exp(-(t / 0.18) ** 2) - 3 * np.exp(-(s / 0.08) ** 2)
    part(np.stack([shapes.mid / MM + wide * t, marks.front + marks.lip_depth + 6.5 + 36 * s, top], -1) * MM, TONGUE, 1.0, seen_from=centre - [0, 0, 0.1])
    # The bag behind: opens to the front, sinks with the jaw below
    r, c = (7, 20) if fine else (5, 12)
    a, b = np.meshgrid(np.linspace(np.pi * 0.52, np.pi, r), np.linspace(0, 2 * np.pi, c + 1), indexing="ij")
    bag = np.stack([shapes.mid / MM + 27 * np.sin(a) * np.cos(b), marks.front + marks.lip_depth + 17 - 34 * np.cos(a), lip + 17 * np.sin(a) * np.sin(b)], -1) * MM
    part(bag, DARK, np.where(np.sin(b) < 0, np.clip(-np.sin(b) * 1.6, 0, 1), 0), inwards=True)
    return out


# --- Putting a face on -------------------------------------------------------------------------------------------------

def repaint(material, skin, shapes, eyes, marks, slot, paint):
    """What the picture painted on the closed, unmoving face and is wrong once it moves: the shadow between the lips, grey smears where the
    backdrop shone through, and lids without a line of lashes."""
    image = colour_image(material)
    size = image.size[0]
    pixels = np.empty(size * size * 4, np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(size, size, 4)[::-1].copy()
    c = skin.v[skin.f].mean(1)
    near = (skin.m == slot) & (np.abs(c[:, 0]) < 0.085) & (c[:, 1] < (marks.front + 75) * MM) & (c[:, 2] > (marks.chin - 5) * MM) & (c[:, 2] < marks.brow_top * MM)
    canvas = Canvas(size, skin.v, skin.n, skin.f[near], skin.uv[near])
    p, colour, is_skin = canvas.p, pixels[canvas.mask][:, :3].copy(), np.clip(pixels[canvas.mask][:, 3] * 2 - 1, 0, 1)

    # Spots with a wrong colour take the one around them
    if marks.mend:
        apart = np.min([np.hypot(p[:, 0] - x * MM, p[:, 2] - z * MM) - wide * MM for x, z, wide in marks.mend], axis=0)
        apart[p[:, 1] > (marks.front + 75) * MM] = 1
        spot, around = np.flatnonzero(apart < 0.6 * MM), np.flatnonzero((apart > 0.6 * MM) & (apart < 3 * MM))[::3]
        d, i = cKDTree(p[around]).query(p[spot], k=80)
        w = 1 / (d + 0.4 * MM) ** 2
        t = smooth(0.6 * MM, 0, apart[spot])[:, None]
        colour[spot] = colour[spot] * (1 - t) + (colour[around][i] * w[..., None]).sum(1) / w.sum(1)[:, None] * t
        is_skin[spot] = is_skin[spot] * (1 - t[:, 0]) + np.median(is_skin[around]) * t[:, 0]

    # Smears: too grey for skin, next to skin that is not. Brows, eyes and the mouth are left alone
    warm = (colour[:, 0] - colour[:, 2]) / np.maximum(colour[:, 0], 0.05)
    left_out = np.zeros(len(p), bool)
    for e in eyes:
        at = np.flatnonzero(e.here(p))
        left_out[at] |= e.inside(p[at]) < 3.5 * MM
        x = p[:, 0]
        brow = np.interp(x, e.brow[:, 0], e.brow[:, 1])
        left_out |= (x * e.out > 0.010) & (p[:, 2] > brow - 1.5 * MM) & (p[:, 2] < brow + 13 * MM)
    left_out |= (np.abs(p[:, 0] - shapes.mid) < shapes.half + 3 * MM) & (np.abs(p[:, 2] - shapes.mouth) < 0.014)
    beneath = (p[:, 2] < (marks.chin + 12) * MM) & (p[:, 2] > (marks.throat - 2) * MM) & (np.abs(p[:, 0]) < 0.034) & (p[:, 1] < (marks.front + 42) * MM) & marks.chin_dark
    left_out |= (np.abs(p[:, 0] - marks.nose[0] * MM) < 0.015) & (np.abs(p[:, 2] - (marks.nose[1] - 9) * MM) < 0.006)  # nostrils
    if marks.beard:
        left_out |= p[:, 2] < (marks.nose[1] - 2) * MM  # grey hair is no smear
    usual = np.median(warm[(is_skin > 0.6) & ~left_out])
    open_skin = (~left_out) & (p[:, 1] < (marks.front + 62) * MM) & (np.abs(p[:, 0]) < marks.cheek * MM)
    grey = colour.mean(1)
    pool = np.flatnonzero(open_skin & (is_skin > 0.8) & (warm > usual * 0.78))[::23]
    open_skin &= canvas.n[:, 1] < 0.1
    core = open_skin & (warm < usual * 0.62) & (grey > 0.16) | beneath & ((warm < usual * 0.62) | (grey < 0.30) | (is_skin < 0.4))
    if core.sum() > 100:
        far = np.full(len(p), 1.0)
        close = np.flatnonzero(~left_out & (p[:, 1] < (marks.front + 72) * MM) | beneath | core)
        with_way = np.c_[p, canvas.n * 5 * MM]  # what lies behind the skin faces another way
        far[close] = cKDTree(with_way[core][::5]).query(with_way[close], distance_upper_bound=0.004)[0]
        bad = np.flatnonzero(far < 3.2 * MM)
        near_, i = cKDTree(p[pool]).query(p[bad], k=60)
        w = 1 / (near_ + 1.5 * MM)
        tone = (colour[pool][i] * w[..., None]).sum(1) / w.sum(1)[:, None]
        need = smooth(3.2 * MM, 0.9 * MM, far[bad])
        # Keep the picture's fine grain, so that the mended place does not look wiped
        grain = np.clip(grey[bad] - canvas_blurred(canvas, grey, 4)[bad], -0.03, 0.03) * 0.8
        colour[bad] = colour[bad] * (1 - need[:, None]) + (tone + grain[:, None]) * need[:, None]
        is_skin[bad] = np.maximum(is_skin[bad], need)
        print(f"{material.name}: {(need > 0.5).sum() / len(p):.1%} of the face was smeared")

    # Lips
    h, u = p[:, 2] - shapes.lip_line(p[:, 0]), np.abs(p[:, 0] - shapes.mid) / shapes.half
    grey, share = colour.mean(1), smooth(1.02, 0.92, u) * (p[:, 1] < (marks.front + 35) * MM)
    fresh = colour.copy()
    for up in (True, False):
        side = (h > 0) == up
        tall = marks.lip_fat[0 if up else 1] * MM * np.sqrt(np.clip(1 - u ** 2, 0.05, 1))
        good = side & (np.abs(h) > 0.45 * tall) & (np.abs(h) < 0.95 * tall) & (u < 0.93) & (share > 0.5)
        dark = side & (np.abs(h) < 0.75 * tall + 0.3 * MM) & (share > 0)
        if good.sum() < 50 or not dark.any():
            continue
        bins = np.linspace(shapes.mid - shapes.half, shapes.mid + shapes.half, 13)
        gx, gc = p[good, 0], colour[good]
        middle = np.array([np.percentile(gc[(gx >= a) & (gx < b)], 62, axis=0) if ((gx >= a) & (gx < b)).sum() > 5 else [np.nan] * 3 for a, b in zip(bins, bins[1:])])
        # Towards the corners the shadow covers the whole lip: there, take the colour from further in
        bright = np.nanmax(middle.mean(1))
        middle[middle.mean(1) < 0.80 * bright] = np.nan
        known = ~np.isnan(middle[:, 0])
        middle = np.stack([np.interp(np.arange(12), np.flatnonzero(known), middle[known, k]) for k in range(3)], 1)
        tone = np.stack([np.interp(p[dark, 0], (bins[:-1] + bins[1:]) / 2, middle[:, k]) for k in range(3)], 1) * (np.array([0.86, 0.74, 0.74]) if up else np.array([1.0, 0.94, 0.94]))  # the upper lip faces down and is darker
        need = smooth(0.98, 0.72, grey[dark] / np.maximum(tone.mean(1), 1e-3)) * share[dark] * (0.8 if up else 1)
        need = need * smooth(0.75, 0.40, (np.abs(h[dark]) - 0.3 * MM) / tall[dark])  # no edge against the skin
        fresh[dark] = colour[dark] * (1 - need[:, None]) + (tone * 0.9 + colour[dark] * 0.1) * need[:, None]
    colour = fresh

    # Lids: skin instead of whatever was painted there, then the dark line at the roots of the lashes
    for e in eyes:
        at = np.flatnonzero(e.here(p))
        s = e.inside(p[at])
        x = p[at, 0]
        a, b = np.sort([e.ring[:, 0].min(), e.ring[:, 0].max()])
        across = np.clip((x - a) / (b - a), 0, 1)
        across = across if e.out > 0 else 1 - across  # 0 at the nose
        up = cKDTree(e.upper).query(p[at][:, [0, 2]])[0] <= cKDTree(e.lower).query(p[at][:, [0, 2]])[0]
        brow = np.interp(x, e.brow[:, 0], e.brow[:, 1])
        ring = np.where(up, (s < marks.lid_clean * MM) & (p[at, 2] < brow - 0.5 * MM), s < 2.2 * MM)
        clean = (is_skin[at] > 0.5) & (s > 4.5 * MM) & (s < 20 * MM) & (p[at, 2] < brow - 1.0 * MM)
        clean &= colour[at].mean(1) > np.percentile(colour[at][clean].mean(1), 45) if clean.any() else False
        if clean.sum() > 50:
            pool = at[clean][::7]
            d, i = cKDTree(p[pool]).query(p[at[ring]], k=40)
            w = 1 / (d + 2 * MM)
            tone = (colour[pool][i] * w[..., None]).sum(1) / w.sum(1)[:, None] * marks.lid_tone
            t = smooth(np.where(up[ring], marks.lid_clean, 2.2) * MM, np.where(up[ring], marks.lid_clean * 0.55, 1.0) * MM, s[ring])[:, None] * 0.85
            colour[at[ring]] = colour[at[ring]] * (1 - t) + tone * t
            is_skin[at[ring]] = np.maximum(is_skin[at[ring]], t[:, 0])
        line = np.where(up, np.exp(-(np.maximum(s, 0) / (np.interp(across, [0, 0.3, 0.8, 1], [0.15, 0.8, 1.25, 0.7]) * marks.lash_line * MM)) ** 2), 0.42 * np.exp(-(np.maximum(s - 0.4 * MM, 0) / (0.6 * MM)) ** 2) * smooth(0.1, 0.6, across))
        line = line * (s > -2 * MM) * marks.lash_dark
        colour[at] = colour[at] * (1 - line[:, None]) + np.array([0.10, 0.065, 0.055]) * line[:, None]
        if marks.crowd:  # in a crowd nothing is cut open, so the eye is painted on
            opening = s < -0.6 * MM
            q = (p[at[opening]][:, [0, 2]] - e.iris) / e.size
            away = np.linalg.norm(q, axis=1)
            q *= (np.arcsin(np.clip(away, 0, 1)) / np.maximum(away, 1e-6) / (np.pi / 2) * EYE_R)[:, None]
            u, w = ((q + EYE_AT) * len(paint)).astype(int).clip(0, len(paint) - 1).T
            colour[at[opening]] = paint[len(paint) - 1 - w, u] * np.interp(s[opening], [-4 * MM, -0.6 * MM], [0.85, 0.5])[:, None]
            is_skin[at[opening]] = 0
    pixels[canvas.mask, :3] = np.clip(colour, 0, 1)
    pixels[canvas.mask, 3] = 0.5 + 0.5 * is_skin
    replace_image(material, image, pixels, f"{material.name}_face")


def replace_image(material, image, pixels, label):
    """pixels: rows from the top, as repaint() has them."""
    size = len(pixels)
    fresh = bpy.data.images.new(image.name, size, size, alpha=True)
    fresh.alpha_mode = image.alpha_mode
    fresh.colorspace_settings.name = image.colorspace_settings.name
    fresh.pixels.foreach_set(pixels[::-1].astype(np.float32).ravel())
    path = rigging.WORK / f"{label}.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    fresh.filepath_raw, fresh.file_format = str(path), "PNG"
    fresh.save()
    fresh.pack()
    for n in material.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image == image:
            n.image = fresh


def thin_places(material, skin, marks, slot):
    """Ears and the wings of the nose let light through. Skin is no metal, so how thin it is fits into the channel that says what is metal."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    tree = material.node_tree
    split = next(n for n in tree.nodes if n.type == "SEPARATE_COLOR")
    image = split.inputs[0].links[0].from_node.image
    size = image.size[0]
    pixels = np.empty(size * size * 4, np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(size, size, 4)[::-1].copy()
    solid = BVHTree.FromPolygons(skin.v.tolist(), skin.f.tolist())
    c = skin.v[skin.f].mean(1) / MM
    nose = (np.hypot(c[:, 0] - marks.nose[0], c[:, 2] - marks.nose[1]) < 27) & (c[:, 1] < marks.front + 30)
    near = np.flatnonzero((skin.m == slot) & (nose | (np.abs(c[:, 0]) > 62)) & (c[:, 2] > marks.nose[1] - 35) & (c[:, 2] < marks.brow_top))
    if not len(near):
        return
    points = np.unique(skin.f[near])
    deep = np.full(len(skin.v), 20.0)
    for i in points:
        p, n = Vector(skin.v[i]), Vector(skin.n[i])
        hit = solid.ray_cast(p - n * 0.0006, -n, 0.02)
        if hit[0] is not None and hit[1].dot(n) < 0:
            deep[i] = (hit[3] + 0.0006) / MM
    canvas = Canvas(size, skin.v, skin.n, skin.f[near], skin.uv[near])
    through = (smooth(19, 7, deep)[skin.f[near][canvas.t]] * canvas.bary[canvas.mask]).sum(1)
    through = canvas_blurred(canvas, through, 5) * np.where(np.abs(canvas.p[:, 0]) < 0.04, 0.22, 0.7)  # ears far more than the nose
    colour = np.empty(size * size * 4, np.float32)
    colour_image(material).pixels.foreach_get(colour)
    is_skin = colour.reshape(size, size, 4)[::-1][canvas.mask][:, 3] * 2 - 1
    pixels[canvas.mask, 2] = np.where(is_skin > 0.3, through, pixels[canvas.mask, 2])
    replace_image(material, image, pixels, f"{material.name}_thin")
    print(f"{material.name}: light comes through {(through > 0.3).sum()} texels")


def canvas_blurred(canvas, values, width):
    from photo import canvas_blur
    return canvas_blur(canvas, values, width)


def colour_image(material):
    return next((n.image for n in material.node_tree.nodes if n.type == "TEX_IMAGE" and any(l.to_socket.name == "Base Color" for l in n.outputs["Color"].links)), None)


def eye_patch(material, skin, slot, pictures, largest=200):
    """Further off, eyes and mouth are drawn with the skin. Their pictures go small into free places on its texture: [(u, v, width)]."""
    from scipy import ndimage
    from PIL import Image as Picture
    tree = material.node_tree
    orm = next(n for n in tree.nodes if n.type == "SEPARATE_COLOR").inputs[0].links[0].from_node.image
    bumps = next(n for n in tree.nodes if n.type == "NORMAL_MAP").inputs["Color"].links[0].from_node.image
    maps = {}
    for label, image in (("face", colour_image(material)), ("thin", orm), ("flat", bumps)):
        size = image.size[0]
        pixels = np.empty(size * size * 4, np.float32)
        image.pixels.foreach_get(pixels)
        maps[label] = image, pixels.reshape(size, size, 4)[::-1].copy()
    size = len(maps["face"][1])
    mine = skin.m == slot
    used = Canvas(size, skin.v, skin.n, skin.f[mine], skin.uv[mine]).mask
    out = []
    for picture in pictures:
        used[[0, -1]] = True
        used[:, [0, -1]] = True
        room = ndimage.distance_transform_cdt(~used, metric="chessboard")
        y, x = np.unravel_index(room.argmax(), room.shape)
        half = min(int(room[y, x]) - 5, largest // 2)
        assert half >= 16, f"{material.name}: only {half} pixels are free for the eyes"
        wide = 2 * half
        small = np.array(Picture.fromarray((np.clip(picture, 0, 1) * 255).astype(np.uint8)).resize((wide, wide), Picture.LANCZOS), np.float32) / 255
        up = 1 - (np.arange(wide) + 0.5) / wide
        strip = up < 0.09
        small[strip] *= np.clip((up[strip] - 0.008) / 0.066, 0, 1)[:, None, None]
        there = slice(y - half, y + half), slice(x - half, x + half)
        maps["face"][1][there] = np.dstack([small, np.full((wide, wide), 0.5)])
        maps["thin"][1][there] = np.where(strip[:, None, None], (1, 0.55, 0, 1), (1, 0.18, 0, 1))
        maps["flat"][1][there] = (0.5, 0.5, 1, 1)
        used[y - half - 4:y + half + 4, x - half - 4:x + half + 4] = True
        out.append(((x - half) / size, 1 - (y + half) / size, wide / size))
        print(f"{material.name}: eyes in {wide} pixels")
    for label, (image, pixels) in maps.items():
        replace_image(material, image, pixels, f"{material.name}_{label}")
    return out


def skin_share(skin, materials):
    """How much of each point is skin, from the transparency of the colour texture."""
    out = np.zeros(len(skin.v))
    for slot, material in enumerate(materials):
        image = colour_image(material)
        faces = skin.m == slot
        if image is None or not faces.any():
            continue
        size = image.size[0]
        pixels = np.empty(size * size * 4, np.float32)
        image.pixels.foreach_get(pixels)
        alpha = pixels.reshape(size, size, 4)[..., 3]
        at = np.clip((skin.uv[faces].reshape(-1, 2) * size).astype(int), 0, size - 1)
        np.maximum.at(out, skin.f[faces].ravel(), np.clip(alpha[at[:, 1], at[:, 0]] * 2 - 1, 0, 1))
    return out


def build_face(skin, marks, bones, fine, hair_slot, slots, first_eyes=None):
    """Open eyes and mouth of a Skin that holds the whole figure. Returns the face, the rest of the body, and what the shapes need."""
    near, far = (FINE if fine else COARSE)
    hair = skin.m == hair_slot if hair_slot is not None else np.zeros(len(skin.f), bool)
    hairs = skin.take(hair) if hair.any() else None
    skin = skin.take(~hair)
    eyes = [Eye(marks, s, None, None) for s in "LR"]
    for e in eyes:
        e.deep = (marks.front + 45) * MM
    shapes = Shapes(marks, eyes)
    ahead = lambda p: p[:, 1] < (marks.front + 45) * MM

    def length(p):
        d = np.full(len(p), 1.0)
        close = ahead(p) & (np.abs(p[:, 0]) < 0.075) & (p[:, 2] > marks.chin * MM - 0.01) & (p[:, 2] < marks.brow_top * MM)
        d[close] = far * MM
        for e in eyes:
            here = np.flatnonzero(e.here(p))
            s = np.abs(e.inside(p[here]))
            d[here] = np.minimum(d[here], np.interp(s, [2 * MM, 10 * MM], [near * MM, far * MM]))
        h = np.hypot(p[:, 2] - shapes.lip_line(p[:, 0]), np.clip(np.abs(p[:, 0] - shapes.mid) - shapes.half, 0, None))
        here = close & (h < 0.012)
        d[here] = np.minimum(d[here], np.interp(h[here], [2 * MM, 10 * MM], [near * MM, far * MM]))
        return d
    fill_small_holes(skin, lambda p: ahead(p) & (p[:, 2] > marks.nose[1] * MM + 0.01) & (p[:, 2] < marks.brow_top * MM) & (np.abs(p[:, 0]) < 0.06))
    skin.refine(length)

    # Eyes
    rims = []
    for e in eyes:
        def value(p):
            s = np.full(len(p), 1.0)
            here = e.here(p)
            s[here] = e.inside(p[here])
            return s
        skin.cut(value, e.here)
        s = value(skin.v[skin.f].reshape(-1, 3)).reshape(-1, 3)
        c = value(skin.v[skin.f].mean(1))
        gone = (c < 0) & (s < 0.15 * MM).all(1)
        skin.f, skin.uv, skin.m = skin.f[~gone], skin.uv[~gone], skin.m[~gone]
        # Crumbs that hang inside or behind the opening
        part = connected_components(csr_matrix((np.ones(len(skin.f) * 2), (np.r_[skin.f[:, 0], skin.f[:, 1]], np.r_[skin.f[:, 1], skin.f[:, 2]])), shape=(len(skin.v),) * 2), directed=False)[1]
        count = np.bincount(part[skin.f[:, 0]], minlength=part.max() + 1)
        close = np.flatnonzero(e.here(skin.v) & (np.abs(value(skin.v)) < 8 * MM))
        small = np.isin(part[skin.f[:, 0]], np.unique(part[close])) & (count[part[skin.f[:, 0]]] < 400)
        skin.f, skin.uv, skin.m = skin.f[~small], skin.uv[~small], skin.m[~small]
        rim = open_edges(skin.f)
        rim = rim[(np.abs(value(skin.v[rim].reshape(-1, 3)).reshape(-1, 2)) < 0.2 * MM).all(1)]
        ids = np.unique(rim)
        e.settle(skin.v[ids])
        # Of several layers at the edge, the outermost counts
        q = skin.v[ids] - e.middle
        away = np.linalg.norm(q, axis=1)
        reach = e.size + 0.9 * MM
        # Pull the edge onto the ball, and the skin beside it along
        pull = np.where(away < reach * 1.25, reach - away, 0)
        # and even out what is left, so that the edge is a clean line
        push = q / away[:, None] * pull[:, None]
        tree = cKDTree(skin.v[ids])
        dist, i = tree.query(skin.v, k=min(4, len(ids)))
        weight = 1 / (dist + 1e-5)
        weight /= weight.sum(1, keepdims=True)
        skin.v = skin.v + (push[i] * weight[..., None]).sum(1) * smooth(9 * MM, 0, dist[:, 0])[:, None]
        # Nothing may stick through the ball
        q = skin.v - e.middle
        away = np.linalg.norm(q, axis=1)
        inside = (away < e.size + 0.5 * MM) & (q[:, 1] < 0)
        skin.v[inside] = e.middle + q[inside] / np.maximum(away[inside], 1e-9)[:, None] * (e.size + 0.5 * MM)
        rims.append(rim)
    for e, rim in zip(eyes, rims):
        ids = np.unique(rim)
        p = skin.v[ids]
        x = p[:, [0, 2]]
        up = cKDTree(e.upper).query(x)[0] <= cKDTree(e.lower).query(x)[0]
        def even(q, count=33):
            a, b = e.ring[:, 0].min(), e.ring[:, 0].max()
            knots = np.linspace(a, b, count)
            near_ = np.exp(-((knots[:, None] - q[:, 0]) / (1.3 * MM)) ** 2) + 1e-9
            return np.c_[knots, near_ @ q[:, 1:] / near_.sum(1, keepdims=True)]
        ends = p[[p[:, 0].argmin(), p[:, 0].argmax()]]
        e.edge_up, e.edge_low = even(np.concatenate([p[up], ends])), even(np.concatenate([p[~up], ends]))
        e.rim, e.rim_up = ids, dict(zip(ids, up))

    # Lids stand a little further open in the sculpt than in the picture, or the paint of the ball reaches over the edge
    lid = np.zeros(len(skin.v))
    for e in eyes:
        close = np.flatnonzero(e.here(skin.v))
        angle, up, low = e.angles(skin.v[close])
        lid[close] = np.where(angle > (up + low) / 2, 1, -1)
        for i, u in e.rim_up.items():
            lid[i] = 1 if u else -1
    lid_of = lambda p: lid
    def rest(p, side):
        for e in eyes:
            turn = np.where(e.here(p), e.lids(p, *marks.rest, side), 0)
            p = turned(p, e.middle, turn)
        return p
    before = [np.concatenate([e.edge_up, e.edge_low]) for e in eyes]
    skin.v = rest(skin.v, lid)
    moved = []
    for e in eyes:
        up = turned(e.edge_up, e.middle, e.lids(e.edge_up, *marks.rest, np.ones(len(e.edge_up))))
        low = turned(e.edge_low, e.middle, e.lids(e.edge_low, *marks.rest, -np.ones(len(e.edge_low))))
        moved.append((up, low))
    old = [(e.edge_up, e.edge_low) for e in eyes]
    for e, (up, low) in zip(eyes, moved):
        e.edge_up, e.edge_low = up, low

    # Mouth
    within = lambda p: ahead(p) & (np.abs(p[:, 0] - shapes.mid) < shapes.half) & (np.abs(p[:, 2] - shapes.mouth) < 0.02)
    on = skin.cut(lambda p: np.where(ahead(p), p[:, 2] - shapes.lip_line(p[:, 0]), 1.0), within)
    lid = np.r_[lid, np.zeros(len(skin.v) - len(lid))]
    # Points on the line are doubled: one for each lip
    ends = on & (np.abs(np.abs(skin.v[:, 0] - shapes.mid) - shapes.half) < 1.0 * MM)
    double = np.flatnonzero(on & ~ends)
    twin = np.full(len(skin.v), -1)
    twin[double] = len(skin.v) + np.arange(len(double))
    over = skin.v[:, 2] - shapes.lip_line(skin.v[:, 0])
    farthest = np.take_along_axis(over[skin.f], np.abs(np.where(on, 0, over)[skin.f]).argmax(1)[:, None], 1)[:, 0]
    low = farthest < 0
    index = skin.f[low]
    skin.f[low] = np.where(twin[index] >= 0, twin[index], index)
    lip = np.zeros(len(skin.v))
    close = ahead(skin.v) & (np.abs(skin.v[:, 0] - shapes.mid) < shapes.half + 0.01) & (np.abs(skin.v[:, 2] - shapes.mouth) < 0.03)
    lip[close] = np.where(skin.v[close, 2] > shapes.lip_line(skin.v[close, 0]), 1, -1)
    lip[double] = 1
    skin.v, skin.n, skin.w = (np.concatenate([a, a[double]]) for a in (skin.v, skin.n, skin.w))
    lid, lip = np.r_[lid, np.zeros(len(double))], np.r_[lip, -np.ones(len(double))]

    # The lips roll inwards, and the lids have an edge as thick as real ones
    edge = open_edges(skin.f)
    line = np.zeros(len(skin.v), bool)
    line[on.nonzero()[0]] = True
    line[twin[double]] = True
    edge = edge[line[edge].all(1)]
    corner_uv = np.zeros((len(skin.v), 2))
    corner_uv[skin.f.ravel()] = skin.uv.reshape(-1, 2)
    corner_m = np.zeros(len(skin.v), int)
    corner_m[skin.f.ravel()] = np.repeat(skin.m, 3)
    extra = []
    ids = np.unique(edge)
    if len(ids):
        p, side = skin.v[ids], np.where(lip[ids] == 0, 1, lip[ids])
        # Colour of the inside: that of the red of the lip a little away from the edge
        beside = np.zeros(len(ids), int)
        for up in (1, -1):
            pool = np.flatnonzero((lip == up) & (np.abs(np.abs(skin.v[:, 2] - shapes.lip_line(skin.v[:, 0])) - (marks.lip_fat[0] if up > 0 else marks.lip_fat[1]) * 0.45 * MM) < 1.3 * MM))
            pick = side == up
            beside[pick] = pool[cKDTree(skin.v[pool][:, [0, 2]]).query(p[pick][:, [0, 2]])[1]]
        u = np.clip(np.abs(p[:, 0] - shapes.mid) / shapes.half, 0, 1)
        full = np.sqrt(np.clip(1 - u ** 2, 0, 1))
        rows = [p]
        for back, out_ in ((1.3, 0.10), (3.0, 0.8), (4.6, 2.6), (5.4, 6.5)):
            rows.append(p + np.stack([-(p[:, 0] - shapes.mid) * 0.02 * back, back * MM * (0.35 + 0.65 * full), side * out_ * MM * full], 1))
        index = {i: k for k, i in enumerate(ids)}
        a, b = np.array([index[i] for i in edge[:, 0]]), np.array([index[i] for i in edge[:, 1]])
        count = len(ids)
        f = np.concatenate([np.concatenate([np.stack([b + r * count, a + r * count, a + (r + 1) * count], 1), np.stack([b + r * count, a + (r + 1) * count, b + (r + 1) * count], 1)]) for r in range(len(rows) - 1)])
        v = np.concatenate(rows)
        # A round lip: the normal turns from the skin's own to straight up or down
        turn = np.repeat(np.linspace(0, 1, len(rows)), count)[:, None]
        n = np.concatenate([skin.n[ids]] * len(rows)) * (1 - turn) + np.repeat(np.stack([0 * side, 0 * side - 0.3, -side], 1)[None], len(rows), 0).reshape(-1, 3) * turn
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        uv = np.tile(corner_uv[beside], (len(rows), 1))
        extra.append((v, n, f, uv[f], corner_m[beside[0]], np.tile(skin.w[ids], (len(rows), 1)), np.zeros(len(v)), np.tile(side, len(rows)) * np.repeat(1.0, len(v))))
    shade = []
    for e, rim in zip(eyes, rims):
        ids = np.unique(rim)
        p, up = skin.v[ids], np.array([e.rim_up[i] for i in ids])
        q = p - e.middle
        away = np.linalg.norm(q, axis=1, keepdims=True)
        side = np.where(up, 1.0, -1.0)
        # Into the opening: along the ball, away from the lid
        way = q / away
        into = np.cross(np.array([1.0, 0, 0]), way) * side[:, None]
        into /= np.maximum(np.linalg.norm(into, axis=1, keepdims=True), 1e-9)
        # at the corners the opening lies sideways
        x = (p[:, 0] - e.iris[0]) / (e.wide / 2)
        on_ball = lambda d, lift: e.middle + (lambda k: k / np.linalg.norm(k, axis=1, keepdims=True))(way + into * d * MM / e.size) * (e.size + lift * MM)
        rows = [p, p + (on_ball(0.25, 0.5) - p) * 0.55, on_ball(0.45, 0.02), on_ball(-1.8, 0.05)]
        index = {i: k for k, i in enumerate(ids)}
        a, b = np.array([index[i] for i in rim[:, 0]]), np.array([index[i] for i in rim[:, 1]])
        count = len(ids)
        strip = lambda rows: np.concatenate([np.concatenate([np.stack([b + r * count, a + r * count, a + (r + 1) * count], 1), np.stack([b + r * count, a + (r + 1) * count, b + (r + 1) * count], 1)]) for r in range(len(rows) - 1)])
        f, v = strip(rows), np.concatenate(rows)
        n = np.concatenate([skin.n[ids], (skin.n[ids] + into) / 2, into, into])
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        uv = np.tile(corner_uv[ids], (len(rows), 1))
        extra.append((v, n, f, uv[f], corner_m[ids[0]], np.tile(skin.w[ids], (len(rows), 1)), np.tile(side, len(rows)), np.zeros(len(v))))
        if fine:  # a soft shadow on the ball that goes with the lids
            deep = np.where(up, 5.2, 2.2) * np.clip(1.15 - np.abs(x), 0.25, 1)
            rows = [on_ball(-0.4, 0.45)] + [on_ball(d * deep, 0.0)[0] if False else e.middle + (lambda k: k / np.linalg.norm(k, axis=1, keepdims=True))(way + into * (d * deep * MM / e.size)[:, None]) * (e.size + 0.55 * MM) for d in (0.12, 0.45, 1.0)]
            f, v = strip(rows), np.concatenate(rows)
            strong = np.repeat([1.0, 0.95, 0.60, 0.0], count) * np.tile(np.where(up, 1.0, 0.55), len(rows))
            shade.append((v, np.tile(way, (len(rows), 1)), f, np.c_[strong, strong][f], np.tile(side, len(rows))))
    for v, n, f, uv, m, w, a, b in extra:
        skin.add(v, n, f, uv, m, w)
        lid, lip = np.r_[lid, a], np.r_[lip, b]
    return skin, hairs, eyes, shapes, lid, lip, shade, old


def strands_of(hairs):
    """Which hair each point belongs to."""
    f = hairs.f
    return connected_components(csr_matrix((np.ones(len(f) * 2), (np.r_[f[:, 0], f[:, 1]], np.r_[f[:, 1], f[:, 2]])), shape=(len(hairs.v),) * 2), directed=False)[1]


def chart(v, marks):
    """Where points lie on a face like all others, so that the game can draw wrinkles in the same places on each: the eyes at 0.25 and 0.75
    across, and from below the mouth at 0.2, the tip of the nose at 0.4, the eyes at 0.6, the brows at 0.72 and the hair at 1."""
    left, right = marks.iris["L"], marks.iris["R"]
    middle, half = (left[0] + right[0]) / 2, (left[0] - right[0]) / 2
    mouth = marks.lips[len(marks.lips) // 2][1]
    brow = np.mean([z for _, zs in marks.brows.values() for z in zs])
    heights = [marks.chin, mouth, marks.nose[1], (left[1] + right[1]) / 2, brow, marks.brow_top]
    x, z = v[:, 0] / MM, v[:, 2] / MM
    return np.c_[np.clip(0.5 + 0.25 * (x - middle) / half, 0, 1), 1 - np.interp(z, heights, [0.03, 0.2, 0.4, 0.6, 0.72, 1.0])]  # the exporter turns heights over, which this undoes


def to_head(v, w, marks, bones):
    """Everything above the chin goes with the head alone. Measured through the body, a chin near the chest is close to the collarbones too."""
    own = smooth((marks.chin - 8) * MM, (marks.chin + 14) * MM, v[:, 2])[:, None]
    return w * (1 - own) + np.eye(len(bones))[bones.index("head")] * own


def assemble(name, level, source, marks, rig, bones, materials, eyes_material, shade_material, hair_slot, fine, blind_material=None, patches=()):
    """Replace one level's object by a body and a face that carries the shapes."""
    whole = read(source, bones)
    whole.w = to_head(whole.v, whole.w, marks, bones)
    skin, hairs, eyes, shapes, lid, lip, shade, old = build_face(whole, marks, bones, fine, hair_slot, len(materials))
    soft = skin_share(skin, materials)
    # Wet lids and lips count as skin although the texture says otherwise
    for e in eyes:
        here = e.here(skin.v)
        soft[here] = np.maximum(soft[here], smooth(9 * MM, 5 * MM, np.abs(e.inside(skin.v[here]))))
    # Nor are the shaded folds of the face anything but skin. Helmet and hair begin further out
    x, y, z = (skin.v / MM).T
    brow = np.max([np.interp(x, e.brow[:, 0] / MM, e.brow[:, 1] / MM) for e in eyes], axis=0)
    middle = smooth(marks.cheek - 4, marks.cheek - 14, np.abs(x - shapes.mid / MM)) * smooth(marks.chin - 4, marks.chin + 6, z) * smooth(brow + 24, brow + 12, z) * smooth(marks.front + 62, marks.front + 44, y)
    mouth = (np.abs(skin.v[:, 0] - shapes.mid) < shapes.half + 0.006) & (np.abs(skin.v[:, 2] - shapes.mouth) < 0.014) & (skin.v[:, 1] < (marks.front + 45) * MM)
    soft[mouth] = 1
    if marks.beard:  # hair moves with the skin under it
        a, b = marks.beard
        soft = np.maximum(soft, smooth(a * MM, b * MM, skin.v[:, 2]) * (skin.v[:, 1] < (marks.front + 60) * MM) * (np.abs(skin.v[:, 0]) < 0.075))
    near_, i = cKDTree(skin.v).query(skin.v, k=48 if fine else 14)  # the border between skin and cloth is ragged in the picture
    w = np.clip(1 - near_ / (9 * MM), 0.02, 1)
    even = (soft[i] * w).sum(1) / w.sum(1)
    soft = np.where(mouth | (soft > 0.999) & (even > 0.9), 1, smooth(0.25, 0.85, even))
    # Rows inside the lips and lids move like the edge they grow from
    soft = np.maximum(soft, middle)
    under = smooth(marks.chin + 34, marks.chin + 20, z) * smooth(marks.cheek - 6, marks.cheek - 16, np.abs(x)) * smooth(marks.front + 66, marks.front + 46, y)  # in the shade of the chin the picture is dark
    share = shapes.jaw(skin.v, lip) * np.maximum(soft, under)
    head, jaw = bones.index("head"), bones.index("jaw")
    neck = bones.index("neck")
    skin.w[:, jaw] = share * (skin.w[:, head] + skin.w[:, neck])
    skin.w[:, [head, neck]] *= (1 - share)[:, None]
    moves = shapes.all(skin.v, lid, lip)
    guard = soft[:, None]
    moves = {s: d * guard for s, d in moves.items()}
    big = np.max([np.linalg.norm(d, axis=1) for d in moves.values()], axis=0) > 0.03 * MM
    active = (big | (share > 0.01))[skin.f].any(1) & (skin.m == 0)
    rest = skin.take(~active)
    used = np.unique(skin.f[active])
    face = skin.take(active)
    moves = {s: d[used] for s, d in moves.items()}
    slots = list(range(len(materials)))
    parts = [(face.v, face.n, face.f, face.uv, face.m, face.w, moves)]
    solid = lambda count, **bone: np.stack([np.full(count, bone[b]) if b in bone and np.ndim(bone[b]) == 0 else bone.get(b, np.zeros(count)) for b in bones], 1)
    none = lambda count: {s: np.zeros((count, 3)) for s in SHAPES}
    if hairs is not None and fine:
        which = strands_of(hairs)
        count = which.max() + 1
        root = np.zeros((count, 3))
        # The root of a ribbon is its widest end, which hair.py puts first
        first = np.unique(which, return_index=True)[1]
        root = (hairs.v[first] + hairs.v[np.minimum(first + 5, len(hairs.v) - 1)]) / 2
        root = hairs.v[first]
        side = np.zeros(count)
        shift, turn = np.zeros((count, 3)), np.zeros(count)
        axis = np.zeros(count, int)
        for k, (e, (up, low)) in enumerate(zip(eyes, old)):
            for mark, edge, new in ((1, up, e.edge_up), (-1, low, e.edge_low)):
                d, i = cKDTree(edge[:, [0, 2]]).query(root[:, [0, 2]])
                mine = (d < 4 * MM) & (np.abs(root[:, 2] - e.iris[1]) < 0.013) & (side == 0) & ((root[:, 2] > np.interp(root[:, 0], (up[:, 0] if up[0, 0] < up[-1, 0] else up[::-1, 0]), (up[:, 2] + low[:, 2]) / 2)) == (mark > 0))
                x = root[mine, 0]
                target = np.stack([x, np.interp(x, new[:, 0], new[:, 1]), np.interp(x, new[:, 0], new[:, 2])], 1)
                shift[mine], side[mine], axis[mine] = target - root[mine] + [0, -0.15 * MM, 0], mark, k
        lash = side != 0
        hairs.v = hairs.v + shift[which]
        root = root + shift
        d = shapes.all(hairs.v, 0, 0)
        by_root = shapes.all(hairs.v, side[which], 0, root[which])
        moves = {s: np.where(lash[which][:, None], by_root[s], d[s]) for s in SHAPES}
        parts.append((hairs.v, hairs.n, hairs.f, hairs.uv, np.full(len(hairs.f), hair_slot), solid(len(hairs.v), head=1.0), moves))
    eye_slot, shade_slot = len(materials), len(materials) + 1
    rows, columns = (11, 20) if fine else (7, 14)
    for e in eyes:
        v, n, f, uv = eye_ball(e, marks.iris_size * MM, rows, columns)
        parts.append((v, n, f, uv, np.full(len(f), shade_slot + 1 if e.side == marks.blind else eye_slot), solid(len(v), **{f"eye_{e.side}": 1.0}), none(len(v))))
    for v, n, f, uv, jaw_share in mouth_parts(marks, shapes, fine):
        parts.append((v, n, f, uv, np.full(len(f), eye_slot), solid(len(v), head=1 - jaw_share, jaw=jaw_share), none(len(v))))
    if not fine:  # drawn together with the skin
        for k, part in enumerate(parts[1:], 1):
            u, w, wide = patches[1 if part[4][0] == shade_slot + 1 else 0]
            parts[k] = (*part[:3], part[3] * wide + (u, w), np.zeros(len(part[2]), int), *part[5:])
    for v, n, f, uv, side in shade:
        parts.append((v, n, f, uv, np.full(len(f), shade_slot), solid(len(v), head=1.0), shapes.all(v, side, 0)))
    start = np.cumsum([0, *(len(q[0]) for q in parts)])
    cat = lambda i: np.concatenate([q[i] for q in parts])
    all_materials = [*materials, eyes_material, shade_material, blind_material]
    slot = cat(4)
    used = np.unique(slot)
    obj = rigging.make_mesh(f"{name}_FACE{level}", cat(0), np.concatenate([q[2] + s for q, s in zip(parts, start)]), cat(3), cat(1),
                            material_ids=np.searchsorted(used, slot), materials=[all_materials[i] for i in used])
    if fine:
        corners = obj.data.uv_layers.new(name="Chart", do_init=False)
        index = np.empty(len(obj.data.loops), int)
        obj.data.loops.foreach_get("vertex_index", index)
        corners.data.foreach_set("uv", chart(cat(0), marks)[index].astype(np.float32).ravel())
        obj.data.uv_layers.active_index = 0
    rigging.bind(obj, rig, bones, cat(5))
    obj.shape_key_add(name="Basis")
    for s in SHAPES:
        key = obj.shape_key_add(name=s, from_mix=False)
        key.value = 0
        key.data.foreach_set("co", (cat(0) + np.concatenate([q[6][s] for q in parts])).astype(np.float32).ravel())
    label = source.name
    bpy.data.objects.remove(source)
    used = np.unique(rest.m)
    body = rigging.make_mesh(label, rest.v, rest.f, rest.uv, rest.n, material_ids=np.searchsorted(used, rest.m), materials=[materials[i] for i in used])
    rigging.bind(body, rig, bones, rest.w)
    print(f"{obj.name}: {len(obj.data.polygons)} triangles, {len(obj.data.vertices)} points, eyes at {[tuple((e.middle / MM).round(1)) for e in eyes]}; {label}: {len(rest.f)}")
    return obj, eyes, shapes


def keep_islands(v, f, fine):
    """UVs for a coarser mesh. Simplifying pulls triangles across the seams of the texture, where they show whatever lies between two pieces.
    Here each triangle belongs to one piece, that of the finer triangle under its middle, and all its corners are looked up there."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    # Pieces: triangles that share a corner with the same place on the texture
    corner = np.c_[fine.f.ravel(), np.round(fine.uv.reshape(-1, 2) * 1e5).astype(int)]
    same = np.unique(corner, axis=0, return_inverse=True)[1].reshape(-1, 3)
    count = same.max() + 1
    piece = connected_components(csr_matrix((np.ones(len(same) * 2), (np.r_[same[:, 0], same[:, 1]], np.r_[same[:, 1], same[:, 2]])), shape=(count, count)), directed=False)[1][same[:, 0]]
    # The one that faces the same way: a flat triangle across a round shaft lies nearer to the dark inside of the boot than to its leather
    def facing(v, f):
        way = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        return np.c_[v[f].mean(1), 0.05 * way / np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-12)]
    of = cKDTree(facing(fine.v, fine.f)).query(facing(v, f))[1]
    uv = np.zeros((len(f), 3, 2))
    for i in np.unique(piece[of]):
        mine, ids = np.flatnonzero(piece[of] == i), np.flatnonzero(piece == i)
        tree = BVHTree.FromPolygons(fine.v.tolist(), fine.f[ids].tolist())
        for t in mine:
            for k in range(3):
                at, _, j, _ = tree.find_nearest(Vector(v[f[t, k]]))
                a, b, c = fine.v[fine.f[ids[j]]]
                e, g, q = b - a, c - a, np.array(at) - a
                m = np.array([[e @ e, e @ g], [e @ g, g @ g]])
                s = np.linalg.solve(m + np.eye(2) * 1e-14, [e @ q, g @ q])
                ua, ub, uc = fine.uv[ids[j]]
                uv[t, k] = ua + (ub - ua) * s[0] + (uc - ua) * s[1]
    return uv, fine.m[of]


def in_sight(v, f, below):
    """Which triangles more than a stray ray of light can reach. Linings of boots and sleeves are never seen, but in few triangles they poke through what lies over them.
    Above the height `below` all of them stay."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
    way = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    way /= np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-12)
    centre = v[f].mean(1)
    rays = np.random.default_rng(3).normal(size=(40, 3))
    rays /= np.linalg.norm(rays, axis=1, keepdims=True)
    seen = centre[:, 2] > below
    for i in np.flatnonzero(~seen):
        start = Vector(centre[i] + way[i] * 4e-4)
        seen[i] = sum(tree.ray_cast(start, Vector(d), 0.6)[0] is None for d in rays * np.where(rays @ way[i] < 0, -1, 1)[:, None]) > 5
    print(f"{(~seen).sum()} of {len(f)} triangles are out of sight")
    return seen


def for_crowds(bare, marks):
    """The whole figure in few triangles. Head and body share them out separately, or the clothes with their many layers eat up the head."""
    from fast_simplification import simplify
    v, f = [], []
    height = bare.v[bare.f].mean(1)[:, 2] / MM - marks.chin
    for part, share in ((height > -30, 0.36), (height < -10, 0.64)):  # they overlap inside the collar
        ids, index = np.unique(bare.f[part], return_inverse=True)
        p, t = bare.v[ids], index.reshape(-1, 3)
        # Loose tufts cannot be simplified, only left out
        bit = connected_components(csr_matrix((np.ones(len(t) * 2), (np.r_[t[:, 0], t[:, 1]], np.r_[t[:, 1], t[:, 2]])), shape=(len(p),) * 2), directed=False)[1][t[:, 0]]
        area = np.linalg.norm(np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]), axis=1)
        t = t[np.bincount(bit, area)[bit] > 0.004 * area.sum()]
        ids, index = np.unique(t, return_inverse=True)
        few, tris = simplify(p[ids].astype(np.float32), index.reshape(-1, 3).astype(np.int32), target_count=int(marks.crowd * share))
        f.append(tris + sum(map(len, v)))
        v.append(few)
    return rigging.make_mesh("few", np.concatenate(v).astype(float), np.concatenate(f))


def lighter(obj, label, fine, rig, bones, weights, materials):
    """Finish a simplified copy of the whole figure: which way its triangles face, where they lie on the texture, and its weights."""
    v, f, _ = rigging.read_mesh(obj)
    bpy.data.objects.remove(obj)
    # Simplifying folds a few slivers over. Seen from behind they are drawn as the dark inside
    cross = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    over = (cross * smooth_normals(v, f)[f].mean(1)).sum(1) < 0
    f = np.where(over[:, None], f[:, ::-1], f)
    uv, slot = keep_islands(v, f, fine)
    out = rigging.make_mesh(label, v, f, uv, smooth_normals(v, f), material_ids=slot, materials=materials)
    rigging.bind(out, rig, bones, weights[cKDTree(fine.v).query(v)[1]])
    print(f"{label}: {len(f)} triangles, {over.sum()} slivers turned round")
    return out


def add_bones(rig, marks, eyes):
    rigging.only(rig)
    bpy.ops.object.mode_set(mode="EDIT")
    from mathutils import Vector
    hinge = np.array([0, *marks.hinge]) * MM
    tips = {"jaw": (hinge, np.array([0, marks.front + 8, marks.chin + 8]) * MM)}
    tips |= {f"eye_{e.side}": (e.middle, e.middle - [0, e.size, 0]) for e in eyes}
    for bone, (a, b) in tips.items():
        new = rig.data.edit_bones.new(bone)
        new.head, new.tail = Vector(a), Vector(b)
        new.align_roll(Vector((1, 0, 0)).cross((new.tail - new.head).normalized()))
        new.parent = rig.data.edit_bones["head"]
    bpy.ops.object.mode_set(mode="OBJECT")
    for bone in tips:
        rig.pose.bones[bone].rotation_mode = "QUATERNION"


def simple_material(name, colour, alpha=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    if isinstance(colour, Path):
        node = m.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(str(colour))
        m.node_tree.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.2
    else:
        bsdf.inputs["Base Color"].default_value = (*colour, 1)
        if alpha is not None:
            bsdf.inputs["Alpha"].default_value = alpha
            m.surface_render_method = "BLENDED"
    return m


def open_up(name):
    """Give the model that is loaded in Blender its face. Returns the objects to export besides those that were there."""
    if name not in MARKS:
        return []
    marks = MARKS[name]
    rig, near = bpy.data.objects[f"{name}_rig"], bpy.data.objects[f"{name}_LOD0"]
    materials = list(near.data.materials)
    hair_slot = next((i for i, m in enumerate(materials) if m.name == "hair"), None)
    bones = [b.name for b in rig.data.bones if b.name != "root"]
    # The second level starts again from the first, so that both have the same face
    whole = read(near, bones)
    bare = whole.take(whole.m != hair_slot) if hair_slot is not None else whole
    bare = bare.take(in_sight(bare.v, bare.f, (marks.chin - 40) * MM))
    middle = rigging.make_mesh("middle", bare.v, bare.f, bare.uv, bare.n, material_ids=bare.m, materials=[m for m in materials if m.name != "hair"])
    ahead = lambda v: smooth(marks.front + 60, marks.front + 40, v[:, 1] / MM) * smooth(marks.chin - 12, marks.chin, v[:, 2] / MM) * smooth(marks.brow_top + 12, marks.brow_top, v[:, 2] / MM) * (np.abs(v[:, 0]) < 0.075)
    old = bpy.data.objects[f"{name}_LOD1"]
    target = common.triangles(old) - 1600  # the openings, eyes and mouth come on top
    few = for_crowds(bare, marks) if marks.crowd else None
    bpy.data.objects.remove(old)
    rigging.reduce(middle, target, keep=0.85 * ahead(bare.v))
    plain = [m for m in materials if m.name != "hair"]
    lighter(middle, f"{name}_LOD1", bare, rig, bones, bare.w, plain)
    made = []
    if marks.crowd:  # as many are seen in the background: one skin with the painted eyes
        made.append(lighter(few, f"{name}_CROWD", bare, rig, bones, to_head(bare.v, bare.w, marks, bones), plain))
    bones += ["jaw", "eye_L", "eye_R"]
    brow = [Eye(marks, s, None, None) for s in "LR"]
    folder = rigging.WORK
    paint = eye_picture(marks, brow[0])
    path = save(folder / f"{name}_eyes.png", paint, limit=1024)
    eyes_material = simple_material("face_eyes", Path(path))
    blind_material = simple_material("face_eyes_blind", Path(save(folder / f"{name}_blind.png", eye_picture(marks, brow[0], blind=True), limit=512))) if marks.blind else None
    shade_material = simple_material("face_shade", (0.05, 0.015, 0.01), 0.5)
    shapes = Shapes(marks, brow)
    for e in brow:
        e.deep = (marks.front + 45) * MM
    repaint(materials[0], bare, shapes, brow, marks, 0, paint)
    thin_places(materials[0], bare, marks, 0)
    pictures = [paint] + ([eye_picture(marks, brow[0], blind=True)] if marks.blind else [])
    patches = eye_patch(materials[0], bare, 0, pictures)
    import json
    rig["eyes"] = json.dumps([[round(float(x), 6) for x in patch] for patch in patches])  # for crowds, src/characters/oneSkin.ts
    for level, fine in ((0, True), (1, False)):
        obj, eyes, _ = assemble(name, level, bpy.data.objects[f"{name}_LOD{level}"], marks, rig, bones, materials, eyes_material, shade_material, hair_slot, fine, blind_material, patches)
        made.append(obj)
        if level == 0:
            add_bones(rig, marks, eyes)
    far = bpy.data.objects[f"{name}_LOD2"]
    flat = read(far, bones)
    names = [g.name for g in far.vertex_groups]
    for bone, share in zip(bones, to_head(flat.v, flat.w, marks, bones).T):
        if bone in names:
            for i, k in enumerate(share):
                far.vertex_groups[bone].add([i], float(k), "REPLACE")
    rig["face"] = 1
    return made


# --- Pictures to judge by ------------------------------------------------------------------------------------------------

def sheet(name, poses, views=((0, 2), (38, 4), (88, 2)), level=0, size=360, clay=False, half=0.085, samples=24, at=None, out="shapes"):
    """poses: [{shape: strength, "jaw": degrees, "look": (left, up) in degrees}]. One row per view, one column per pose."""
    from mathutils import Matrix, Quaternion
    from PIL import Image, ImageDraw
    marks = MARKS[name]
    scene = bpy.context.scene
    face, body, rig = bpy.data.objects[f"{name}_FACE{level}"], bpy.data.objects[f"{name}_LOD{level}"], bpy.data.objects[f"{name}_rig"]
    for o in scene.objects:
        o.hide_render = o not in (face, body)
    scene.render.engine, scene.cycles.samples, scene.cycles.use_denoising, scene.view_settings.view_transform = "CYCLES", samples, True, "Standard"
    scene.render.use_persistent_data = False
    scene.world = scene.world or bpy.data.worlds.new("world")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.6, 0.7, 0.85, 1)
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.55
    if "sheet_sun" not in bpy.data.objects:
        sun = bpy.data.objects.new("sheet_sun", bpy.data.lights.new("sheet_sun", "SUN"))
        sun.data.energy, sun.data.angle, sun.rotation_euler = 2.6, 0.2, np.radians([48, 0, -32])
        scene.collection.objects.link(sun)
        camera = bpy.data.objects.new("sheet_camera", bpy.data.cameras.new("sheet_camera"))
        scene.collection.objects.link(camera)
    sun, camera = bpy.data.objects["sheet_sun"], bpy.data.objects["sheet_camera"]
    sun.hide_render = False
    scene.camera = camera
    if clay:
        plain = bpy.data.materials.new("clay")
        for o in (face, body):
            for i, m in enumerate(o.data.materials):
                if m.name not in ("face_eyes",):
                    o.data.materials[i] = plain
    scene.render.resolution_x = scene.render.resolution_y = size
    at = np.array(at if at else (0, marks.front + 40, (marks.chin + marks.brow_top) / 2 + 4)) * MM
    whole = Image.new("RGB", (size * len(poses), size * len(views)))
    ink = ImageDraw.Draw(whole)
    turns = {b: np.array(rig.data.bones[b].matrix_local.to_3x3()) for b in ("jaw", "eye_L", "eye_R")}
    for i, pose in enumerate(poses):
        for key in face.data.shape_keys.key_blocks[1:]:
            key.value = pose.get(key.name, 0)
        for s in "LR":  # the lid runs over the ball, not through it
            b = pose.get(f"blink_{s}", 0)
            face.data.shape_keys.key_blocks[f"blink_mid_{s}"].value = 4 * b * (1 - b)
        side, up = np.radians(pose.get("look", (0, 0)))
        for b, q in (("jaw", Quaternion((1, 0, 0), np.radians(pose.get("jaw", 0)))), *((f"eye_{s}", Quaternion((0, 0, 1), side) @ Quaternion((1, 0, 0), -up)) for s in "LR")):
            r, turn = turns[b], np.array(q.to_matrix())
            # the turn is given in model space: +x to the left, z up
            rig.pose.bones[b].rotation_quaternion = Matrix((r.T @ turn @ r).tolist()).to_quaternion()
        for j, (azimuth, height) in enumerate(views):
            a, e = np.radians([azimuth, height])
            back = np.array([np.sin(a) * np.cos(e), -np.cos(a) * np.cos(e), np.sin(e)])
            right = np.cross([0, 0, 1], back)
            right /= np.linalg.norm(right)
            above = np.cross(back, right)
            where = at + back * 0.9
            camera.matrix_world = Matrix([[*np.stack([right, above, back])[:, k], where[k]] for k in range(3)] + [[0, 0, 0, 1]])
            camera.data.sensor_width, camera.data.lens = 36, 36 * 0.9 / (2 * half)
            camera.data.clip_start = 0.05
            scene.render.filepath = str(common.RENDERS / "faces" / f"_{name}_{out}.png")
            bpy.ops.render.render(write_still=True)
            whole.paste(Image.open(scene.render.filepath).convert("RGB"), (i * size, j * size))
        ink.text((i * size + 6, 6), " ".join(f"{k} {v}" for k, v in pose.items()) or "rest", fill=(255, 255, 0))
    path = common.RENDERS / "faces" / f"{name}_{out}.jpg"
    whole.save(path, quality=90)
    print(path)


if __name__ == "__main__":
    import json
    who = sys.argv[1]
    option = lambda key, other: json.loads(sys.argv[sys.argv.index(key) + 1]) if key in sys.argv else other
    kept = sculpt.CACHE / f"{who}_face.blend"
    if "--again" not in sys.argv:  # --again: only new pictures of the face as it is
        bpy.ops.wm.open_mainfile(filepath=str(sculpt.CACHE / f"{who}_model.blend"))
        open_up(who)
        bpy.ops.wm.save_as_mainfile(filepath=str(kept))
    else:
        bpy.ops.wm.open_mainfile(filepath=str(kept))
    if "--poses" in sys.argv:
        sheet(who, option("--poses", []), **option("--with", {}))
