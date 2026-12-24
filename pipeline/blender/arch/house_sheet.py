"""The 'house' trim sheet: the strips of the timber sheet at two and a half times the detail, for walls and thatch at arm's length.

The strips have the same names, so skarhold.py builds a close-up house with the very code that builds the plain one. As in
near_sheet.py the metal channel holds height.
"""
import numpy as np

from . import sheets
from .near_sheet import boards, height_of
from .sheets import SIZE, Sheet, bake, grade, knotwork, noise, scan


def house():
    s = Sheet("house", 2.5)
    c, n, r, a, h = boards(155, ["#8a6f55", "#7a6049", "#947a5e", "#6d5643"], 61, 1.25, 11)
    s.add("wood", c, n, r, a, h)
    s.bands["deck"] = s.bands["wood"]  # door planks
    c, n, r, a = scan("thatch_roof_angled", SIZE, crop=(300, 820))
    grain = c.mean(2, keepdims=True) / c.mean()
    broad = scan("reed_roof_04", 1024, crop=(200, 720))[0]
    pale = noise((520, SIZE), 60, 3, 0.4)[..., None]
    thatch = grade(broad, "#8f7d5c", 0.9, 0.7) * (0.12 + 0.88 * grain ** 1.25) * (1 + 0.14 * pale)
    n = np.dstack([(n[..., :2] - 0.5) * 1.25 + 0.5, n[..., 2]])
    s.add("thatch", np.clip(thatch, 0, 1), n, r, a, np.clip(grain[..., 0] * 0.55, 0, 1))
    c, n, r, a = scan("roof_slates_02", SIZE, crop=(172, 432))
    s.add("shingle", grade(c, "#7d6f5d", 1.35, 0.9), n, r, a, np.clip(a, 0, 1))
    c, n, r, a = scan("castle_wall_slates", SIZE, crop=(600, 850))
    s.add("fieldstone", grade(c, "#7d766a", 1.2, 0.6), n, r, a, height_of("castle_wall_slates", SIZE)[600:850])
    knot = knotwork((110, SIZE // 2), 3, 5, 5)
    n, ao = bake(knot * 0.02, 1.25, "carving2")
    wood = scan("rough_wood", SIZE, turn=True)[0][1200:1310, :SIZE // 2] * np.array([1.10, 0.98, 0.84])
    cut = grade(wood, "#8c7050", 1.1) * (0.6 + 0.55 * np.clip(knot, 0, 1))[..., None] * (0.35 + 0.65 * ao[..., None])
    s.add("carved", np.tile(np.clip(cut, 0, 1), (1, 2, 1)), np.tile(n, (1, 2, 1)), 0.75, np.tile(ao, (1, 2)), np.tile(np.clip(knot, 0, 1), (1, 2)))
    c, n, r, a = scan("rust_coarse_01", SIZE // 2, crop=(200, 224))
    s.add("iron", grade(c, "#453d38", 0.9, 0.6), n, 0.6, a, 0.6)
    ends = []
    for i in range(SIZE // 64):
        rand = np.random.default_rng(170 + i)
        yy, xx = np.mgrid[0:64, 0:64] / 32 - 1
        far = np.hypot(xx - rand.uniform(-0.8, 0.8), (yy - rand.uniform(-0.2, 1.1)) * 1.15) + 0.05 * noise((64, 64), 6, 190 + i)
        ends.append(np.array([0.38, 0.31, 0.23]) * np.clip(0.9 + 0.10 * np.sin(far * 34) + 0.05 * np.sin(far * 83) + 0.10 * noise((64, 64), 2, 150 + i), 0.1, 2)[..., None])
    s.add("end", np.concatenate(ends, 1), rough=0.92, metal=0.6)
    s.add("glow", np.tile(np.array([1.0, 0.62, 0.26]) * np.ones((24, SIZE, 1)), (1, 1, 1)), rough=1.0, metal=0.5)
    return s


sheets.SHEETS["house"] = (house, 2.5)
