"""Tiling detail textures: CC0 scans recoloured to the art bible's basalt and moss."""
import numpy as np
from PIL import Image
from scipy import ndimage

import common

SIZE = 1024


def _load(path):
    return np.asarray(Image.open(path).convert("RGB").resize((SIZE, SIZE), Image.LANCZOS), np.float32) / 255


def _level(grey, radius):
    """Remove slow brightness drift so the repeat does not show, and centre on 0.5."""
    flat = grey - ndimage.gaussian_filter(grey, radius, mode="wrap")
    return np.clip(0.5 + flat / (flat.std() * 6), 0, 1)


def _srgb(hex_colour):
    return np.array([int(hex_colour[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255


def save(name, image):
    common.PROCESSED.mkdir(parents=True, exist_ok=True)
    path = common.PROCESSED / f"{name}.webp"
    Image.fromarray((np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=90, method=6, exact=True)
    return path


def build():
    # Broad scale: a sheer, vertically cracked cliff.
    maps = common.polyhaven("marble_cliff_01", resolution="2k")
    colour, normal, rough = (_load(maps[m]) for m in ("Diffuse", "nor_gl", "Rough"))
    grey = colour.mean(2)
    tone = _level(grey, 90)[..., None]
    warm = _level((colour[..., 0] - colour[..., 2]) / (grey + 0.05), 90)[..., None]
    dark, light, rust = _srgb("#2b2a28"), _srgb("#8e887c"), _srgb("#7d6a50")
    rock = dark + (light - dark) * tone ** 1.15
    rock += (rust * (0.45 + tone) - rock) * np.clip((warm - 0.52) * 1.7, 0, 0.5)
    save("terrain_rock_colour", rock)
    # Red and green: normal. Blue: roughness.
    save("terrain_rock_normal", np.dstack([normal[..., :2], rough.mean(2) * 0.4 + 0.52]))

    # Close scale: grain, chips and hairline cracks. Blue is brightness.
    maps = common.polyhaven("rock_face_04", resolution="2k")
    save("terrain_grain", np.dstack([_load(maps["nor_gl"])[..., :2], _level(_load(maps["Diffuse"]).mean(2), 60)]))

    # Turf: a scan taken from the air, so it holds up over tens of metres.
    maps = common.polyhaven("aerial_grass_rock", resolution="2k")
    colour = _load(maps["Diffuse"])
    tone = _level(colour.mean(2), 80)[..., None]
    green = _level(colour[..., 1] - colour[..., 2], 120)[..., None]
    straw, moss, deep = _srgb("#7d7a45"), _srgb("#5d6b2c"), _srgb("#2c3517")
    turf = deep + (moss - deep) * np.clip(tone * 1.5, 0, 1)
    turf += (straw - turf) * np.clip(0.95 - green * 1.35, 0, 0.75)
    save("terrain_turf", turf)
