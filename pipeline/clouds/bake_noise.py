"""Bake the tiling 3D noise that the clouds are carved from: python pipeline/clouds/bake_noise.py

Writes assets/processed/cloud_noise.bin, SIZE cubed, two bytes per cell: billowing shapes, then fine wisps. Both repeat without a seam.
"""
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

SIZE = 128
rng = np.random.default_rng(7)
grid = (np.stack(np.meshgrid(*[np.arange(SIZE)] * 3, indexing="ij"), -1) + 0.5) / SIZE  # z, y, x


def cells(count):
    """Worley noise: 1 at scattered points, falling to 0 between them. count points along each side, one per cube."""
    corner = np.stack(np.meshgrid(*[np.arange(count)] * 3, indexing="ij"), -1).reshape(-1, 3)
    tree = cKDTree(((corner + rng.random(corner.shape)) / count) % 1, boxsize=1)
    return 1 - np.clip(tree.query(grid, workers=-1)[0] * count, 0, 1)


def heads(count):
    """The same as round heads with sharp creases between them, like a cauliflower."""
    corner = np.stack(np.meshgrid(*[np.arange(count)] * 3, indexing="ij"), -1).reshape(-1, 3)
    tree = cKDTree(((corner + rng.random(corner.shape)) / count) % 1, boxsize=1)
    return 1 - np.clip(tree.query(grid, workers=-1)[0] * count, 0, 1.1) ** 2


def smooth(count):
    """Smooth noise with count bumps along each side, spread to 0..1."""
    x = ndimage.zoom(rng.standard_normal((count,) * 3), SIZE / count, order=3, mode="grid-wrap", grid_mode=True)
    return x / x.std()


def spread(x, low=1, high=99):
    a, b = np.percentile(x, [low, high])
    return np.clip((x - a) / (b - a), 0, 1)


soft = spread(sum(smooth(4 * 2 ** i) * 0.55 ** i for i in range(3)))
billow = 0.6 * cells(4) + 0.24 * heads(8) + 0.11 * heads(16) + 0.05 * heads(32)
shape = spread(billow + 0.55 * soft * (0.4 + billow))
wisps = spread(0.56 * heads(8) + 0.25 * heads(16) + 0.13 * heads(32) + 0.06 * heads(64))
out = Path(__file__).parents[2] / "assets/processed/cloud_noise.bin"
out.write_bytes((np.stack([shape, wisps], -1) * 255).round().astype(np.uint8).tobytes())
print(out, out.stat().st_size, "bytes; means", shape.mean().round(2), wisps.mean().round(2))
