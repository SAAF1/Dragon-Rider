"""What covers level ground: turf, moss and soil, from CC0 Poly Haven scans.

The game colours all three itself, with the same function that colours the grass blades, so blades melt into the ground
behind them. These textures therefore hold only how each spot differs from the scan's average, with 0.5 for no difference.
"""
import numpy as np
from PIL import Image
from scipy import ndimage

import common

from . import textures

SIZE = 1024
# Texture, scan, how strongly it varies in tone, and how much of its own hue it keeps.
GROUNDS = (
    ("terrain_sward", "forrest_ground_01", 0.17, 0.9),
    ("terrain_moss", "rocky_terrain_02", 0.17, 0.6),
    ("terrain_soil", "forest_ground_04", 0.15, 0.6),
)


def _load(path):
    return np.asarray(Image.open(path).convert("RGB").resize((SIZE, SIZE), Image.LANCZOS), np.float32) / 255


def _linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _even(a, radius=110):
    """Without slow drift, so the repeat does not show."""
    blur = (radius, radius, 0) if a.ndim == 3 else radius
    return a / (ndimage.gaussian_filter(a, blur, mode="wrap") + 1e-4)


def pile(rng):
    """Eight strips of moss, in the same four channels as the grass: feathery shoots crowded together, twice as wide as tall."""
    w, h, over = 128, 256, 2
    y, x = np.mgrid[0:h * over, 0:w * over]
    x, y = x / (w * over), 0.5 - y / (h * over) * 0.5
    out = []
    for _ in range(8):
        best, tone, across, up = np.full(x.shape, -9.0), np.zeros(x.shape), np.full(x.shape, 0.5), np.zeros(x.shape)
        for k in range(17):
            base, tall, lean = 0.07 + 0.86 * (k + rng.random()) / 17, rng.uniform(0.2, 0.48), rng.uniform(-0.1, 0.1)
            t = np.clip(y / tall, 0, 1)
            middle = np.clip(base + lean * t * t, 0.05, 0.95)
            # Little leaves stand out all the way up, each row a notch in the outline.
            teeth = 0.45 + 0.55 * np.abs(np.sin(t * tall * 95 + rng.uniform(0, 3) + np.sign(x - middle) * 0.8))
            half = rng.uniform(0.036, 0.05) * np.clip(1.05 - t, 0, 1) ** 0.42 * teeth
            distance = np.where(y > tall, -np.hypot(x - middle, y - tall), half - np.abs(x - middle))
            hit = distance > best
            best[hit], tone[hit], up[hit] = distance[hit], rng.uniform(0.15, 0.8), t[hit]
            across[hit] = np.clip(0.5 + (x - middle) / (2 * half + 1e-4), 0, 1)[hit]
        strip = np.dstack([tone, across, up, np.clip(0.5 + best * w / 10, 0, 1)])
        out.append(strip.reshape(h, over, w, over, 4).mean((1, 3)))
    return np.concatenate(out, 1)


def blades(seed=12):
    """Eight strips of grass side by side, each a handful of blades, for the ribbons the game bends. Moss lies in a row below.

    Red: tone of the blade. Green: across it, from edge to edge. Blue: how far up it. Alpha: distance to its edge, 0.5 on it.
    """
    rng = np.random.default_rng(seed)
    w, h, over = 128, 256, 2
    y, x = np.mgrid[0:h * over, 0:w * over] / (w * over)  # One unit is the width of a strip.
    y = h / w - y
    out = []
    for strip in range(8):
        best, tone, across, up = np.full(x.shape, -9.0), np.zeros(x.shape), np.full(x.shape, 0.5), np.zeros(x.shape)

        def add(distance, t, side, rise):
            hit = distance > best
            best[hit] = distance[hit]
            tone[hit], across[hit], up[hit] = t, side[hit], rise[hit]

        for k in range(10 + strip % 4):
            base, tall = rng.uniform(0.14, 0.86), 2 * rng.uniform(0.4, 0.97) * (0.8 if k % 2 else 1)
            lean, curl, wide = rng.uniform(-0.24, 0.24) + (0.5 - base) * -0.3, rng.uniform(-0.12, 0.12), rng.uniform(0.019, 0.034)
            t = np.clip(y / tall, 0, 1)
            middle = np.clip(base + lean * t * t + curl * np.sin(t * 3), 0.08, 0.92)
            half = wide * np.minimum(1, (0.55 + 2 * t)) * np.sqrt(np.clip(1 - t ** 2.2, 0, 1))
            distance = np.where(y > tall, -(np.hypot(x - middle, y - tall)), half - np.abs(x - middle))
            add(distance, rng.uniform(0.15, 0.85), np.clip(0.5 + (x - middle) / (2 * half + 1e-4), 0, 1), t)
        if strip in (3, 6):  # Gone to seed.
            base, lean = rng.uniform(0.4, 0.6), rng.uniform(-0.2, 0.2)
            t = np.clip(y / 1.94, 0, 1)
            middle = base + lean * t * t
            add(np.where(y > 1.9, -9, 0.012 - np.abs(x - middle)), 1.0, np.full(x.shape, 0.5), t)
            for i in range(30):
                at = 1.24 + i * 0.022
                cx = base + lean * (at / 1.94) ** 2 + (0.02 if i % 2 else -0.02) * (1 - i / 36)
                u, v = x - cx, y - at
                turn = 0.35 if i % 2 else -0.35
                u, v = u * np.cos(turn) - v * np.sin(turn), u * np.sin(turn) + v * np.cos(turn)
                add(0.012 - np.hypot(u, v * 0.4), 1.0, np.full(x.shape, 0.5), np.ones(x.shape))
        strip_map = np.dstack([tone, across, up, np.clip(0.5 + best * w / 12, 0, 1)])
        out.append(strip_map.reshape(h, over, w, over, 4).mean((1, 3)))
    sheet = np.concatenate([np.concatenate(out, 1), pile(rng)], 0)
    for row in (0, h):
        sheet[row:row + 1, :, 3] = 0  # Nothing may wrap round from the roots to the tips.
    textures.save("terrain_blades", sheet)


def build():
    blades()
    push = []
    for name, slug, spread, hue in GROUNDS:
        maps = common.polyhaven(slug, ("Diffuse", "nor_gl", "Displacement"), "1k")
        colour = _even(_linear(_load(maps["Diffuse"])))
        grey = colour.mean(2, keepdims=True)
        tone = np.exp((np.log(grey + 0.02) - np.log(grey + 0.02).mean()) / np.log(grey + 0.02).std() * spread * 2)
        detail = tone * (1 + (colour / (grey + 1e-4) - 1) * hue)
        height = _load(maps["Displacement"]).mean(2)
        height = height - ndimage.gaussian_filter(height, 90, mode="wrap")
        height = np.clip(0.5 + height / (height.std() * 5), 0, 1)
        textures.save(name, np.dstack([detail / detail.mean((0, 1)) * 0.5, height]))
        push.append(_load(maps["nor_gl"])[..., :2])
    # Red and green: turf. Blue and alpha: moss. Soil takes its relief from the rock's own grain.
    textures.save("terrain_sod_normal", np.dstack(push[:2]))
