"""The finger bones of a sculpted wing: finds them, makes them slender, and paints them and the arm as skin that turns to horn.

A generated wing has struts like broom handles, all of one thickness. A bat's are slender, taper to the tip and swell only at the joints.
Everything here is on the left side, in metres, in the rest pose, where the wing lies flat: x outwards, -y ahead, z up.
"""
import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree
from skimage.graph import route_through_array

import dragon_skin as skin

smooth = skin.smoothstep  # also from high to low


class WingBones:
    def __init__(self, v, f, deep, bones):
        """v, f: the wing alone. deep: how thick it is at each vertex. bones: {name: (head, tail, parent)} in the same rest pose."""
        wrist = np.array(bones["wing_wrist_L"][0], float)
        # A map of how thick the wing is, seen from above. The bones are its ridges, so the way from the wrist to each tip follows them
        cell, low = 0.02, v[:, :2].min(0)
        shape = np.ceil((v[:, :2].max(0) - low) / cell).astype(int) + 1
        i, share, spots, _ = scatter(v, f, 400000)
        there = tuple(((spots[:, :2] - low) / cell).astype(int).T)
        total, count = np.zeros(shape), np.zeros(shape)
        np.add.at(total, there, (np.minimum(deep[f[i]], 0.16) * share).sum(1))
        np.add.at(count, there, 1)
        ridge = ndimage.gaussian_filter(total, 1.5) / np.maximum(ndimage.gaussian_filter(count, 1.5), 1e-6)
        ridge = np.where(ndimage.gaussian_filter((count > 0) * 1.0, 1) > 0.3, ridge, 0)
        cost = 1 / (ridge / 0.10 + 0.04) ** 3
        thick = v[deep > 0.055]
        tree = cKDTree(thick[:, :2])
        self.lines = []
        for k in range(1, 6):
            tip = np.array(bones[f"wing_finger_{k}_L"][1], float)
            tip = v[np.linalg.norm(v[:, :2] - tip[:2], axis=1).argmin()]
            ends = [tuple(np.clip(((e[:2] - low) / cell).astype(int), 0, shape - 1)) for e in (wrist, tip)]
            path = np.array(route_through_array(cost, *ends, fully_connected=True, geometric=True)[0])
            line = np.c_[low + (path + 0.5) * cell, np.full(len(path), wrist[2])]
            line = np.r_[[wrist], line[1:-1], [tip]]
            for _ in range(6):  # settle into the middle of the strut
                line = resampled(line, 60)
                pulled = line.copy()
                for j in range(1, 59):
                    hit = tree.query_ball_point(line[j, :2], 0.17)
                    if len(hit) > 3:
                        q = thick[hit]
                        way = line[min(j + 1, 59), :2] - line[j - 1, :2]
                        way = way / max(np.linalg.norm(way), 1e-9)
                        off = (q[:, :2] - line[j, :2]).mean(0)
                        pulled[j, :2] += 0.6 * (off - way * (off @ way))
                line = ndimage.gaussian_filter1d(pulled, 1.6, axis=0, mode="nearest")
                line[0], line[-1] = pulled[0], pulled[-1]
            for j in range(60):  # height: halfway between the two skins
                q = v[np.linalg.norm(v[:, :2] - line[j, :2], axis=1) < 0.12]
                if len(q):
                    line[j, 2] = (np.percentile(q[:, 2], 5) + np.percentile(q[:, 2], 95)) / 2
            line[:, 2] = ndimage.gaussian_filter1d(line[:, 2], 2, mode="nearest")
            self.lines.append(line)
        self.arm = resampled(np.array([bones["wing_shoulder_L"][0], bones["wing_elbow_L"][0], bones["wing_wrist_L"][0]], float), 60)
        self.wrist = wrist
        self.moved = None  # where the vertices are once slender() has been at them

    def at(self, p):
        """For points: which finger is nearest, how far along it (0..1), distance from its middle, its old and new half width there, and how alone it is (0 halfway to the next)."""
        far, along = [], []
        for line in self.lines:
            fine = resampled(line, 600)
            d, i = cKDTree(fine[:, :2]).query(p[:, :2], workers=-1)
            far.append(d), along.append(i / 599)
        far, along = np.array(far), np.array(along)
        which = far.argmin(0)
        each = np.arange(p.shape[0])
        d, s = far[which, each], along[which, each]
        second = np.partition(far, 1, axis=0)[1]
        alone = smooth(0.95, 0.55, d / np.maximum(second, 1e-6))
        old = np.where(which == 0, 0.150, 0.128) * smooth(1.12, 0.80, s) + 0.012
        # Slender, tapering, with a knuckle a third and two thirds of the way out
        knuckle = 1 + 0.38 * np.exp(-((s - 0.40) / 0.022) ** 2) + 0.30 * np.exp(-((s - 0.72) / 0.018) ** 2)
        new = np.where(which == 0, 0.064, 0.050) * (1 - 0.62 * s) * knuckle * smooth(1.06, 0.93, s) + 0.006
        return which, s, d, old, np.minimum(new, old), alone

    def slender(self, p, fixed):
        """Where points of the wing go when its bones become slender. The skin beside them is drawn along. fixed: points on the border to the body, which stay."""
        which, s, d, old, new, alone = self.at(p)
        root = smooth(0.05, 0.20, s)  # at the wrist they stay part of the hand
        root = root * smooth(0.0, 0.12, cKDTree(fixed).query(p)[0])
        reach = old + 0.55
        inside = d * new / old
        beyond = new + (d - old) * (reach - new) / (reach - old)
        there = np.where(d < old, inside, np.where(d < reach, beyond, d))
        there = d + (there - d) * root * alone
        line = np.stack([resampled(l, 600) for l in self.lines])[which, np.round(s * 599).astype(int)]
        out = p.copy()
        out[:, :2] = line[:, :2] + (p[:, :2] - line[:, :2]) * (there / np.maximum(d, 1e-9))[:, None]
        thin = root * alone * smooth(old * 1.25, old * 0.75, d)
        tall = np.minimum(1, 1.25 * new / old)  # a little deeper than wide
        out[:, 2] = line[:, 2] + (p[:, 2] - line[:, 2]) * (1 - thin * (1 - tall))
        return out

    def paint(self, p, deep, noise, now=None):
        """For texels of the wing, at their old places: (how bony 0..1, how horny 0..1, height in metres, plate edges 0..1).
        now: where they are since slender(). It moved each triangle in its own way, so an edge that is smooth at the old places comes out as a saw."""
        which, s, d, old, _, alone = self.at(p)
        root = smooth(0.03, 0.10, s)
        finger = smooth(1.10, 0.86, d / old) * np.maximum(alone, smooth(0.10, 0.02, s))
        if now is not None:
            _, s2, d2, old2, new2, alone2 = self.at(now)
            # As slender() has it: the hand keeps its width, and further out the finger gets its new one
            wide = old2 + (new2 - old2) * smooth(0.05, 0.20, s2) * alone2
            finger = smooth(1.06, 0.90, d2 / wide) * np.maximum(alone2, smooth(0.10, 0.02, s2))
            # The thickness is known at the corners of the triangles only, and shows them where it ends
            few = np.random.default_rng(4).choice(len(p), min(len(p), 60000), replace=False)
            deep = deep[few][cKDTree(p[few]).query(p, k=40, workers=-1)[1]].mean(1)
        to_arm = cKDTree(resampled(self.arm, 400)[:, :2]).query(p[:, :2], workers=-1)[0]
        hand = np.linalg.norm(p[:, :2] - self.wrist[:2], axis=1)
        arm = smooth(0.05, 0.10, deep) * np.maximum(smooth(0.62, 0.40, to_arm), smooth(0.55, 0.35, hand))
        bony = np.maximum(finger, arm)
        horn = finger * smooth(0.55, 0.97, s + 0.05 * (noise(p, 5, 2) - 0.5))
        # Pebbled hide on the arm, finer towards the hand and along the fingers, where it stretches into long plates
        rng = np.random.default_rng(3)
        some = p[rng.choice(len(p), min(len(p), 400000), replace=False)]
        cells, keep = some[bonyish(some, self)], []
        grid = {}
        for q in cells[:160000]:
            key = tuple((q / 0.030).astype(int))
            if key not in grid:
                grid[key] = 1
                keep.append(q)
        keep = np.array(keep)
        near = cKDTree(keep).query(p, k=2, workers=-1)[0]
        edge = smooth(0.0, 0.0085, near[:, 1] - near[:, 0])  # 0 in the grooves
        ring = noise(np.c_[s * 60, which * 9.0, d * 8].astype(np.float32), 1.0, 3) - 0.5
        height = bony * (1 - 0.75 * horn) * (0.0045 * edge) + finger * root * 0.003 * ring
        return bony, horn, height, 1 - edge


def bonyish(p, wing):
    which, s, d, old, _, _ = wing.at(p)
    to_arm = cKDTree(resampled(wing.arm, 400)[:, :2]).query(p[:, :2], workers=-1)[0]
    return (d < old * 1.2) | (to_arm < 0.6)


def scatter(v, f, count):
    """import_sculpt.scatter, which cannot be imported here because it imports this."""
    from import_sculpt import scatter as spread
    return spread(v, f, count)


def resampled(line, count):
    walk = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    at = np.linspace(0, walk[-1], count)
    return np.stack([np.interp(at, walk, line[:, k]) for k in range(line.shape[1])], 1)
