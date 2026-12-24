"""Draws the two materials of the interface as small tiles that repeat: hammered brass and dark leather.

    python3 pipeline/ui/build_ui_art.py            # needs numpy; writes PNG, then run
    node pipeline/ui/compress.mjs                  # which turns them into WebP in assets/processed/
"""
import struct
import sys
import zlib
from pathlib import Path

import numpy as np

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else ".cache/ui")


def png(path, rgb):
    h, w, _ = rgb.shape
    raw = b"".join(b"\0" + row.tobytes() for row in (np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8))
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def cells(w, h, count, rng):
    """Distance to the nearest and second nearest of many scattered points, on a tile that repeats."""
    points = rng.random((count, 2)) * (w, h)
    y, x = np.mgrid[0:h, 0:w]
    near = np.full((h, w), 1e9)
    second = near.copy()
    for px, py in points:
        dx, dy = np.abs(x - px), np.abs(y - py)
        d = np.hypot(np.minimum(dx, w - dx), np.minimum(dy, h - dy))
        second = np.where(d < near, near, np.minimum(second, d))
        near = np.minimum(near, d)
    return near, second


def soft(field, sigma):
    h, w = field.shape
    fx, fy = np.fft.fftfreq(w), np.fft.fftfreq(h)[:, None]
    return np.fft.ifft2(np.fft.fft2(field) * np.exp(-2 * (np.pi * sigma) ** 2 * (fx**2 + fy**2))).real


def lit(height, strength, light=(-0.5, -0.75, 0.62)):
    gx, gy = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * strength, (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * strength
    n = np.stack([-gx, -gy, np.ones_like(gx)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    light = np.array(light) / np.linalg.norm(light)
    return n, np.clip(n @ light, 0, 1)


def brass(rng, w=512, h=192):
    # Overlapping blows of a round hammer: shallow bowls that meet in soft ridges
    near, _ = cells(w, h, 330, rng)
    bowls = soft(np.minimum(near, 13) ** 2 / 169, 1.3)
    scratches = soft(rng.random((h, w)), 0.6) - 0.5
    n, light = lit(bowls + scratches * 0.05, 1.5)
    shine = np.clip(n @ (np.array([-0.27, -0.42, 0.87])), 0, 1) ** 26
    worn = soft(rng.random((h, w)), 26)
    worn = (worn - worn.min()) / np.ptp(worn)
    base = np.array([0.70, 0.545, 0.29]) * (0.86 + 0.22 * worn[..., None])
    return base * (0.52 + 0.62 * light[..., None]) + shine[..., None] * np.array([0.30, 0.255, 0.16])


def leather(rng, size=384):
    near, second = cells(size, size, 2600, rng)
    pebble = soft(np.clip((second - near) / 4.5, 0, 1) ** 0.6, 0.7)
    folds = soft(rng.random((size, size)), 9)
    folds = (folds - folds.mean()) / folds.std()
    _, light = lit(pebble + folds * 0.16, 0.85)
    tone = 0.62 + 0.62 * (light - light.mean()) + 0.035 * folds
    return np.array([0.128, 0.150, 0.172]) * tone[..., None] * 1.05


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(7)
    png(OUT / "ui_brass.png", brass(rng))
    png(OUT / "ui_leather.png", leather(rng))
