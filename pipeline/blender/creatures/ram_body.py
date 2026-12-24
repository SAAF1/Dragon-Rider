"""Basalt Crag-Ram sculpt. There is no plate, so this follows the bible: heavy, sure-footed, horns like basalt columns.

Units match the lynx sculpt: s from nose to tail, h downwards, w sideways, 2.5 mm each. 1.05 m at the shoulder.
"""
import numpy as np

from .sdf import finish, mirrored_grid, rot_x, rot_z

M = 0.0025
S0, H0 = 500, 900
TRUNK = [
    (268, 486, 676, 60, .52), (300, 470, 716, 76, .50), (340, 464, 744, 88, .47), (390, 472, 758, 96, .45), (450, 484, 764, 100, .44),
    (520, 487, 757, 98, .45), (590, 480, 738, 91, .48), (640, 484, 714, 82, .52), (682, 503, 684, 62, .55), (706, 530, 652, 38, .5)]
EYE = (148.0, 421.0, 31.0)
EYE_R = 9.5
FORE_W, HIND_W = 62, 58


def P(s, h, w=0.0):
    return np.array([w * M, (s - S0) * M, (H0 - h) * M])


def sculpt(step=0.0045):
    f = mirrored_grid(0.33, ((82 - S0) * M, (745 - S0) * M), (-0.03, 1.36), step)
    k = lambda px: px * M
    row = lambda points: [(*P(s, h, w), r * M) for s, h, w, r in points]

    def blob(field, s, h, w, rs, rh, rw, turn=None, blend=10, cut=False):
        field.blob(P(s, h, w), (rw * M, rs * M, rh * M), turn, k(blend), cut)

    def cone(field, a, b, ra, rb, blend=8, cut=False):
        field.cone(P(*a), P(*b), ra * M, rb * M, k(blend), None, cut)

    f.loft([(P(s, 0)[1], P(0, t)[2], P(0, b)[2], w * M, m) for s, t, b, w, m in TRUNK], k(6))
    # Withers, rising neck and deep brisket.
    blob(f, 372, 492, 0, 60, 30, 34, None, 30)
    f.chain(row([(330, 575, 0, 88), (278, 520, 0, 70), (232, 460, 0, 54), (208, 428, 0, 45)]), k(34))
    blob(f, 292, 660, 0, 46, 70, 46, rot_x(-16), 34)
    f.chain(row([(700, 512, 0, 22), (722, 540, 0, 16), (732, 574, 0, 11), (733, 596, 0, 5)]), k(20))

    leg = f.blank()
    blob(leg, 352, 560, 62, 40, 84, 26, rot_x(-16), 10)
    blob(leg, 324, 628, 70, 38, 48, 29, rot_x(-26), 20)
    blob(leg, 372, 652, 72, 42, 52, 26, rot_x(24), 22)
    cone(leg, (326, 640, 70), (374, 700, 70), 34, 29, 20)
    leg.chain(row([(374, 698, 70, 30), (362, 732, 68, 24), (350, 766, 66, 18.5)]), k(14))
    blob(leg, 344, 784, 64, 18, 21, 16.5, None, 9)
    leg.chain(row([(346, 796, 64, 14.5), (347, 822, 63, 12.5), (346, 846, 62, 14)]), k(8))
    blob(leg, 345, 856, FORE_W, 16.5, 14, 17, None, 8)
    cone(leg, (343, 858, FORE_W), (331, 874, FORE_W), 13.5, 13.5, 8)
    hoof(leg, 333, FORE_W, k)
    f.group(leg, k(18))

    leg = f.blank()
    blob(leg, 640, 578, 52, 62, 80, 42, rot_x(10), 10)
    blob(leg, 616, 658, 64, 46, 62, 33, rot_x(-16), 28)
    blob(leg, 670, 650, 52, 34, 66, 32, rot_x(-8), 26)
    cone(leg, (606, 690, 66), (640, 730, 64), 34, 29, 22)
    leg.chain(row([(634, 716, 64, 31), (662, 745, 62, 23), (684, 768, 60, 17)]), k(16))
    cone(leg, (678, 716, 58), (701, 768, 59), 14, 10, 16)
    blob(leg, 694, 778, 59, 17, 18, 14, rot_x(-20), 8)
    leg.chain(row([(692, 788, 59, 15.5), (684, 820, 58, 13.5), (677, 846, 58, 14.5)]), k(8))
    blob(leg, 676, 856, HIND_W, 16, 14, 16.5, None, 8)
    cone(leg, (674, 858, HIND_W), (661, 874, HIND_W), 13, 13, 8)
    hoof(leg, 663, HIND_W, k)
    f.group(leg, k(20))

    f.group(head(f), k(18))
    f.displace(muscle)
    f.d = np.maximum(f.d, -(f.axes[2][None, None, :] - 0.002)).astype(np.float32)
    return finish(f)


def hoof(field, s, w, k):
    """Cloven hoof: two hard wedges with a gap, and small dewclaws behind."""
    for side in (-1, 1):
        q = w + side * 8.4
        field.chain([(*P(a, b, c), r * M) for a, b, c, r in ((s + 1, 878, q, 10.2), (s - 6, 887, q + side * .8, 11.4), (s - 14, 895, q + side * .4, 9.5))], k(1.5))
        field.cone(P(s + 6, 890, q), P(s - 12, 897, q), 9.5 * M, 9 * M, k(1.5))
        field.cone(P(s + 25, 862, w + side * 7), P(s + 25, 870, w + side * 7), 5 * M, 3.4 * M, k(3))


def head(like):
    f = like.blank()
    k = lambda px: px * M

    def blob(s, h, w, rs, rh, rw, turn=None, blend=8, cut=False):
        f.blob(P(s, h, w), (rw * M, rs * M, rh * M), turn, k(blend), cut)

    def chain(points, blend=6, cut=False, per=5):
        f.chain([(*P(s, h, w), r * M) for s, h, w, r in points], k(blend), per, None, cut)

    blob(188, 412, 0, 40, 40, 37)
    # Horn bosses, forehead, arched nose, square muzzle.
    blob(176, 385, 17, 24, 20, 19, None, 10)
    chain([(172, 418, 0, 33), (145, 436, 0, 27.5), (118, 461, 0, 21.5), (104, 476, 0, 18.5)], 12)
    blob(103, 480, 8, 13, 13.5, 11, None, 7)
    blob(152, 440, 21, 30, 12, 9, rot_x(38), 12)
    blob(150, 422, 20, 26, 20, 17, None, 14)
    # Cheek and jaw.
    blob(184, 446, 22, 27, 28, 15, rot_x(20), 14)
    chain([(196, 456, 16, 18), (158, 466, 13, 18), (128, 482, 9, 14), (110, 493, 4, 10)], 9)
    blob(112, 498, 0, 11, 7, 10, None, 6)
    # Mouth slit and nostrils.
    chain([(90, 489.5, 0, 1.6), (100, 489.5, 14, 1.6), (114, 487, 20, 1.3), (124, 484, 23, 0.8)], 2.2, True)
    chain([(91, 489.5, 0, 1.6), (99, 489.5, 7, 1.7)], 2, True)
    chain([(92, 473, 11, 1.6), (97, 470, 14.5, 3.0), (103, 471, 17.5, 2.0)], 2.5, True)
    chain([(89, 477, 0, 1.0), (92, 486, 0, 1.3)], 2, True)
    # Eye: deep socket under a heavy brow.
    e = np.array(EYE)
    blob(*(e + (-2, 1, 6)), 10, 7.5, 8, None, 5, True)
    chain([(130, 416, 22, 4), (146, 408, 31, 6), (166, 411, 35, 4)], 13)
    for lid in (((136.5, 424, 29.5), (141, 415.5, 34.5), (150, 413.5, 37), (160, 421, 37)), ((136.5, 424, 29.5), (142, 428.5, 34), (151, 429, 36.5), (160, 421, 37))):
        chain([(*q, 2.0) for q in lid], 5)
    # Ears: leaf-shaped, out to the side below the horns.
    ear = f.blank()
    ear.chain([(*P(s, h, w), r * M) for s, h, w, r in ((203, 436, 36, 12), (208, 437, 54, 15), (216, 440, 74, 11), (224, 444, 94, 2.4))], k(4))
    ear.chain([(*P(s, h, w), r * M) for s, h, w, r in ((193, 437, 48, 8), (197, 438, 60, 11), (206, 441, 76, 8), (217, 444, 92, 1.4))], k(3), cut=True)
    f.group(ear, k(6))
    return f


def muscle(p):
    s, h, w = p[:, 1] / M + S0, H0 - p[:, 2] / M, np.abs(p[:, 0]) / M
    g = lambda x, c, r: np.exp(-((x - c) / r) ** 2)
    out = -7 * g(s - (h - 640) * 0.12, 424, 14) * g(h, 640, 66) * (w > 50)
    out -= 8 * g(s + (h - 630) * 0.25, 566, 18) * g(h, 640, 60) * (w > 45)
    out -= 3.5 * g(s - (h - 640) * 0.65, 352, 7) * g(h, 650, 40) * (w > 60)
    out -= 3 * g(s - (h - 740) * 0.66, 676, 6) * g(h, 742, 22) * (w > 45) * (s > 620)
    # Tendon line down the cannon bones.
    out -= 1.6 * g(s, 352, 3) * g(h, 820, 20) * (s < 420)
    out -= 1.6 * g(s - (820 - h) * 0.2, 690, 3) * g(h, 822, 20) * (s > 600)
    return out * M


def horn(rows=46):
    """Centre line and radius of the left horn: up from the brow, back, down past the ear and forward again."""
    t = np.linspace(0, 1, rows)
    turn = np.radians(-128 + 385 * t ** 0.94)
    radius = 62 - 25 * t
    s = 210 + 4 * t + radius * np.cos(turn) * 1.0
    h = 424 + 8 * t + radius * np.sin(turn) * 1.06
    w = 17 + 80 * np.sin(np.pi / 2 * np.clip(t * 1.12, 0, 1)) ** 1.25 + 14 * t
    return np.array([P(a, b, c) for a, b, c in zip(s, h, w)]), (31 * (1 - t) ** 0.62 + 2.0) * M, t
