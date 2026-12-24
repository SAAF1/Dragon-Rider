"""Leaves, fronds, flowers and bark for the plants that have real shape near the camera, packed into one picture.

The cut-outs are CC0 scans from Poly Haven. Leaves are laid out along drawn twigs into sprays, which the game hangs on
modelled branches. The places in the sheet must match SPRIG in src/world/terrainSprigs.ts, and a test checks them.
"""
import json
import math
import urllib.request

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

import common

from . import textures

AGENT = {"User-Agent": "asset-build-script"}
SHEET = 2048
# name, (x, y, width, height) from the top left. Stalks are at the bottom middle.
SPRIGS = [
    ("spray_a", (0, 0, 512, 512)),
    ("spray_b", (512, 0, 512, 512)),
    ("shrub_a", (0, 512, 512, 512)),
    ("shrub_b", (512, 512, 512, 512)),
    ("fern_a", (1024, 0, 256, 1024)),
    ("fern_b", (1280, 0, 256, 1024)),
    ("bark", (1536, 0, 512, 1024)),
    ("heather_a", (0, 1024, 256, 512)),
    ("heather_b", (256, 1024, 256, 512)),
    ("cream", (512, 1024, 256, 256)),
    ("pink", (768, 1024, 256, 256)),
    ("daisy", (1024, 1024, 256, 256)),
    ("clover", (1280, 1024, 256, 256)),
]


def scan(slug, colour, alpha, resolution="2k"):
    """Colour and cut-out of a model's texture, as an RGBA picture."""
    folder = common.ROOT / ".cache" / "sprigs"
    folder.mkdir(parents=True, exist_ok=True)

    def get(url, path):
        if not path.exists():
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=180) as r:
                path.write_bytes(r.read())
        return path
    files = json.loads(get(f"https://api.polyhaven.com/files/{slug}", folder / f"{slug}.json").read_text())
    pick = lambda m: files[m][resolution].get("png" if m == alpha else "jpg") or next(iter(files[m][resolution].values()))
    rgb, a = (Image.open(get(pick(m)["url"], folder / f"{slug}_{m}_{resolution}.{pick(m)['url'].rsplit('.', 1)[1]}")) for m in (colour, alpha))
    rgb = rgb.convert("RGB")
    rgb.putalpha(a.convert("RGB").convert("L").resize(rgb.size))
    return rgb


def crop(image, box, turn=0.0, tidy=True):
    """Cut a part out by shares of the width and height, keep its largest piece, and trim it."""
    w, h = image.size
    part = image.crop((int(box[0] * w), int(box[1] * h), int(box[2] * w), int(box[3] * h)))
    if tidy:
        pixels = np.asarray(part).copy()
        labels, n = ndimage.label(ndimage.binary_opening(pixels[..., 3] > 127, iterations=2))
        if n:
            keep = ndimage.binary_dilation(labels == 1 + np.argmax(ndimage.sum(labels > 0, labels, range(1, n + 1))), iterations=3)
            pixels[..., 3] = np.where(keep, pixels[..., 3], 0)
        part = Image.fromarray(pixels)
    if turn:
        part = part.rotate(turn, Image.BICUBIC, expand=True)
    return part.crop(part.getchannel("A").point(lambda v: 255 * (v > 127)).getbbox())


def tint(image, gain, grey=0.0):
    p = np.asarray(image, np.float32)
    rgb = p[..., :3] * (1 - grey) + p[..., :3].mean(2, keepdims=True) * grey
    return Image.fromarray(np.dstack([np.clip(rgb * np.array(gain), 0, 255), p[..., 3]]).astype(np.uint8))


def paste(canvas, leaf, at, angle, length, light=1.0):
    """Lay a leaf (tip up in its picture) with its stalk at a point, growing towards angle (0 is up, clockwise)."""
    k = length / leaf.height
    small = leaf.resize((max(2, int(leaf.width * k)), max(2, int(length))), Image.LANCZOS)
    # Room below the stalk, so that turning the square turns the leaf about its stalk.
    square = Image.new("RGBA", (small.height * 2, small.height * 2))
    square.paste(small, (small.height - small.width // 2, 0))
    square = square.rotate(-math.degrees(angle), Image.BICUBIC)
    if light != 1:
        square = tint(square, (light, light, light))
    canvas.alpha_composite(square, (int(at[0]) + canvas.info["pad"] - small.height, int(at[1]) + canvas.info["pad"] - small.height))


def blank(w, h, pad=256):
    canvas = Image.new("RGBA", (w + pad * 2, h + pad * 2))
    canvas.info["pad"] = pad
    return canvas


def trimmed(canvas):
    pad = canvas.info["pad"]
    return canvas.crop((pad, pad, canvas.width - pad, canvas.height - pad))


def spray(leaves, seed, count, size, twigs=9, bark=(74, 60, 44)):
    """A leafy branch end, 512 square: a stem from the bottom middle that forks, with leaves all along it."""
    rng = np.random.default_rng(seed)
    canvas = blank(512, 512)
    draw, pad = ImageDraw.Draw(canvas), canvas.info["pad"]
    lines = []

    def grow(at, angle, length, width, depth):
        points = [at]
        for _ in range(8):
            angle += rng.normal(0, 0.09)
            at = (at[0] + math.sin(angle) * length / 8, at[1] - math.cos(angle) * length / 8)
            points.append(at)
        lines.append((points, width))
        if depth:
            for k in range(twigs if depth == 2 else 4):
                share = 0.2 + 0.8 * (k + rng.random() * 0.6) / (twigs if depth == 2 else 4)
                i = min(int(share * 8), 7)
                turn = (1 if k % 2 else -1) * rng.uniform(0.45, 1.05)
                grow(points[i], angle * 0.6 + turn, length * rng.uniform(0.3, 0.5) * (1.25 - share * 0.5), width * 0.5, depth - 1)
    grow((256, 512), rng.uniform(-0.1, 0.1), 400, 7, 2)
    spots = []
    for points, width in lines:
        draw.line([(x + pad, y + pad) for x, y in points], fill=(*bark, 255), width=max(2, int(width)))
        if width < 6:
            for i in range(1, len(points)):
                a = math.atan2(points[i][0] - points[i - 1][0], points[i - 1][1] - points[i][1])
                spots += [(points[i], a + side * rng.uniform(0.3, 1.2)) for side in (-1, 1)] + ([(points[i], a)] if i == len(points) - 1 else [])
    rng.shuffle(spots)
    chosen = spots[:count]
    for i, (at, angle) in enumerate(chosen):
        # Leaves underneath are in the shade of the rest.
        reach = min(1.0, 0.9 * min(at[0], 512 - at[0], at[1] + 30) / (size * 0.9) + 0.25)
        paste(canvas, leaves[rng.integers(len(leaves))], at, angle, size * rng.uniform(0.7, 1.15) * reach, 0.5 + 0.62 * i / len(chosen))
    return trimmed(canvas)


def heather(seed, bloom):
    """An upright sprig of ling: scale-like leaves, and small bells crowded round the top half."""
    rng = np.random.default_rng(seed)
    canvas = Image.new("RGBA", (512, 1024))
    draw = ImageDraw.Draw(canvas)
    for k in range(17):
        angle, length = rng.uniform(-0.42, 0.42) if k else 0.0, rng.uniform(520, 900) if k else 960
        x, y = 256 + rng.uniform(-70, 70), 1023.0
        for step in range(int(length / 7)):
            share = step * 7 / length
            angle += rng.normal(0, 0.02) - angle * 0.01
            nx, ny = x + math.sin(angle) * 7, y - math.cos(angle) * 7
            draw.line([(x, y), (nx, ny)], fill=(84, 62, 44, 255), width=int(7 - 4 * share))
            x, y = nx, ny
            if share < 0.12:
                continue
            for side in (-1, 1):
                a = angle + side * rng.uniform(0.4, 1.1)
                light = rng.uniform(0.6, 1.15)
                if share > 0.4 and rng.random() < bloom:
                    r, cx, cy = rng.uniform(7, 11), x + math.sin(a) * 13, y - math.cos(a) * 13
                    shade = np.array([(128, 82, 122), (150, 108, 142), (104, 64, 100), (128, 104, 84)][rng.integers(4)]) * light
                    draw.ellipse((cx - r, cy - r * 1.2, cx + r, cy + r * 1.2), fill=(*np.clip(shade, 0, 255).astype(int).tolist(), 255))
                else:
                    long = rng.uniform(15, 27) * (1.15 - share * 0.5)
                    draw.line([(x, y), (x + math.sin(a) * long, y - math.cos(a) * long)], fill=(int(92 * light), int(104 * light), int(48 * light), 255), width=6)
    return canvas.resize((256, 512), Image.LANCZOS)


def build():
    ferns = scan("fern_02", "Diffuse", "Alpha")
    lush = scan("island_tree_01", "leaves_diff", "leaves_alpha")
    small = scan("searsia_lucida", "Diffuse", "Alpha")
    wild = scan("flower_empodium", "Diffuse", "Alpha")
    sorrel = scan("shrub_sorrel_01", "Diffuse", "Alpha")
    daisies = scan("flower_ursinia", "Diffuse", "Alpha")
    big = [crop(lush, b, t) for b, t in (((0, 0, 0.145, 0.4), 0), ((0.15, 0, 0.35, 0.42), 0), ((0.5, 0, 0.66, 0.4), 0), ((0.0, 0.6, 0.19, 1), 0), ((0.2, 0.55, 0.38, 1), 0), ((0.39, 0.58, 0.54, 1), 0))]
    little = [crop(small, b, t) for b, t in (((0.03, 0.2, 0.17, 0.4), -22), ((0.17, 0.21, 0.32, 0.4), -30), ((0.03, 0.06, 0.19, 0.21), -40), ((0.35, 0.21, 0.51, 0.39), 45), ((0.49, 0.01, 0.6, 0.21), 12))]
    little = [tint(leaf, (0.66, 0.68, 0.5)) for leaf in little]
    pictures = {
        "spray_a": spray(big, 5, 900, 32, twigs=13), "spray_b": spray(big, 6, 900, 28, twigs=15),
        "shrub_a": spray(little, 7, 420, 38, twigs=11), "shrub_b": spray(little, 8, 420, 42, twigs=10),
        "fern_a": crop(ferns, (0.08, 0.08, 0.235, 0.96)), "fern_b": crop(ferns, (0.3, 0.01, 0.46, 0.77)),
        "heather_a": heather(3, 0.6), "heather_b": heather(4, 0.12),
        "cream": crop(wild, (0.57, 0.5, 0.77, 0.71)), "pink": crop(sorrel, (0.44, 0.4, 0.88, 0.92), tidy=False),
        "daisy": tint(crop(daisies, (0.46, 0.2, 0.79, 0.5)), (1.5, 1.5, 1.42), 0.8), "clover": crop(sorrel, (0.0, 0.4, 0.43, 0.84)),
    }
    sheet = np.zeros((SHEET, SHEET, 4), np.float32)
    for name, (x, y, w, h) in SPRIGS:
        if name == "bark":
            maps = common.polyhaven("bark_brown_02", ("Diffuse",), "1k")
            card = np.asarray(Image.open(maps["Diffuse"]).convert("RGBA").resize((w, h), Image.LANCZOS), np.float32) / 255
            card[..., :3] = card[..., :3] * 0.6 + card[..., :3].mean(2, keepdims=True) * 0.4
        else:
            picture, card = pictures[name], Image.new("RGBA", (w, h))
            k = min((w - 8) / picture.width, (h - 4) / picture.height)
            picture = picture.resize((int(picture.width * k), int(picture.height * k)), Image.LANCZOS)
            flat = name in ("cream", "pink", "daisy", "clover")
            card.paste(picture, ((w - picture.width) // 2, (h - picture.height) // 2 if flat else h - picture.height))
            card = np.asarray(card, np.float32) / 255
            alpha = card[..., 3:].copy()
            solid = alpha[..., 0] > 0.75
            nearest = ndimage.distance_transform_edt(~solid, return_distances=False, return_indices=True)
            rgb = np.where(solid[..., None], card[..., :3], card[..., :3][tuple(nearest)])
            alpha[:3] = alpha[:, :3] = alpha[:, -3:] = 0
            card = np.concatenate([rgb, alpha], 2)
        sheet[y:y + h, x:x + w] = card
    textures.save("terrain_sprigs", sheet, colour=True)
