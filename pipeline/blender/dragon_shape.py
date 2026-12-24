"""Turn plate measurements into dragon geometry, using numpy only. build_dragon.py assembles, paints and rigs it.

World axes follow Blender: x is the dragon's left, -y is forwards, z is up. Everything is built on the +x side and mirrored.
"""
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.spatial import cKDTree
from skimage import measure


class Scale:
    """Plate pixels to metres."""

    def __init__(self, t):
        self.t = t
        self.k = t["length_m"] / (t["side_tail"] - t["side_nose"])

    def side(self, x, y, off=0.0):
        return np.array([off, x - self.t["side_feet_centre"], self.t["side_ground"] - y], float) * self.k

    def top(self, x, y, height_y):
        along = self.t["side_nose"] + (y - self.t["top_nose"]) - self.t["side_feet_centre"]
        return np.array([x - self.t["top_centre"], along, self.t["side_ground"] - height_y], float) * self.k


def smooth_min(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def round_cones(p, points, radii):
    """Distance to a chain of spheres joined by cones."""
    best = np.full(len(p), np.inf)
    for a, b, ra, rb in zip(points, points[1:], radii, radii[1:]):
        ab = b - a
        t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
        best = np.minimum(best, np.linalg.norm(p - a - t[:, None] * ab, axis=1) - (ra + (rb - ra) * t))
    return best


def curve(points, n):
    points = np.asarray(points, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points[:, :3], axis=0), axis=1))]
    return CubicSpline(s, points)(np.linspace(0, s[-1], n))


class Dragon:
    def __init__(self, traces):
        self.t = traces
        self.s = Scale(traces)
        k = self.s.k
        rows = np.array([[*self.s.side(x, y), h * k, w * k] for x, y, h, w in traces["spine"]])
        self.spine = curve(rows, 240)
        self.spine[:, 3:] = np.maximum(self.spine[:, 3:], 0.01)
        tangent = np.gradient(self.spine[:, 1:3], axis=0)
        self.tangent = tangent / np.linalg.norm(tangent, axis=1, keepdims=True)
        self.normal = np.c_[-self.tangent[:, 1], self.tangent[:, 0]]  # upwards, in the y-z plane
        self.arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(self.spine[:, 1:3], axis=0), axis=1))]
        self.bend = (np.gradient(self.tangent, axis=0) * self.normal).sum(1) / np.gradient(self.arc)
        self.tree = cKDTree(self.spine[:, 1:3])
        self.mouth = np.array([self.s.side(x, y) for x, y in traces["mouth"]])
        self.cones = self._build_cones()
        self.eyeball = self.eye()

    # Points and radii in metres -------------------------------------------------------------------------------------

    def limb(self, rows):
        pts = np.array([self.s.side(x, y, off) for x, y, off, _ in rows])
        return pts, np.array([r for *_, r in rows]) * self.s.k

    def wing_joints(self):
        return [self.s.top(*self.t[j]) for j in ("wing_shoulder", "wing_elbow", "wing_wrist")]

    def wing_height(self, xy):
        """Height of the wing sheet above the ground: a gentle arch along the span, sagging towards the back edge."""
        shoulder, elbow, wrist = self.wing_joints()
        x = np.abs(xy[..., 0])
        lift = np.interp(x, [shoulder[0], elbow[0], wrist[0], wrist[0] * 1.6, wrist[0] * 3], [shoulder[2], elbow[2], wrist[2], wrist[2] + 0.1, wrist[2] - 0.12])
        lead = np.interp(x, [shoulder[0], elbow[0], wrist[0], wrist[0] * 3], [shoulder[1], elbow[1], wrist[1], wrist[1] + 0.2])
        chord = np.clip(xy[..., 1] - lead, 0, None)
        return lift + 0.10 * np.sin(np.clip(chord / 1.7, 0, 1) * np.pi) - 0.07 * chord

    def on_wing(self, x, y):
        p = self.s.top(x, y, 0)
        p[2] = self.wing_height(p[:2])
        return p

    def fingers(self):
        return [curve([self.on_wing(x, y) for x, y in f], 40) for f in self.t["fingers"]]

    # Body -----------------------------------------------------------------------------------------------------------

    def body_coords(self, p):
        """Arc length along the spine, height above it, and nearest sample."""
        _, i = self.tree.query(p[:, 1:3])
        d = p[:, 1:3] - self.spine[i, 1:3]
        return self.arc[i], (d * self.normal[i]).sum(1), i

    def body_frame(self, p):
        """Distance past either end of the spine, height above it, and the half height and width there.

        Works between samples, so the skin has no steps in it.
        """
        _, i = self.tree.query(p[:, 1:3])
        step, at = self.arc[-1] / (len(self.arc) - 1), i.astype(float)
        for turn in range(4):  # Newton steps; away from a curved spine, samples lie closer together or further apart
            lo = np.minimum(at.astype(int), len(self.arc) - 2)
            f = (at - lo)[:, None]
            row = self.spine[lo] * (1 - f) + self.spine[lo + 1] * f
            normal = self.normal[lo] * (1 - f) + self.normal[lo + 1] * f
            tangent = self.tangent[lo] * (1 - f) + self.tangent[lo + 1] * f
            d = p[:, 1:3] - row[:, 1:3]
            if turn < 3:
                stretch = np.clip(1 - self.bend[lo] * (d * normal).sum(1), 0.35, 3)
                at = np.clip(at + (d * tangent).sum(1) / (step * stretch), 0, len(self.arc) - 1)
        return (d * tangent).sum(1), (d * normal).sum(1), row[:, 3], row[:, 4]

    def arc_at(self, p):
        """Distance along the spine from the head, without steps between samples."""
        _, i = self.tree.query(p[:, 1:3])
        return self.arc[i] + ((p[:, 1:3] - self.spine[i, 1:3]) * self.tangent[i]).sum(1)

    def _build_cones(self):
        """Every sphere-cone chain that is blended onto the body tube: region, joints, radii, blend width."""
        t, k, out = self.t, self.s.k, []

        def add(region, rows, blend):
            out.append((region, *self.limb(rows), blend))

        for region in ("foreleg", "hindleg"):
            add(region, t[region], 0.12)
            for blend, chain in t[f"{region}_muscle"]:
                add(region, chain, blend)
        for region, foot in (("foreleg", "forefoot"), ("hindleg", "hindfoot")):
            for toe in self.toes(foot):
                out.append((region, toe, np.array([8.0, 7.2, 5.2, 6.2, 3.4]) * k, 0.011))
        shoulder, elbow, wrist = self.wing_joints()
        root = shoulder + np.array([-12, -2, -6]) * k
        # Shoulder blade and the muscles that tie the wing to the chest and flank
        out.append(("tube", np.array([shoulder + np.array([-13, 16, -4]) * k, shoulder + np.array([-9, -4, -7]) * k]), np.array([10, 13]) * k, 0.07))
        out.append(("tube", np.array([shoulder + np.array([-2, -3, -6]) * k, self.s.side(486, 640, 25)]), np.array([9, 8]) * k, 0.06))
        out.append(("tube", np.array([shoulder + np.array([-3, 3, -4]) * k, self.s.side(560, 626, 24)]), np.array([8, 5]) * k, 0.06))
        out.append(("arm", np.array([root, shoulder, (shoulder + elbow) / 2, elbow]), np.array([15, 11, 9.5, 6.5]) * k, 0.09))
        out.append(("arm", np.array([elbow, elbow * 0.6 + wrist * 0.4, wrist]), np.array([6.8, 7.4, 5.6]) * k, 0.05))
        # Wing muscles: shoulder cap, biceps, the two forearm muscles, and the wrist knuckle
        at = lambda a, b, f, lift=(0, 0, 0): a + (b - a) * f + np.array(lift) * k
        out.append(("arm", np.array([at(root, shoulder, 0.2, (0, 0, 5)), at(shoulder, elbow, 0.35, (0, -1, 4))]), np.array([12, 7.5]) * k, 0.05))
        out.append(("arm", np.array([at(shoulder, elbow, 0.15, (0, -5, 0)), at(shoulder, elbow, 0.75, (0, -3.5, 1))]), np.array([8, 5.5]) * k, 0.03))
        out.append(("arm", np.array([at(elbow, wrist, 0.05, (-2, -2, 2)), at(elbow, wrist, 0.55, (-1.5, -2, 2))]), np.array([6.5, 4]) * k, 0.025))
        out.append(("arm", np.array([at(elbow, wrist, 0.10, (3.5, 2, 0)), at(elbow, wrist, 0.70, (2, 1.5, 0))]), np.array([5.5, 3]) * k, 0.025))
        out.append(("arm", np.array([wrist, at(wrist, elbow, 0.08)]), np.array([7.4, 6]) * k, 0.03))
        # The head is authored a little too wide, then squeezed, which gives it flatter cheeks than plain cones have.
        for region, chains in (("head", t["skull"]), ("jaw", t["jaw"])):
            for blend, chain in chains:
                add(region, chain, blend)
        # A raised collar of skin around the root of every horn
        for n, (*path, r) in enumerate(t["horns"] + t["frill"]):
            a, b = self.s.side(*path[0]), self.s.side(*path[1])
            way = (b - a) / np.linalg.norm(b - a)
            region, wide, blend = ("crest", 1.25, 0.05) if n < len(t["horns"]) else ("collar", 1.8, 0.018)
            out.append((region, np.array([a - way * r * k, a + way * r * 0.8 * k]), np.array([wide, 1.06]) * r * k, blend))
        return out

    def tube(self, p):
        along, up, h, w = self.body_frame(p)
        # Slightly squared cross-section, narrower towards the keel, as in the front view. The ends are rounded off.
        width = w * (1 - 0.18 * np.clip(-up / h, 0, 1))
        q = ((np.abs(p[:, 0]) / width) ** 2.3 + (np.abs(up) / h) ** 2.3 + (np.abs(along) / h) ** 2.3) ** (1 / 2.3)
        # A raised muscle ridge on both sides of the backbone, and ribs showing through the flank
        ridge = 0.012 * np.exp(-((p[:, 0] / w - 0.42) / 0.2) ** 2) * (up > 0)
        first, last, spacing = self.t["ribs"]
        x = p[:, 1] / self.s.k + self.t["side_feet_centre"] + up / self.s.k * 0.35  # slanting backwards towards the belly
        cage = np.clip(np.minimum(x - first, last - x) / 12, 0, 1) * np.exp(-((up / h + 0.05) / 0.45) ** 4)
        ribs = 0.009 * cage * (0.5 + 0.5 * np.cos(2 * np.pi * x / spacing))
        return (q - 1) * np.minimum(h, w) - ridge - ribs

    def regions(self, p):
        """Distance to each part of the body on its own. Used for skin weights and for choosing scale sizes."""
        out = {"tube": self.tube(p)}
        for region, points, radii, _ in self.cones:
            region = "head" if region in ("crest", "collar") else region
            out[region] = np.minimum(out.get(region, np.inf), self.cone(p, region, points, radii))
        return out

    def cone(self, p, region, points, radii):
        if region in ("head", "jaw"):
            squeeze = self.t["head_width"]
            return round_cones(p * [1 / squeeze, 1, 1], points, radii) * (0.5 + 0.5 * squeeze)
        return round_cones(p, points, radii)

    def blended(self, p):
        d = self.tube(p)
        for region, points, radii, blend in self.cones:
            d = smooth_min(d, self.cone(p, region, points, radii), blend)
        return d

    def distance(self, p):
        """Signed distance to the body, for x >= 0."""
        t, k = self.t, self.s.k
        d = self.blended(p)

        # The mouth is sculpted a little open so that both lips come out clean, and poses close it. Then nostrils and eyes.
        m = self.mouth
        line = np.interp(p[:, 1], m[:, 1], m[:, 2])
        inside = np.clip((m[-1, 1] - p[:, 1]) / 0.05, 0, 1)
        slit = np.maximum(np.abs(p[:, 2] - line) - 0.004 - 0.012 * inside ** 0.5, p[:, 1] - m[-1, 1])
        d = -smooth_min(-d, np.where(d > -0.10, slit, 1), 0.012)
        x, y, off, r = t["nostril"]
        d = -smooth_min(-d, np.linalg.norm(p - self.s.side(x, y, off), axis=1) - r * k, 0.012)
        centre, r = self.eyeball
        return -smooth_min(-d, np.linalg.norm(p - centre, axis=1) - r * 1.02, 0.012)

    def eye(self):
        """Centre and radius of the eyeball."""
        x, y, r = self.t["eye"]
        r *= self.s.k
        line = np.array([self.s.side(x, y, off) for off in np.linspace(4, 20, 200)])
        # Sunk in until about a third of the ball stands out from the skin
        return line[np.argmin(np.abs(self.blended(line) + 0.30 * r))], r

    def toes(self, foot):
        """Four toes per foot: three fanned forwards and a dew claw."""
        k = self.s.k
        (hx, hy, hoff, _), (tx, ty, toff, _) = self.t[foot]
        heel, tip = self.s.side(hx, hy, hoff), self.s.side(tx, ty, toff)
        ahead = tip - heel
        out = []
        for spread, reach in ((-0.62, 0.92), (-0.06, 1.08), (0.50, 0.95)):
            c, s = np.cos(spread), np.sin(spread)
            way = np.array([ahead[0] * c - ahead[1] * s, ahead[0] * s + ahead[1] * c, ahead[2]]) * reach
            # Arched over two knuckles
            out.append(np.array([heel + way * f + [0, 0, lift * k] for f, lift in ((0, 1), (0.36, 3.4), (0.64, 1.8), (0.86, 1.6), (1.1, -0.4))]))
        back = np.array([-0.55, -0.12, 0]) * np.linalg.norm(ahead) * 0.62
        base = heel + np.array([-2, 5, 2.5]) * k
        out.append(np.array([base + back * f + [0, 0, lift * k] for f, lift in ((0, 1), (0.36, 1.6), (0.64, 0.4), (0.86, -0.6), (1.1, -2.4))]))
        return out

    def body(self, voxel=0.009):
        """Marching-cubes mesh of the whole body: vertices, triangles. Only cells near the surface are computed finely."""
        wrist = self.wing_joints()[2]
        lo = np.array([0, self.spine[:, 1].min() - 0.75, -0.06])
        hi = np.array([wrist[0] + 0.15, self.spine[:, 1].max() + 0.05, max(self.spine[:, 2].max() + 0.45, wrist[2] + 0.2)])
        step = 4
        cells = np.ceil((hi - lo) / (voxel * step)).astype(int)

        def sample(ijk, size):
            points = lo + ijk * size
            with ThreadPoolExecutor(4) as pool:
                return np.concatenate(list(pool.map(self.distance, np.array_split(points, max(1, len(points) // 60000)))))

        coarse_index = np.stack(np.meshgrid(*[np.arange(c) for c in cells], indexing="ij"), -1).reshape(-1, 3) * step
        coarse = sample(coarse_index + (step - 1) / 2, voxel)
        field = coarse.reshape(cells).astype(np.float32).repeat(step, 0).repeat(step, 1).repeat(step, 2)
        near = coarse_index[np.abs(coarse) < voxel * step * 2.2]
        offsets = np.stack(np.meshgrid(*[np.arange(step)] * 3, indexing="ij"), -1).reshape(-1, 3)
        fine = (near[:, None] + offsets).reshape(-1, 3)
        field[tuple(fine.T)] = sample(fine, voxel)
        # Mirror the field, so the two halves join without a seam.
        full = np.concatenate([field[:0:-1], field])
        verts, faces, _, _ = measure.marching_cubes(full, 0)
        return verts * voxel + [-(len(field) - 1) * voxel, lo[1], lo[2]], faces[:, ::-1]

    # Hard parts -----------------------------------------------------------------------------------------------------

    @staticmethod
    def spike(path, radius, sides=8, rings=7, flatten=1.0, flat_axis=None, ridges=0, taper=0.75):
        """A tapering horn along a curved path."""
        c = curve(path, rings) if len(path) > 2 else np.linspace(path[0], path[1], rings)
        verts, faces = [], []
        ref = np.array([1.0, 0, 0]) if flat_axis is None else np.asarray(flat_axis, float)
        for i, p in enumerate(c[:-1]):
            tangent = c[min(i + 1, rings - 1)] - c[max(i - 1, 0)]
            tangent /= np.linalg.norm(tangent)
            u = ref - tangent * (ref @ tangent)
            u = u / np.linalg.norm(u) if np.linalg.norm(u) > 1e-4 else np.cross(tangent, [0, 0, 1.0])
            v = np.cross(tangent, u)
            t = i / (rings - 1)
            r = radius * (1 - t) ** taper
            if ridges:  # growth rings, fading towards the tip
                r *= 1 + 0.10 * (1 - t) * ((t * ridges) % 1 - 0.5)
            for j in range(sides):
                a = 2 * np.pi * j / sides
                verts.append(p + r * (np.cos(a) * u * flatten + np.sin(a) * v))
        verts.append(c[-1])
        for i in range(rings - 2):
            for j in range(sides):
                a, b = i * sides + j, i * sides + (j + 1) % sides
                faces += [(a, b, b + sides), (a, b + sides, a + sides)]
        base = (rings - 2) * sides
        faces += [(base + j, base + (j + 1) % sides, len(verts) - 1) for j in range(sides)]
        return np.array(verts), np.array(faces)

    def spikes(self):
        """Horns, frill, back spines, claws and spurs for one side, as (vertices, faces, kind)."""
        t, k = self.t, self.s.k
        out = []
        for *path, r in t["horns"]:
            out.append((*self.spike([self.s.side(*p) for p in path], r * k, 10, 24, ridges=9, taper=0.55), "horn"))
        for a, b, r in t["frill"]:
            a, b = self.s.side(*a), self.s.side(*b)
            out.append((*self.spike([a, (a + b) / 2 + [0, 0, 0.8 * k], b], r * k, 7, 6), "horn"))
        for a, b, r in t["elbow_spurs"]:
            out.append((*self.spike([self.s.side(*a), self.s.side(*b)], r * k, 7, 6), "horn"))
        for foot in ("forefoot", "hindfoot"):
            for toe in self.toes(foot):
                way = (toe[-1] - toe[-2]) * [1, 1, 0]
                way /= np.linalg.norm(way)
                a = toe[-1] - way * 1.5 * k + [0, 0, 0.6 * k]
                out.append((*self.spike([a, a + way * 5 * k + [0, 0, 1.2 * k], a + way * 11.5 * k + [0, 0, -2.8 * k]], 3.3 * k, 8, 8), "claw"))
        thumb = [self.wing_joints()[2], *(self.on_wing(*p) for p in t["thumb"][1:])]
        out.append((*self.spike([thumb[0], thumb[1] + [0, 0, 2 * k], thumb[2] + [0, 0, -1 * k]], 4.6 * k, 9, 10), "claw"))
        return out

    def back_spines(self):
        """Centre-line spines, already symmetrical."""
        first, last, step, heights = self.t["spines"]
        k, out = self.s.k, []
        self.spine_lines = []
        xs = np.arange(first, last, step)
        for n, x in enumerate(xs):
            y = self.s.side(x, 0)[1]
            i = int(np.argmin(np.abs(self.spine[:, 1] - y)))
            height = np.interp(n / len(xs), [0, 0.12, 0.42, 1], heights) * k
            n2, t2 = self.normal[i], self.tangent[i]
            root = self.spine[i, 1:3] + n2 * (self.spine[i, 3] - 0.35 * min(height, 0.12))
            tip = root + n2 * height * 1.25 + t2 * height * 0.95
            mid = (root + tip) / 2 + n2 * height * 0.14
            path = [np.array([0, *root]), np.array([0, *mid]), np.array([0, *tip])]
            self.spine_lines.append(np.array([path[0], path[2]]))
            out.append((*self.spike(path, min(height * (0.36 if n < self.t["webbed_spines"] else 0.52), 0.062), 8, 7, flatten=0.45), "spine"))
        return out

    def teeth(self):
        k, out = self.s.k, []
        m = self.t["mouth"]
        for n, x in enumerate(np.linspace(m[0][0] + 4, m[-1][0] - 7, 13)):
            y = np.interp(x, [q[0] for q in m], [q[1] for q in m])
            y_up, y_down = y - 1.2, y + 1.2
            off = np.interp(x, [362, 368, 380, 402], [2.5, 6.5, 9.5, 13]) * self.t["head_width"]
            size = 3.0 if n in (1, 2) else 1.6
            out.append((*self.spike([self.s.side(x, y_up - 0.8, off - 1.5), self.s.side(x + 0.4, y_up + size, off - 1.2)], 0.75 * k, 6, 4), "tooth"))
            out.append((*self.spike([self.s.side(x + 1.6, y_down + 0.8, off - 2.2), self.s.side(x + 2.0, y_down - size * 0.8, off - 2.1)], 0.7 * k, 6, 4), "tooth"))
        return out

    def plate_axis(self):
        """The line that rows of raised scales are counted along: over the skull, then down the backbone. y and z in metres."""
        head = np.array([self.s.side(x, y)[1:] for x, y in self.t["head_axis"]])
        return curve(np.r_[head, self.spine[self.spine[:, 1] > head[-1, 0] + 0.10, 1:3][::8]], 500)

    def crust(self, p):
        """The skin without cheek spikes, legs and wings, so that rows of scales run on smoothly past them."""
        d = self.tube(p)
        for region, points, radii, blend in self.cones:
            if region in ("tube", "head", "crest"):
                d = smooth_min(d, self.cone(p, region, points, radii), blend)
        return d

    def blades(self):
        """Raised scales in staggered rows over the crown, neck and back, each lapping over the next, as in the head sheet."""
        axis, k = self.plate_axis(), self.s.k
        px = axis[:, 0] / k + self.t["side_feet_centre"]
        tangent = np.gradient(axis, axis=0)
        tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(axis, axis=0), axis=1))]
        rng = np.random.default_rng(5)
        spots = []
        at = float(np.interp(self.t["plates"][0][0], px, arc))
        end = float(np.interp(self.t["plates"][-1][0], px, arc))
        row = 0
        while at < end:
            x = np.interp(at, arc, px)
            step, inner, outer, lift = (np.interp(x, [q[0] for q in self.t["plates"]], [q[i] for q in self.t["plates"]]) for i in range(1, 5))
            i = int(np.searchsorted(arc, at).clip(0, len(arc) - 1))
            radius = 0.15 if x > 415 else 0.12
            gap = np.degrees(step * k * 1.08 / radius)
            angles = np.arange(inner + gap * 0.5 * (row % 2), outer, gap)
            for a in np.radians(angles):
                t2 = tangent[i]
                up = np.array([0, -t2[1], t2[0]])
                spots.append((np.array([0, *axis[i]]), np.cos(a) * up + np.sin(a) * np.array([1.0, 0, 0]), np.array([0, *t2]), step * k * rng.uniform(0.92, 1.08), lift * rng.uniform(0.8, 1.2), a))
            at += step * k
            row += 1
        origin, way, back, size, lift, angle = (np.array(q) for q in zip(*spots))
        # March out from the axis to the skin
        reach = np.linspace(0.0, 0.62, 125)
        d = self.crust((origin[:, None] + way[:, None] * reach[None, :, None]).reshape(-1, 3)).reshape(len(origin), -1)
        last = np.array([np.flatnonzero(q < 0)[-1] if (q < 0).any() else -1 for q in d])
        good = (last >= 0) & (last < len(reach) - 1)
        origin, way, back, size, lift, angle, last, d = (q[good] for q in (origin, way, back, size, lift, angle, last, d))
        n = np.arange(len(last))
        f = d[n, last] / (d[n, last] - d[n, last + 1])
        at = origin + way * (reach[last] + f * (reach[1] - reach[0]))[:, None]
        eye, r = self.eyeball
        clear = np.linalg.norm(at - eye, axis=1) > r * 2.0
        at, back, size, lift, angle = (q[clear] for q in (at, back, size, lift, angle))

        def normals(p):
            e = 0.006
            g = np.stack([self.crust(np.abs(p + q) * [1, 0, 0] + (p + q) * [0, 1, 1]) - self.crust(np.abs(p - q) * [1, 0, 0] + (p - q) * [0, 1, 1]) for q in np.eye(3) * e], 1)
            return g / np.linalg.norm(g, axis=1, keepdims=True)

        n = normals(at)
        back = back + np.c_[0.35 * np.sin(angle), 0 * angle, 0 * angle]  # fanning outwards a little
        back = back - n * (back * n).sum(1, keepdims=True)
        back /= np.linalg.norm(back, axis=1, keepdims=True)
        side = np.cross(back, n)
        # One scale: five points across, four rows along and a tip, then its underside
        across, along = np.meshgrid([-1, -0.5, 0, 0.5, 1], [0, 0.3, 0.55, 0.8], indexing="xy")
        across, along = np.r_[across.ravel(), 0], np.r_[along.ravel(), 1.0]
        width = 0.68 * np.interp(along, [0, 0.3, 0.55, 0.8, 1], [0.75, 1.0, 0.92, 0.55, 0])
        length = 2.05
        keel = 0.17 * (1 - np.abs(across)) ** 1.3 * np.interp(along, [0, 0.3, 1], [0.3, 1, 0.5])
        rise = np.interp(along, [0, 0.3, 1], [-0.16, 0.05, 0.10])
        rim = -0.16 * (np.abs(across) == 1) * np.interp(along, [0, 0.3, 1], [0.2, 0.7, 1])
        flat = at[:, None] + size[:, None, None] * (side[:, None] * (across * width)[None, :, None] + back[:, None] * ((along - 0.35) * length)[None, :, None])
        shape = flat.reshape(-1, 3)
        fall = self.crust(np.abs(shape) * [1, 0, 0] + shape * [0, 1, 1]).reshape(len(at), -1)
        fall = np.clip(fall, -0.5 * size[:, None], 0.5 * size[:, None])
        height = size[:, None] * (keel + rise + rim)[None] + (lift * size)[:, None] * (np.clip(along - 0.2, 0, 1) ** 1.4)[None]
        verts = flat + n[:, None] * (height - fall)[..., None]
        faces = []
        for i in range(3):
            for j in range(4):
                q = i * 5 + j
                faces += [(q, q + 1, q + 6), (q, q + 6, q + 5)]
        faces += [(15 + j, 16 + j, 20) for j in range(4)]
        for i in range(3):  # the underside, seen from behind
            q = i * 5
            faces += [(q, q + 5, q + 9), (q, q + 9, q + 4)]
        faces.append((15, 20, 19))
        faces = np.array(faces)
        out = []
        for v, a in zip(verts, angle):
            if a < 1e-6:
                v = v.copy()
                v[:, 0] -= v[[2, 7, 12, 17, 20], 0].mean()
                v[[2, 7, 12, 17, 20], 0] = 0
                keep = faces[(v[faces][:, :, 0] >= -1e-6).all(1)]
                out.append((v, keep, "blade"))
            else:
                out.append((v, faces, "blade"))
        return out

    def finger_tubes(self):
        """The five long wing fingers, each with knuckles and a claw tip."""
        k, out = self.s.k, []
        for path in self.fingers():
            n = len(path)
            t = np.linspace(0, 1, n)
            r = np.interp(t, [0, 0.4, 0.75, 0.92, 1], [3.6, 2.8, 2.2, 1.9, 0.2]) * k
            for knuckle in (0.36, 0.68):
                r += 0.9 * k * np.exp(-((t - knuckle) / 0.022) ** 2)
            sides, verts, faces = 8, [], []
            for i, p in enumerate(path):
                tangent = path[min(i + 1, n - 1)] - path[max(i - 1, 0)]
                tangent /= np.linalg.norm(tangent)
                u = np.cross(tangent, [0, 0, 1.0])
                u /= np.linalg.norm(u)
                v = np.cross(u, tangent)
                for j in range(sides):
                    a = 2 * np.pi * j / sides
                    verts.append(p + r[i] * (np.cos(a) * u + np.sin(a) * v))
            for i in range(n - 1):
                for j in range(sides):
                    a, b = i * sides + j, i * sides + (j + 1) % sides
                    faces += [(a, b, b + sides), (a, b + sides, a + sides)]
            out.append((np.array(verts), np.array(faces), f"finger{len(out) + 1}"))
        return out

    # Thin skin ------------------------------------------------------------------------------------------------------

    @staticmethod
    def sheet(a, b, across, scallop, camber=0.0):
        """Ruled sheet between two edges (same number of points), its far side pulled in between the edges.

        Returns vertices, faces, and how far across each vertex is (0 on edge a, 1 on edge b).
        """
        n = len(a)
        v = np.linspace(0, 1, across + 1)
        reach = 1 - scallop * np.sin(np.pi * v) ** 0.8
        if scallop and across > 7:  # small tears along the edge
            rng = np.random.default_rng(int(abs(a[-1, 0]) * 1e4))
            reach[1:-1] -= rng.random(across - 1) ** 14 * 0.05
        verts = np.empty((n, across + 1, 3))
        rows = np.arange(n)
        for j, (vj, r) in enumerate(zip(v, reach)):
            at = np.linspace(0, (n - 1) * r, n)
            ea = np.stack([np.interp(at, rows, a[:, c]) for c in range(3)], 1)
            eb = np.stack([np.interp(at, rows, b[:, c]) for c in range(3)], 1)
            verts[:, j] = ea * (1 - vj) + eb * vj
            verts[:, j, 2] += camber * np.sin(np.pi * vj) * np.linalg.norm(ea - eb, axis=1)
        faces = []
        w = across + 1
        for i in range(n - 1):
            for j in range(across):
                q = i * w + j
                faces += [(q, q + 1, q + w + 1), (q, q + w + 1, q + w)]
        return verts.reshape(-1, 3), np.array(faces), np.tile(v, n)

    def membranes(self):
        """Wing, tail fin and frill skin on the +x side: (vertices, faces, across, name, edge a, edge b)."""
        k, out = self.s.k, []
        fingers = self.fingers()
        shoulder, elbow, wrist = self.wing_joints()
        cut = [f[:37] for f in fingers]  # stop short of the claw tips
        rows = 15

        def even(path, n=rows):
            s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
            return np.stack([np.interp(np.linspace(0, s[-1], n), s, path[:, c]) for c in range(3)], 1)

        for i, scallop in enumerate((0.10, 0.17, 0.20, 0.17)):
            out.append((*self.sheet(even(cut[i]), even(cut[i + 1]), 12, scallop, 0.035), "wing", f"finger{i + 1}", f"finger{i + 2}"))
        y0, y1 = self.t["membrane_attach"]
        side = lambda y: self.s.top(self.t["top_centre"] + 24, y, 612)
        inner = np.array([wrist, wrist * 0.5 + elbow * 0.5, elbow, elbow * 0.5 + shoulder * 0.5, shoulder, side(y0 + 50), side(y1)])
        out.append((*self.sheet(even(cut[4], 18), even(inner, 18), 18, 0.13, 0.03), "wing", "finger5", "inner"))
        lead = curve([wrist, self.on_wing(772, 484), self.on_wing(715, 502), shoulder + np.array([-6, -9, 2]) * k], 12)
        arm = even(np.array([wrist, elbow, shoulder]), 12)
        out.append((*self.sheet(lead, arm, 3, 0.0), "wing", "lead", "arm"))

        # Tail fin: skin between the ribs, from the tail's side to its tip
        ribs = [np.array([self.tail_top(*a), self.tail_top(*b)]) for a, b in self.t["tail_ribs"]]
        start, end = self.t["tail_fin"]
        edges = [np.array([self.tail_top(658, start - 6), self.tail_top(664, start + 1)]), *ribs, np.array([self.tail_top(652, end - 26), self.tail_top(652, end)])]
        for a, b in zip(edges, edges[1:]):
            out.append((*self.sheet(even(a, 6), even(b, 6), 5, 0.26), "fin", "fin", "fin"))

        # Frill: skin between neighbouring cheek spikes
        spikes = self.webbed()
        for a, b in zip(spikes, spikes[1:]):
            out.append((*self.sheet(even(a, 6), even(b, 6), 5, 0.30), "frill", "frill", "frill"))

        # Sail: skin between the neck spines
        if not hasattr(self, "spine_lines"):
            self.back_spines()
        lines = [np.array([a, a + (b - a) * 0.88]) for a, b in self.spine_lines[: self.t["webbed_spines"]]]
        for a, b in zip(lines, lines[1:]):
            verts, faces, across = self.sheet(even(a, 5), even(b, 5), 4, 0.34)
            verts[:, 0] = 0.003
            out.append((verts, faces, across, "sail", "sail", "sail"))
        return out

    def webbed(self):
        out = []
        for i in self.t["webbed"]:
            path = self.t["horns"][int(i[4:])] if isinstance(i, str) else self.t["frill"][i]
            out.append(np.array([self.s.side(*path[0]), self.s.side(*path[-2])]))
        return out

    def tail_top(self, x, y):
        """A point on the tail's middle plane from top-view coordinates."""
        p = self.s.top(x, y, 0)
        p[2] = np.interp(p[1], self.spine[:, 1], self.spine[:, 2])
        return p

    def tail_ribs(self):
        k, out = self.s.k, []
        for a, b in self.t["tail_ribs"]:
            a, b = self.tail_top(*a), self.tail_top(*b)
            out.append((*self.spike([a, (a + b) / 2, b + (b - a) * 0.08], 2.3 * k, 6, 7), "rib"))
        return out

    # Eyes -----------------------------------------------------------------------------------------------------------

    def eye_axes(self):
        """Gaze direction, corner-to-corner axis and up, as rows."""
        gaze = np.array([0.93, -0.34, 0.12])
        gaze /= np.linalg.norm(gaze)
        corner = np.cross([0, 0, 1.0], gaze)
        corner /= np.linalg.norm(corner)
        return np.array([gaze, corner, np.cross(gaze, corner)])

    def shell(self, scale, angles, polar=(0.0, np.pi), rows=10, columns=12):
        """Part of a sphere around the eye. angles turn about the corner-to-corner axis; 0 looks along the gaze."""
        centre, r = self.eyeball
        gaze, corner, up = self.eye_axes()
        a, t = np.meshgrid(np.linspace(*angles, rows), np.linspace(*polar, columns), indexing="ij")
        way = np.cos(t)[..., None] * corner + np.sin(t)[..., None] * (np.cos(a)[..., None] * gaze + np.sin(a)[..., None] * up)
        faces = []
        for i in range(rows - 1):
            for j in range(columns - 1):
                q = i * columns + j
                faces += [(q, q + columns + 1, q + 1), (q, q + columns, q + columns + 1)]
        return (centre + way * r * scale).reshape(-1, 3), np.array(faces), way.reshape(-1, 3)

    def eyelids(self):
        """Upper lid, then lower lid."""
        out = []
        for angles, name in (((0.42, 2.0), "lid_upper"), ((-2.0, -0.50), "lid_lower")):
            verts, faces, _ = self.shell(1.10, angles, (0.12, np.pi - 0.12), 7, 12)
            out.append((verts, faces, name))
        return out
