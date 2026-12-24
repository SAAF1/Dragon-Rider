"""Crag-Lynx: armoured mountain cat from plate 18."""
import bpy
import numpy as np

import common
from . import beast, build, paint
from .beast import CLAW, HAIR, IRIS, TOOTH, Extras
from .lynx_body import EYE, EYE_R, FORE_W, H0, HIND_W, M, P, S0, TOES_FRONT, TOES_HIND, TRUNK, TAIL, sculpt
from .paint import Noise, hex_rgb, mix, sample, smooth
from .sdf import catmull, unit

PLATE = common.ROOT / "art_bible" / "18_crag_lynx_ortho.jpg"
FRONT_X, TOP_S, TOP_Y = 1185.5, 1446, 627


def plate_xy(p):
    """Model points to plate measurements: s, h, |w|."""
    return p[:, 1] / M + S0, H0 - p[:, 2] / M, np.abs(p[:, 0]) / M


class Coat:
    """Fur colour from the plate's three views, projected by facing and evened out so no painted light stays in."""

    def __init__(self):
        self.side = self._view((85, 430, 945, 915))
        self.front = self._view((1050, 430, 1330, 915))
        self.top = self._view((1530, 490, 2370, 765))
        self.noise = Noise(71)

    def _view(self, box):
        view = paint.Plate(PLATE, box)
        img = view.filled(erode=4)
        lum = paint.blur(img.mean(-1), 34)
        target = np.median(img.mean(-1)[view.mask])
        img = img * np.clip(target / np.maximum(lum, 0.01), 0.5, 2.0)[..., None] ** 0.62
        return img, box

    def _look(self, view, x, y):
        img, box = view
        return sample(img, x - box[0], y - box[1])

    def __call__(self, p, n, occ=None):
        s, h, w = plate_xy(p)
        side = self._look(self.side, s, h)
        sign = np.where(p[:, 0] < 0, -1, 1)
        front = self._look(self.front, FRONT_X + w * 0.985, h)
        top = self._look(self.top, TOP_S + np.minimum(s, 690) * 1.0, TOP_Y - w * sign)
        nx, ny, nz = np.abs(n[:, 0]), -n[:, 1], n[:, 2]
        a = nx ** 3 + 0.04
        face = 1 - smooth(182, 214, s)
        b = np.clip(ny, 0, 1) ** 2 * (2.6 * face + (1 - face) * np.maximum(0.7 * (1 - smooth(300, 345, s)) * (h < 700), 1.6 * (1 - smooth(385, 400, s)) * (h > 700) * (w > 40)))
        c = np.clip(nz, 0, 1) ** 4 * 0.8 * (1 - smooth(214, 232, s)) * 1.6
        c = (side * a[:, None] + front * b[:, None] + top * c[:, None]) / (a + b + c)[:, None]
        # Painted armour would double up with the modelled plates, so fur replaces it there.
        fur = mix(hex_rgb("#54483b"), hex_rgb("#857663"), np.clip(0.5 + 0.55 * self.noise(p, 0.045, 3), 0, 1))
        armour = np.maximum((1 - smooth(8, 26, h - np.interp(s, [q[0] for q in TRUNK], [q[1] for q in TRUNK]))) * (s > 232), 0)
        shoulder = np.exp(-(((s - 330) / 42) ** 2 + ((h - 625) / 62) ** 2) ** 2) * (w > 40)
        leg = np.exp(-(((s - 366) / 40) ** 2 + ((h - 768) / 62) ** 2) ** 2) * (w > 70)
        c = mix(c, fur * 0.72, np.clip(armour + shoulder + leg, 0, 1) * 0.85)
        # Inner legs, soles and other places the plate never shows.
        hidden = smooth(0.25, 0.75, np.clip(-n[:, 2], 0, 1)) + smooth(0.2, 0.7, -n[:, 0] * sign) * (h > 690)
        c = mix(c, fur * 0.95, np.clip(hidden, 0, 1) * 0.8 * (s > 215))
        # The plate's mottling, carried a little further.
        c = c * (1 + 0.16 * self.noise(p, 0.03, 3, 5) + 0.12 * self.noise(p, 0.12, 2, 9))[:, None]
        return np.clip(mix(c.mean(1, keepdims=True), c, 1.08) * 1.16, 0.004, 0.7)


def bake_coat(coat):
    grain = Noise(72)

    def skin(p, n, occ):
        s, h, w = plate_xy(p)
        c = coat(p, n)
        rough = np.full(len(p), 0.80)
        bare = np.zeros(len(p))

        def patch(mask, colour, r, amount=1.0):
            nonlocal c, rough, bare
            m = np.clip(mask, 0, 1) * amount
            c = mix(c, np.asarray(colour, float), m)
            rough = mix(rough, r, m)
            bare = np.maximum(bare, m)

        ell = lambda ds, dh, dw, rs, rh, rw: np.sqrt((ds / rs) ** 2 + (dh / rh) ** 2 + (dw / rw) ** 2)
        # Mouth: dark gums and a dusky tongue, black lips.
        line = np.interp(s, [105, 128, 150, 166], [610, 610, 607, 603])
        gape = np.interp(s, [105, 128, 150, 168], [11, 11.5, 9, 4])
        inside = (np.abs(h - line) < gape + 1) * (1 - smooth(0.34, 0.55, occ)) * (s < 170) * (s > 100)
        patch(inside, mix(hex_rgb("#3a1512"), hex_rgb("#7a3a34"), smooth(610, 617, h) * (1 - smooth(8, 13, w))), 0.28)
        lip = np.minimum(np.abs(h - np.interp(s, [108, 117, 132, 150, 166], [602, 603.5, 602, 601, 601])), np.abs(h - np.interp(s, [122, 130, 146, 166], [619, 618, 614, 604])))
        patch((1 - smooth(1.6, 3.6, lip)) * (s < 168) * (s > 106) * (w > 1), hex_rgb("#17120f"), 0.34, 0.92)
        # Nose leather and nostrils.
        patch(1 - smooth(0.80, 1.05, ell(s - 101, h - 583, w, 8.5, 8.5, 12)), hex_rgb("#2a1c19") * (1 + 0.3 * grain(p, 0.0022, 2))[:, None], 0.36)
        # Dark skin around the eyes, running to a tear line.
        d = ell(s - EYE[0], h - EYE[1], w - EYE[2], 12, 9.5, 15)
        patch(1 - smooth(0.72, 1.0, d), hex_rgb("#16110e"), 0.32)
        tear = np.exp(-((h - (559 + (131 - s) * 0.55)) / 2.2) ** 2) * smooth(117, 122, s) * (1 - smooth(131, 134, s)) * (w > 12)
        c = mix(c, hex_rgb("#1a1411"), tear * 0.8)
        # Inner ear: pale down over dusky skin.
        ear = (h < 536) * (w > 34) * (s < 211) * (n[:, 1] < -0.1) * (1 - smooth(0.62, 0.85, occ))
        c = mix(c, mix(hex_rgb("#5a4238"), hex_rgb("#a99a86"), np.clip(0.5 + 0.8 * grain(p, 0.006, 2), 0, 1)), ear * 0.75)
        # Paw pads.
        sole = smooth(0.55, 0.85, -n[:, 2]) * (h > 893)
        patch(sole, hex_rgb("#231d1a"), 0.6)
        # Whisker-pad dots in rows.
        dots = np.sin((h - 584) * 0.95) * np.sin((s - 110) * 0.8 + np.floor((h - 584) / 3.3) * 1.3)
        c = mix(c, hex_rgb("#1d1713"), smooth(0.72, 0.92, dots) * (np.abs(h - 591) < 9) * (s > 108) * (s < 138) * (w > 11) * 0.7)
        return c, rough, bare

    return skin


def strands(p):
    s, h, w = plate_xy(p)
    face = 1 - smooth(165, 205, s)
    lower = smooth(700, 790, h) * (s < 690)
    fine = np.maximum(face, lower * 0.8)
    height = 1.15 - 0.55 * face - 0.45 * lower + 0.35 * smooth(640, 700, h) * (s < 560) * (h < 745)
    return np.full(len(p), 0.03), mix(0.0030, 0.0016, fine), height


def guides():
    """Hair direction as (s, h, w) -> (ds, dh, dw), pointing where the tips go."""
    rows = [
        (100, 575, 0, 1, -.5, 0, 40), (125, 560, 8, 1, -.6, .3, 40), (150, 528, 10, 1, -.55, .3, 50), (125, 592, 22, 1, .25, .4, 34),
        (150, 575, 38, 1, .35, .5, 45), (185, 585, 55, .8, .9, .3, 55), (205, 610, 55, .5, 1, .1, 50), (150, 628, 8, 1, .6, .2, 45),
        (190, 510, 20, 1, -.1, .2, 50), (210, 500, 55, .1, -1, .3, 45), (215, 470, 66, 0, -1, .3, 40), (250, 560, 45, 1, .45, .1, 80),
        (280, 640, 25, .5, 1, 0, 80), (320, 700, 10, .4, 1, 0, 70), (330, 540, 30, 1, .25, .1, 90), (340, 640, 85, .35, 1, 0, 80),
        (420, 600, 60, 1, .3, 0, 110), (460, 700, 50, .9, .7, -.2, 90), (540, 600, 50, 1, .3, 0, 100), (560, 690, 30, .8, .6, -.2, 80),
        (620, 590, 50, .9, .55, 0, 90), (650, 660, 70, .35, 1, 0, 90), (690, 640, 30, .6, 1, 0, 60), (630, 740, 70, .55, 1, 0, 70),
        (700, 790, 60, .5, 1, 0, 60), (705, 850, 58, -.1, 1, 0, 70), (660, 885, 58, -1, .25, 0, 40), (375, 740, 90, .1, 1, 0, 70),
        (350, 830, 80, -.1, 1, 0, 80), (300, 882, 75, -1, .3, 0, 50), (740, 660, 0, .5, 1, 0, 70), (790, 760, 0, .6, 1, 0, 80), (880, 825, 0, 1, 0, 0, 90)]
    return [(P(s, h, w), (dw, ds, -dh), r * M) for s, h, w, ds, dh, dw, r in rows]


def armour(extras, field, detail):
    """Plates where the sheet shows them: spine to tail tip, neck, withers, shoulders and forearms."""
    rng = np.random.default_rng(5)
    dark = np.array([0.25, 0.247, 0.242])
    # The spine line, found on the sculpt itself.
    stations = [(s, t) for s, t, *_ in TRUNK if s < 690] + [(s, h - r) for s, h, _, r in TAIL]
    line = catmull(np.array(stations, float), 24)
    along = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    at, rows = 6.0, []
    while at < along[-1] - 6:
        rows.append(at)
        at += np.interp(at, [0, 160, 460, 600, along[-1]], [21, 26, 25, 21, 15])
    rows = np.array(rows)
    s, h = np.interp(rows, along, line[:, 0]), np.interp(rows, along, line[:, 1])
    ds, dh = np.interp(rows + 3, along, line[:, 0]) - s, np.interp(rows + 3, along, line[:, 1]) - h
    out = np.array([P(a + dd * 3, b - 60) for a, b, dd in zip(s, h, dh)])
    down = np.column_stack([0 * s, dh, ds * 0 - ds * 1.0])
    # Cast along the line's own normal, so the plates also sit on the tail's steep back.
    norm = unit(np.column_stack([0 * s, dh, ds]))
    base = np.array([P(a, b) for a, b in zip(s, h)])
    hit = field.cast(base + norm * 0.05, -norm)
    tip = np.column_stack([0 * s, ds, -dh])
    size = np.interp(rows, [0, 120, 180, 460, 600, along[-1]], [34, 40, 44, 38, 33, 20])
    wide = np.interp(rows, [0, 120, 180, 460, 600, along[-1]], [34, 40, 46, 46, 36, 15])
    beast.plates(extras, field, hit, tip, size * 1.12 * M, wide * 1.12 * M, 7.5 * M * np.interp(rows, [0, 150, along[-1]], [.8, 1.15, .75]), 6 * M, dark, rng, detail=detail)

    def cluster(points, length, width, lift, keel):
        """points: (s, h, w direction hint, ds, dh). They are found by looking in from the side and above."""
        pts = np.array(points, float)
        start = len(extras.rows)
        aim = np.column_stack([-np.cos(np.radians(pts[:, 2])), 0 * pts[:, 0], -np.sin(np.radians(pts[:, 2]))])
        target = np.array([P(q[0], q[1]) for q in pts])
        hit = field.cast(target - aim * 0.36 * [1, 1, 1], aim)
        # Leave out any that would land round the corner, alone on the chest.
        fit = field.normal(hit, 0.012)[:, 0] > (0.55 if pts[0, 2] == 0 else -1)
        pts, hit, length, width = pts[fit], hit[fit], np.array(length)[fit], np.array(width)[fit]
        beast.plates(extras, field, hit, np.column_stack([0.12 + 0 * pts[:, 0], pts[:, 3], -pts[:, 4]]), np.array(length) * 1.18 * M, np.array(width) * 1.32 * M, lift * M, keel * M, dark, rng, detail=detail)
        extras.mirror(start)

    # Second and third rows beside the spine: aimed steeply down.
    spine_at = lambda q: np.interp(q, line[:, 0], line[:, 1])
    row2 = [(q, spine_at(q) + 13, 50, 1, .22) for q in np.arange(250, 330, 21)] + [(q, spine_at(q) + 14, 52, 1, .1) for q in np.arange(412, 640, 25)]
    cluster(row2, [32] * len(row2), [25] * len(row2), 7, 4)
    row3 = [(q, spine_at(q) + 30, 28, 1, .35) for q in np.arange(258, 330, 22)] + [(q, spine_at(q) + 27, 32, 1, .15) for q in np.arange(420, 505, 24)]
    cluster(row3, [27] * len(row3), [20] * len(row3), 5, 3)
    withers = [(330, 548, 38, 1, -.35), (362, 545, 45, 1, -.15), (392, 554, 38, 1, .05), (318, 565, 20, .8, -.7), (352, 570, 24, .9, -.35), (384, 574, 20, 1, -.1)]
    cluster(withers, [38, 42, 38, 31, 35, 31], [30, 34, 31, 24, 27, 24], 6, 4.5)

    def patch(centre, axes, lean, step, size, direction, thin):
        """Rows of small scales that fill a leaning ellipse, shrinking towards its edge."""
        rows, big = [], []
        for i, b in enumerate(np.arange(axes[1], -axes[1] - 1, -step[1])):
            for a in np.arange(-axes[0], axes[0] + 1, step[0]) + (i % 2) * step[0] / 2:
                r = np.hypot(a / axes[0], b / axes[1])
                if r < 1.02 and not (thin and r > 0.8 and rng.uniform() < 0.3):
                    rows.append((centre[0] + a + b * lean, centre[1] + b, 0, direction[0] + a * 0.006, direction[1]))
                    big.append(1.12 - 0.42 * r ** 2)
        big = np.array(big)
        nonlocal detail
        keep, detail = detail, min(detail, 1)
        cluster(rows, size[0] * big, size[1] * big, 4.2, 3.2)
        detail = keep

    if detail == 2:
        patch((326, 632), (36, 62), -0.24, (17, 13.5), (27, 17), (0.42, -0.90), True)
        patch((369, 780), (25, 56), -0.42, (13.5, 13.5), (28, 13.5), (0.52, -0.86), True)
    else:
        patch((326, 632), (34, 58), -0.24, (24, 22), (36, 22), (0.42, -0.90), False)
        patch((369, 780), (22, 52), -0.42, (19, 22), (36, 17), (0.52, -0.86), False)


def claws_and_teeth(extras, detail):
    sides = (7, 5, 4)[detail]
    start = len(extras.rows)
    dark, ivory = np.array([0.42, 0.40, 0.38]), np.array([1.0, 0.97, 0.90])
    for toes, w0, bone in ((TOES_FRONT, FORE_W, "paw.L"), (TOES_HIND, HIND_W, "toes.L")):
        for dw, tip, r in toes:
            w = w0 + dw * 1.03
            path = np.array([P(tip + 5, 886, w), P(tip - 4, 884, w), P(tip - 13, 890, w), P(tip - 17, 901, w)])
            path = catmull(path, 2 if detail == 0 else 1)
            t = np.linspace(0, 1, len(path))
            beast.spike(extras, path, np.interp(t, [0, 0.5, 1], [5.6, 4.0, 0.25]) * M, sides, CLAW, dark, bone=bone, flat=0.62)
    if detail < 2:
        for (s, h, w), (ds, dh, dw), r in (((119, 603, 17), (4, 15.5, -1), 4.2), ((133, 618, 14.5), (-4, -12.5, 1.5), 3.4)):
            lower = dh < 0
            path = catmull(np.array([P(s, h, w), P(s + ds * .45 - 1.5, h + dh * .55, w + dw * .5), P(s + ds, h + dh, w + dw)]), 2)
            t = np.linspace(0, 1, len(path))
            beast.spike(extras, path, r * M * (1 - t) ** 0.7 + 0.0002, sides, TOOTH, ivory, bone="jaw" if lower else "head", flat=0.85)
        for i in range(3):  # incisors
            for s, h, dh, bone in ((110.5 + i * 0.9, 603, 5, "head"), (124.5 + i * 0.7, 619, -4, "jaw")):
                w = 2.2 + i * 3.6
                beast.spike(extras, [P(s, h, w), P(s + .5, h + dh, w)], [2.1 * M, 1.2 * M], 4, TOOTH, ivory * 0.95, bone=bone)
        for i, s in enumerate((131, 140, 149)):  # cheek teeth
            for h, dh, dw, bone in ((602, 6 - i, 0, "head"), (615 - i * 3, -5 + i, -2, "jaw")):
                w = 22 + i * 3.4 + dw
                beast.spike(extras, [P(s, h, w), P(s, h + dh, w)], [3.2 * M, 0.3 * M], 4, TOOTH, ivory * 0.85, bone=bone, flat=0.6)
    beast.eyeball(extras, P(EYE[0] + 0.8, EYE[1] + 0.2, EYE[2] - 1.9), EYE_R * M, (0.52, -0.85, 0.02), IRIS, (5, 3, 2)[detail], (16, 10, 6)[detail], bone="head")
    extras.mirror(start)


def eye_paint(r, ang, u, v, noise):
    """Yellow-green iris with a small round pupil."""
    q = np.stack([np.cos(ang) * 11, np.sin(ang) * 11, r * 2.2], -1).reshape(-1, 3)
    fibre = noise(q, 0.6, 3).reshape(r.shape)
    c = mix(hex_rgb("#756a24"), hex_rgb("#c9bd66"), np.clip(0.5 + 0.8 * fibre + 0.6 * (r - 0.3), 0, 1))
    c = mix(c, hex_rgb("#5a3f12"), 1 - smooth(0.17, 0.27, r))
    c = mix(c, np.array([0.003, 0.003, 0.003]), 1 - smooth(0.145, 0.170, r))
    c = mix(c, hex_rgb("#15120a"), smooth(0.44, 0.53, r))
    return mix(c, hex_rgb("#3a2d24"), smooth(0.62, 0.8, r))


def fur_cards(extras, field, coat, flow, density):
    rng = np.random.default_rng(12)

    def patch(count, seed, accept, length, width, lift, segments=1, gain=1.22, kinds=HAIR[:3]):
        count = int(count * density)
        if not count:
            return
        p = beast.scatter(field, count, seed, lambda q, n: accept(*plate_xy(q), n) * 1.0)
        n = field.normal(p, 0.01)
        beast.cards(extras, field, p, flow(p, n), length * M / density ** 0.25, width * M / density ** 0.4, lift, beast.tint_of(coat, field, p, n, gain), rng, kinds, segments=segments)

    # Swept cheek ruff and throat.
    patch(230, 1, lambda s, h, w, n: (s > 172) * (s < 224) * (h > 552) * (h < 640) * (w > 22), 38, 11, 0.42, gain=1.35)
    patch(230, 2, lambda s, h, w, n: (s > 222) * (s < 335) * (h > 590) * (h < 740) * (w < 64) * (n[:, 1] < 0.2), 30, 11, 0.26)
    patch(30, 3, lambda s, h, w, n: (s > 146) * (s < 176) * (h > 628) * (n[:, 2] < -0.3) * (w < 20), 13, 6, 0.30)
    # Belly fringe, breeches, tail underside.
    patch(210, 4, lambda s, h, w, n: (s > 395) * (s < 600) * (n[:, 2] < -0.25) * (h > 660) * (h < 745), 22, 11, 0.26)
    patch(130, 5, lambda s, h, w, n: (s > 640) * (s < 712) * (h > 600) * (h < 790) * (n[:, 1] > 0.3), 20, 10, 0.24)
    patch(130, 6, lambda s, h, w, n: (s > 706) * (n[:, 1] < 0.1) * (n[:, 2] < 0.2) * (s < 925), 18, 9, 0.24)
    # A close layer over the flanks and limbs breaks up the outline and catches rim light.
    patch(420, 7, lambda s, h, w, n: (s > 225) * (s < 705) * (h < 770) * (w > 24) * (np.abs(n[:, 2]) < 0.9), 20, 10, 0.10)
    patch(90, 8, lambda s, h, w, n: (h > 740) * (h < 862) * (n[:, 1] > 0.0), 13, 7, 0.20)
    # Crown, brow and cheeks, lengthening towards the ruff.
    patch(210, 9, lambda s, h, w, n: (s > 148) * (s < 235) * (h < 545) * (h > 492) * (n[:, 2] > 0.1) * (w < 46), 16, 7, 0.22)
    patch(110, 10, lambda s, h, w, n: (s > 158) * (s < 200) * (h > 556) * (h < 606) * (w > 30), 18, 7.5, 0.20)
    start = len(extras.rows)
    if density == 1:  # Whiskers: hair-thin blades from the pads.
        for i in range(6):
            root = field.snap(np.array([P(116 + 4.2 * (i % 3), 586 + 4 * (i // 2), 25)]))[0]
            out = unit(np.array([1.0, 0.75 + 0.16 * (i % 3), 0.10 - 0.16 * (i // 2)]))
            t = np.array([0, 0.5, 1.0])[:, None] * 46 * M
            mid = root + out * t + np.array([0, 0.1, -0.35]) * t * t / (46 * M)
            thin = np.array([0, 0, 1.0]) * np.array([0.42, 0.32, 0.05])[:, None] * M
            v = np.stack([mid - thin, mid + thin], 1).reshape(-1, 3)
            extras.add(v, beast.ribbon_faces(3, 2), beast.cell(np.full(6, 0.5), np.full(6, 0.5), *beast.FLAT), (1, 0.98, 0.92), root, np.tile([0.3, -0.5, 0.8], (6, 1)), "head")
    extras.mirror(start)

    # Ear tufts, ear rims and the down inside the ear.
    start = len(extras.rows)
    count = max(2, int(7 * density))
    root = field.snap(np.array([P(212 + rng.normal(0, .8), 474 + rng.uniform(-2, 7), 67 + rng.normal(0, 1.0)) for _ in range(count)]))
    beast.cards(extras, field, root, unit(np.array([0.16, 0.12, 1.0]) + rng.normal(0, 0.09, (count, 3))), 38 * M, 7 * M, 0.03, (0.045, 0.04, 0.035), rng, HAIR[3:], bend=0.1, free=True)
    count = int(16 * density)
    if count:
        t = rng.uniform(0, 1, count)
        root = field.snap(np.array([P(200 + 6 * q, 528 - 44 * q, 40 + 20 * q + rng.normal(0, 2)) for q in t]))
        beast.cards(extras, field, root, np.tile([0.5, -0.3, 0.8], (count, 1)), 20 * M, 9 * M, 0.35, (0.30, 0.26, 0.21), rng, HAIR[1:3], segments=1)
    extras.mirror(start)


# --- Rig ------------------------------------------------------------------------------------------------------------

BONES = {
    "root": (P(600, 600), P(560, 600), None),
    "spine1": (P(600, 600), P(520, 596), "root"), "spine2": (P(520, 596), P(440, 592), "spine1"), "chest": (P(440, 592), P(345, 590), "spine2"),
    "neck1": (P(345, 590), P(282, 578), "chest"), "neck2": (P(282, 578), P(220, 556), "neck1"), "head": (P(220, 556), P(110, 580), "neck2"),
    "jaw": (P(196, 598), P(126, 624), "head"), "ear.L": (P(208, 524, 46), P(212, 470, 68), "head"),
    "hips": (P(600, 600), P(685, 600), "root"),
    "tail1": (P(690, 604), P(724, 644), "hips"), "tail2": (P(724, 644), P(752, 692), "tail1"), "tail3": (P(752, 692), P(782, 752), "tail2"),
    "tail4": (P(782, 752), P(828, 802), "tail3"), "tail5": (P(828, 802), P(926, 826), "tail4"),
    "scapula.L": (P(372, 560, 45), P(318, 646, 66), "chest"), "humerus.L": (P(318, 646, 66), P(390, 706, 75), "scapula.L"),
    "radius.L": (P(390, 706, 75), P(344, 856, 74), "humerus.L"), "paw.L": (P(344, 856, 74), P(276, 892, 74), "radius.L"),
    "femur.L": (P(640, 612, 44), P(610, 726, 61), "hips"), "tibia.L": (P(610, 726, 61), P(714, 806, 59), "femur.L"),
    "foot.L": (P(714, 806, 59), P(692, 878, 58), "tibia.L"), "toes.L": (P(692, 878, 58), P(640, 894, 58), "foot.L"),
}
for _k in [k for k in BONES if k.endswith(".L")]:
    _a, _b, _p = BONES[_k]
    BONES[_k[:-2] + ".R"] = (_a * [-1, 1, 1], _b * [-1, 1, 1], _p.replace(".L", ".R") if _p else None)

REACH = {"spine1": 80, "spine2": 80, "chest": 78, "neck1": 62, "neck2": 54, "head": 62, "jaw": 20, "ear": 20, "hips": 66, "tail1": 28, "tail2": 24, "tail3": 23, "tail4": 21, "tail5": 20,
         "scapula": 36, "humerus": 33, "radius": 28, "paw": 32, "femur": 46, "tibia": 30, "foot": 20, "toes": 26}


def weigh():
    radius = {b: REACH[b.split(".")[0]] * M for b in BONES if b != "root"}

    def rows(p):
        names, w = build.bone_weights(p, BONES, radius, 5.0)
        s, h, x = plate_xy(p)
        j, k = names.index("jaw"), names.index("head")
        # The jaw takes everything under the mouth line and nothing above it.
        line = np.interp(s, [100, 128, 150, 166, 200], [610, 610, 607, 603, 596])
        low = smooth(-1.5, 1.5, h - line) * (1 - smooth(168, 205, s))
        w[:, j] = 0
        face = 1 - smooth(168, 205, s)
        w[:, k] = np.maximum(w[:, k], face)
        w *= (1 - low)[:, None]
        w[:, j] = low
        # Ears move alone above their base.
        for side, sign in ((".L", 1), (".R", -1)):
            e = names.index("ear" + side)
            up = (1 - smooth(502, 526, h)) * smooth(34, 46, x) * (p[:, 0] * sign > 0) * (s < 235)
            w[:, e] = 0
            w *= (1 - up)[:, None]
            w[:, e] = up
        return build.trim(w)

    return [b for b in radius], rows


def keep(v):
    """Where the skin needs small triangles."""
    s, h, w = plate_xy(v)
    face = (1 - smooth(168, 225, s))
    eye = np.exp(-(((s - EYE[0]) / 22) ** 2 + ((h - EYE[1]) / 18) ** 2 + ((w - EYE[2]) / 24) ** 2))
    paws = smooth(850, 880, h)
    return np.clip(0.18 + 0.50 * face + 0.45 * eye + 0.38 * paws + 0.15 * smooth(700, 760, h), 0, 1)


def texture_weight(c):
    s, h, w = plate_xy(c)
    return 1 + 0.75 * (1 - smooth(175, 235, s)) + 0.2 * smooth(850, 880, h)


def build_lynx(render=True):
    common.fresh()
    field = sculpt(0.0042)
    coat = Coat()
    flow = beast.flow_field(guides())
    body = beast.lowpoly(field, "skin", 7600, keep, texture_weight)
    maps, normals = beast.bake_skin("crag_lynx", beast.TEXTURE, field, body, bake_coat(coat), strands, flow)
    skin = build.material("crag_lynx_skin", maps)
    parts = build.material("crag_lynx_parts", beast.atlas("crag_lynx", 81, eye_paint), alpha="MASK", tinted=True, double=True)
    rig = build.armature("crag_lynx_rig", BONES)
    names, rows = weigh()
    objects = []
    for level, (tris, density) in enumerate(((7600, 1.0), (3200, 0.30), (1000, 0.0))):
        if level:
            build.reduce(body, tris)
            normals = field.normal(build.read_mesh(body)[0], 0.007)
        extras = Extras()
        if level < 2:
            armour(extras, field, 2 if level == 0 else 1)
        claws_and_teeth(extras, level)
        if density:
            fur_cards(extras, field, coat, flow, density)
        obj = beast.assemble("crag_lynx", level, body, normals, extras, skin, parts, rig, names, rows)
        objects.append(obj)
        print(obj.name, common.triangles(obj))
    bpy.data.objects.remove(body)
    from .gaits import lynx_clips
    lynx_clips(rig, BONES)
    if render:
        look = dict(samples=48, size=(1200, 900))
        common.turntable(objects[:1], "crag_lynx", angles={"side": (-90, 2), "front34": (-38, 10), "back34": (145, 20)}, target=(0, 0.06, 0.50), distance=4.9, **look)
        common.turntable(objects[:1], "crag_lynx", angles={"head": (-32, 6)}, target=(0, -0.74, 0.80), distance=1.75, **look)
        common.turntable(objects[:1], "crag_lynx", angles={"front": (0.01, 3)}, target=(0, 0, 0.55), distance=3.6, **look)
        common.turntable(objects[:1], "crag_lynx", angles={"top": (0.01, 86)}, target=(0, 0.06, 0.5), distance=5.4, **look)
    common.export([rig, *objects], "crag_lynx", animations=True)
