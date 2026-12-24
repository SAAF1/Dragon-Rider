"""Texture painting straight into UV space: every texel knows its 3D position, so patterns never stretch or seam."""
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates

from .sdf import lookup, unit


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t)
    if t.ndim and any(np.ndim(c) and np.shape(c)[-1] == 3 and np.shape(c) != t.shape for c in (a, b)):
        t = t[..., None]
    return a * (1 - t) + b * t


def to_linear(c):
    c = np.asarray(c, float)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def hex_rgb(h):
    """'#rrggbb' to linear RGB."""
    return to_linear(np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]))


class Noise:
    """Tiling smooth noise volumes, sampled with interpolation. Values are about -1 to 1."""

    def __init__(self, seed, size=96):
        rng = np.random.default_rng(seed)
        self.size = size
        self.v = rng.uniform(-1, 1, (size,) * 3).astype(np.float32)

    def __call__(self, p, scale, octaves=1, offset=0.0):
        """scale is the feature size in the units of p."""
        out, amp, total = np.zeros(len(p), np.float32), 1.0, 0.0
        for o in range(octaves):
            q = (np.asarray(p) / scale * 2 ** o + offset + o * 17.3) % self.size
            out += amp * lookup(self.v, q.T, "grid-wrap")
            total += amp
            amp *= 0.5
        return out / total * 1.6


def streaks(noise, p, flow, scale, length, steps=14, offset=0.0):
    """Noise smeared along flow: hair, grain or rays. flow holds unit vectors along the surface."""
    out = np.zeros(len(p), np.float32)
    for t in np.linspace(-0.5, 0.5, steps) * length:
        out += noise(p + flow * t, scale, 1, offset)
    return np.clip(out / steps * np.sqrt(max(length / scale, 1)) * 0.75, -1.5, 1.5)


class Canvas:
    """UV raster of a triangle mesh. Arrays named *_t hold one row per covered texel."""

    def __init__(self, size, verts, normals, tris, uvs):
        """uvs: (tris, 3, 2) in 0..1 with v up."""
        self.size = size
        self.tri = np.full((size, size), -1, np.int32)
        self.bary = np.zeros((size, size, 3), np.float32)
        px = np.stack([uvs[..., 0] * size - 0.5, (1 - uvs[..., 1]) * size - 0.5], -1)
        for i, (a, b, c) in enumerate(px):
            den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(den) < 1e-9:
                continue
            x0, y0 = np.maximum(np.floor(np.min((a, b, c), 0)).astype(int), 0)
            x1, y1 = np.minimum(np.ceil(np.max((a, b, c), 0)).astype(int) + 1, size)
            if x1 <= x0 or y1 <= y0:
                continue
            x, y = np.arange(x0, x1)[None], np.arange(y0, y1)[:, None]
            u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / den
            v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / den
            w = 1 - u - v
            hit = (u >= -1e-4) & (v >= -1e-4) & (w >= -1e-4)
            self.tri[y0:y1, x0:x1][hit] = i
            self.bary[y0:y1, x0:x1][hit] = np.stack([u, v, w], -1)[hit]
        self.mask = self.tri >= 0
        t, b = self.tri[self.mask], self.bary[self.mask][..., None]
        self.t = t
        self.p = (verts[tris[t]] * b).sum(1)
        self.n = unit((normals[tris[t]] * b).sum(1))
        # Position derivatives per texel step, for turning height into slope.
        e1, e2 = verts[tris[:, 1]] - verts[tris[:, 0]], verts[tris[:, 2]] - verts[tris[:, 0]]
        d1, d2 = px[:, 1] - px[:, 0], px[:, 2] - px[:, 0]
        det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
        det = np.where(np.abs(det) < 1e-9, 1e-9, det)[:, None]
        self.px = ((e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) / det)[t]
        self.py = ((e2 * d1[:, 0:1] - e1 * d2[:, 0:1]) / det)[t]
        _, self.near = distance_transform_edt(~self.mask, return_indices=True)

    def spread(self, values):
        """Per-texel rows to a full image, with the empty space filled from the nearest texel."""
        values = np.asarray(values)
        img = np.zeros((self.size, self.size, *values.shape[1:]), np.float32)
        img[self.mask] = values
        return img[tuple(self.near)]

    def slope(self, height):
        """Surface gradient (n, 3) of a height in metres."""
        img = self.spread(height)
        gx = (np.roll(img, -1, 1) - np.roll(img, 1, 1))[self.mask] / 2
        gy = (np.roll(img, -1, 0) - np.roll(img, 1, 0))[self.mask] / 2
        a, b, c = (self.px ** 2).sum(1), (self.px * self.py).sum(1), (self.py ** 2).sum(1)
        det = np.maximum(a * c - b * b, 1e-14)
        s = ((c * gx - b * gy) / det)[:, None] * self.px + ((a * gy - b * gx) / det)[:, None] * self.py
        size = np.linalg.norm(s, axis=1, keepdims=True)
        return s * np.minimum(1, 1.6 / np.maximum(size, 1e-9))

    def normal_map(self, world_normals):
        """Tangent-space normal image (OpenGL, green up)."""
        t = unit(self.px - self.n * (self.px * self.n).sum(1, keepdims=True))
        b = np.cross(self.n, t)
        b *= np.sign((b * -self.py).sum(1, keepdims=True))
        w = unit(world_normals)
        tn = np.stack([(w * t).sum(1), (w * b).sum(1), np.maximum((w * self.n).sum(1), 0.08)], 1)
        return self.spread(unit(tn)) * 0.5 + 0.5


def blur(img, sigma):
    return gaussian_filter(img, (sigma, sigma, 0) if img.ndim == 3 else sigma)


def save(path, img, alpha=None, limit=None):
    """limit: largest width to ship. Maps are painted larger, so shrinking them keeps edges clean."""
    path.parent.mkdir(parents=True, exist_ok=True)
    img = np.asarray(img)
    if alpha is not None:
        img = np.dstack([img, alpha])
    out = Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8))
    if limit and out.width > limit:
        out = out.resize((limit, limit * out.height // out.width), Image.LANCZOS)
    out.save(path)
    return path


class Plate:
    """One view cut from an art bible sheet, with the flat grey background removed."""

    def __init__(self, path, box, background=(138, 138, 138), tolerance=14):
        img = np.asarray(Image.open(path).convert("RGB").crop(box), np.float32)
        self.box = box
        away = np.abs(img - np.array(background)).max(-1)
        chroma = img.max(-1) - img.min(-1)
        self.mask = gaussian_filter(((away > tolerance) | (chroma > 9)).astype(np.float32), 0.8) > 0.5
        self.rgb = to_linear(img / 255)

    def filled(self, inside=None, erode=2):
        """Colour image with everything outside the mask filled from the nearest inside pixel."""
        keep = self.mask if inside is None else self.mask & inside
        keep = distance_transform_edt(keep) > erode
        _, near = distance_transform_edt(~keep, return_indices=True)
        return self.rgb[tuple(near)]


def sample(img, x, y):
    """Bicubic lookup of an image at pixel coordinates."""
    at = np.stack([y, x])
    if img.ndim == 2:
        return map_coordinates(img, at, order=1, mode="nearest")
    return np.stack([map_coordinates(img[..., i], at, order=1, mode="nearest") for i in range(img.shape[2])], -1)
