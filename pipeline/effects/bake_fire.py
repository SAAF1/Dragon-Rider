"""
Simulates a flame and a rolling puff of smoke in 3D and lays their pictures out as two atlases for src/effects/pool.ts.

    python3 pipeline/effects/bake_fire.py [--draft] [--only flame|smoke] [--out renders/fire]
    for n in flame smoke; do node pipeline/blender/ktx2.mjs renders/fire/$n.png assets/processed/effect_$n.ktx2; done

flame.png  8 x 8 frames of 128 x 256, a loop. Red: how much fire the eye looks through. Green: how hot it is. Blue: soot.
smoke.png  8 x 8 frames of 192 x 192, once through: a puff that swells, rolls and tears. Red: light it passes on from the right
           (128 is even, more is from the right). Green: the same from above. Blue: light from behind the eye. Alpha: cover.

Needs numpy, scipy and numba. A few minutes on four processors.
"""
import argparse
import os

import numpy as np
from numba import njit, prange
from PIL import Image
from scipy.fft import irfftn, rfftn
from scipy.ndimage import gaussian_filter, zoom

parser = argparse.ArgumentParser()
parser.add_argument('--draft', action='store_true')
parser.add_argument('--only')
parser.add_argument('--out', default='renders/fire')
args = parser.parse_args()
WORKERS = int(os.environ.get('NUMBA_NUM_THREADS', 4))
os.makedirs(args.out, exist_ok=True)


@njit(parallel=True, fastmath=True, cache=True)
def carry(f, u, v, w, dt, out):
    """Move f along the wind (z up, first index), looking back from every cell."""
    nz, ny, nx = f.shape
    for k in prange(nz):
        for j in range(ny):
            for i in range(nx):
                x = min(max(i - dt * u[k, j, i], 0.0), nx - 1.001)
                y = min(max(j - dt * v[k, j, i], 0.0), ny - 1.001)
                z = min(max(k - dt * w[k, j, i], 0.0), nz - 1.001)
                a, b, c = int(x), int(y), int(z)
                p, q, r = x - a, y - b, z - c
                out[k, j, i] = (
                    (1 - r) * ((1 - q) * ((1 - p) * f[c, b, a] + p * f[c, b, a + 1]) + q * ((1 - p) * f[c, b + 1, a] + p * f[c, b + 1, a + 1]))
                    + r * ((1 - q) * ((1 - p) * f[c + 1, b, a] + p * f[c + 1, b, a + 1]) + q * ((1 - p) * f[c + 1, b + 1, a] + p * f[c + 1, b + 1, a + 1])))
    return out


@njit(parallel=True, fastmath=True, cache=True)
def sharpen(f, back, again, u, v, w, dt, out):
    """Second look (MacCormack): add what the first one smeared, but never beyond the neighbours."""
    nz, ny, nx = f.shape
    for k in prange(nz):
        for j in range(ny):
            for i in range(nx):
                x = min(max(i - dt * u[k, j, i], 0.0), nx - 1.001)
                y = min(max(j - dt * v[k, j, i], 0.0), ny - 1.001)
                z = min(max(k - dt * w[k, j, i], 0.0), nz - 1.001)
                a, b, c = int(x), int(y), int(z)
                lo = hi = f[c, b, a]
                for dc in (0, 1):
                    for db in (0, 1):
                        for da in (0, 1):
                            t = f[c + dc, b + db, a + da]
                            lo = min(lo, t)
                            hi = max(hi, t)
                out[k, j, i] = min(max(back[k, j, i] + 0.5 * (f[k, j, i] - again[k, j, i]), lo), hi)
    return out


def move(f, u, v, w, dt):
    back = carry(f, u, v, w, dt, np.empty_like(f))
    again = carry(back, u, v, w, -dt, np.empty_like(f))
    return sharpen(f, back, again, u, v, w, dt, np.empty_like(f))


class Air:
    """Smoke and heat in a closed box, first index up. Units are cells and steps."""

    def __init__(self, nz, ny, nx):
        self.shape = (nz, ny, nx)
        self.u, self.v, self.w = (np.zeros(self.shape, np.float32) for _ in range(3))
        freq = [np.fft.fftfreq(n).astype(np.float32) * 2 * np.pi for n in self.shape]
        freq[2] = np.fft.rfftfreq(nx).astype(np.float32) * 2 * np.pi
        # As differences between a cell's two neighbours see them, so that nothing is left over
        self.kz, self.ky, self.kx = np.sin(freq[0])[:, None, None], np.sin(freq[1])[None, :, None], np.sin(freq[2])[None, None, :]
        self.k2 = self.kz ** 2 + self.ky ** 2 + self.kx ** 2
        self.k2[self.k2 < 1e-6] = 1
        # What only one cell in two sees is an error of the grid, not a whirl
        high = np.maximum.reduce([np.abs(k).reshape(shape) * np.ones(self.k2.shape, np.float32) for k, shape in zip(freq, ((-1, 1, 1), (1, -1, 1), (1, 1, -1)))])
        self.fine = np.clip((np.pi * 0.92 - high) / (np.pi * 0.35), 0, 1).astype(np.float32)
        # Near the walls the air comes to rest, so nothing goes out on one side and comes in on the other
        rest = [np.clip(np.minimum(np.arange(n), n - 1 - np.arange(n)) / (0.07 * n), 0, 1).astype(np.float32) for n in self.shape]
        self.rest = 0.75 + 0.25 * rest[0][:, None, None] * rest[1][None, :, None] * rest[2][None, None, :]

    def settle(self):
        """Take out whatever would pile the air up."""
        parts = [rfftn(f, workers=WORKERS) for f in (self.w, self.v, self.u)]
        ways = (self.kz, self.ky, self.kx)
        press = sum(k * f for k, f in zip(ways, parts)) / self.k2
        self.w, self.v, self.u = (irfftn((f - k * press) * self.fine, s=self.shape, workers=WORKERS).astype(np.float32) * self.rest for k, f in zip(ways, parts))

    def curl_more(self, strength, dt):
        """Give small whirls back what the coarse cells take from them."""
        uz, uy, _ = np.gradient(self.u)
        vz, _, vx = np.gradient(self.v)
        _, wy, wx = np.gradient(self.w)
        cx, cy, cz = wy - vz, uz - wx, vx - uy
        size = np.sqrt(cx * cx + cy * cy + cz * cz)
        gz, gy, gx = np.gradient(size)
        far = np.sqrt(gx * gx + gy * gy + gz * gz) + 1e-5
        gx, gy, gz = gx / far, gy / far, gz / far
        self.u += dt * strength * (gy * cz - gz * cy)
        self.v += dt * strength * (gz * cx - gx * cz)
        self.w += dt * strength * (gx * cy - gy * cx)

    def flow(self, dt):
        u, v, w = self.u, self.v, self.w
        self.u, self.v, self.w = (move(f, u, v, w, dt) for f in (u, v, w))


def atlas(frames, name, wide=8):
    rows = [np.concatenate(frames[i:i + wide], axis=1) for i in range(0, len(frames), wide)]
    sheet = np.clip(np.concatenate(rows, axis=0) * 255 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(sheet).save(f'{args.out}/{name}.png')
    print(name, sheet.shape, flush=True)


def fit(picture, high, wide):
    return np.stack([zoom(picture[..., c], (high / picture.shape[0], wide / picture.shape[1]), order=1, grid_mode=True, mode='nearest') for c in range(picture.shape[-1])], axis=-1)


def flame():
    n = 48 if args.draft else 80
    air = Air(n * 2, n, n)
    nz, ny, nx = air.shape
    z, y, x = np.mgrid[0:nz, 0:ny, 0:nx].astype(np.float32)
    random = np.random.default_rng(5)
    fuel, heat, soot = (np.zeros(air.shape, np.float32) for _ in range(3))
    c = (n - 1) / 2
    size = n / 80
    ROUND = 15 * size
    away = np.sqrt((x - c) ** 2 + (y - c) ** 2)
    low = 13 * size
    frames, loop, blend = [], 64, 20
    steps, warm = 3, 90
    dt = 1.0
    # Three slow turns of the source, so that the tongue wanders
    for step in range((warm + loop + blend) * steps):
        t = step / steps
        ox, oy = 3.4 * size * np.sin(t * 0.31) + 2 * size * np.sin(t * 0.83 + 1), 3.4 * size * np.cos(t * 0.27) + 2 * size * np.sin(t * 0.71)
        d = np.sqrt((x - c - ox) ** 2 + (y - c - oy) ** 2)
        rough = gaussian_filter(random.normal(size=(ny, nx)).astype(np.float32), 3.2 * size)
        rough = rough / (np.abs(rough).max() + 1e-6)
        source = np.clip((ROUND * (1 + 0.55 * rough[None]) - np.sqrt(d * d + ((z - low) * 1.45) ** 2)) / (5 * size), 0, 1)
        fuel = np.maximum(fuel, source)
        # Burns where it meets air
        burnt = np.minimum(fuel, (0.043 + 0.083 * (fuel < 0.7)) * dt)
        fuel = fuel - burnt
        heat = np.clip(heat + burnt * 7.5, 0, 1.25)
        soot = soot + burnt * 0.5
        heat = heat - dt * (0.03 + 0.095 * heat ** 3)
        heat = np.maximum(heat, 0)
        soot *= 0.985
        air.w += dt * 0.155 * heat * size
        # Air is drawn in from the sides
        air.curl_more(0.53 * size, dt)
        for f in (air.u, air.v, air.w):
            f *= 0.994
        air.settle()
        u, v, w = air.u, air.v, air.w
        fuel, heat, soot = (move(f, u, v, w, dt) for f in (fuel, heat, soot))
        air.flow(dt)
        edge = np.clip(np.minimum(np.minimum(x, nx - 1 - x), np.minimum(y, ny - 1 - y)) / (6 * size), 0, 1) * np.clip((nz - 1 - z) / (16 * size), 0, 1)
        edge *= np.clip((z - 2 * size) / (3 * size), 0, 1)
        heat *= edge
        soot *= edge
        if step % steps or t < warm:
            continue
        glows = np.clip((heat - 0.17) / 0.5, 0, 1) ** 1.5
        thick = glows * 0.115 / size
        # From front to back, the near fire hiding part of the far
        through = np.exp(-np.cumsum(thick, axis=1))
        seen = thick * through
        total = seen.sum(axis=1)
        hot = (seen * heat).sum(axis=1) / np.maximum(total, 1e-4)
        cover = 1 - np.exp(-soot.sum(axis=1) * 0.03 / size)
        frames.append(np.stack([total, np.where(total > 1e-3, np.clip(hot, 0, 1), 0), cover], axis=-1)[::-1])
        if len(frames) % 16 == 0:
            print('flame', len(frames), total.max(), hot.max(), cover.max(), float(np.abs(air.w).max()), flush=True)
    # Melt the end of the loop into its beginning
    out = []
    for i in range(loop):
        f = frames[i + blend]
        if i >= loop - blend:
            k = (i - (loop - blend) + 1) / (blend + 1)
            k = k * k * (3 - 2 * k)
            f = f * (1 - k) + frames[i - (loop - blend)] * k
        out.append(fit(f, 256, 128))
    top = np.quantile(np.stack([f[..., 0] for f in out]), 0.9995)
    for f in out:
        f[..., 0] = np.sqrt(np.clip(f[..., 0] / top, 0, 1))  # more steps for the thin edges
    atlas(out, 'flame')


def smoke():
    n = 72 if args.draft else 112
    air = Air(n, n, n)
    z, y, x = np.mgrid[0:n, 0:n, 0:n].astype(np.float32)
    size = n / 112
    random = np.random.default_rng(11)
    c = (n - 1) / 2
    d = np.sqrt((x - c) ** 2 + (y - c) ** 2 + (z - c) ** 2)
    lumps = sum(a * gaussian_filter(random.normal(size=air.shape).astype(np.float32), s * size) * (s * size) ** 1.5 for s, a in ((10, 1.0), (5, 0.9), (2.5, 0.8)))
    lumps /= np.abs(lumps).max()
    puff = np.clip((25 * size * (1 + 1.5 * lumps) - d) / (4 * size), 0, 1).astype(np.float32)
    heat = puff * (1 + 0.8 * lumps)
    for f, seed in ((air.u, 1), (air.v, 2), (air.w, 3)):
        f += gaussian_filter(np.random.default_rng(seed).normal(size=air.shape).astype(np.float32), 3.5 * size) * 26 * size * puff
    frames = []
    steps = 1
    for step in range(64 * steps):
        t = step / (64 * steps)
        air.w += 0.085 * heat * size
        heat *= 0.992
        # It swells as it mixes with the air
        away = np.maximum(d, 1)
        swell = 0.1 * size * np.exp(-t * 2.2) * np.clip(gaussian_filter(puff, 4 * size) * 2, 0, 1)
        air.curl_more(0.62 * size, 1.0)
        for f in (air.u, air.v, air.w):
            f *= 0.982
        air.settle()
        middle = [float((puff * k).sum() / puff.sum()) for k in (z, y, x)]
        # The picture follows the puff up
        rise = float((air.w * puff).sum() / puff.sum()) + (middle[0] - c) * 0.06
        u, v, w = air.u + swell * (x - middle[2]) / away, air.v + swell * (y - middle[1]) / away, air.w + swell * (z - middle[0]) / away
        puff, heat = (move(f, u, v, w - rise, 1.0) for f in (puff, heat))
        air.u, air.v, air.w = (move(f, u, v, w - rise, 1.0) for f in (air.u, air.v, air.w))
        edge = np.clip((0.485 * n - d) / (0.16 * n), 0, 1) ** 0.25  # a round room, or old smoke would fill its corners
        puff *= edge
        if step % steps:
            continue
        thin = 0.17 / size * (1 - 0.62 * t)
        thick = puff * thin
        def past(f, axis, sign):
            """Light that is left after the way through the smoke from one side."""
            g = f if sign > 0 else np.flip(f, axis)
            s = np.exp(-0.62 * (np.cumsum(g, axis=axis) - g * 0.5))
            return s if sign > 0 else np.flip(s, axis)
        # The eye looks along +y
        through = np.exp(-(np.cumsum(thick, axis=1) - thick * 0.5))
        seen = thick * through
        total = seen.sum(axis=1)
        def lit(axis, sign):
            return (seen * past(thick, axis, sign)).sum(axis=1) / np.maximum(total, 1e-4)
        left, right, below, above, front = lit(2, 1), lit(2, -1), lit(0, 1), lit(0, -1), lit(1, 1)
        clear = total < 0.004
        side, up, near = 0.5 + 0.5 * (right - left), 0.5 + 0.5 * (above - below), 0.25 * (left + right + below + above) * 0.6 + 0.4 * front
        cover = 1 - np.exp(-thick.sum(axis=1))
        soft = [np.where(clear, e, f) for f, e in ((side, 0.5), (up, 0.5), (near, 0.75))]
        frames.append(fit(np.stack([*soft, np.clip(cover - 0.012, 0, 1) / 0.988], axis=-1)[::-1], 192, 192))
        if len(frames) % 16 == 0:
            print('smoke', len(frames), float(cover.max()), float((cover > 0.02).mean()), side.min(), side.max(), near.min(), flush=True)
    atlas(frames, 'smoke')


for bake in (flame, smoke):
    if args.only in (None, bake.__name__):
        bake()
