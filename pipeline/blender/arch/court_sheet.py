"""The 'court' trim sheet: tooled stone, brass inlay and what stands about in an armory and a stable, 512 pixels to the metre.

As in near_sheet.py the metal channel holds height: water and moss gather in the joints. Brass is told apart by its place.
"""
import math

import numpy as np
from PIL import Image, ImageDraw

from . import sheets
from .near_sheet import boards
from .sheets import SIZE, Sheet, bake, grade, knotwork, limestone, masonry, noise, scan


def tooling(shape, seed):
    """The strokes that a mason's chisel leaves: short, slanting, in rows that change direction."""
    h, w = shape
    y, x = np.mgrid[0:h, 0:w]
    rand = noise(shape, 40, seed)
    a = np.sin((x * 0.42 + y * 0.30) + rand * 7) * np.clip(0.6 + noise(shape, 9, seed + 1), 0, 1)
    b = np.sin((x * 0.36 - y * 0.34) + rand * 6) * np.clip(0.6 - noise(shape, 30, seed + 2) * 1.4, 0, 1)
    return a * (rand > 0) + b * (rand <= 0)


def dressed(shape, courses, widths, seed, tone, foot=0.0):
    """Coursed stones with tooled faces, worn corners and dirt in the joints. foot: how polished the middles are by feet."""
    # Laid out at three times the size, for stones that fit three times as closely as those of the rings
    h, ident = masonry(shape, 12.0, [3 * c for c in courses], [3 * w for w in widths], seed)
    h, depth = h / 3, 0.11 / 3
    top = np.clip(h / depth, 0, 1.2)
    chips = np.clip(noise(shape, 7, seed + 3) - 0.75, 0, 1) * 0.05
    fine = tooling(shape, seed + 4) * 0.0016 * (1 - foot) + noise(shape, 2, seed + 5) * 0.0011 + noise(shape, 22, seed + 6) * 0.004
    relief = h + (fine - chips) * (top > 0.2)
    n, ao = bake(relief, 4.0, f"dressed{seed}")
    rand = np.random.default_rng(seed + 7)
    shade, warm = rand.uniform(0.80, 1.13, ident.max() + 1)[ident], rand.uniform(-0.05, 0.05, ident.max() + 1)[ident]
    c = limestone(shape, seed % 5 + 1, tone) * (shade * (0.42 + 0.58 * np.clip(top, 0, 1)))[..., None] * np.dstack([1 + warm, np.ones(shape), 1 - warm])
    c = c * (1 + 0.05 * tooling(shape, seed + 4) * (1 - foot))[..., None]
    rough = np.clip(0.86 - 0.3 * foot * np.clip(top, 0, 1) + 0.08 * noise(shape, 6, seed + 8), 0, 1)
    return np.clip(c, 0, 1), n, rough, ao, np.clip(top * 0.85 + noise(shape, 12, seed + 9) * 0.12, 0, 1)


def stalks(shape):
    """Straw as it falls: stalk over stalk, each brighter the later it fell. Repeats sideways."""
    h, w = shape
    rand = np.random.default_rng(77)
    picture = Image.new("F", (w * 2, h * 2), 0.0)
    draw = ImageDraw.Draw(picture)
    for i in range(5200):
        x, y, a, long = rand.uniform(0, w * 2), rand.uniform(0, h * 2), rand.normal(0, 0.8), rand.uniform(50, 190)
        shade = 0.12 + 0.88 * (i / 5200) * rand.uniform(0.55, 1)
        for shift in (-w * 2, 0, w * 2):
            draw.line((x + shift, y, x + shift + math.cos(a) * long, y + math.sin(a) * long), fill=shade, width=int(rand.integers(3, 7)))
    return np.clip(np.asarray(picture.resize((w, h), Image.LANCZOS), float), 0, 1)


def court():
    s = Sheet("court", 4.0)
    c, n, r, a, h = dressed((590, SIZE), [0.62, 0.55], (0.7, 1.35), 11, "#a39a86", foot=0.7)
    s.add("paving", c, n, r, a, h)
    c, n, r, a, h = dressed((540, SIZE), [0.38, 0.34, 0.36], (0.5, 1.1), 12, "#ad9f86")
    s.add("wall", c, n, r, a, h)
    shape = (190, SIZE)
    strokes = tooling(shape, 31)
    n, ao = bake(strokes * 0.0018 + noise(shape, 3, 32) * 0.0015 + noise(shape, 30, 33) * 0.004, 4.0, "plain")
    s.add("stone", limestone(shape, 3, "#b0a48c") * (1 + 0.06 * strokes)[..., None], n, 0.85, ao, 0.7)
    knot = knotwork((96, SIZE // 4), 3, 3, 14)
    n, ao = bake(knot * 0.012, 1.0, "inlay")
    brass = np.array([0.62, 0.46, 0.22]) * (0.45 + 0.75 * np.clip(knot, 0, 1))[..., None] * (1 + 0.12 * noise(knot.shape, 9, 5))[..., None]
    green = np.clip(noise(knot.shape, 7, 6) * 1.2 - 0.25, 0, 1)[..., None] * (1 - np.clip(knot, 0, 1))[..., None]
    brass = brass * (1 - green) + np.array([0.25, 0.36, 0.30]) * green
    four = lambda x: np.tile(x, (1, 4) + (1,) * (x.ndim - 2))
    s.add("brass", four(np.clip(brass, 0, 1)), four(n), 0.38, four(ao), 0.8)
    c, n, r, a, h = boards(150, ["#7d6d58"], 41, 1.1, 10)
    s.add("plank", c, n, r, a, h)
    straw = stalks((120, SIZE))
    n, ao = bake(straw * 0.012, 4.0, "straw")
    s.add("straw", np.array([0.66, 0.54, 0.31]) * (0.22 + 0.80 * straw)[..., None], n, 0.95, ao, straw)
    c, n, r, a = scan("rust_coarse_01", SIZE // 2, crop=(200, 236))
    s.add("iron", grade(c, "#46413d", 0.9, 0.5), n, 0.5, a, 0.6)
    c, n, r, a = scan("fabric_leather_02", 512, crop=(0, 60))
    s.add("leather", grade(c, "#5a3b26", 1.0, 0.9), n, 0.6, a, 0.6)
    s.add("cloth", sheets.side_by_side(sheets.cloth((110, 440), "#34455f", "#d9b978", 3, 0.2), sheets.cloth((110, 584), "#6d2d28", "#d8bd86", 4, 0.2)), rough=0.95, metal=0.6)
    s.add("glow", np.tile(np.array([1.0, 0.60, 0.22]) * np.ones((24, SIZE, 1)), (1, 1, 1)), rough=1.0, metal=0.5)
    return s


sheets.SHEETS["court"] = (court, 4.0)
