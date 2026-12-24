"""Tiling detail textures: CC0 scans recoloured to the art bible's basalt and moss."""
import subprocess

import numpy as np
from PIL import Image
from scipy import ndimage

import common

SIZE = 1024
HEIGHTS = 512


def _load(path):
    return np.asarray(Image.open(path).convert("RGB").resize((SIZE, SIZE), Image.LANCZOS), np.float32) / 255


def _level(grey, radius):
    """Remove slow brightness drift so the repeat does not show, and centre on 0.5."""
    flat = grey - ndimage.gaussian_filter(grey, radius, mode="wrap")
    return np.clip(0.5 + flat / (flat.std() * 5), 0, 1)


def _srgb(hex_colour):
    return np.array([int(hex_colour[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255


def lossless(name):
    """The uncompressed original of a texture, which the turntables use."""
    return common.ROOT / ".cache" / "terrain" / f"{name}.png"


def save(name, image, colour=False):
    """Write assets/processed/<name>.ktx2 from an image of floats 0 to 1, or of bytes."""
    if image.dtype != np.uint8:
        image = (np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8)
    path = lossless(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(image).save(path)
    out = common.PROCESSED / f"{name}.ktx2"
    subprocess.run(["node", str(common.ROOT / "pipeline/blender/ktx2.mjs"), *(["--colour"] if colour else []), str(path), str(out)], check=True)


def _cloud(size, cells, seed):
    """Soft noise that tiles, 0 to 1."""
    rng = np.random.default_rng(seed)
    total = np.zeros((size, size), np.float32)
    for octave in range(4):
        grid = rng.random((cells << octave, cells << octave)).astype(np.float32)
        total += ndimage.zoom(np.pad(grid, 2, mode="wrap"), size / len(grid), order=3)[
            2 * size // len(grid):2 * size // len(grid) + size, 2 * size // len(grid):2 * size // len(grid) + size] * 0.5 ** octave
    return (total - total.min()) / np.ptp(total)


def _cliff(slug, repeat, size):
    """Tone, warmth, normal, roughness and height of a cliff scan, repeated to fill the tile."""
    maps = common.polyhaven(slug, maps=("Diffuse", "nor_gl", "Rough", "Displacement"), resolution="2k")

    def load(m):
        small = Image.open(maps[m]).convert("RGB").resize((size // repeat, size // repeat), Image.LANCZOS)
        return np.tile(np.asarray(small, np.float32) / 255, (repeat, repeat, 1))
    colour, normal, rough = load("Diffuse"), load("nor_gl"), load("Rough")
    grey = colour.mean(2)
    return np.dstack([_level(grey, 90), _level((colour[..., 0] - colour[..., 2]) / (grey + 0.05), 90), normal[..., :2], rough.mean(2), _level(load("Displacement").mean(2), size / 7)])


def build():
    # Broad scale: 64 m of cliff. Tall narrow cracks in places, big plain faces with few joints in others.
    size = 2048
    cracked, plain = _cliff("marble_cliff_01", 2, size), _cliff("marble_cliff_03", 1, size)
    # Each place shows one scan or the other, whichever stands out further: a blend of two photographs is only a blur
    mix = np.clip(((_cloud(size, 3, 5) - 0.5) * 3 + 0.12 + (plain[..., 5] - cracked[..., 5]) * 1.4) * 9 + 0.5, 0, 1)[..., None]
    tone, warm, nx, ny, rough, height = np.moveaxis(cracked + (plain - cracked) * mix, 2, 0)
    tone, warm = tone[..., None], warm[..., None]
    dark, light, rust = _srgb("#1c1c1c"), _srgb("#9d9990"), _srgb("#7f6d56")
    rock = dark + (light - dark) * tone ** 1.05
    rock += (rust * (0.45 + tone) - rock) * np.clip((warm - 0.52) * 1.7, 0, 0.5)
    save("terrain_rock_colour", rock, colour=True)
    low, high = np.percentile(height, [8, 99.5])
    height = np.clip((height - low) / (high - low), 0, 1)
    # Red and green: normal. Blue: roughness. Alpha: how far it stands out
    save("terrain_rock_normal", np.dstack([nx, ny, rough * 0.4 + 0.52, height]))
    # The same height for the processor, which shapes the rock near the camera with it (src/world/closeRock.ts)
    small = Image.fromarray(height).resize((HEIGHTS, HEIGHTS), Image.BOX)
    (common.PROCESSED / "terrain_rock_height.bin").write_bytes((np.asarray(small) * 255 + 0.5).astype(np.uint8).tobytes())

    # Close scale: grain, chips and hairline cracks. Blue is brightness.
    maps = common.polyhaven("rock_face_04", resolution="2k")
    save("terrain_grain", np.dstack([_load(maps["nor_gl"])[..., :2], _level(_load(maps["Diffuse"]).mean(2), 60)]))

    # Turf: a scan taken from the air, so it holds up over tens of metres.
    maps = common.polyhaven("aerial_grass_rock", resolution="2k")
    colour = _load(maps["Diffuse"])
    tone = _level(colour.mean(2), 80)[..., None]
    green = _level(colour[..., 1] - colour[..., 2], 120)[..., None]
    straw, moss, deep = _srgb("#80784c"), _srgb("#565c30"), _srgb("#2b301a")
    turf = deep + (moss - deep) * np.clip(tone * 1.5, 0, 1)
    turf += (straw - turf) * np.clip(0.95 - green * 1.35, 0, 0.75)
    save("terrain_turf", turf, colour=True)
