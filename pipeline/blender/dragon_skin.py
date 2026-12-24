"""Paints the dragon's texture maps with numpy: scales, belly plates, horn, wing skin, veins and eyes.

Every texel looks up where it sits on the model and evaluates the pattern there in 3D, so patterns run across UV seams.
"""
from concurrent.futures import ThreadPoolExecutor
from functools import partial

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree


def lin(hex_colour):
    c = np.array([int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)], np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def to_lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((np.maximum(c, 0) + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * (t[..., None] if np.ndim(a) and np.ndim(t) and np.shape(a)[-1:] == (3,) or np.ndim(b) == 1 else t)


class Noise:
    def __init__(self, seed=7, n=64):
        self.grid = np.random.default_rng(seed).random((n, n, n), np.float32)

    def __call__(self, p, frequency, octaves=3):
        """Smooth noise in 0..1."""
        out, total = 0.0, 0.0
        for o in range(octaves):
            f = p * frequency * 2 ** o + 17.3 * o
            out = out + 0.5 ** o * ndimage.map_coordinates(self.grid, f.T, order=1, mode="grid-wrap")
            total += 0.5 ** o
        return out / total


def rasterise(uv, size):
    """Which triangle covers each texel, and where in it. uv is (triangles, 3, 2)."""
    index = np.full((size, size), -1, np.int32)
    bary = np.zeros((size, size, 2), np.float32)
    px = uv * size - 0.5
    lo = np.clip(np.floor(px.min(1)).astype(int), 0, size - 1)
    hi = np.clip(np.ceil(px.max(1)).astype(int), 0, size - 1)
    for i, (t, a, b) in enumerate(zip(px, lo, hi)):
        e1, e2 = t[1] - t[0], t[2] - t[0]
        det = e1[0] * e2[1] - e1[1] * e2[0]
        if abs(det) < 1e-9:
            continue
        x = np.arange(a[0], b[0] + 1) - t[0, 0]
        y = (np.arange(a[1], b[1] + 1) - t[0, 1])[:, None]
        u = (x * e2[1] - y * e2[0]) / det
        v = (y * e1[0] - x * e1[1]) / det
        inside = (u >= -1e-4) & (v >= -1e-4) & (u + v <= 1.0001)
        window = np.s_[a[1]:b[1] + 1, a[0]:b[0] + 1]
        index[window][inside] = i
        bary[window][inside] = np.stack([u, v], -1)[inside]
    return index, bary


def fill_gaps(images, covered):
    """Spread colours past the island edges, so lower mip levels do not pick up the background."""
    near = ndimage.distance_transform_edt(~covered, return_distances=False, return_indices=True)
    return [im[near[0], near[1]] for im in images]


def poisson(points, radius, rng):
    """Pick points so that no two are closer than their radius."""
    order = rng.permutation(len(points))
    points, radius = points[order], radius[order]
    neighbours = cKDTree(points).query_ball_point(points, radius, workers=-1)
    state = np.zeros(len(points), np.int8)
    for i, near in enumerate(neighbours):
        if state[i] == 0:
            state[near] = -1
            state[i] = 1
    return points[state == 1], radius[state == 1]


class Scales:
    """Overlapping keeled scales scattered over the body, larger on the shoulders and finer on the face and feet."""

    def __init__(self, dragon, verts, faces, seed=3, size=None, way=None):
        """size and way say how big scales are at a point and where they point. The template works both out from its own shape."""
        size, way = size or partial(self.size, dragon), way or partial(self.direction, dragon)
        rng = np.random.default_rng(seed)
        tri = verts[faces]
        area = np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1)
        pick = rng.choice(len(tri), 260000, p=area / area.sum())
        w = rng.dirichlet((1, 1, 1), len(pick))
        cloud = (tri[pick] * w[..., None]).sum(1)
        cloud = cloud[cloud[:, 0] >= 0]
        reach = size(cloud)
        cloud[cloud[:, 0] < reach * 0.45, 0] = 0  # one row runs exactly along the middle
        centres, r = poisson(cloud, reach, rng)
        side = centres[:, 0] > 0
        self.centres = np.r_[centres, centres[side] * [-1, 1, 1]].astype(np.float32)
        self.r = np.r_[r, r[side]].astype(np.float32)
        self.tint = rng.random(len(centres)).astype(np.float32)
        self.tint = np.r_[self.tint, self.tint[side]]
        self.back = way(self.centres.astype(float)).astype(np.float32)
        self.tree = cKDTree(self.centres)

    @staticmethod
    def weights(dragon, p):
        q = np.abs(p) * [1, 0, 0] + p * [0, 1, 1]
        d = dragon.regions(q)
        w = {k: np.exp(-np.clip(v, -0.02, None) / 0.05) for k, v in d.items()}
        total = sum(w.values())
        return {k: v / total for k, v in w.items()}, d

    @staticmethod
    def size(dragon, p):
        w, _ = Scales.weights(dragon, p)
        k = dragon.s.k
        x = p[:, 1] / k + dragon.t["side_feet_centre"]  # side-view pixels
        _, up, h, _ = dragon.body_frame(p)
        tube = np.interp(x, [405, 440, 500, 600, 700, 800, 900], [0.024, 0.031, 0.039, 0.037, 0.034, 0.025, 0.018])
        ridge = np.interp(x, [405, 430, 520, 640, 800, 900], [0.050, 0.075, 0.082, 0.066, 0.036, 0.02])
        tube = tube + (np.maximum(ridge, tube) - tube) * smoothstep(0.55, 0.85, up / h)
        leg = np.interp(p[:, 2], [0.0, 0.18, 0.7, 1.2], [0.016, 0.024, 0.036, 0.062])
        head = np.interp(x, [362, 380, 392, 405], [0.011, 0.015, 0.022, 0.030])
        crown = smoothstep(562, 552, dragon.t["side_ground"] - p[:, 2] / k) * smoothstep(376, 392, x)
        head = head * (1 - crown) + crown * np.interp(x, [376, 392, 410], [0.024, 0.036, 0.044])
        return w["tube"] * tube + (w["foreleg"] + w["hindleg"]) * leg + w["arm"] * 0.026 + (w["head"] + w["jaw"]) * head

    @staticmethod
    def direction(dragon, p):
        """Which way each scale points: towards the tail, or down the limb."""
        w, _ = Scales.weights(dragon, p)
        _, i = dragon.tree.query(p[:, 1:3])
        t = dragon.tangent[i]
        back = np.c_[np.zeros(len(p)), t]
        leg = w["foreleg"] + w["hindleg"]
        way = back * (1 - leg - w["arm"])[:, None] + leg[:, None] * [0, 0.35, -0.94] + w["arm"][:, None] * np.c_[np.sign(p[:, 0]), 0 * leg, 0 * leg]
        return way / np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-6)

    def near(self, p):
        return self.tree.query(p, k=7)[1]

    def height(self, p, near):
        """Tightly packed scales, stretched along the body, each rising towards its rear tip so it overlaps the next.

        Returns height in units of the scale's size, how far from its border (0..1), which scale, and closeness to its keel.
        """
        d = p[:, None] - self.centres[near]
        r = self.r[near]
        along = (d * self.back[near]).sum(-1)
        # Shifting the cell towards the tail and stretching it turns round cells into pointed lozenges
        reach = np.sqrt(np.maximum((d * d).sum(-1) - 0.58 * along * along, 1e-12)) / r - 0.12 * along / r
        order = np.argpartition(reach, 1, axis=1)[:, :2]
        rows = np.arange(len(p))
        swap = reach[rows, order[:, 0]] > reach[rows, order[:, 1]]
        order[swap] = order[swap][:, ::-1]
        first = order[:, 0]
        gap = reach[rows, order[:, 1]] - reach[rows, first]
        a = along[rows, first] / r[rows, first]
        side = np.sqrt(np.maximum((d[rows, first] ** 2).sum(-1) - along[rows, first] ** 2, 0)) / r[rows, first]
        edge = smoothstep(0.0, 0.20, gap)
        keel = np.clip(1 - side * 2.4, 0, 1) * smoothstep(-0.7, 0.4, a)
        h = edge * (0.42 + 0.50 * np.clip(a + 0.5, 0, 1.1) + 0.32 * keel)
        return h, edge, near[rows, first], keel


class SkinPainter:
    """Paints the solid parts: one 4K map set shared by both halves of the body."""

    COLOURS = {k: lin(v) for k, v in {
        "scale": "#3d4047", "dark": "#25252a", "worn": "#6a5746", "belly": "#77654c", "belly_dark": "#3f3428", "crevice": "#171413",
        "leather": "#39322e", "horn_base": "#37322e", "horn_tip": "#b9ae96", "claw_base": "#3b352f", "claw_tip": "#14110f",
        "tooth": "#cabf9f", "mouth": "#4a1c18", "blue": "#3c4350",
    }.items()}

    def __init__(self, dragon, scales):
        self.dragon, self.scales, self.noise = dragon, scales, Noise()

    def skin(self, p, n, tangent, bitangent, extra):
        c, noise = self.COLOURS, self.noise
        dragon, scales = self.dragon, self.scales
        wt, leather_w, scute_w, arc = extra["head"], extra["arm"], extra["scute"], extra["arc"]
        near = scales.near(p)
        spacing = 0.098
        arc = arc + 0.42 * np.abs(p[:, 0])  # belly plates dip to a point in the middle

        def height(q, arc_q):
            h, edge, which, keel = scales.height(q, near)
            h = h * scales.r[which] * 0.36
            f = arc_q / spacing
            f = f - np.floor(f)
            plate = 0.016 * f ** 0.7 * smoothstep(1.0, 0.95, f) + 0.012 * np.exp(-np.abs(q[:, 0]) / 0.018)
            crease = noise(q * np.array([1, 1, 1], np.float32), 38, 2)
            fine = 0.0016 * crease
            leather = 0.014 * np.abs(noise(q * np.array([0.5, 1.6, 1.6], np.float32), 14, 3) - 0.5) + 0.25 * h
            out = h * (1 - scute_w) * (1 - leather_w) + leather * leather_w * (1 - scute_w) + plate * scute_w + fine
            return out, edge, which, keel, f

        lip = extra["lip"]  # quiet, fine skin along the lips
        h, edge, which, keel, f = height(p, arc)
        e = 0.0012
        side = np.sign(p[:, 0]) * 0.42
        t_arc = ((tangent * extra["arc_way"]).sum(1) + tangent[:, 0] * side) * e
        b_arc = ((bitangent * extra["arc_way"]).sum(1) + bitangent[:, 0] * side) * e
        dt = (height(p + tangent * e, arc + t_arc)[0] - h) / e
        db = (height(p + bitangent * e, arc + b_arc)[0] - h) / e
        limit = 1.6
        dt, db = np.clip(dt, -limit, limit) * (1 - 0.85 * lip), np.clip(db, -limit, limit) * (1 - 0.85 * lip)

        broad, mottled = noise(p, 2.3, 3), noise(p, 11, 3)
        tint = scales.tint[which]
        scale = mix(c["scale"], c["dark"], np.clip(tint * 0.9 + (broad - 0.5) * 1.3, 0, 1))
        scale = mix(scale, c["blue"], 0.35 * smoothstep(0.5, 0.75, broad))
        scale = mix(scale, c["worn"], np.clip(keel * 0.4 + 0.28 * (1 - smoothstep(0.1, 0.5, np.abs(edge - 0.6))), 0, 1) * smoothstep(0.35, 0.7, mottled))
        scale = mix(c["crevice"], scale, 0.25 + 0.75 * edge)
        leather = mix(c["leather"], c["dark"], smoothstep(0.35, 0.65, mottled))
        belly = mix(c["belly_dark"], c["belly"], smoothstep(0.0, 0.25, f) * (0.55 + 0.45 * mottled))
        belly = mix(belly, c["crevice"], smoothstep(0.93, 0.99, f))
        colour = mix(mix(scale, leather, leather_w * 0.8), belly, scute_w)
        colour = mix(colour, c["leather"], 0.6 * lip)
        colour = mix(colour, c["mouth"], extra["mouth"])
        rough = 0.72 - 0.30 * edge * (0.6 + 0.4 * keel) + 0.14 * (mottled - 0.5)
        rough = rough * (1 - leather_w) + leather_w * (0.60 - 0.12 * mottled)
        rough = rough * (1 - scute_w) + scute_w * (0.62 - 0.14 * f)
        rough = rough * (1 - extra["mouth"]) + 0.3 * extra["mouth"]
        # Large-scale shading so crevices stay dark at a distance
        shade = 0.6 + 0.4 * np.maximum(edge, scute_w)
        return colour, np.clip(rough, 0.24, 0.9), dt, db, shade

    def hard(self, p, kind, along):
        """Horn, claw, tooth and finger bone. along runs from the root (0) to the tip (1)."""
        c, noise = self.COLOURS, self.noise
        streak, spot = noise(p * np.array([1, 0.35, 0.35], np.float32), 60, 3), noise(p, 18, 3)
        horn = mix(c["horn_base"], c["horn_tip"], smoothstep(0.25, 0.95, along + 0.35 * (streak - 0.5)))
        claw = mix(c["claw_base"], c["claw_tip"], smoothstep(0.0, 0.7, along + 0.4 * (streak - 0.5)))
        bone = mix(mix(c["scale"], c["dark"], 0.35 + 0.65 * spot), c["worn"], smoothstep(0.45, 1.0, along) * smoothstep(0.3, 0.6, streak) * 0.8)  # raised scales
        colour = np.where((kind == 1)[:, None], horn, np.where((kind == 2)[:, None], claw, np.where((kind == 3)[:, None], c["tooth"] * (0.8 + 0.4 * streak[:, None]), bone)))
        rough = np.select([kind == 1, kind == 2, kind == 3], [0.66 - 0.18 * along, 0.42 - 0.12 * along, 0.28], 0.70 - 0.10 * along) + 0.22 * (spot - 0.5) + 0.14 * (streak - 0.5)
        return colour, rough

    def grain(self, p, kind):
        """Surface relief of hard parts in metres: long grooves in horn and raised scales, plus fine pitting."""
        groove = self.noise(p * np.array([1, 0.22, 0.22], np.float32), 55, 3)
        pits = self.noise(p, 130, 2)
        return np.select([kind == 1, kind == 2, kind == 3], [0.0085, 0.0025, 0.0], 0.0075) * groove + np.where(kind == 3, 0, 0.0014) * pits

    def paint(self, corners, size, chunk=700000):
        """corners holds per-triangle-corner arrays (T, 3, ...): uv, p, n, kind, and the vertex attributes in `extra`."""
        index, bary = rasterise(corners["uv"], size)
        covered = index >= 0
        rows = np.flatnonzero(covered)
        tri_all, b_all = index.ravel()[rows], bary.reshape(-1, 2)[rows]
        colour = np.zeros((size * size, 3), np.float32)
        orm = np.zeros((size * size, 3), np.float32)
        normal = np.tile(np.array([0, 0, 1], np.float32), (size * size, 1))
        p0, p1, p2 = (corners["p"][:, i].astype(np.float32) for i in range(3))
        e1, e2 = p1 - p0, p2 - p0
        duv1, duv2 = (corners["uv"][:, i] - corners["uv"][:, 0] for i in (1, 2))

        def work(part):
            tri, b = tri_all[part], b_all[part]
            w = np.c_[1 - b.sum(1), b].astype(np.float32)

            def at(name):
                v = corners[name][tri].astype(np.float32)
                return np.einsum("ij,ijk->ik", w, v) if v.ndim == 3 else (w * v).sum(1)

            p, n = at("p"), at("n")
            n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6)
            # The same tangent frame three.js derives in the shader
            q1, q0 = np.cross(e2[tri], n), np.cross(n, e1[tri])
            t = q1 * duv1[tri, :1] + q0 * duv2[tri, :1]
            bt = q1 * duv1[tri, 1:] + q0 * duv2[tri, 1:]
            t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-12)
            bt /= np.maximum(np.linalg.norm(bt, axis=1, keepdims=True), 1e-12)
            t, bt = t.astype(np.float32), bt.astype(np.float32)
            kind = corners["kind"][tri]
            col, rough = self.hard(p, kind, at("along"))
            ao = at("ao")
            nm = np.tile(np.array([0, 0, 1], np.float32), (len(tri), 1))
            base, e = self.grain(p, kind), 0.002
            nm[:, 0] = np.clip((base - self.grain(p + t * e, kind)) / e, -0.8, 0.8)
            nm[:, 1] = np.clip((base - self.grain(p + bt * e, kind)) / e, -0.8, 0.8)
            soft = np.flatnonzero((kind == 0) | (kind == 4) | (kind == 5))
            if len(soft):
                extra = {k: at(k)[soft] for k in ("head", "arm", "scute", "arc", "arc_way", "mouth", "lip")}
                c2, r2, dt, db, shade = self.skin(p[soft], n[soft], t[soft], bt[soft], extra)
                col[soft], rough[soft] = c2, r2
                ao[soft] *= shade
                nm[soft] = np.stack([-dt, -db, np.ones_like(dt)], 1)
            nm /= np.linalg.norm(nm, axis=1, keepdims=True)
            at_rows = rows[part]
            colour[at_rows], normal[at_rows] = col, nm
            orm[at_rows] = np.stack([np.clip(ao, 0.05, 1), rough, np.zeros_like(rough)], 1)

        with ThreadPoolExecutor(4) as pool:
            list(pool.map(work, np.array_split(np.arange(len(rows)), max(1, len(rows) // chunk + 1))))
        shape = (size, size, 3)
        return fill_gaps([to_srgb(colour).reshape(shape), normal.reshape(shape) * 0.5 + 0.5, orm.reshape(shape)], covered)


def grow_veins(points, roots, scale=1.0, rounds=160, kill=0.07):
    """Space colonisation: branches grow from the roots towards scattered points. Returns node positions and thickness."""
    step, reach, kill = 0.035 * scale, 0.45 * scale, kill * scale
    nodes, parent = [np.asarray(r, float) for r in roots], [-1] * len(roots)
    alive = np.asarray(points, float)
    for _ in range(rounds):
        if not len(alive):
            break
        tree = cKDTree(np.array(nodes))
        d, i = tree.query(alive)
        alive, i = alive[d > kill], i[d > kill]
        d = d[d > kill]
        pull = {}
        for j in np.flatnonzero(d < reach):
            way = alive[j] - nodes[i[j]]
            pull[i[j]] = pull.get(i[j], 0) + way / np.linalg.norm(way)
        if not pull:
            break
        for i0, way in pull.items():
            length = np.linalg.norm(way)
            if length < 1e-3:
                continue
            new = nodes[i0] + way / length * step
            if tree.query(new)[0] > step * 0.4:
                nodes.append(new)
                parent.append(i0)
    load = np.ones(len(nodes))
    for i in range(len(nodes) - 1, -1, -1):
        if parent[i] >= 0:
            load[parent[i]] += load[i]
    nodes = np.array(nodes)
    # Points between each node and its parent, so lines have no gaps
    child = np.array([i for i, q in enumerate(parent) if q >= 0])
    up = np.array([parent[i] for i in child])
    f = np.linspace(0, 1, 6)[:, None, None]
    line = (nodes[child] * (1 - f) + nodes[up] * f).reshape(-1, 2)
    return line, np.tile(load[child], 6)


def vein_net(flat, targets, roots, noise, rng, scale=1.0):
    """Veins at flat positions in metres: branches that grow from the roots towards the targets, and a fine net between them.

    Returns how much of a vein each position is, and its distance from the nearest branch.
    """
    line, load = grow_veins(targets, roots, scale)
    radius = 0.0025 * load ** 0.40 * scale ** 0.8
    veins = cKDTree(line)
    d, i = veins.query(flat, k=3, workers=-1)
    vein = np.exp(-((d / radius[np.minimum(i, len(line) - 1)]) ** 2)).max(1).astype(np.float32)
    # Between the branches, a net of fine vessels: the wandering borders between scattered cells
    wander = np.c_[flat, 0 * flat[:, 0]].astype(np.float32)
    wander = flat + 0.09 * scale * (np.stack([noise(wander, 5 / scale, 3), noise(wander + 40, 5 / scale, 3)], 1) - 0.5)
    lo, hi = flat.min(0), flat.max(0)
    for spacing, strength in ((0.30, 0.50), (0.12, 0.25)):
        spacing *= scale
        cells = np.stack(np.meshgrid(*[np.arange(a, b + spacing, spacing) for a, b in zip(lo, hi)]), -1).reshape(-1, 2)
        near2 = cKDTree(cells + rng.uniform(-0.5, 0.5, cells.shape) * spacing).query(wander, k=2, workers=-1)[0]
        vein = np.maximum(vein, strength * np.exp(-(((near2[:, 1] - near2[:, 0]) / (0.028 * spacing + 0.0022)) ** 2)).astype(np.float32))
    return vein, d[:, 0]


def vein_tree(flat, targets, roots, wrist, noise, rng):
    """Veins as light shows them in a real wing: a few trunks that fork again and again down to threads, and faint fibres stretched between them.

    Returns how much of a vein each position in metres is, 0 to 1, and how much of a fibre.
    """
    vein = np.zeros(len(flat), np.float32)
    # The threads grow from the trunks, so the second round starts where the first has been
    trunk, load = grow_veins(targets[: len(targets) // 9], roots, kill=0.12)
    twig, small = grow_veins(targets, trunk[rng.choice(len(trunk), min(900, len(trunk)), replace=False)], kill=0.04)
    near = flat + 0.012 * (np.stack([noise(np.c_[flat, 0 * flat[:, 0]].astype(np.float32) + k, 14, 2) for k in (0, 40)], 1) - 0.5)
    for line, weight, wide, power, strength in ((twig, small, 0.0021, 0.30, 0.55), (trunk, load, 0.0026, 0.42, 1.0)):
        d, i = cKDTree(line).query(near, k=3, workers=-1)
        radius = wide * weight[np.minimum(i, len(line) - 1)] ** power
        # Thinner than a pixel means fainter, not broken up into dots
        faint = np.clip(radius / 0.0042, 0, 1)
        vein = np.maximum(vein, (strength * faint * np.exp(-((d / np.maximum(radius, 0.0032)) ** 2))).max(1).astype(np.float32))
    return vein, wing_fibres(flat, wrist, noise)


def wing_fibres(flat, wrist, noise):
    """Elastic threads in the skin, 0 to 1, as in a bat's wing. One family only, for two that cross read as cloth: it runs out from the wrist and bends towards the
    trailing edge, uneven in distance and strength, in patches. Across it go a few slack wrinkles close to the free edge."""
    x, y = np.abs(flat[:, 0]) - abs(wrist[0]), flat[:, 1] - wrist[1]
    rho, theta = np.hypot(x, y), np.arctan2(y, x)
    here = np.c_[flat, 0 * rho].astype(np.float32)
    ridge = lambda q, sharp: (1 - np.abs(2 * q - 1)) ** sharp
    way = theta - 0.16 * rho + 0.10 * (noise(here, 0.8, 1) - 0.5)  # the threads wander
    # Two spacings that take turns, neither of them even
    wide, close = (noise(np.stack([rho * 0.7 + k, way * f, 0 * rho + k], 1).astype(np.float32), 1.0, 2) for f, k in ((27, 3), (66, 11)))
    patch = smoothstep(0.42, 0.66, noise(here + 7, 1.7, 3))
    other = smoothstep(0.50, 0.70, noise(here + 31, 2.6, 2))
    threads = ridge(wide, 7) * (0.25 + 0.75 * patch) + 0.55 * ridge(close, 5) * other
    # How far out towards the free edge, from where the skin ends in each direction
    turn = np.clip(((theta + np.pi) / (2 * np.pi) * 180).astype(int), 0, 179)
    ends = np.zeros(180)
    np.maximum.at(ends, turn, rho)
    ends = np.convolve(np.r_[ends[-4:], ends, ends[:4]], np.ones(9) / 9, "valid")
    out = rho / np.maximum(ends[turn], 1e-3)
    slack = ridge(noise(np.stack([rho * 4.5, way * 2.5, 0 * rho + 23], 1).astype(np.float32), 1.0, 2), 8)
    slack = slack * smoothstep(0.72, 0.93, out) * smoothstep(0.5, 0.65, noise(here + 53, 1.3, 2))
    return np.clip(threads + 0.7 * slack, 0, 1).astype(np.float32)


def paint_membrane(xy, sheets_xy, bones, rim, wrist, size, noise, upper=False, seed=5):
    """Wing skin over a grid of flat positions: colour, normal, and veins-roughness-thickness.

    xy is (H, W, 2) in metres. bones is an array of points on the fingers and arm, rim one
    along the free edge. The upper side of the wings is charcoal with patches of rust; everything else is red-orange.
    """
    rng = np.random.default_rng(seed)
    flat = xy.reshape(-1, 2)
    tree = cKDTree(bones)
    to_bone = tree.query(flat, workers=-1)[0].astype(np.float32)
    # Roots every so often along the bones, targets scattered over the skin
    scale = min(1.0, float(np.ptp(sheets_xy, axis=0).max()) / 3)
    targets = sheets_xy[rng.choice(len(sheets_xy), 420)] + rng.normal(size=(420, 2)) * 0.05 * scale
    vein, d = vein_net(flat, targets, bones[::45], noise, rng, scale)
    to_rim = cKDTree(rim).query(flat, workers=-1)[0].astype(np.float32)
    glow = np.exp(-(d / 0.02) ** 2).astype(np.float32)
    rel = flat - wrist
    rho, theta = np.linalg.norm(rel, axis=1), np.arctan2(rel[:, 1], rel[:, 0])
    polar = np.stack([rho * 26, theta * 5, 0 * rho], 1).astype(np.float32)
    streak = noise(polar, 1.0, 3)
    p3 = np.c_[flat, 0 * rho].astype(np.float32)
    blotch, fine = noise(p3, 2.2, 3), noise(p3, 30, 3)
    near = np.exp(-to_bone / (0.075 * scale ** 0.5))
    border = np.exp(-to_rim / (0.10 * scale ** 0.5)) * (scale == 1)
    # Tension folds that fan out from the bones
    fold = noise(np.stack([rho * 3.2, theta * 34, 0 * rho], 1).astype(np.float32), 1.0, 2)
    thick = np.clip(0.16 + 0.75 * near + 0.45 * vein + 0.10 * (streak - 0.5) + 0.12 * (blotch - 0.5), 0.03, 1)
    height = 0.0045 * vein + 0.003 * streak * (1 - near) + 0.010 * fold * (1 - near) + 0.0012 * fine
    amber, brown, grey, red = lin("#8f4f2c"), lin("#6b3420"), lin("#2c2624"), lin("#34100b")
    if scale < 1:  # tail fin and frill: dark at the root and along the ribs, dusty pink towards the edge
        colour = mix(lin("#5b4340"), lin("#6f514b"), blotch)
        colour = mix(colour, lin("#2a2628"), np.clip(near * 1.6, 0, 1))
        colour = mix(colour, red, 0.18 * vein)
    elif upper:
        rust = smoothstep(0.52, 0.72, blotch + 0.35 * (streak - 0.5) + 0.12 * border)
        colour = mix(mix(lin("#3b3839"), lin("#4a4645"), fine), lin("#5a3d31"), 0.55 * rust)
        colour = mix(colour, lin("#1f1c1d"), np.clip(near + 0.7 * border + 0.45 * smoothstep(0.55, 0.8, streak), 0, 1))
        colour = mix(colour, lin("#120d0e"), 0.55 * vein + 0.15 * glow)
    else:
        colour = mix(brown, amber, smoothstep(0.35, 0.65, blotch + 0.25 * (streak - 0.5)))
        colour = mix(colour, grey, np.clip(near * 1.15 + 0.75 * border + 0.30 * smoothstep(0.5, 0.75, streak), 0, 1))
        colour = mix(colour, red, 0.62 * vein + 0.12 * glow)
    rough = np.clip(0.58 - 0.10 * vein + 0.16 * (fine - 0.5), 0.4, 0.75)
    shape = xy.shape[:2]
    step = np.linalg.norm(xy[0, 1] - xy[0, 0])
    gy, gx = np.gradient(height.reshape(shape), step)
    n = np.stack([-gx, -gy, np.ones(shape, np.float32)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    # Red holds the vein pattern, which the game lights up in blue for the storm stage
    orm = np.stack([vein, rough, thick], -1).reshape(*shape, 3)
    return to_srgb(colour).reshape(*shape, 3), n * 0.5 + 0.5, orm


def paint_eye(size=512, seed=2):
    """Amber iris with a slit pupil, looking straight out of the middle of the image."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[-1:1:size * 1j, -1:1:size * 1j]
    r, a = np.hypot(x, y), np.arctan2(y, x)
    spokes = ndimage.gaussian_filter1d(rng.random(720), 1.2, mode="wrap")
    spokes = (spokes - spokes.min()) / np.ptp(spokes)
    fibre = np.interp(a, np.linspace(-np.pi, np.pi, 720), spokes)
    ring = 0.55
    colour = mix(lin("#d98f2c"), lin("#7a3d10"), smoothstep(0.15, ring, r + 0.12 * (fibre - 0.5)))
    colour = mix(colour, lin("#f0c258"), 0.6 * fibre * smoothstep(0.42, 0.2, r))
    colour = mix(colour, lin("#1a0f08"), smoothstep(ring - 0.07, ring + 0.02, r))
    slit = np.abs(x) / np.maximum(0.085 * np.sqrt(np.maximum(1 - (y / 0.44) ** 2, 0)), 1e-3)
    colour = mix(lin("#050302"), colour, smoothstep(0.85, 1.15, slit))
    return to_srgb(colour)
