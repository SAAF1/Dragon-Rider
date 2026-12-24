"""The 'near' trim sheet: old wood, rope and cloth for things that people stand next to, 1024 pixels to the metre.

Same layout as in sheets.py, but the metal channel holds height instead: moss and water gather where it is low.
"""
import math

import numpy as np
from PIL import Image
from scipy import ndimage

import common
from . import sheets
from .sheets import SIZE, Sheet, grade, noise, scan

LANES = 4


def height_of(slug, width_px, turn=False):
    path = common.polyhaven(slug, maps=("Displacement",))["Displacement"]
    h = np.asarray(Image.open(path).convert("F").resize((width_px, width_px), Image.LANCZOS), float)
    h = np.rot90(h) if turn else h
    lo, hi = np.percentile(h, (2, 98))
    return np.clip((h - lo) / (hi - lo), 0, 1)


def boards(rows, tones, seed, contrast=1.15, edge=26):
    """Old boards, one per tone, each worn round and dark along both edges."""
    c, n, r, a = scan("rough_wood", SIZE, turn=True)
    h = height_of("rough_wood", SIZE, turn=True)
    out = []
    for i, tone in enumerate(tones):
        top = [90, 640, 1130, 1600, 380][i % 5]
        cut = slice(top, top + rows)
        colour, normal, rough, ao, high = grade(c[cut], tone, contrast, 0.8), n[cut].copy(), r[cut], a[cut], h[cut]
        y = np.arange(rows)[:, None] + noise((rows, SIZE), 5, seed + i, 9) * 7 + noise((rows, SIZE), 2, seed + 9 + i, 3) * 2.5
        in_top, in_low = np.clip(y / edge, 0, 1), np.clip((rows - 1 - y) / edge, 0, 1)
        fall = np.minimum(in_top, in_low)
        round_ = np.sqrt(1 - (1 - fall) ** 2)
        # The rounded edge as a slope in the normal map: the picture's rows run downwards, its green upwards
        slope = (1 - round_) * 0.42
        normal[..., 1] = np.clip(normal[..., 1] + np.where(in_top < in_low, slope, -slope), 0, 1)
        wear = np.exp(-((fall - 0.75) / 0.3) ** 2)  # the paler, polished shoulder of the edge
        colour = colour * (0.35 + 0.65 * round_ + 0.10 * wear)[..., None]
        out.append((colour, normal, np.clip(rough * 1.0 + 0.05, 0, 1), ao * (0.45 + 0.55 * round_), high * (0.15 + 0.85 * round_)))
    return [np.concatenate(x) for x in zip(*out)]


def fishes(h):
    """Four split and dried fish, then four fresh ones, head to the left, in a strip that is h pixels high."""
    cell = SIZE // 8
    out = np.zeros((h, SIZE, 3))
    y, x = np.mgrid[0:h, 0:cell]
    u, v = x / cell, (y + 0.5) / h * 2 - 1
    for i in range(8):
        grain = noise((h, cell), 2, 40 + i, 5) * 0.16 + noise((h, cell), 9, 60 + i, 2) * 0.18
        if i < 4:
            base = np.array([0.56, 0.49, 0.39]) * (0.62 + 0.38 * np.abs(v))[..., None]
            ribs = 0.09 * np.sin((u * 26 + np.abs(v) * 3) * 2 * math.pi) * (np.abs(v) < 0.75)
            c = base * (1 + grain + ribs - 0.45 * np.exp(-(v / 0.09) ** 2))[..., None]
        else:
            back = np.clip(0.5 - v * 1.1, 0, 1)[..., None]
            c = np.array([0.70, 0.72, 0.70]) * (1 - back) + np.array([0.17, 0.25, 0.29]) * back
            scales = 0.10 * np.sin((u * 46 + v * 9) * math.pi) * np.sin((u * 46 - v * 9) * math.pi)
            c = c * (1 + scales + grain * 0.6)[..., None]
            eye = np.hypot((u - 0.10) * cell / h * 2, v + 0.12)
            c = np.where((eye < 0.16)[..., None], 0.75, c)
            c = np.where((eye < 0.10)[..., None], 0.03, c)
            c = c * (1 - 0.5 * np.exp(-((u - 0.235 + v * v * 0.05) / 0.012) ** 2))[..., None]
        out[:, i * cell:(i + 1) * cell] = c
    return np.clip(out, 0, 1)


def near():
    s = Sheet("near", 2.0)
    c, n, r, a, h = boards(262, ["#8f8576", "#7c7163", "#9c907c", "#6f6557"], 3)
    s.add("plank", c, n, r, a, h)
    c, n, r, a, h = boards(200, ["#54463a"], 23, 1.0, 18)  # tarred against the weather
    s.add("beam", c, n, r * 0.8, a, h)
    # Rope of three strands, lying a little loose
    yy, xx = np.mgrid[0:64, 0:SIZE // 8]
    turn = xx / (SIZE / 8) * 6 + yy / 64
    ply = np.abs(np.sin(turn * math.pi))
    fibre = 0.5 + 0.5 * np.sin((turn * 9 + yy / 64 * 5) * 2 * math.pi)
    high = ply ** 0.55 + 0.10 * fibre
    n, ao = sheets.bake(high * 0.012, 0.25, "rope")
    rope = np.array([0.60, 0.50, 0.36]) * (0.32 + 0.62 * ply ** 0.6 + 0.16 * fibre + 0.10 * noise(ply.shape, 1.5, 3))[..., None]
    s.add("rope", np.tile(rope, (1, 8, 1)), np.tile(n, (1, 8, 1)), 0.95, np.tile(ao, (1, 8)), np.tile(np.clip(high, 0, 1), (1, 8)))
    c, n, r, a = scan("rough_linen", 512, crop=(0, 160))
    grey = c.mean(2, keepdims=True) / c.mean()
    stain = 1 + 0.10 * noise((160, SIZE), 24, 5, 3) + 0.05 * noise((160, SIZE), 5, 6)
    s.add("linen", np.clip(np.array([0.70, 0.66, 0.57]) * grey * stain[..., None], 0, 1), n, 0.95, a, 0.5)
    c, n, r, a = scan("hessian_230", 512, crop=(0, 128))
    s.add("sack", grade(c, "#8d7c60", 0.6, 0.7) * (1 + 0.12 * noise((128, SIZE), 20, 7, 2))[..., None], n, 0.97, a, 0.5)
    c, n, r, a = scan("rust_coarse_01", SIZE // 2, crop=(200, 236))
    s.add("iron", grade(c, "#4b423c", 0.9, 0.6), n, 0.62, a, 0.5)
    # Sawn ends: growth rings that are never centred, and cracks that start from the heart
    ends = []
    for i in range(SIZE // 96 + 1):
        rand = np.random.default_rng(70 + i)
        yy, xx = np.mgrid[0:96, 0:96] / 48 - 1
        x, y = xx - rand.uniform(-0.8, 0.8), yy - rand.uniform(-0.2, 1.1)
        far, way = np.hypot(x, y * 1.15), np.arctan2(y, x)
        far = far + 0.05 * noise((96, 96), 8, 90 + i)
        rings = 0.10 * np.sin(far * 38) + 0.05 * np.sin(far * 91)
        crack = sum(np.exp(-(((way - w + math.pi) % (2 * math.pi) - math.pi) * far / 0.022) ** 2) for w in rand.uniform(-3, 3, 3)) * np.clip(far * 3, 0, 1)
        ends.append(np.array([0.36, 0.31, 0.25]) * np.clip(0.9 + rings - 0.6 * np.clip(crack, 0, 1) + 0.08 * noise((96, 96), 2, 50 + i), 0.1, 2)[..., None])
    s.add("end", np.concatenate(ends, 1)[:, :SIZE], rough=0.92, metal=0.6)
    s.add("fish", fishes(96), rough=0.45, metal=0.7)
    s.add("glow", np.tile(np.array([1.0, 0.62, 0.26]) * np.ones((24, SIZE, 1)), (1, 1, 1)), rough=1.0, metal=0.5)
    return s


sheets.SHEETS["near"] = (near, 2.0)
