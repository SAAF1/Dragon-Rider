"""Basalt as a signed distance field: big masses first, then fracture, strata and columns cut into them.

A field, unlike a displaced mesh, can overhang, and it can be evaluated again at any point, so the normal bake
reads detail finer than the sculpted mesh.

Masses are rows of a float array. Units are metres, z is up, negative is inside.
"""
import math

import numpy as np
from numba import njit, prange

SIDES = 9
RINGS = 7
# kind, cx, cy, z0, z1, tilt x, tilt y, lean x, lean y, blend, then RINGS radius factors, then SIDES facet cosines, sines and radii.
PRISM, TUBE, CAVE, FLAT, CLEAR = 0.0, 1.0, 2.0, 3.0, 4.0
ROW = 10 + RINGS + 3 * SIDES + 1


def prism(rng, centre, z, radius, profile=(1, 1, 1, 1, 1, 1, 1), tilt=(0, 0), lean=(0, 0), squash=1.0, turn=0.0, blend=5.0, rough=0.22):
    """A faceted column of rock. profile scales its width from bottom to top."""
    angles = (np.arange(SIDES) + rng.uniform(-0.32, 0.32, SIDES)) * math.tau / SIDES + rng.uniform(0, math.tau)
    # Support distance of an ellipse, so squash and turn give long headlands.
    support = np.sqrt(np.cos(angles - turn) ** 2 + (squash * np.sin(angles - turn)) ** 2)
    radii = radius * support * rng.uniform(1 - rough, 1 + rough * 0.5, SIDES)
    ring = np.interp(np.linspace(0, 1, RINGS), np.linspace(0, 1, len(profile)), profile)
    return np.array([PRISM, *centre, *z, *tilt, *lean, blend, *ring, *np.cos(angles), *np.sin(angles), *radii, radii.max() * ring.max()])


def tube(a, b, half_width, half_height, blend=10.0):
    """One straight piece of an arch: from a to b, with (start, end) half sizes."""
    row = np.zeros(ROW)
    row[0] = TUBE
    row[1:7] = [*a, *b]
    row[9] = blend
    row[10:14] = [*half_width, *half_height]
    return row


def cave(centre, size, blend=6.0):
    row = np.zeros(ROW)
    row[0] = CAVE
    row[1:7] = [*centre, *size]
    row[9] = blend
    return row


def flat(centre, level, reach, keep=0.15, deep=1e6):
    """Ground people walk on, or the bed of a pool: level inside the first radius, and as nature left it outside the second.

    keep: share of the natural bumps. deep: how thick the ground is made; shelves that hang over the sea need their undersides.
    """
    row = np.zeros(ROW)
    row[0] = FLAT
    row[1:8] = [*centre, level, *reach, keep, deep]
    return row


def clear(centre, size, rough=0.6):
    """Room that must stay free whatever the cracks and blocks do: a vault over a place where people walk. rough: metres that its walls may stand in."""
    row = np.zeros(ROW)
    row[0] = CLEAR
    row[1:8] = [*centre, *size, rough]
    return row


@njit(cache=True, inline="always")
def _hash(x, y, z, s):
    h = (x * 374761393) ^ (y * 668265263) ^ (z * 1440662683) ^ (s * 974634221)
    h &= 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h = ((h ^ (h >> 16)) * 2246822519) & 0xFFFFFFFF
    return ((h ^ (h >> 13)) & 0xFFFFFF) / 16777216.0


@njit(cache=True)
def noise(x, y, z, s):
    xi, yi, zi = math.floor(x), math.floor(y), math.floor(z)
    fx, fy, fz = x - xi, y - yi, z - zi
    u, v, w = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy), fz * fz * (3 - 2 * fz)
    xi, yi, zi = int(xi), int(yi), int(zi)
    a = _hash(xi, yi, zi, s) * (1 - u) + _hash(xi + 1, yi, zi, s) * u
    b = _hash(xi, yi + 1, zi, s) * (1 - u) + _hash(xi + 1, yi + 1, zi, s) * u
    c = _hash(xi, yi, zi + 1, s) * (1 - u) + _hash(xi + 1, yi, zi + 1, s) * u
    d = _hash(xi, yi + 1, zi + 1, s) * (1 - u) + _hash(xi + 1, yi + 1, zi + 1, s) * u
    return ((a * (1 - v) + b * v) * (1 - w) + (c * (1 - v) + d * v) * w) * 2 - 1


@njit(cache=True)
def fbm(x, y, z, s, octaves):
    total, amp = 0.0, 0.5
    for i in range(octaves):
        total += amp * noise(x, y, z, s + i)
        x, y, z, amp = x * 2.03, y * 2.03, z * 2.03, amp * 0.5
    return total


@njit(cache=True)
def blocks(x, y, z, sx, sy, sz, s, flat):
    """Fracture cell at a point: random height in [-1, 1] with a tilted face, and distance to the nearest crack.

    flat ignores z, which gives vertical columns instead of blocks.
    """
    x, y, z = x / sx, y / sy, z / sz
    xi, yi, zi = int(math.floor(x)), int(math.floor(y)), int(math.floor(z))
    f1, f2 = 9.0, 9.0
    bx, by, bz = 0, 0, 0
    ox = oy = oz = 0.0
    for k in range(0 if flat else -1, 1 if flat else 2):
        for j in range(-1, 2):
            for i in range(-1, 2):
                cx, cy, cz = xi + i, yi + j, 0 if flat else zi + k
                px = cx + 0.1 + 0.8 * _hash(cx, cy, cz, s) - x
                py = cy + 0.1 + 0.8 * _hash(cx, cy, cz, s + 1) - y
                pz = 0.0 if flat else cz + 0.15 + 0.7 * _hash(cx, cy, cz, s + 2) - z
                # A rounded box metric gives squarer, more basalt-like blocks than plain distance.
                d = 0.8 * max(abs(px), abs(py), abs(pz)) + 0.2 * math.sqrt(px * px + py * py + pz * pz)
                if d < f1:
                    f2, f1 = f1, d
                    bx, by, bz, ox, oy, oz = cx, cy, cz, px, py, pz
                elif d < f2:
                    f2 = d
    height = _hash(bx, by, bz, s + 3) * 2 - 1
    tilt = (ox * (_hash(bx, by, bz, s + 4) - 0.5) + oy * (_hash(bx, by, bz, s + 5) - 0.5) + oz * (_hash(bx, by, bz, s + 6) - 0.5)) * 1.7
    return height + tilt, f2 - f1


@njit(cache=True)
def _smin(a, b, k):
    h = max(k - abs(a - b), 0.0) / k
    return min(a, b) - h * h * k * 0.25


@njit(cache=True)
def masses(x, y, z, rows):
    d = 1e6
    for r in range(rows.shape[0]):
        m = rows[r]
        if m[0] == PRISM:
            t = min(max((z - m[3]) / (m[4] - m[3]), 0.0), 1.0)
            ring = t * (RINGS - 1)
            i = min(int(ring), RINGS - 2)
            width = m[10 + i] + (m[11 + i] - m[10 + i]) * (ring - i)
            px, py = x - m[1] - m[7] * t, y - m[2] - m[8] * t
            # Too far to change the result, even blended. No gap between facets is wide enough to break the 0.75.
            if max(0.75 * math.sqrt(px * px + py * py) - m[ROW - 1], m[3] - z, z - m[4] - 60) > d + m[9]:
                continue
            v = m[3] - z
            size = 0.0
            for k in range(SIDES):
                r = m[10 + RINGS + 2 * SIDES + k] * width
                size += r / SIDES
                v = max(v, px * m[10 + RINGS + k] + py * m[10 + RINGS + SIDES + k] - r)
            # Tops are domed and their rims worn round, or the turf ends in a thin flat lip.
            top = z - m[4] - m[5] * px - m[6] * py + 0.2 * (px * px + py * py) / (size + 1.0)
            v = -_smin(-v, -top, min(4.0 + 0.16 * size, 16.0))
            d = _smin(d, v, m[9])
        elif m[0] == TUBE:
            ax, ay, az, bx, by, bz = m[1], m[2], m[3], m[4], m[5], m[6]
            dx, dy, dz = bx - ax, by - ay, bz - az
            away = math.sqrt((x - (ax + bx) / 2) ** 2 + (y - (ay + by) / 2) ** 2 + (z - (az + bz) / 2) ** 2)
            if away - 0.5 * (abs(dx) + abs(dy) + abs(dz)) - 2 * max(m[10], m[11], m[12], m[13]) > d + m[9]:
                continue
            t = min(max(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz), 0.0), 1.0)
            px, py, pz = x - ax - t * dx, y - ay - t * dy, z - az - t * dz
            flat = math.sqrt(dx * dx + dy * dy) + 1e-6
            side = abs(-px * dy + py * dx) / flat
            rest = math.sqrt(max(px * px + py * py + pz * pz - side * side, 0.0))
            w = m[10] + (m[11] - m[10]) * t
            h = m[12] + (m[13] - m[12]) * t
            qx, qy = side - w * 0.72, rest - h * 0.72
            round_ = min(w, h) * 0.28
            v = math.sqrt(max(qx, 0.0) ** 2 + max(qy, 0.0) ** 2) + min(max(qx, qy), 0.0) - round_
            d = _smin(d, v, m[9])
        elif m[0] == CAVE:
            px, py, pz = (x - m[1]) / m[4], (y - m[2]) / m[5], (z - m[3]) / m[6]
            v = (math.sqrt(px * px + py * py + pz * pz) - 1) * min(m[4], m[5], m[6])
            d = -_smin(-d, v, m[9])
    return d


@njit(cache=True)
def field(x, y, z, rows, beds, seed, fine):
    """The finished rock. beds rows: bottom height, offset, columnar flag, setting (see bedding). fine adds detail for the bake only."""
    # Bend the space a little, so no big face is a perfect plane.
    wx = x + 9 * fbm(x / 95, y / 95, z / 130, seed, 2) + 1.2 * noise(x / 21, y / 21, z / 21, seed + 3)
    wy = y + 9 * fbm(x / 95, y / 95, z / 130, seed + 11, 2) + 1.2 * noise(x / 21, y / 21, z / 21, seed + 4)
    base = masses(wx, wy, z, rows)
    if abs(base) > 18 + beds[0, 3]:
        return base
    up = (masses(wx, wy, z + 1.5, rows) - base) / 1.5
    turf = min(max((up - 0.68) / 0.22, 0.0), 1.0) if z > beds[1, 3] else 0.0
    turf = turf * turf * (3 - 2 * turf)

    # Beds dip and undulate. Columns break off at different heights, so their bed lookup is shifted per column.
    column, column_edge = blocks(wx, wy, 0.0, 6.5, 6.5, 1.0, seed + 20, True)
    level = z + 6 * fbm(x / 160, y / 160, 0.0, seed + 30, 2) + 0.035 * x - 0.02 * y
    bed = np.searchsorted(beds[:, 0], level + 3.0 * column, side="right") - 1
    if beds[min(max(bed, 0), beds.shape[0] - 1), 2] < 0.5:
        bed = np.searchsorted(beds[:, 0], level + 0.5 * noise(x / 9, y / 9, z / 9, seed + 31), side="right") - 1
    bed = min(max(bed, 0), beds.shape[0] - 1)
    columnar = beds[bed, 2] > 0.5

    # Joints run straight down through a bed and stop at the next one, which is what makes a cliff look built of blocks.
    low = beds[bed, 0]
    high = beds[bed + 1, 0] if bed + 1 < beds.shape[0] else low + 30
    seam = min(level - low, high - level)
    big, big_edge = blocks(wx, wy, z, 33.0, 33.0, 52.0, seed + 40, False)
    joint, joint_edge = blocks(wx, wy, 0.0, 21.0, 21.0, 1.0, seed + 400 + bed // 3 * 7, True)
    slab, slab_edge = blocks(wx, wy, z, 74.0, 74.0, 120.0, seed + 35, False)
    out = beds[0, 3] * (slab - 0.6 * math.exp(-((slab_edge / 0.03) ** 2))) + beds[bed, 1]
    out += 3.6 * big + 4.8 * joint - 2.4 * math.exp(-((joint_edge / 0.035) ** 2)) - 1.1 * math.exp(-((seam / 0.7) ** 2))
    if columnar:
        out += 1.8 * column - 1.6 * math.exp(-((column_edge / 0.1) ** 2))
        small, small_edge = blocks(wx, wy, z, 6.5, 6.5, 9.0, seed + 60, False)
        out += 0.4 * small
    else:
        # Thinner courses inside the bed, each with joints of its own.
        course = (high - low) / max(1.0, round((high - low) / 6.5))
        row = int((level - low) / course)
        inside = (level - low) - row * course
        mid, mid_edge = blocks(wx, wy, 0.0, 8.5, 8.5, 1.0, seed + 900 + bed * 31, True)
        out += 1.9 * mid + 0.9 * (_hash(bed, row, 0, seed + 50) - 0.5)
        out -= 0.9 * math.exp(-((mid_edge / 0.05) ** 2)) + 0.6 * math.exp(-((min(inside, course - inside) / 0.4) ** 2))
        small, small_edge = blocks(wx, wy, z, 4.2, 4.2, 3.4, seed + 60, False)
        out += 0.55 * small - 0.25 * math.exp(-((small_edge / 0.07) ** 2))
    out += 0.45 * fbm(x / 11, y / 11, z / 7, seed + 70, 3)
    if fine:
        chip, chip_edge = blocks(wx, wy, z, 1.9, 1.9, 1.6, seed + 80, False)
        out += 0.2 * chip - 0.12 * math.exp(-((chip_edge / 0.09) ** 2)) + 0.25 * fbm(x / 2.2, y / 2.2, z / 1.4, seed + 90, 3)
    mid_height = small
    ground = 7.0 * fbm(x / 38, y / 38, z / 38, seed + 100, 3) - 1.5 + 0.9 * mid_height + 0.9 * noise(x / 4.5, y / 4.5, z / 4.5, seed + 110)
    d = base - (out * (1 - turf) + ground * turf) * 0.95
    for r in range(rows.shape[0]):
        m = rows[r]
        if m[0] != FLAT:
            continue
        away = math.sqrt((x - m[1]) ** 2 + (y - m[2]) ** 2)
        if away > m[5] or z < m[3] - m[7]:
            continue
        t = min(max((m[5] - away) / (m[5] - m[4]), 0.0), 1.0) * min((z - m[3] + m[7]) / (m[7] * 0.6), 1.0)
        t = t * t * (3 - 2 * t)
        d += (z - m[3] - (ground + 1.5) * m[6] - d) * t
    for r in range(rows.shape[0]):
        m = rows[r]
        if m[0] != CLEAR:
            continue
        px, py, pz = (x - m[1]) / m[4], (y - m[2]) / m[5], (z - m[3]) / m[6]
        room = (math.sqrt(px * px + py * py + pz * pz) - 1) * min(m[4], m[5], m[6])
        if room < 14:
            d = -_smin(-d, room - (small + 0.6 * big) * m[7], 2.5)
    return d


@njit(parallel=True, cache=True)
def fill(origin, step, shape, rows, beds, seed):
    """Sample the field on a grid. Far from the surface only the masses are evaluated, and only coarsely."""
    nx, ny, nz = shape
    grid = np.empty((nx, ny, nz), np.float32)
    c = 8
    for bi in prange((nx + c - 1) // c):
        for bj in range((ny + c - 1) // c):
            for bk in range((nz + c - 1) // c):
                i0, j0, k0 = bi * c, bj * c, bk * c
                i1, j1, k1 = min(i0 + c, nx), min(j0 + c, ny), min(k0 + c, nz)
                x, y, z = (origin[0] + (i0 + c / 2) * step, origin[1] + (j0 + c / 2) * step, origin[2] + (k0 + c / 2) * step)
                d = masses(x, y, z, rows)
                if abs(d) > 34 + beds[0, 3] + c * step * 1.6:
                    grid[i0:i1, j0:j1, k0:k1] = d
                    continue
                for i in range(i0, i1):
                    for j in range(j0, j1):
                        for k in range(k0, k1):
                            grid[i, j, k] = field(origin[0] + i * step, origin[1] + j * step, origin[2] + k * step, rows, beds, seed, False)
    return grid


@njit(parallel=True, cache=True)
def settle(points, normals, rows, beds, seed, reach):
    """Slide points onto the fine surface along their normals. Returns the points and the surface normals there."""
    out = points.copy()
    grads = np.empty_like(points)
    for i in prange(points.shape[0]):
        x, y, z = points[i]
        nx, ny, nz = normals[i]
        moved = 0.0
        for _ in range(5):
            step = min(max(-0.7 * field(x + nx * moved, y + ny * moved, z + nz * moved, rows, beds, seed, True), -1.5), 1.5)
            moved = min(max(moved + step, -reach), reach)
        x, y, z = x + nx * moved, y + ny * moved, z + nz * moved
        e = 0.22
        gx = field(x + e, y, z, rows, beds, seed, True) - field(x - e, y, z, rows, beds, seed, True)
        gy = field(x, y + e, z, rows, beds, seed, True) - field(x, y - e, z, rows, beds, seed, True)
        gz = field(x, y, z + e, rows, beds, seed, True) - field(x, y, z - e, rows, beds, seed, True)
        length = math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-9
        # Blending in the mesh normal keeps texels that crossed a crack from pointing somewhere wild.
        gx, gy, gz = gx / length + 0.25 * nx, gy / length + 0.25 * ny, gz / length + 0.25 * nz
        length = math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-9
        out[i] = (x, y, z)
        grads[i] = (gx / length, gy / length, gz / length)
    return out, grads


def bedding(rng, low, high, columnar=0.4, ledge=1.7, slabs=2.0, turf_from=-1e9):
    rows, z = [], low - 40
    while z < high + 40:
        rows.append((z, rng.uniform(-ledge, ledge * 0.7), float(rng.random() < columnar), slabs))
        z += rng.choice([rng.uniform(4, 9), rng.uniform(12, 24), rng.uniform(24, 46)], p=[0.35, 0.4, 0.25])
    rows = np.array(rows)
    rows[1, 3] = turf_from  # Spare cells carry two settings for the whole formation.
    return rows
