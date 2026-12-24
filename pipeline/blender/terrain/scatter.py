"""Where plants grow and water falls, worked out from the finished rock and saved for the game."""
import math

import numpy as np
from scipy.spatial import cKDTree

from . import rock
from .plants import CARDS
from .shapes import SHAPES  # noqa: F401  (documents where the settings below are used)

CARD = {name: i for i, (name, *_) in enumerate(CARDS)}
TREES = [CARD[c] for c in ("tree_a", "tree_b", "tree_c", "tree_d")]
BUSHES = [CARD[c] for c in ("bush_a", "bush_b", "bush_c", "bush_d", "bush_e", "bush_f")]
FERNS = [CARD["fern_a"], CARD["fern_b"]]
VINES = [CARD[c] for c in ("vine_a", "vine_b", "vine_c", "vine_d")]
GLOW = 100  # Added to the card number of a glowing plant.

# How overgrown each formation is: trees, bushes, ferns and vines per 1000 square metres of suitable rock.
WILD = {"isle": (7, 26, 12, 6), "arch": (7, 30, 12, 6), "stack": (0.12, 2.2, 1.2, 0.5), "spire": (0.5, 2.4, 1.0, 0.4), "arch_sea": (0.3, 2.5, 1, 1)}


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
    grow(lit & (up > 0.72), wild[0], TREES, (13, 24), 0.05)
    grow(lit & (up > 0.5), wild[1], BUSHES, (4, 9), 0.12)
    grow(lit & (up > 0.3), wild[2] + wild[1] * 0.6, FERNS + BUSHES[:3], (2.5, 5.5), 0.15)
    grow(caves > 0.25, 75, FERNS + BUSHES[3:5], (1.6, 4.5), 0.15, GLOW)

    # Creepers hang from rock faces just under a turf edge, and from the undersides of arches.
    turf = at[up > 0.6]
    if len(turf):
        steep = lit & (np.abs(normal[:, 2]) < 0.45)
        near, which = cKDTree(turf).query(at, distance_upper_bound=9)
        below = np.isfinite(near)
        below[below] = turf[which[below], 2] > at[below, 2] + 1
        under = lit & (normal[:, 2] < -0.5) if name.startswith("arch") else np.zeros(len(at), bool)
        for mask, rate, reach in ((steep & below, wild[3] * 2.2, 1.0), (under, wild[3] * 0.35, 1.3)):
            for i in np.flatnonzero(mask & (roll < rate * crowd)):
                tall = rng.uniform(12, 34) * reach
                out = normal[i] * np.array([1, 1, 0]) * 1.2
                x, y, z = at[i] + out
                # Turned to lie along the face.
                turn = math.degrees(math.atan2(normal[i, 1], normal[i, 0])) + 90 + rng.uniform(-20, 20)
                rows.append((VINES[rng.integers(4)], x, y, z - tall + 1.5, tall, turn, rng.uniform(0.75, 1.15)))
    rows = np.array(rows)
    rng.shuffle(rows)
    return rows


def waterfall(sculpt, start, heading, width, drop):
    """The cleanest drop near the given heading: water that has to swerve round ledges looks like a bent hose."""
    best = None
    for swing in range(-60, 61, 10):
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
    path = path[-5:]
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
    return [[round(start[0] + dx * a, 1), round(start[1] + dy * a, 1), round(z, 1)] for a, (_, z) in zip(r, path)], swerve
