"""Where plants grow and water falls, worked out from the finished rock and saved for the game."""
import math

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

from . import rock
from .plants import CARDS

CARD = {name: i for i, (name, *_) in enumerate(CARDS)}
TREES = [CARD[c] for c in ("tree_a", "tree_b", "tree_c", "tree_d")]
BUSHES = [CARD[c] for c in ("bush_a", "bush_b", "bush_c", "bush_d", "bush_f")]
GRASS = [CARD["grass"]]
FERNS = [CARD["fern_a"]]
SWAG = CARD["swag"]
VINES = [CARD[c] for c in ("vine_a", "vine_b", "vine_c", "vine_d")]
GLOW = 100  # Added to the card number of a glowing plant.

# How overgrown each formation is: trees, bushes, ferns, vines and grass tufts per 1000 square metres of suitable rock.
WILD = {"isle": (6, 15, 12, 7, 16), "arch": (6, 15, 12, 7, 16), "stack": (0, 0.7, 1.2, 0, 24), "spire": (0.4, 1.6, 1.0, 0.3, 5), "arch_sea": (0.1, 1.5, 1, 0.6, 14),
        "glade": (0.5, 2, 9, 2.5, 3), "ledge": (0.25, 1.4, 5, 2.5, 3)}


def _samples(co, no, rng, per_square_metre):
    """Random points on a mesh: position, normal."""
    face = np.cross(co[:, 1] - co[:, 0], co[:, 2] - co[:, 0])
    area = np.linalg.norm(face, axis=1) / 2
    count = int(area.sum() * per_square_metre)
    t = rng.choice(len(co), count, p=area / area.sum())
    a, b = rng.random((2, count))
    flip = a + b > 1
    a[flip], b[flip] = 1 - a[flip], 1 - b[flip]
    w = np.stack([1 - a - b, a, b], 1)[..., None]
    smooth = (no[t] * w).sum(1)
    flat = face[t] / (area[t, None] * 2 + 1e-9)
    normal = smooth / (np.linalg.norm(smooth, axis=1, keepdims=True) + 1e-9)
    return (co[t] * w).sum(1), normal, flat


def cave_mask(points, rows, grow=1.2):
    """1 deep in a grotto, 0 outside."""
    out = np.zeros(len(points), np.float32)
    for r in rows[rows[:, 0] == rock.CAVE]:
        d = np.linalg.norm((points - r[1:4]) / (r[4:7] * grow), axis=1)
        out = np.maximum(out, np.clip((1 - d) * 3.2, 0, 1))
    return out


def plants(sculpt, co, no, seed):
    """Rows of card, x, y, z, height, turn in degrees, brightness. Shuffled, so any prefix is an even thinning."""
    rng = np.random.default_rng(seed)
    name = sculpt.name
    wild = WILD.get(name) or WILD[name.split("_")[0]]
    density = 0.25
    at, normal, flat = _samples(co, no, rng, density)
    if sculpt.shape.floor is not None:
        keep = at[:, 2] > 24
        at, normal, flat = at[keep], normal[keep], flat[keep]
    up = np.minimum(normal[:, 2], flat[:, 2] + 0.15)
    # Plants gather in clumps with bare turf between.
    clump = np.array([rock.fbm(x / 26, y / 26, z / 26, seed, 3) for x, y, z in at])
    crowd = np.clip(0.5 + clump * 2.6, 0.04, 2.2)
    roll = rng.random(len(at)) * 1000 * density
    rows = []

    def grow(mask, rate, cards, height, sink, glow=0):
        for i in np.flatnonzero(mask & (roll < rate * crowd)):
            card = cards[rng.integers(len(cards))]
            tall = rng.uniform(*height) * (0.75 + 0.35 * min(crowd[i], 1.4))
            x, y, z = at[i]
            rows.append((card + glow, x, y, z - sink * tall, tall, rng.uniform(0, 360), rng.uniform(0.75, 1.2)))
        roll[mask & (roll < rate * crowd)] = 1e9

    caves = cave_mask(at, sculpt.rows)
    lit = caves < 0.05
    grow(lit & (up > 0.72), wild[0], TREES, (17, 40), 0.05)
    grow(lit & (up > 0.5), wild[1], BUSHES, (3, 7.5) if name.startswith(("isle", "arch_h", "arch_sm")) else (1.8, 4.5), 0.12)
    grow(lit & (up > 0.3), wild[2] + wild[1] * 0.6, FERNS + BUSHES[:3], (2.5, 5.5), 0.15)
    grow(lit & (up > 0.55), wild[4], GRASS, (1.6, 3.4), 0.1)
    # Glowing plants crowd together deep inside a grotto and never spill out over its lip.
    grow((caves > 0.3) & (clump > -0.05), 260 if sculpt.shape.size == 1 else 22, FERNS + GRASS, (1.6, 5), 0.12, GLOW)

    # Creepers hang from rock faces just under a turf edge, and from the undersides of arches.
    turf = at[up > 0.6]
    if len(turf):
        steep = lit & (np.abs(normal[:, 2]) < 0.45)
        near, which = cKDTree(turf).query(at, distance_upper_bound=9)
        below = np.isfinite(near)
        below[below] = turf[which[below], 2] > at[below, 2] + 1
        under = lit & (normal[:, 2] < -0.5) & (clump > 0.1) if name.startswith("arch") else np.zeros(len(at), bool)
        for mask, rate, reach in ((steep & below, wild[3] * 2.2, 1.0), (under, wild[3] * 0.55, 1.3)):
            for i in np.flatnonzero(mask & (roll < rate * crowd)):
                tall = rng.uniform(16, 52) * reach * (0.6 + 0.4 * min(crowd[i], 1.5))
                # As far out as the stems of vineShape() in terrainSprigs.ts reach back, so that they come out of the rock
                out = normal[i] * np.array([1, 1, 0]) * min(1.8 / sculpt.shape.size, tall * 0.07)
                x, y, z = at[i] + out
                # Turned to lie along the face.
                turn = math.degrees(math.atan2(normal[i, 1], normal[i, 0])) + 90 + rng.uniform(-20, 20)
                if reach > 1.2 and rng.random() < 0.3:  # Loops slung from the arch's underside.
                    rows.append((SWAG, x, y, z - tall * 0.8, tall, rng.uniform(-25, 25), rng.uniform(0.75, 1.1)))
                    continue
                rows.append((VINES[rng.integers(4)], x, y, z - tall + 1.5, tall, turn, rng.uniform(0.75, 1.15)))
    rows = np.array(rows)
    if sculpt.shape.size != 1:
        # The game moves plants with their rock, but takes their height as it is. Close by it draws ferns at under half of that
        rows[:, 4] *= np.where(np.isin(rows[:, 0] % GLOW, FERNS + GRASS), 2.2, 1) * sculpt.shape.size
    for x, y, r, tallest in sculpt.shape.clear:
        rows = rows[(np.hypot(rows[:, 1] - x, rows[:, 2] - y) > r) | (rows[:, 4] <= tallest)]
    rng.shuffle(rows)
    return rows


def _to_falls(points, falls):
    """Distance from each point to the nearest waterfall, in widths of that fall."""
    near = np.full(len(points), 1e9)
    for fall in falls:
        path = np.array(fall["path"])
        for a, b in zip(path[:-1], path[1:]):
            t = np.clip(((points - a) @ (b - a)) / ((b - a) @ (b - a) + 1e-9), 0, 1)
            near = np.minimum(near, np.linalg.norm(points - a - t[:, None] * (b - a), axis=1) / fall["width"])
    return near


def wet_mask(points, falls):
    return np.clip(1.9 - _to_falls(points, falls) * 0.85, 0, 1).astype(np.float32)


def clear_water(rows, falls):
    """Pull up whatever grows in a stream or a waterfall."""
    return rows[_to_falls(rows[:, 1:4], falls) > 0.75]


def waterfall(sculpt, start, heading, width, drop):
    """The cleanest drop near the given heading: water that has to swerve round ledges looks like a bent hose."""
    best = None
    for swing in range(-60, 61, 10) if sculpt.shape.size == 1 else (0,):
        try:
            path, swerve = _drop(sculpt, start, heading + math.radians(swing), width, drop)
        except ValueError:
            continue
        if best is None or swerve + abs(swing) * 0.1 < best[0]:
            best = swerve + abs(swing) * 0.1, path
    if best is None:
        raise ValueError(f"{sculpt.name}: no waterfall fits at {start}")
    return best[1]


def _drop(sculpt, start, heading, width, drop):
    """Walk from a point on top towards the edge, then follow the drop. Returns lip-to-foot points, clear of the rock."""
    args = sculpt.rows, sculpt.beds, sculpt.seed
    dx, dy = math.cos(heading), math.sin(heading)

    def ground(out, top):
        x, y = start[0] + dx * out, start[1] + dy * out
        z = top
        while z > start[2] - 90:
            if rock.field(x, y, z, *args, False) < 0:
                return z
            z -= 1.0
        return None

    out, level = 0.0, ground(0.0, start[2] + 25)
    if level is None:
        raise ValueError(f"{sculpt.name}: waterfall starts off the rock")
    path = []
    while True:
        ahead = ground(out + 2, level + 4)
        if ahead is None or ahead < level - 14:
            break
        out, level = out + 2, min(ahead, level + 0.2)
        path.append((out, level + 0.6))
    # A stream feeds the lip: keep the last thirty metres of its bed.
    path = path[-16::3]
    reach, z, swerve = out, level, 0.0
    fallen = 0.0
    while fallen < drop:
        fallen += 6
        z = level - fallen
        arc = out + 2 + 1.0 * math.sqrt(fallen)
        reach = max(reach, arc)
        for side in (-0.35, 0.0, 0.35):
            for k in range(30):
                x = start[0] + dx * reach - dy * side * width
                y = start[1] + dy * reach + dx * side * width
                if rock.field(x, y, z, *args, False) > 1.2:
                    break
                reach += 1.0
        swerve = max(swerve, reach - arc)
        path.append((reach, z))
    # The water cannot jump sideways: spread each push outwards over the fall above it.
    r = np.array([p[0] for p in path])
    for i in range(len(r) - 2, 0, -1):
        r[i] = max(r[i], r[i + 1] - 7.0)
    smooth = ndimage.gaussian_filter1d(r, 2.0, mode="nearest")
    r = np.maximum(smooth, np.where(np.arange(len(r)) < 7, r, r - 0.8))
    return [[round(start[0] + dx * a, 1), round(start[1] + dy * a, 1), round(z, 1)] for a, (_, z) in zip(r, path)], swerve
