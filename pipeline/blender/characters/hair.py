"""Eyebrows, eyelashes and stray hairs as real strands, and irises painted at full sharpness.

Everything is traced in pixels of the reference picture (art_bible/turnarounds/*_head_three_quarter.jpg, 1024 wide) and carried
onto the sculpt through the same camera and corrections as the skin, so it lands on top of what the picture shows.
"L" is her left, on the right of the picture.
"""
from dataclasses import dataclass, field

import numpy as np
from mathutils import Vector
from scipy import ndimage
from scipy.interpolate import CubicSpline



@dataclass
class Face:
    """What was traced by hand in one portrait. Edges run from the nose outwards."""
    lids: dict  # upper and lower edge of each eye opening
    brows: dict = field(default_factory=dict)  # upper and lower edge
    iris: dict = field(default_factory=dict)  # middle, and half its width and height
    wisps: dict = field(default_factory=dict)  # from, to, and which way is outwards
    colour: tuple = (0.29, 0.30, 0.265)
    warm: float = 0.45  # how brown the ring around the pupil is


KAEL = Face(
    brows={
        "L": ([(455, 349), (470, 343), (490, 338), (512, 334), (535, 331), (555, 336), (576, 347)], [(462, 359), (476, 357), (492, 352), (512, 346), (532, 341), (554, 341), (576, 348)]),
        "R": ([(407, 350), (398, 343), (385, 338), (372, 335), (360, 334), (348, 338), (339, 346)], [(408, 358), (398, 357), (386, 353), (372, 349), (360, 344), (349, 342), (339, 348)]),
    },
    lids={
        "L": ([(482, 387), (490, 375), (502, 367), (517, 364), (535, 370), (547, 377), (556, 382)], [(482, 387), (490, 389), (505, 392), (520, 393), (537, 390), (547, 386), (556, 382)]),
        "R": ([(411, 389), (402, 377), (392, 371), (380, 369), (367, 373), (359, 379), (352, 384)], [(411, 389), (402, 391), (390, 394), (377, 394), (365, 391), (357, 387), (352, 384)]),
    },
    iris={"L": (515.0, 378.0, 13.8, 13.8), "R": (380.0, 379.5, 12.6, 13.6)},
    wisps={"L": ((598, 338), (627, 420), 1), "R": ((337, 345), (333, 415), -1)},
)
ASTRID = Face(
    brows={
        "L": ([(455, 341), (463, 337), (480, 332), (500, 328), (522, 325), (545, 328), (565, 334), (577, 341)], [(458, 354), (470, 352), (490, 347), (510, 343), (530, 339), (545, 337), (562, 339), (577, 342)]),
        "R": ([(400, 348), (390, 341), (378, 336), (365, 333), (350, 331), (340, 331), (331, 335), (326, 341)], [(401, 355), (390, 353), (375, 350), (360, 346), (348, 343), (340, 341), (332, 341), (326, 343)]),
    },
    lids={
        "L": ([(479, 388), (487, 379), (495, 373), (508, 369), (522, 368), (535, 372), (547, 377), (556, 381)], [(479, 388), (492, 387), (502, 390), (515, 392), (530, 389), (542, 384), (550, 382), (556, 381)]),
        "R": ([(406, 389), (397, 382), (388, 374), (376, 369), (363, 369), (355, 373), (350, 382)], [(406, 389), (395, 389), (385, 391), (373, 392), (362, 391), (355, 388), (350, 382)]),
    },
    iris={"L": (515.5, 377.0, 14.0, 13.2), "R": (374.0, 378.5, 13.3, 13.2)},
    colour=(0.33, 0.385, 0.41), warm=0.12,
)
SOREN = Face(lids={
    "L": ([(473, 378), (485, 369), (497, 362), (510, 361), (525, 366), (538, 372), (545, 377)], [(473, 378), (485, 378), (497, 380), (510, 381), (525, 378), (535, 376), (545, 377)]),
    "R": ([(406, 379), (395, 370), (385, 364), (370, 361), (358, 363), (350, 369), (347, 375)], [(406, 379), (395, 380), (380, 381), (366, 383), (355, 381), (350, 378), (347, 375)]),
})
HALVARD = Face(lids={
    "L": ([(472, 343), (480, 332), (490, 326), (503, 325), (517, 329), (530, 335), (538, 340)], [(472, 343), (485, 342), (497, 343), (508, 343), (520, 341), (530, 340), (538, 340)]),
    "R": ([(410, 344), (400, 335), (390, 329), (378, 328), (367, 332), (360, 338)], [(410, 344), (400, 344), (388, 345), (378, 346), (368, 343), (360, 338)]),
})


def along(points):
    points = np.array(points, float)
    return CubicSpline(np.linspace(0, 1, len(points)), points)


class Tracer:
    """From a pixel of the picture to the sculpt's surface."""

    def __init__(self, projection):
        self.cam, _, _, self.flow = projection.views[0]
        self.tree = projection.tree

    def __call__(self, pixel, size=1024):
        q = np.array(pixel, float)
        for _ in range(4):  # the corrections are stored the other way round
            move = [ndimage.map_coordinates(k, [[q[1]], [q[0]]], order=1, mode="nearest")[0] for k in self.flow]
            q = np.array([pixel[0] - move[1], pixel[1] - move[0]])
        way = np.array([(q[0] - size / 2) / size / self.cam.focal, -(q[1] - size / 2) / size / self.cam.focal, -1.0]) @ self.cam.axes
        hit = self.tree.ray_cast(Vector(self.cam.at), Vector(way / np.linalg.norm(way)))
        if hit[0] is None:
            return None
        n = np.array(hit[1])
        return np.array(hit[0]), n if n @ way < 0 else -n


def ribbon(points, facing, width):
    """A strand: a flat ribbon that narrows to a point. Returns vertices, triangles and normals."""
    points = np.asarray(points)
    way = np.gradient(points, axis=0)
    side = np.cross(way, facing)
    side /= np.maximum(np.linalg.norm(side, axis=1, keepdims=True), 1e-9)
    n = len(points)
    wide = width * np.sqrt(np.linspace(1, 0.12, n))[:, None] / 2
    v = np.concatenate([points[:-1] - side[:-1] * wide[:-1], points[:-1] + side[:-1] * wide[:-1], points[-1:]])
    f = []
    for i in range(n - 2):
        a, b, c, d = i, n - 1 + i, i + 1, n + i
        f += [(a, b, c), (b, d, c)]
    f.append((n - 2, 2 * n - 3, 2 * n - 2))
    round_ = np.concatenate([facing - side[:-1] * 0.5, facing + side[:-1] * 0.5, [facing]])
    return v, np.array(f), round_ / np.linalg.norm(round_, axis=1, keepdims=True)


def strands(projection, metres, person=KAEL):
    """All hairs in the bust's own space. metres: length of one of its units."""
    trace, rng = Tracer(projection), np.random.default_rng(11)
    mm = 0.001 / metres
    out = []

    def add(points, facing, width):
        out.append(ribbon(points, facing, width * mm))

    for side, (top, low) in person.brows.items():
        top, low, out_ = along(top), along(low), 1 if side == "L" else -1
        for _ in range(150):
            t, h = rng.beta(1.1, 1.25) * 0.97, rng.beta(1.8, 1.8)
            root = top(t) * (1 - h) + low(t) * h
            # Hairs fan upwards near the nose, then sweep outwards, the upper ones leaning down and the lower ones up to meet them
            lean = np.interp(t, [0, 0.12, 0.35, 1], [78, 52, 24, 4]) + (h - 0.45) * np.interp(t, [0, 0.3, 1], [15, 46, 30]) + rng.normal(0, 7)
            tangent = top(t, 1) + low(t, 1)
            base = np.degrees(np.arctan2(-tangent[1], tangent[0] * out_))
            angle = np.radians(lean + base * 0.8)
            step = np.array([np.cos(angle) * out_, -np.sin(angle)])
            size = np.interp(t, [0, 0.25, 0.8, 1], [9, 13, 12, 8]) * rng.uniform(0.7, 1.15)
            hits = [trace(root + step * size * s + np.array([0, 1]) * size * 0.10 * s * s) for s in (0, 0.33, 0.67, 1)]
            if any(x is None for x in hits) or max(np.linalg.norm(b[0] - a[0]) for a, b in zip(hits, hits[1:])) > 8 * mm:
                continue
            lift = rng.uniform(0.5, 1.2) * mm
            n = hits[0][1]
            add([p + n * lift * up for (p, _), up in zip(hits, (0.1, 0.7, 1.0, 0.85))], n, rng.uniform(0.05, 0.085))

    for side, (top, low) in person.lids.items():
        out_ = 1 if side == "L" else -1
        for edge, count, length, up in ((top, 62, 7.0, 1), (low, 26, 3.6, -1)):
            line = along(edge)
            for t in np.sort(rng.uniform(0.10, 0.985, count)):
                hit = trace(line(t) + rng.normal(0, 0.5, 2))
                if hit is None:
                    continue
                root, _ = hit
                fan = np.interp(t, [0, 0.5, 1], [-0.45, 0.12, 1.05]) + rng.normal(0, 0.10)
                size = length * mm * np.interp(t, [0, 0.3, 0.8, 1], [0.5, 0.85, 1.12, 0.85]) * rng.uniform(0.75, 1.1)
                ahead = np.array([fan * out_ * 0.75, -1.0, -0.10 if up > 0 else -0.35])
                rise = np.array([fan * out_ * 0.3, 0.0, 0.95 * up if up > 0 else -0.45])
                pts = [root + (ahead * s * 0.62 + rise * s ** 1.9 * 0.85) * size for s in (0, 0.3, 0.62, 1)]
                pts[0] = pts[0] + np.array([0, 0.4, 0]) * mm
                add(pts, np.array([0, -0.55, 0.83 * up]), rng.uniform(0.055, 0.09) * (1 if up > 0 else 0.7))

    for a, b, out_ in person.wisps.values():
        for _ in range(16):
            start = np.array(a, float) + rng.normal(0, [2.0, 9])
            end = start + (np.array(b, float) - a) * rng.uniform(0.35, 1.0) + rng.normal(0, [5, 4])
            bow = rng.uniform(-7, 3) * out_
            hits = [trace(start * (1 - s) + end * s + np.array([bow * np.sin(np.pi * s), 0])) for s in np.linspace(0, 1, 9)]
            hits = [x for x in hits if x is not None]
            if len(hits) < 6 or max(np.linalg.norm(q[0] - p[0]) for p, q in zip(hits, hits[1:])) > 16 * mm:
                continue
            lift = rng.uniform(0.4, 2.2) * mm
            add([p + n * lift for p, n in hits], hits[len(hits) // 2][1], rng.uniform(0.05, 0.09))
    v, f, n, base = [], [], [], 0
    for a, b, c in out:
        v.append(a), f.append(b + base), n.append(c)
        base += len(a)
    print(f"{len(out)} hairs")
    return np.concatenate(v), np.concatenate(f), np.concatenate(n)


def opening(edges, scale=4, size=1024):
    """Mask of the visible eyeball in picture pixels, softened, at a finer grid."""
    from skimage.draw import polygon
    top, low = (along(e)(np.linspace(0, 1, 60)) for e in edges)
    ring = np.concatenate([top, low[::-1]]) * scale
    mask = np.zeros((size * scale // 2, size * scale), np.float32)  # the eyes are in the upper half
    mask[polygon(ring[:, 1], ring[:, 0], mask.shape)] = 1
    return ndimage.gaussian_filter(mask, 1.6)


def thinned(at, colour, around, person=KAEL, amount=0.4):
    """Let some skin through the brows, most of all at their edges. The strands above them add the hairs back. Also says where the brows are."""
    from skimage.draw import polygon
    mask = np.zeros((1024, 2048), np.float32)
    for top, low in person.brows.values():
        a, b = (along(e)(np.linspace(0, 1, 60)) for e in (top, low))
        ring = np.concatenate([a, b[::-1]]) * 2
        mask[polygon(ring[:, 1], ring[:, 0], mask.shape)] = 1
    wide = ndimage.gaussian_filter(ndimage.binary_dilation(mask > 0, iterations=7).astype(np.float32), 3)
    core = ndimage.gaussian_filter(mask, 5)
    look = lambda m: ndimage.map_coordinates(m, [at[0] * 2, at[1] * 2], order=1)
    share = look(wide) * (amount + 0.35 * (1 - look(core)))
    return colour + (around - colour) * share[:, None], look(wide)


def eyes(at, colour, noise, person=KAEL):
    """Repaint iris and pupil. at: picture pixel (down, right) of each texel. Returns colour, where the eyeball is, how it shines and the bulge of the cornea in metres."""
    wet, gloss, bulge, colour = np.zeros(len(colour)), np.zeros(len(colour)), np.zeros(len(colour)), colour.copy()
    for side in person.lids.keys() - person.iris.keys():  # as in the picture, only moist
        near = np.flatnonzero((at[1] > 100) & (at[0] < 450))
        seen = ndimage.map_coordinates(opening(person.lids[side]), [at[0][near] * 4, at[1][near] * 4], order=1)
        wet[near], gloss[near] = np.maximum(wet[near], seen), np.maximum(gloss[near], 0.8 * seen ** 3)
    for side, (cx, cy, rx, ry) in person.iris.items():
        near = np.flatnonzero((abs(at[1] - cx) < 50) & (abs(at[0] - cy) < 22))
        y, x = at[0][near], at[1][near]
        seen = ndimage.map_coordinates(opening(person.lids[side]), [y * 4, x * 4], order=1)
        dx, dy = (x - cx) / rx, (y - cy) / ry
        r, turn = np.hypot(dx, dy), np.arctan2(dy, dx)
        ring = np.c_[np.cos(turn), np.sin(turn), np.zeros(len(r))]
        # Fibres run from the pupil outwards: fine across, long along
        fibre = noise(ring * 1.0 + [3, 5, 0], 0.045, 2, 3) * 0.6 + noise(np.c_[ring[:, :2], r * 0.35], 0.11, 2, 9) * 0.6
        iris = np.array(person.colour) * (1 + 0.26 * fibre)[:, None] * np.interp(r, [0.35, 0.55, 0.8, 1.0], [0.8, 1.05, 0.95, 0.6])[:, None]
        warm = np.exp(-((r - 0.50) / 0.09) ** 2) * (0.7 + 0.5 * fibre)
        iris = iris * (1 - person.warm * warm[:, None]) + np.array([0.46, 0.36, 0.22]) * person.warm * warm[:, None]
        soft = lambda a, b, v: np.clip((v - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((v - a) / (b - a), 0, 1))
        iris *= (1 - 0.5 * soft(0.78, 1.0, r))[:, None]
        iris = iris * soft(0.375, 0.435, r + 0.02 * fibre)[:, None] + 0.012
        white = colour[near] * 0.45 + np.array([0.62, 0.57, 0.545]) * 0.55  # the picture's own light is too blurred to keep whole
        white *= (1 - 0.45 * soft(0.9, 2.6, abs(dx)))[:, None]
        iris = iris * 0.65 + colour[near] * 0.35
        lid = 0.30 + 0.70 * soft(-1.0, -0.15, dy)  # the upper lid and its lashes shade the eyeball
        inside = soft(1.04, 0.95, r)[:, None]
        ball = (white * (1 - inside) + iris * inside) * lid[:, None]
        colour[near] = colour[near] * (1 - seen[:, None]) + ball * seen[:, None]
        wet[near] = np.maximum(wet[near], seen)
        gloss[near] = np.maximum(gloss[near], seen ** 3 * soft(2.3, 1.5, abs(dx)) * soft(0.95, 0.5, dy))  # not in the corners, where it reads as silver
        bulge[near] = 0.0011 * np.clip(1 - (r / 1.15) ** 2, 0, 1)
    return np.clip(colour, 0, 1), wet, gloss, bulge
