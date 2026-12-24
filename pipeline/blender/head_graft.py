"""Puts a separately sculpted head on a sculpted dragon, because a sculpt of the whole body has too little detail left for the face.

The head comes as a bust with some neck, upright and symmetrical, facing -y. <head file>.marks.json next to it says, in the bust's
own coordinates: "eye" [x, y, z]; "mouth", points [y, z] along the lips from the front to the corner; "horns", lines of [x, y, z]
that must stay stiff; and, in the dragon's rest pose, "scale" and "eye_to" [y, z], where the eye goes.
"""
from types import SimpleNamespace

import bmesh
import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

import build_dragon as build
from dragon_skin import smoothstep

LAP = 0.035  # how far the new neck reaches down over the old one, in metres


def around(points, values, at, count=40):
    """Smooth average of the values known near each place."""
    far, near = cKDTree(points).query(at, k=count, workers=-1)
    share = np.exp(-(far / (far[:, -1:] / 1.8 + 0.02)) ** 2)
    return np.einsum("ij,ijk->ik", share / share.sum(1, keepdims=True), values[near])


def leaning(points, values, at, count=70):
    """Like around, but carries on the trend of the values beyond the last known points."""
    far, near = cKDTree(points).query(at, k=count, workers=-1)
    share = np.exp(-((far - far[:, :1]) / 0.12) ** 2)
    x = np.concatenate([np.ones((*near.shape, 1)), points[near] - at[:, None]], 2)
    left = np.einsum("nki,nk,nkj->nij", x, share, x) + np.diag([0, 1, 1, 1]) * 2e-3 * share.sum(1)[:, None, None]
    return np.linalg.solve(left, np.einsum("nki,nk,nkj->nij", x, share, values[near]))[:, 0]


def outline(across, up, bins=72):
    """Distance from the middle to the bare neck in every direction, reading under the spikes."""
    way = np.floor((np.arctan2(across, up) / (2 * np.pi) + 0.5) * bins).astype(int) % bins
    far = np.hypot(across, up)
    out = np.array([np.percentile(far[way == i], 35) if (way == i).any() else np.nan for i in range(bins)])
    known = np.flatnonzero(~np.isnan(out))
    out = np.interp(np.arange(bins), known, out[known], period=bins)
    return ndimage.gaussian_filter1d(out, 1.6, mode="wrap")


class Graft:
    def __init__(self, notes, joints, col):
        self.notes, self.scale = notes, notes["scale"]
        self.eye, self.eye_to = np.array(notes["eye"]), np.array([0, *notes["eye_to"]])
        a, b, c = (joints[col[f"neck_0{i}"]] for i in (1, 2, 3))
        self.cut, self.way = (b + c) / 2 * [0, 1, 1], (c - a) * [0, 1, 1]
        self.way = self.way / np.linalg.norm(self.way)
        self.up = np.array([0, -self.way[2], self.way[1]])
        self.up = self.up * np.sign(self.up[2])
        self.lips = self.place(np.array([[0, y, z] for y, z in notes["mouth"]]))[:, 1:]
        self.corner = self.lips[-1]

    def place(self, p):
        return (p - self.eye * [0, 1, 1]) * self.scale + self.eye_to

    def past(self, p):
        """How far up the neck a point is from the cut."""
        return (p - self.cut) @ self.way

    def above_lips(self, p):
        return p[:, 2] - np.interp(p[:, 1], self.lips[:, 0], self.lips[:, 1])

    def meet(self, v, body):
        """Bend the bust's neck to the size and shape of the body's where they meet, and tuck its edge under the body's skin."""
        t = self.past(v)
        ring = body[np.abs(self.past(body)) < 0.03]
        middle = self.cut + self.up * ((ring - self.cut) @ self.up).mean()
        flat = lambda p: ((p - middle)[:, 0], (p - middle) @ self.up)
        mine = v[np.abs(t) < 0.03]
        ratio = np.append(outline(*flat(ring)) / outline(*flat(mine)), 0)
        ratio[-1] = ratio[0]
        turn = (np.arctan2(*flat(v)) / (2 * np.pi) + 0.5) * (len(ratio) - 1) - 0.5
        ratio = np.interp(turn % (len(ratio) - 1), np.arange(len(ratio)), ratio)
        near = smoothstep(0.45, 0.02, t)
        grow = 1 + near * (ratio - 1) + 0.015 * smoothstep(0.10, 0.0, t) - 0.07 * smoothstep(0.0, -LAP, t)
        radial = (v - middle) - np.outer((v - middle) @ self.way, self.way)
        return v + radial * (grow - 1)[:, None]

    def stiffness(self, p):
        """1 where a point belongs to the skull, 0 on the neck. Horns and ears belong to the skull however far back they reach."""
        base = self.place(np.array([[0, 0.06, 0.10]]))[0]
        skull = smoothstep(-0.16, 0.10, (p - base) @ np.array([0, -0.94, 0.34]))
        return np.maximum(skull, self.along_lines(p, self.notes["horns"], 0.035, 0.055))

    def horn(self, p):
        """1 on the first line of "horns", which is the big horn itself. The rest are ears and spikes."""
        return self.along_lines(p, self.notes["horns"][:1], 0.028, 0.036)

    def along_lines(self, p, lines, full, none):
        """1 within one distance of the lines (in the sculpt's own units), fading to 0 at the other."""
        near = np.zeros(len(p))
        raw = (np.abs(p) * [1, 0, 0] + p * [0, 1, 1] - self.eye_to) / self.scale + self.eye * [0, 1, 1]
        for line in lines:
            line = np.array(line)
            a, d = line[:-1], np.diff(line, axis=0)
            u = np.clip(((raw[:, None] - a) * d).sum(2) / (d * d).sum(1), 0, 1)
            near = np.maximum(near, smoothstep(none, full, np.linalg.norm(raw[:, None] - a - u[..., None] * d, axis=2).min(1)))
        return near

    def jaw(self, p, lower):
        """How much each point follows the lower jaw. lower says which side of the lips it is on."""
        y, z = self.corner
        ahead = smoothstep(y + 0.13, y - 0.06, p[:, 1])
        below = np.where(p[:, 1] > y, z - p[:, 2], np.maximum(-self.above_lips(p), 0))
        clear = np.hypot(np.maximum(y - p[:, 1], 0), np.maximum(below, 0))
        return ahead * smoothstep(0.0, 0.07, clear) * lower

    def open_lips(self, mesh):
        """Cut the half head along the lips, so that the jaw can drop."""
        level = lambda v: v.co.z - np.interp(v.co.y, self.lips[:, 0], self.lips[:, 1])
        there = lambda v: v.co.y < self.corner[0] + 0.02 and abs(level(v)) < 0.15
        faces = [f for f in mesh.faces if all(there(v) for v in f.verts)]
        part = [*{v for f in faces for v in f.verts}, *{e for f in faces for e in f.edges}, *faces]
        height = {v: v.co.z for v in mesh.verts}
        for v in height:
            v.co.z = level(v)
        made = bmesh.ops.bisect_plane(mesh, geom=part, dist=2e-4, plane_co=(0, 0, 0), plane_no=(0, 0, 1))["geom_cut"]
        for v in mesh.verts:
            v.co.z += np.interp(v.co.y, self.lips[:, 0], self.lips[:, 1])
        edges = [e for e in made if isinstance(e, bmesh.types.BMEdge) and all(v.co.y <= self.corner[0] for v in e.verts)]
        bmesh.ops.split_edges(mesh, edges=edges)
        bmesh.ops.triangulate(mesh, faces=mesh.faces)

    def on_lips(self, v):
        return (v[:, 1] <= self.corner[0] + 1e-3) & (np.abs(self.above_lips(v)) < 1.5e-3)

    def lower_side(self, v, f):
        """1 for points of the split head that lie on the jaw's side of the lips, going by the triangles around them."""
        height, total = self.above_lips(v[f].mean(1)), np.zeros(len(v))
        for i in range(3):
            np.add.at(total, f[:, i], height)
        return (total < 0).astype(float)

    def rims(self, v, f):
        """The upper and lower lip of the half head: vertex numbers from the corner of the mouth to the front."""
        edge = np.sort(f[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), 1)
        edge, count = np.unique(edge, axis=0, return_counts=True)
        edge = edge[count == 1]
        rim = np.unique(edge[(np.abs(self.above_lips(v)[edge]) < 0.02).all(1) & (v[edge][:, :, 1] < self.corner[0] + 0.02).all(1) & (v[edge][:, :, 0] > 0).any(1)])
        lower = self.lower_side(v, f)[rim] > 0.5
        ends = rim[v[rim, 1].argmax()]
        order = lambda ids: ids[np.argsort(-v[ids, 1] + 1e-3 * (0.2 - v[ids, 0]) + np.where(v[ids, 0] < 0.3 * v[rim, 0].max(), 0.05 - 0.2 * v[ids, 0], 0))]
        return [np.r_[ends, order(rim[(lower == side) & (rim != ends)])] for side in (False, True)]

    def inside(self, v, f):
        """Gums, palate, floor and back wall of the mouth, teeth and a tongue, for the half head."""
        k, out, start = self.scale, SimpleNamespace(v=[], f=[], n=[], kind=[], lower=[], at=[]), len(v)
        front, back = self.lips[0, 0], self.corner[0]

        def add(verts, faces, normals, kind, lower):
            nonlocal start
            out.v.append(verts), out.f.append(faces + start), out.n.append(normals)
            out.kind.append(np.full(len(verts), kind)), out.lower.append(np.full(len(verts), float(lower)))
            start += len(verts)

        def sheet(grid, facing, lower):
            rows, cols = grid.shape[:2]
            i = np.arange(rows * cols).reshape(rows, cols)
            quads = np.stack([i[:-1, :-1], i[1:, :-1], i[1:, 1:], i[:-1, 1:]], -1).reshape(-1, 4)
            faces = np.r_[quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]]
            p = grid.reshape(-1, 3)
            n = np.cross(p[faces[:, 1]] - p[faces[:, 0]], p[faces[:, 2]] - p[faces[:, 0]])
            if (n @ facing).sum() < 0:
                faces = faces[:, ::-1]
            faces = faces[np.linalg.norm(n, axis=1) > 1e-10]
            add(p, faces, build.vertex_normals(p, faces), 0, lower)

        ends = []
        for ids, up in zip(self.rims(v, f), (1, -1)):
            rim = v[ids]
            centre = np.c_[np.zeros(len(rim)), np.clip(rim[:, 1], front + 0.09 * k, back), rim[:, 2]]
            t = np.array([0, 0.10, 0.22, 0.5, 1.0])
            lift = np.array([0, 0.004, 0.022, 0.036, 0.040]) * k * up
            grid = rim[:, None] * (1 - t[None, :, None]) + centre[:, None] * t[None, :, None]
            grid[..., 2] += lift * smoothstep(back + 0.01, back - 0.05, rim[:, 1])[:, None] + up * 0.0005
            sheet(grid, np.array([0, 0, -float(up)]), up < 0)
            ends.append(grid[0])
            walk = np.r_[0, np.cumsum(np.linalg.norm(np.diff(rim, axis=0), axis=1))]
            many = 11 if up > 0 else 10
            for j in range(many):
                s = (j + (0.75 if up > 0 else 0.35)) / many * walk[-1] * 0.94 + 0.06 * walk[-1]
                spot = np.array([np.interp(s, walk, rim[:, a]) for a in range(3)])
                mid = np.array([np.interp(s, walk, centre[:, a]) for a in range(3)])
                spot = spot + (mid - spot) / max(np.linalg.norm(mid - spot), 1e-6) * 0.011 * k
                if spot[0] < 0.004 * k:
                    continue
                share = s / walk[-1]
                tall = k * (0.014 + 0.012 * np.exp(-((share - 0.72) / 0.07) ** 2) + 0.004 * (j % 2)) * (1 if up > 0 else 0.85)
                wide = 0.0042 * k + 0.12 * tall
                angle = np.arange(5) * 2 * np.pi / 5
                foot = spot + np.c_[np.cos(angle), np.sin(angle), np.zeros(5)] * wide + [0, 0, up * 0.004 * k]
                bend = (spot - mid) * [1, 1, 0]
                tip = spot + [0, 0.10 * tall, -up * tall] + bend / max(np.linalg.norm(bend), 1e-6) * 0.10 * tall
                p = np.r_[foot, tip[None]]
                faces = np.array([[i, (i + 1) % 5, 5] for i in range(5)])
                if up > 0:
                    faces = faces[:, ::-1]
                add(p, faces, build.vertex_normals(p, faces), 3, up < 0)
        rows = np.linspace(0, 1, 4)[:, None, None]
        wall = ends[0] * (1 - rows) + ends[1] * rows
        wall[1:-1, :, 1] += 0.03 * k
        sheet(wall, np.array([0, -1.0, 0]), 0)
        out.lower[-1] = np.repeat([0.0, 0.2, 0.6, 1.0], 5)
        # Tongue
        along = np.linspace(0, 1, 9)
        y = back + 0.01 * k + along * (front + 0.045 * k - back - 0.01 * k)
        floor = np.interp(y, self.lips[:, 0], self.lips[:, 1]) - 0.034 * k * smoothstep(0, 0.25, along)
        half = 0.030 * k * np.sqrt(np.clip(1 - np.clip((along - 0.55) / 0.46, 0, 1) ** 2, 0, 1))
        turn = np.linspace(0, np.pi / 2, 5)
        grid = np.stack([np.sin(turn)[None] * half[:, None], np.repeat(y[:, None], 5, 1), floor[:, None] + 0.35 * half[:, None] * np.cos(turn)[None] + 0.004 * k * along[:, None] - 0.004 * k * np.sin(turn)[None]], -1)
        sheet(grid, np.array([0, 0, 1.0]), True)
        return SimpleNamespace(**{key: np.concatenate(x) for key, x in vars(out).items() if x})
