"""The rock formations: what each one is made of. Sizes are metres; z = 0 is sea level or, for isles, the turf."""
import math
from dataclasses import dataclass

import numpy as np

from .rock import cave, clear, flat, prism, tube

STACK = (1.24, 1.1, 1.03, 1.0, 0.98, 0.96, 0.92)
HUNG = (0.22, 0.52, 0.8, 0.96, 1.02, 1.0, 0.95)
SHEER = (1.12, 1.05, 1.0, 1.0, 1.02, 1.0, 0.96)


@dataclass
class Shape:
    masses: np.ndarray
    seed: int
    triangles: int
    floor: float | None = None  # Cut the mesh off below this height: it is under water.
    columnar: float = 0.4
    slabs: float = 2.0  # How far the largest broken faces stand in or out.
    texture: int = 1024
    step: float = 1.0
    falls: tuple = ()  # ((x, y, z) on top, heading in degrees, width, drop)
    size: float = 1.0  # How large it stands in the game. Places for people are sculpted ten times too large, so that cracks and blocks come out small.
    clear: tuple = ()  # (x, y, radius, metres) where nothing taller may grow.
    fine: tuple = ()  # (x, y, z, metres, times): round here the mesh is this many times as fine, because people see it from close by.
    damp: float = 0.0  # 1 in a hollow that never dries: moss and ferns instead of grass.


def _cluster(rng, core, count, reach, radius, top, profile, low=-14.0, drop=(0.1, 0.45), squash=1.0, turn=0.0):
    """Buttresses leaning against a core, each with its own lower top."""
    rows = []
    for i in range(count):
        a = (i + rng.uniform(-0.3, 0.3)) * math.tau / count
        r = reach * rng.uniform(0.75, 1.1) * math.sqrt(math.cos(a - turn) ** 2 + (squash * math.sin(a - turn)) ** 2)
        size = radius * rng.uniform(0.7, 1.25)
        z = top * (1 - rng.uniform(*drop))
        rows.append(prism(rng, (core[0] + r * math.cos(a), core[1] + r * math.sin(a)), (low, z), size, profile,
                          tilt=rng.uniform(-0.16, 0.16, 2), blend=3.5))
    return rows


def _skerries(rng, count, reach, radius, top):
    """Broken pinnacles and boulders awash at the foot."""
    rows = []
    for _ in range(count):
        a, r = rng.uniform(0, math.tau), reach * rng.uniform(0.85, 1.12)
        rows.append(prism(rng, (r * math.cos(a), r * math.sin(a)), (-14, top * rng.uniform(0.15, 1)), radius * rng.uniform(0.5, 1.2),
                          (1.5, 1.35, 1.2, 1.05, 0.95, 0.85, 0.7), tilt=rng.uniform(-0.35, 0.35, 2), lean=(-math.cos(a) * 6, -math.sin(a) * 6), blend=3))
    return rows


def stack_mesa(rng):
    """Plate 01, right: a broad stack with a sloping grass cap."""
    wedge = (1.42, 1.24, 1.1, 1.0, 0.92, 0.84, 0.74)
    rows = [prism(rng, (-6, 0), (-14, 262), 88, wedge, tilt=(0.3, -0.1), lean=(-14, 0), squash=0.8)]
    rows += [prism(rng, (62, -8), (-14, 205), 56, wedge, tilt=(0.34, 0.0), lean=(-10, 0), blend=3.5)]
    rows += _cluster(rng, (0, 0), 8, 84, 33, 232, wedge, squash=0.8, drop=(0.12, 0.68))
    rows += _skerries(rng, 8, 104, 17, 34)
    return Shape(np.array(rows), 101, 20000, floor=-8)


def stack_needle(rng):
    """Plate 01, middle: a leaning tooth of rock with rubble at its foot."""
    rows = [
        prism(rng, (0, 0), (-14, 250), 46, (1.6, 1.3, 1.1, 0.95, 0.85, 0.7, 0.45), tilt=(0.5, 0.2), lean=(14, 6)),
        prism(rng, (-34, 12), (-14, 190), 36, (1.5, 1.2, 1.1, 1, 0.9, 0.75, 0.5), tilt=(0.35, -0.3), lean=(12, 0), blend=3.5),
        prism(rng, (30, -22), (-14, 146), 33, (1.5, 1.3, 1.1, 1, 0.9, 0.8, 0.6), tilt=(-0.5, 0.1), blend=3.5),
        prism(rng, (8, 40), (-14, 104), 30, (1.4, 1.2, 1.1, 1, 0.9, 0.8, 0.6), tilt=(0.1, -0.5), blend=3.5),
    ]
    rows += _skerries(rng, 8, 66, 16, 30)
    return Shape(np.array(rows), 102, 14000, floor=-8, columnar=0.25)


def stack_wall(rng):
    """Plate 03, right: a long canyon wall of upright buttresses with shadowed clefts between them."""
    rows = []
    for i in range(7):
        x = (i - 3) * 38 + rng.uniform(-7, 7)
        rows.append(prism(rng, (x, rng.uniform(-14, 14)), (-14, 300 - abs(i - 2.6) * 22 + rng.uniform(-16, 16)), 44, SHEER,
                          tilt=rng.uniform(-0.1, 0.1, 2), blend=3.0))
        for side in (-1, 1):
            if rng.random() < 0.8:
                rows.append(prism(rng, (x + rng.uniform(-15, 15), side * rng.uniform(40, 56)), (-14, rng.uniform(60, 235)), rng.uniform(17, 29), SHEER,
                                  tilt=(rng.uniform(-0.15, 0.15), -side * 0.3), blend=2.5))
    rows.append(cave((52, -52, 6), (17, 30, 34)))
    rows.append(cave((-70, 58, 0), (15, 26, 24)))
    return Shape(np.array(rows), 103, 24000, floor=-8, columnar=0.45, falls=(((-40, 0, 270), 84, 12, 285),))


def stack_split(rng):
    """Two towers joined low down, with a sea cave through the base."""
    rows = [
        prism(rng, (-46, 0), (-14, 285), 52, STACK, tilt=(-0.12, 0.08), lean=(-6, 0)),
        prism(rng, (52, 14), (-14, 206), 45, STACK, tilt=(0.18, 0.0), lean=(8, 4), blend=3.5),
        prism(rng, (4, 4), (-14, 118), 44, STACK, tilt=(0.1, 0.2), blend=3.5),
    ]
    rows += _cluster(rng, (-46, 0), 6, 50, 24, 262, STACK, drop=(0.12, 0.6))
    rows += _cluster(rng, (52, 14), 5, 42, 20, 190, STACK, drop=(0.1, 0.6))
    rows.append(cave((4, 0, 4), (19, 90, 40), blend=8))
    return Shape(np.array(rows), 104, 20000, floor=-8, columnar=0.5)


def spire(rng):
    """Skarhold's carrier, 560 m wide by 840 m tall at scale 1, so its faces sit where the greybox had them."""
    # A bundle of towers and not one drum: deep clefts between them, and tops at different heights.
    profile = (1.22, 1.12, 1.06, 1.0, 0.98, 0.95, 0.86)
    rows = [prism(rng, (0, 0), (-14, 790), 150, profile, tilt=(0.12, -0.05), rough=0.14, blend=4)]
    for degrees, reach, radius, top in ((20, 118, 118, 836), (95, 112, 106, 742), (165, 122, 112, 808), (232, 116, 104, 668), (300, 120, 116, 770)):
        a = math.radians(degrees)
        rows.append(prism(rng, (reach * math.cos(a), reach * 0.94 * math.sin(a)), (-14, top), radius, profile,
                          tilt=(0.16 * math.cos(a), 0.16 * math.sin(a)), rough=0.16, blend=3))
    rows += _cluster(rng, (0, 0), 10, 206, 44, 760, profile, squash=0.94, drop=(0.05, 0.62))
    rows += _cluster(rng, (0, 0), 9, 236, 34, 380, (1.3, 1.15, 1.05, 1, 1, 1, 0.9), squash=0.94, drop=(0.05, 0.85))
    rows.append(cave((0, -262, 10), (40, 62, 52)))
    return Shape(np.array(rows), 105, 38000, slabs=8.0, floor=-8, texture=2048, step=1.7, columnar=0.35, falls=(((40, -90, 760), -80, 30, 810),))


def _hanging(rng, centre, radius, top, depth, count, squash=1.0, turn=0.0):
    """A floating mass that narrows to a broken point, with shorter slabs and roots shearing off its flanks."""
    x, y = centre
    core = (0.1, 0.3, 0.5, 0.7, 0.88, 1.0, 0.97)
    rows = [prism(rng, (x - radius * 0.1, y), (top - depth, top), radius * 0.9, core, tilt=rng.uniform(-0.06, 0.06, 2),
                  lean=(radius * 0.1, 0), squash=squash, turn=turn, blend=5)]
    for i in range(count):
        a = (i + rng.uniform(-0.35, 0.35)) * math.tau / count
        r = radius * rng.uniform(0.62, 0.86) * math.sqrt(math.cos(a - turn) ** 2 + (squash * math.sin(a - turn)) ** 2)
        z = top + radius * rng.uniform(-0.6, 0.1)
        length = depth * rng.uniform(0.3, 0.62)
        size = radius * rng.uniform(0.26, 0.42)
        inward = 0.42 * r * length / depth  # Roots follow the core as it narrows.
        rows.append(prism(rng, (x + (r - inward) * math.cos(a), y + (r - inward) * math.sin(a)), (z - length, z), size,
                          (0.25, 0.5, 0.7, 0.85, 0.95, 1, 1) if i % 3 else (0.6, 0.8, 0.9, 1, 1, 1, 0.95),
                          tilt=rng.uniform(-0.14, 0.14, 2), lean=(math.cos(a) * inward, math.sin(a) * inward), blend=3.5))
    return rows


def isle_broad(rng):
    """Plate 09, back: a tower on a terraced island."""
    rows = _hanging(rng, (0, 0), 118, 0, 235, 10, squash=0.8)
    rows.append(prism(rng, (-34, 14), (-60, 74), 52, SHEER, tilt=(0.12, 0.05), blend=4))
    rows.append(prism(rng, (-62, -14), (-60, 40), 34, SHEER, tilt=(0.1, 0.15), blend=3.5))
    rows.append(cave((38, -96, -46), (30, 34, 21)))
    return Shape(np.array(rows), 201, 22000, slabs=4.0, falls=(((30, 10, 0), 40, 22, 330), ((20, -40, 0), -80, 14, 300)))


def isle_shard(rng):
    """A tall, narrow drop of rock."""
    rows = _hanging(rng, (0, 0), 62, 0, 230, 8, squash=0.85)
    rows.append(prism(rng, (14, 6), (-40, 34), 30, SHEER, tilt=(-0.2, 0.1), blend=3.5))
    return Shape(np.array(rows), 202, 10000, columnar=0.5, slabs=4.0)


def isle_ridge(rng):
    """A long ragged ridge with a notch in the middle."""
    rows = _hanging(rng, (-66, 0), 70, 12, 150, 7, squash=0.75)
    rows += _hanging(rng, (62, 8), 62, -14, 178, 7, squash=0.85)
    rows.append(tube((-60, 0, -22), (60, 6, -36), (34, 30), (24, 20)))
    return Shape(np.array(rows), 203, 15000, columnar=0.3, falls=(((-66, 0, 12), -100, 13, 300),))


def _arch(points, width, height):
    points, n = np.array(points, float), len(points) - 1
    width, height = np.interp(np.linspace(0, 1, n + 1), np.linspace(0, 1, len(width)), width), np.interp(np.linspace(0, 1, n + 1), np.linspace(0, 1, len(height)), height)
    return [tube(points[i], points[i + 1], (width[i], width[i + 1]), (height[i], height[i + 1]), blend=14) for i in range(n)]


def _curve(keys, count):
    """Smooth path through key points."""
    keys = np.array(keys, float)
    t = np.linspace(0, 1, len(keys))
    from scipy.interpolate import PchipInterpolator
    return PchipInterpolator(t, keys, axis=0)(np.linspace(0, 1, count + 1))


def arch_hero(rng):
    """Plate 09: one body of rock. Two overhanging cliff islands, and a lopsided arch that grows out of both.

    The left island is a broad shelf, a deep recess, and a heavy block thrust out over it. The arch leaves the right
    cliff high and thick, thins past the crown and comes down in a long leg onto the left shelf.
    """
    # Left: shelf, back wall, roof.
    rows = _hanging(rng, (-448, -10), 178, -46, 330, 12, squash=0.86)
    rows += [
        prism(rng, (-500, 66), (-190, 196), 104, HUNG, tilt=(0.06, 0.1), rough=0.3, blend=5),
        prism(rng, (-574, 10), (-210, 236), 72, HUNG, tilt=(0.12, 0.0), blend=4),
        prism(rng, (-520, -46), (72, 204), 88, (0.72, 0.9, 1, 1.04, 1.02, 1, 0.94), tilt=(-0.05, 0.12), squash=0.85, blend=4),
        prism(rng, (-440, -28), (64, 158), 62, (0.7, 0.92, 1, 1.03, 1, 1, 0.92), tilt=(-0.16, 0.08), blend=3.5),
        prism(rng, (-604, -84), (-130, 60), 46, SHEER, tilt=(0.1, 0.2), blend=3.5),
        prism(rng, (-352, -92), (-150, -22), 52, (0.5, 0.75, 0.9, 1, 1, 1, 0.95), tilt=(-0.1, 0.12), blend=3.5),
    ]
    # Right: a lower shelf that reaches in towards the middle, and a tall cliff behind it.
    rows += _hanging(rng, (424, -20), 150, -72, 300, 10, squash=0.9)
    rows += [
        prism(rng, (540, 60), (-290, 262), 118, HUNG, tilt=(-0.05, 0.08), rough=0.32, blend=5),
        prism(rng, (470, 92), (-210, 226), 84, HUNG, tilt=(0.08, 0.05), blend=4),
        prism(rng, (590, -40), (30, 214), 80, (0.75, 0.92, 1, 1.02, 1, 1, 0.94), tilt=(0.05, 0.14), blend=4),
        prism(rng, (616, 40), (-240, 130), 62, HUNG, tilt=(-0.1, 0), blend=3.5),
        prism(rng, (330, -46), (-170, -84), 46, (0.4, 0.7, 0.9, 1, 1, 1, 0.95), tilt=(0.12, 0.1), blend=3.5),
    ]
    # Buttresses break up the backs and outer flanks.
    for (x, y), top, reach, arc in (((-508, 60), 190, 104, (40, 210)), ((536, 62), 250, 116, (-60, 150))):
        for degrees in np.arange(arc[0], arc[1], 34):
            a, size, z = math.radians(degrees + rng.uniform(-9, 9)), rng.uniform(26, 46), top * rng.uniform(0.25, 0.92)
            rows.append(prism(rng, (x + reach * math.cos(a), y + reach * math.sin(a)), (z - rng.uniform(170, 330), z), size, HUNG,
                              tilt=(0.2 * math.cos(a), 0.2 * math.sin(a)), rough=0.3, blend=3))
    path = _curve([(-420, 44, -40), (-338, 32, 38), (-236, 18, 116), (-110, 4, 174), (30, -4, 204), (170, 2, 212), (300, 20, 200), (404, 48, 176), (486, 66, 150)], 18)
    rows += _arch(path, (84, 64, 50, 40, 36, 37, 46, 66, 88), (78, 58, 42, 30, 26, 29, 42, 62, 80))
    # Rubble masses that break the arch's even line, above and below.
    for t, up, size in ((0.2, 0.7, 40), (0.36, -0.55, 26), (0.52, 0.6, 24), (0.7, -0.6, 30), (0.8, 0.75, 38), (0.9, -0.7, 44)):
        x, y, z = np.array([np.interp(t, np.linspace(0, 1, len(path)), path[:, k]) for k in range(3)])
        rows.append(prism(rng, (x, y + rng.uniform(-14, 14)), (z + up * 34 - size * 0.7, z + up * 34 + size * 0.6), size, (0.6, 0.85, 1, 1, 1, 0.95, 0.85),
                          tilt=rng.uniform(-0.2, 0.2, 2), blend=4))
    rows.append(cave((-486, -92, 14), (96, 118, 54)))
    rows.append(cave((484, -62, -8), (80, 112, 58)))
    return Shape(np.array(rows), 301, 56000, texture=2048, step=1.45, columnar=0.45, slabs=8.0, falls=(
        ((-410, -20, 140), -72, 38, 560), ((-560, -100, -40), -100, 13, 420), ((-380, -110, -50), -70, 17, 400),
        ((-330, -70, -30), -40, 11, 390), ((560, -40, 200), -100, 27, 620), ((410, -90, -80), -95, 26, 380)))


def arch_small(rng):
    """Plate 09, back left: a lopsided arch between two hanging roots."""
    rows = _hanging(rng, (-190, 0), 76, 10, 190, 8, squash=0.9)
    rows += _hanging(rng, (196, 12), 88, 34, 220, 8, squash=0.9)
    rows.append(prism(rng, (214, 26), (-60, 128), 46, SHEER, tilt=(0.15, 0), blend=5))
    path = _curve([(-206, 4, 0), (-140, 2, 62), (-40, 0, 106), (70, 4, 112), (150, 10, 84), (204, 16, 34)], 10)
    rows += _arch(path, (48, 30, 21, 20, 28, 48), (44, 26, 16, 15, 24, 44))
    return Shape(np.array(rows), 302, 24000)


def arch_sea(rng):
    """Plate 10: a sea arch between two unequal legs, for Skarhold."""
    rows = [
        prism(rng, (-150, 0), (-14, 372), 72, STACK, tilt=(0.1, 0.05), blend=6),
        prism(rng, (152, 8), (-14, 330), 54, (1.35, 1.12, 0.98, 0.94, 0.96, 1, 1), tilt=(-0.12, 0), blend=6),
    ]
    rows += _cluster(rng, (-150, 0), 6, 66, 28, 340, STACK, drop=(0.05, 0.75))
    rows += _cluster(rng, (152, 8), 5, 50, 21, 300, STACK, drop=(0.1, 0.8))
    path = _curve([(-172, 0, 262), (-90, 0, 318), (0, 2, 338), (90, 6, 326), (170, 8, 268)], 8)
    rows += _arch(path, (66, 46, 38, 42, 58), (70, 42, 31, 38, 66))
    # A vault over the ledge with the nest, and room to swing across its gap. Ledge (x, y, z) is (100 - z, -x, 244 + y) here
    rows += [clear((98, -26, 247), (15, 19, 10)), clear((93, -3, 247), (8, 14, 11))]
    return Shape(np.array(rows), 303, 28000, floor=-8, columnar=0.3, fine=((97, -14, 248, 42, 2.6),))


def glade(rng):
    """Plate 11: the hollow behind the lowest fall, open to the sky. Ten times its size in the game.

    People come in through a cleft in the far wall (+y), and so does the low sun. Beside it a fall drops into a pool,
    and two recesses glow with Lumen-Moss.
    """
    rows = [prism(rng, (0, 0), (-330, -2), 196, (0.42, 0.66, 0.84, 0.95, 1.0, 1.0, 0.98), rough=0.12, lean=(0, 30), blend=8)]
    # Round the hollow: degrees, reach, radius, top, and how far the top leans in.
    walls = ((66, 128, 41, 60, 4), (36, 134, 44, 92, 16), (6, 138, 52, 118, 30), (-28, 138, 52, 142, 34), (-62, 140, 54, 176, 26), (-98, 142, 56, 196, 18),
             (-134, 140, 54, 160, 22), (-168, 138, 52, 124, 28), (164, 138, 46, 96, 14), (138, 134, 40, 78, 6))
    for degrees, reach, radius, top, over in walls:
        a = math.radians(degrees)
        c, s = math.cos(a), math.sin(a)
        rows.append(prism(rng, (c * reach, s * reach), (-120, top), radius, (1.12, 1.06, 1.0, 0.98, 1.0, 1.02, 0.94), tilt=(-0.18 * c, -0.18 * s), lean=(-c * over, -s * over), rough=0.2, blend=3.5))
        # A shoulder or a fallen block at its foot, so that wall and floor never meet in a clean line
        for _ in range(2):
            b, r = a + rng.uniform(-0.24, 0.24), reach - radius * rng.uniform(0.72, 1.0)
            rows.append(prism(rng, (math.cos(b) * r, math.sin(b) * r), (-30, rng.uniform(5, 26)), rng.uniform(9, 19), (1.3, 1.25, 1.2, 1.1, 1.0, 0.9, 0.75), tilt=rng.uniform(-0.3, 0.3, 2), rough=0.3, blend=2.5))
    # Stones in and round the pool
    for x, y, r, top in ((-22, 62, 9, 5), (-14, 78, 13, 13), (52, 52, 12, 8), (60, 70, 16, 19), (4, 90, 10, 9), (70, -34, 14, 12), (-66, -20, 13, 11), (-34, -66, 11, 8), (26, -74, 14, 10)):
        rows.append(prism(rng, (x, y), (-24, top), r, (1.3, 1.25, 1.2, 1.1, 1.0, 0.85, 0.6), tilt=rng.uniform(-0.25, 0.25, 2), rough=0.3, blend=2))
    rows += [cave((106, -22, 18), (36, 31, 25)), cave((42, 104, 11), (27, 27, 22)), cave((-108, -44, 16), (34, 29, 23))]
    # A sill that holds the pool in
    rows.append(prism(rng, (6, 113), (-70, -0.6), 17, (0.7, 0.9, 1.0, 1.0, 1.0, 1.0, 0.95), rough=0.12, blend=4))
    # More rock outside, so that nothing breaks through
    for x, y, r, top in ((172, -24, 46, 96), (-170, -58, 44, 88), (58, 156, 40, 48)):
        rows.append(prism(rng, (x, y), (-150, top), r, (0.6, 0.8, 0.95, 1.0, 1.0, 1.0, 0.94), rough=0.2, blend=4))
    # The floor, the way out through the cleft, the ledge outside, and the pool
    rows += [flat((0, -10), 0, (44, 92), 0.10), flat((-34, 84), -1, (13, 30), 0.12), flat((-46, 116), -2, (13, 30), 0.12), flat((-62, 158), -3, (34, 60), 0.16),
             flat((20, 62), -10, (12, 34), 0.3)]
    return Shape(np.array(rows), 401, 42000, columnar=0.12, slabs=2.0, texture=2048, size=0.1, damp=1.0, falls=(((36, 112, 62), -100, 17, 58),),
                 clear=((0, 2, 34, 0), (0, -6, 80, 0.62), (-32, 66, 18, 0.2), (-44, 106, 20, 0.2), (-62, 156, 38, 0.4), (20, 62, 30, 0)))


def ledge(rng):
    """The shelf under the sea arch where the storm egg lies. Four times its size in the game.

    x runs along the cliff, which is a part of the arch behind it (+y). A landing at the left end, a path, a gap of 8 m, and the nest's hollow.
    """
    k = 4.0
    hung = (0.16, 0.36, 0.58, 0.78, 0.94, 1.0, 0.97)
    rows = []

    def shelf(x, z, radius, deep, tilt=(0, 0), squash=1.0):
        # Comes out of the cliff further down and swells towards its top
        back = 7 + z * 0.8
        rows.append(prism(rng, (x * k, (-z + back) * k), (-deep * k, 0.0), radius * k, hung, tilt=tilt, lean=(0, -back * k), squash=squash, rough=0.16, blend=4))

    for x, z, radius, deep in ((-37, 4.5, 14.5, 30), (-46.5, 1, 9, 22), (-28.5, 8.5, 9, 17), (-39, 13, 8, 13)):
        shelf(x, z, radius, deep)
    for x, z, radius, deep in ((-21, 3.4, 7.4, 14), (-14, 3.0, 7.0, 19), (-6.4, 4.4, 5.0, 12)):
        shelf(x, z, radius, deep)
    for x, z, radius, deep in ((14, 3, 8.4, 17), (25, 2.5, 13.5, 32), (35, 0.5, 9.5, 22), (22, 10.5, 7.5, 12)):
        shelf(x, z, radius, deep)
    # Only one connected piece is kept, so a spine deep in the cliff joins both sides of the gap
    rows.append(tube((-40 * k, 11 * k, -9 * k), (14 * k, 9 * k, -9 * k), (4 * k, 4 * k), (4 * k, 4 * k), blend=6))
    rows.append(tube((12 * k, 9 * k, -9 * k), (28 * k, 10 * k, -9 * k), (4 * k, 4 * k), (4 * k, 4 * k), blend=6))
    # The back wall of the nest's hollow, leaning out over it, and a stone horn for the hook
    for x, z, radius, top, over in ((11, -10, 7, 15, 3), (19, -16.5, 8, 19, 5), (28.5, -18.5, 8.5, 23, 7), (38, -15.5, 8, 17, 4), (46, -9, 7.5, 11, 3)):
        rows.append(prism(rng, (x * k, -z * k), (-26 * k, top * k), radius * k, (0.5, 0.75, 0.95, 1.0, 1.0, 1.0, 0.8), tilt=(rng.uniform(-0.15, 0.15), 0.25), lean=(0, -over * k), rough=0.2, blend=3.5))
    rows.append(prism(rng, (12.4 * k, -11.6 * k), (-7 * k, 6.4 * k), 1.9 * k, (1.7, 1.6, 1.45, 1.2, 1.0, 0.8, 0.5), tilt=(0.3, -0.2), lean=(-1.2 * k, 1.0 * k), rough=0.25, blend=3))
    # Fallen blocks along the foot of the cliff and at the brink, clear of where people walk and lynxes jump
    for x, z, radius, top in ((-49, -4, 3, 2.6), (-43, -5, 2.2, 1.5), (-32, -4.4, 2.6, 2.1), (-26, -3.4, 1.7, 1.2), (-18, -3.2, 1.6, 1.4), (-10, -3.0, 1.4, 0.9), (-49, 8, 1.6, 0.8), (-44, 16, 1.4, 0.9),
                              (-29, 15.4, 1.5, 0.8), (17.5, -6.6, 2.0, 1.9), (31.6, -9.0, 2.2, 1.7), (42.5, -4.0, 2.4, 2.6), (40.5, 4.5, 1.5, 1.0), (32.5, 12.0, 1.4, 0.8), (16.5, 16.2, 1.5, 0.9)):
        rows.append(prism(rng, (x * k, -z * k), (-2.4 * k, top * k), radius * k, (1.3, 1.25, 1.2, 1.1, 1.0, 0.85, 0.6), tilt=rng.uniform(-0.3, 0.3, 2), rough=0.3, blend=2))
    rows += [cave((27 * k, 11.5 * k, 2.6 * k), (6.2 * k, 5.2 * k, 3.9 * k)), cave((-37 * k, 8 * k, 1.8 * k), (4 * k, 3.6 * k, 2.6 * k))]
    for x, z, inner, outer in ((-37, 5, 9, 14), (-28, 5, 4, 7.5), (-21, 3.6, 3.6, 6.4), (-14, 3.4, 3.6, 6.2), (-6.0, 4.6, 4.2, 6.0), (13.5, 3.4, 5, 7.6), (25.5, 2.5, 10, 14), (36, 0.5, 5, 8.5)):
        rows.append(flat((x * k, -z * k), 0, (inner * k, outer * k), 0.12, deep=2.2 * k))
    return Shape(np.array(rows), 402, 44000, columnar=0.2, slabs=2.4, texture=2048, size=1 / k, damp=0.55,
                 clear=((26 * k, -4 * k, 3.4 * k, 0), (26 * k, -3 * k, 11 * k, 0.6), (13 * k, -4 * k, 7 * k, 0.4), (-13 * k, -3.4 * k, 6 * k, 0.4), (-24 * k, -4 * k, 6 * k, 0.4),
                        (-5 * k, -4 * k, 6 * k, 0.4), (-37 * k, -5 * k, 10 * k, 0.5)))


SHAPES = {f.__name__: f for f in (
    stack_mesa, stack_needle, stack_wall, stack_split, spire, isle_broad, isle_shard, isle_ridge, arch_hero, arch_small, arch_sea, glade, ledge,
)}
