"""Crag-Lynx sculpt. Measurements are plate 18 pixels: s along the side view, h its rows, w sideways from the spine."""
import numpy as np

from .sdf import finish, mirrored_grid, rot_x, rot_y, rot_z

M = 0.0024        # metres per plate pixel: 0.9 m at the shoulder, 2 m from nose to tail tip
S0, H0 = 495, 904  # the point between the feet

# s, back row, belly row, half width, height of the widest point
TRUNK = [
    (228, 512, 628, 42, .55), (262, 520, 662, 47, .52), (296, 526, 700, 53, .50), (328, 529, 728, 60, .50), (362, 533, 734, 64, .48),
    (405, 543, 733, 66, .46), (450, 556, 730, 67, .46), (500, 559, 716, 60, .50), (550, 556, 698, 53, .55), (600, 556, 684, 52, .58),
    (650, 565, 668, 46, .58), (688, 586, 652, 32, .55), (706, 602, 646, 20, .5)]
TAIL = [(690, 604, 0, 25), (716, 632, 0, 22), (741, 670, 0, 20), (762, 714, 0, 18.5), (785, 757, 0, 17), (817, 795, 0, 16), (857, 820, 0, 14), (897, 829, 0, 10), (926, 826, 0, 5)]

EYE = (142.0, 554.0, 29.5)
EYE_R = 10.2
TOES_FRONT = [(-24, 288, 11.5), (-8.5, 276, 12.5), (8.5, 275, 12.5), (24, 287, 11.5)]
TOES_HIND = [(-19, 652, 10), (-7, 641, 11), (7, 640, 11), (19, 651, 10)]
FORE_W, HIND_W = 74, 58


def P(s, h, w=0.0):
    return np.array([w * M, (s - S0) * M, (H0 - h) * M])


def row(points):
    """(s, h, w, r) rows to (x, y, z, radius)."""
    return [(*P(s, h, w), r * M) for s, h, w, r in points]


def sculpt(step=0.0048):
    f = mirrored_grid(0.33, ((85 - S0) * M, (948 - S0) * M), (-0.03, 1.17), step)
    k = lambda px: px * M

    def blob(field, s, h, w, rs, rh, rw, turn=None, blend=10, cut=False):
        field.blob(P(s, h, w), (rw * M, rs * M, rh * M), turn, k(blend), cut)

    def cone(field, a, b, ra, rb, blend=8, squash=None, cut=False):
        field.cone(P(*a), P(*b), ra * M, rb * M, k(blend), squash, cut)

    # Trunk: rib cage, tucked waist, spine groove, chest keel.
    f.loft([(P(s, 0)[1], P(0, t)[2], P(0, b)[2], w * M, m) for s, t, b, w, m in TRUNK], k(6))
    blob(f, 430, 645, 34, 78, 70, 38, None, 22)
    blob(f, 330, 660, 20, 36, 48, 34, None, 22)
    f.chain(row([(668, 596, 0, 30), *TAIL]), k(30))

    # Shoulder blade, upper arm, elbow, forearm, wrist.
    leg = f.blank()
    blob(leg, 352, 594, 54, 34, 56, 23, rot_x(-14), 10)
    blob(leg, 326, 636, 66, 32, 40, 27, rot_x(-30), 16)
    blob(leg, 372, 668, 70, 36, 44, 24, rot_x(28), 18)
    cone(leg, (330, 640, 68), (386, 704, 74), 30, 26, 16)
    leg.chain(row([(388, 706, 75, 25), (374, 740, 78, 26.5), (362, 776, 78, 24), (351, 815, 76, 19.5), (346, 845, 75, 18), (338, 872, 75, 18)]), k(14))
    blob(leg, 372, 748, 84, 17, 40, 15, rot_x(14), 12)
    cone(leg, (396, 700, 75), (408, 724, 76), 13, 8, 10)
    cone(leg, (364, 846, 72), (361, 858, 70), 7, 4, 5)
    blob(leg, 326, 886, FORE_W + 1, 27, 17, 27, None, 14)
    blob(leg, 328, 872, FORE_W, 20, 16, 21, None, 14)
    f.group(leg, k(16))

    # Haunch, knee, calf, hock, long foot.
    leg = f.blank()
    blob(leg, 645, 622, 46, 50, 64, 35, rot_x(12), 10)
    blob(leg, 622, 686, 56, 36, 56, 29, rot_x(-14), 24)
    blob(leg, 676, 650, 40, 30, 58, 30, rot_x(-6), 24)
    blob(leg, 676, 716, 52, 24, 40, 24, rot_x(8), 22)
    cone(leg, (616, 720, 60), (648, 752, 61), 30, 27, 18)
    leg.chain(row([(640, 742, 61, 29), (668, 772, 61, 24), (694, 796, 60, 17), (713, 806, 59, 15)]), k(16))
    cone(leg, (690, 742, 57), (721, 797, 58), 12, 10, 18)
    blob(leg, 694, 768, 58, 14, 26, 9, rot_x(-28), 12)
    leg.chain(row([(715, 806, 59, 15.5), (705, 836, 58, 16.5), (697, 862, 58, 16.5), (690, 882, 58, 16)]), k(8))
    blob(leg, 678, 888, HIND_W, 28, 15.5, 22, None, 12)
    f.group(leg, k(18))

    # Toes with knuckles, and the grooves between them.
    for toes, w0, back, spread in ((TOES_FRONT, FORE_W, 322, 0.5), (TOES_HIND, HIND_W, 676, 0.5)):
        for dw, tip, r in toes:
            w = w0 + dw
            f.chain(row([(back - 4, 878, w0 + dw * spread, r), ((back + tip) / 2 + 2, 877, w0 + dw * 0.9, r * 0.98), (tip + 6, 889, w * 1.0 + dw * .05, r * 0.86), (tip, 894, w + dw * .05, r * 0.6)]), k(1.6))
            blob(f, tip + 12, 898, w, 12, 7, r * 0.8, None, 3)

    f.group(head(f), k(20))
    f.displace(muscle)
    # Flat soles.
    f.d = np.maximum(f.d, -(f.axes[2][None, None, :] - 0.002)).astype(np.float32)
    return finish(f)


def head(like):
    """Skull and jaws on their own field, so they join the neck with one soft blend."""
    f = like.blank()
    k = lambda px: px * M

    def blob(s, h, w, rs, rh, rw, turn=None, blend=8, cut=False):
        f.blob(P(s, h, w), (rw * M, rs * M, rh * M), turn, k(blend), cut)

    def cone(a, b, ra, rb, blend=6, squash=None, cut=False):
        f.cone(P(*a), P(*b), ra * M, rb * M, k(blend), squash, cut)

    blob(192, 547, 0, 45, 40, 50)
    blob(162, 541, 0, 32, 28, 37, rot_x(-28), 18)
    cone((205, 550, 0), (262, 580, 0), 42, 50, 30)
    # Muzzle: flat bridge, whisker pads, nose, chin.
    cone((158, 556, 0), (111, 580, 0), 22, 14, 14)
    blob(122, 591, 13, 20, 14, 16.5, rot_z(9), 7)
    blob(136, 588, 18, 20, 15, 14, None, 10)
    blob(103, 583, 0, 6.5, 6.5, 10, None, 5)
    # Cheekbones, cheeks and the swept ruff.
    blob(158, 569, 36, 28, 13, 14, rot_z(-26), 12)
    blob(184, 580, 38, 34, 32, 25, None, 16)
    blob(210, 598, 47, 28, 36, 23, rot_x(22), 14)
    # Lower jaw, dropped open.
    f.chain([(*P(s, h, w), r * M) for s, h, w, r in ((196, 606, 27, 19), (166, 619, 19, 13.5), (142, 627, 11, 10.5), (131, 628, 5, 10))], k(9))
    blob(150, 630, 0, 24, 9, 16, None, 9)
    # The open mouth, wider at the front, closing at the lip corner.
    for a, b, ra, rb in (((106, 611, 0), (128, 610, 0), 12, 11.5), ((128, 610, 0), (150, 607, 0), 11.5, 9), ((150, 607, 0), (166, 603, 0), 9, 4.5)):
        for side in (0, 9, 16):
            f.cone(P(a[0] + side * .5, a[1], side), P(b[0], b[1], side * 1.35), ra * .62 * M, rb * .62 * M, k(2.5), None, True)
    # Tongue floor and lips.
    blob(150, 617, 0, 20, 5, 11, rot_x(-10), 4)
    f.chain([(*P(s, h, w), r * M) for s, h, w, r in ((111, 602, 3, 3.6), (117, 603, 13, 4.0), (132, 601, 23, 4.0), (150, 600, 30, 3.8), (164, 600, 35, 3.2))], k(3.5))
    f.chain([(*P(s, h, w), r * M) for s, h, w, r in ((125, 619, 3, 3.0), (130, 618, 11, 3.2), (146, 614, 21, 3.3), (163, 604, 33, 3.0))], k(3.5))
    # Eyes: socket, angled brow, lids. The gap between the lids follows the plate's narrow glare.
    e = np.array(EYE)
    blob(*(e + (-7, 1, 3)), 12, 9, 13, rot_z(-24), 6, True)
    cone((131, 550, 14), (150, 540, 37), 5, 6.5, 11)
    cone((150, 541, 36), (170, 546, 46), 6.5, 4, 8)
    for lid in (((130.5, 558.5, 17.5), (132.0, 551.5, 25), (138.0, 548.3, 34), (148.5, 549.5, 40)),
                ((130.5, 558.5, 17.5), (131.8, 563.0, 25), (137.0, 561.5, 34), (147.5, 551.5, 39.5))):
        f.chain([(*P(*q), 2.3 * M) for q in lid], k(3.5))
    # Ears: a leaf-shaped cup that opens forwards and out.
    ear = f.blank()
    ear.chain([(*P(s, h, w), r * M) for s, h, w, r in ((210, 528, 44, 23), (208, 508, 51, 19), (209, 490, 59, 12.5), (212, 470, 69, 3.2))], k(4))
    ear.chain([(*P(s, h, w), r * M) for s, h, w, r in ((190, 526, 50, 18), (190, 507, 56, 15.5), (194, 490, 62, 9.5), (203, 474, 68, 1.6))], k(4), cut=True)
    f.group(ear, k(5))
    # Nostrils.
    f.cone(P(97, 583, 4.6), P(103, 586, 7.5), 2.0 * M, 1.4 * M, k(1.5), None, True)
    return f


def muscle(p):
    """Shallow anatomy: ribs, shoulder and thigh edges, spine hollow, tendons."""
    s, h, w = p[:, 1] / M + S0, H0 - p[:, 2] / M, np.abs(p[:, 0]) / M
    g = lambda x, c, r: np.exp(-((x - c) / r) ** 2)
    out = np.zeros(len(p))
    ribs = np.sin((s + (h - 640) * 0.35) / 23 * 2 * np.pi)
    out += 0.9 * ribs * g(s, 455, 50) * g(h, 650, 38) * (w > 40)
    # Hollow behind the shoulder and in front of the thigh.
    out -= 7 * g(s - (h - 650) * 0.10, 415, 13) * g(h, 640, 60) * (w > 35)
    out -= 7 * g(s + (h - 640) * 0.28, 578, 16) * g(h, 640, 60) * (w > 30)
    # Seam between shoulder blade and upper arm, and along the triceps.
    out -= 3.5 * g(s - (h - 640) * 0.7, 345, 6) * g(h, 655, 34) * (w > 60)
    out -= 3.0 * g(h - (s - 630) * 0.45, 690, 8) * g(s, 640, 36) * (w > 55)
    # Tendon hollows at the hock and wrist.
    out -= 3.5 * g(s - (h - 770) * 0.72, 692, 6) * g(h, 772, 20) * (w > 45) * (s > 640)
    # Extensor tendons over the wrist and foot, and the hollow either side of them.
    out -= 1.8 * g(w, 64, 3) * g(h, 838, 26) * (s < 345)
    out -= 1.8 * g(w, 84, 3) * g(h, 838, 26) * (s < 345)
    out -= 2.0 * g(s, 712, 4) * g(h, 838, 24) * (s > 640) * (np.abs(w - 58) < 30)
    out += 1.6 * g(h, 800, 9) * g(w, 72, 8) * (s < 380)
    return out * M


def outline_masks(field):
    """Side, front and top silhouettes for comparing with the plate."""
    solid = field.d < 0
    return solid.any(0), solid.any(1), solid.any(2)
