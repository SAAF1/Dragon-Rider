"""Build art_bible/art_bible_spec.json from the plates.

Colours are measured from the pixels, so the result is repeatable. Values that
cannot be measured (sun angle, fog, roughness) come from estimates.json.

    npm run spec                 rewrite the spec
    npm run spec -- --check      fail if the committed spec is out of date
    npm run spec -- --debug DIR  also save each plate with its sample boxes drawn
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
PLATES = ROOT / "art_bible"
OUT = PLATES / "art_bible_spec.json"

# name: (plate, (x0, y0, x1, y1) as fractions, mode)
# "median" is the typical colour of the box. "glow" is the mean of the most
# vivid 3% of pixels, for small emissive details such as veins and flames.
SWATCHES = {
    "sky_day_zenith": ("09", (0.6, 0.03, 0.68, 0.08), "median"),
    "cloud_sunlit": ("01", (0.38, 0.07, 0.43, 0.13), "median"),
    "sky_golden_horizon": ("01", (0.79, 0.35, 0.83, 0.39), "median"),
    "sea_golden": ("01", (0.52, 0.87, 0.58, 0.95), "median"),
    "membrane_lit_golden": ("01", (0.76, 0.17, 0.80, 0.23), "median"),
    "sea_overcast": ("03", (0.6, 0.89, 0.75, 0.98), "median"),
    "basalt_wet": ("03", (0.57, 0.12, 0.66, 0.3), "median"),
    "sky_overcast": ("03", (0.46, 0.05, 0.50, 0.13), "median"),
    "storm_sky_zenith": ("04", (0.20, 0.03, 0.32, 0.10), "median"),
    "storm_sky_horizon": ("04", (0.52, 0.36, 0.60, 0.41), "median"),
    "storm_cloud_lit": ("04", (0.80, 0.62, 0.90, 0.70), "median"),
    "beacon_fire": ("04", (0.68, 0.02, 0.74, 0.16), "glow"),
    "dragon_scale_neutral": ("05", (0.47, 0.42, 0.53, 0.60), "median"),
    "scale_facets": ("06", (0.02, 0.35, 0.18, 0.60), "median"),
    "membrane_backlit": ("06", (0.64, 0.76, 0.8, 0.92), "median"),
    "membrane_vein": ("06", (0.60, 0.50, 0.80, 0.70), "glow_dark"),
    "saddle_leather": ("07", (0.08, 0.30, 0.16, 0.42), "median"),
    "tail_fin_canvas": ("07", (0.33, 0.25, 0.38, 0.38), "median"),
    "aged_brass": ("07", (0.90, 0.48, 0.94, 0.52), "median"),
    "storm_crystal": ("07", (0.89, 0.55, 0.94, 0.70), "glow"),
    "basalt_dry": ("09", (0.62, 0.27, 0.7, 0.32), "median"),
    "cloud_golden": ("09", (0.70, 0.42, 0.74, 0.50), "median"),
    "waterfall": ("09", (0.28, 0.30, 0.31, 0.60), "median"),
    "biolum_turquoise": ("09", (0.11, 0.33, 0.18, 0.48), "glow"),
    "timber": ("10", (0.1, 0.76, 0.15, 0.82), "median"),
    "thatch": ("10", (0.02, 0.66, 0.08, 0.72), "median"),
    "sea_skarhold": ("10", (0.64, 0.91, 0.73, 0.98), "median"),
    "moss": ("11", (0.8, 0.86, 0.92, 0.95), "median"),
    "hatchling_eye": ("11", (0.48, 0.41, 0.52, 0.46), "glow"),
    "egg_vein": ("11", (0.86, 0.62, 0.92, 0.76), "glow_blue"),
    "ring_limestone": ("12", (0.58, 0.4, 0.605, 0.5), "median"),
    "academy_cloud": ("12", (0.265, 0.09, 0.31, 0.13), "median"),
    "combat_sky": ("13", (0.60, 0.02, 0.68, 0.09), "median"),
    "wildfire": ("13", (0.54, 0.36, 0.63, 0.48), "glow"),
    "tempest_fire": ("13", (0.66, 0.72, 0.84, 0.86), "glow_blue"),
    "storm_vein": ("13", (0.12, 0.10, 0.24, 0.20), "glow_blue"),
    "drake_membrane": ("13", (0.51, 0.07, 0.56, 0.14), "median"),
    "drake_membrane_neutral": ("16", (0.62, 0.16, 0.645, 0.19), "median"),
    "lynx_fur": ("18", (0.15, 0.40, 0.20, 0.45), "median"),
    "lynx_armour": ("18", (0.71, 0.42, 0.78, 0.44), "median"),
    "ray_glow": ("19", (0.14, 0.32, 0.22, 0.45), "glow"),
    "ray_skin": ("19", (0.08, 0.43, 0.11, 0.45), "median"),
    "kael_jacket": ("17", (0.42, 0.41, 0.45, 0.44), "median"),
    "kael_cloak": ("17", (0.615, 0.55, 0.63, 0.60), "median"),
}


def to_hex(rgb):
    return "#" + "".join(f"{int(round(float(c))):02x}" for c in rgb)


def sample(img, box, mode):
    h, w, _ = img.shape
    x0, y0, x1, y1 = box
    px = img[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)].reshape(-1, 3).astype(float)
    if mode == "median":
        return np.median(px, axis=0)
    chroma = px.max(1) - px.min(1)
    if mode == "glow":
        score = chroma * px.max(1)
    elif mode == "glow_blue":
        score = (px[:, 2] - px[:, 0]) * px[:, 2]
    elif mode == "glow_dark":  # vivid but dark: red veins inside a bright membrane
        score = chroma / (px.max(1) + 40) * (255 - px.mean(1))
    else:
        raise ValueError(mode)
    n = max(8, int(len(px) * 0.03))
    return px[np.argsort(-score, kind="stable")[:n]].mean(0)


def palette(img, k=6):
    """Dominant colours by k-means, with a fixed starting point."""
    px = np.asarray(Image.fromarray(img).resize((168, 94), Image.Resampling.BOX)).reshape(-1, 3).astype(float)
    order = np.argsort(px.mean(1), kind="stable")
    centres = px[order[np.linspace(0, len(px) - 1, k).astype(int)]].copy()
    for _ in range(40):
        near = ((px[:, None] - centres[None]) ** 2).sum(2).argmin(1)
        centres = np.array([px[near == i].mean(0) if (near == i).any() else centres[i] for i in range(k)])
    near = ((px[:, None] - centres[None]) ** 2).sum(2).argmin(1)
    share = np.bincount(near, minlength=k) / len(px)
    return [{"hex": to_hex(centres[i]), "share": round(float(share[i]), 3)} for i in np.argsort(-share, kind="stable")]


def build(debug=None):
    files = {p.name[:2]: p for p in sorted(PLATES.glob("[0-9][0-9]_*.jpg"))}
    images = {k: np.asarray(Image.open(p).convert("RGB")) for k, p in files.items()}
    est = json.loads((ROOT / "pipeline/spec/estimates.json").read_text("utf-8"))

    plates = {}
    for key, img in images.items():
        luma = (img @ np.array([0.2126, 0.7152, 0.0722])) / 255
        plates[files[key].stem] = {
            "file": files[key].name,
            "palette": palette(img),
            "luma": {n: round(float(np.percentile(luma, q)), 3) for n, q in (("p05", 5), ("p50", 50), ("p95", 95))},
        }
    swatches = {
        name: {"hex": to_hex(sample(images[p], box, mode)), "plate": files[p].stem, "box": list(box), "mode": mode}
        for name, (p, box, mode) in SWATCHES.items()
    }

    if debug:
        debug = Path(debug)
        debug.mkdir(parents=True, exist_ok=True)
        for key, img in images.items():
            im = Image.fromarray(img)
            draw = ImageDraw.Draw(im)
            for name, (p, b, _) in SWATCHES.items():
                if p == key:
                    x0, y0, x1, y1 = b[0] * im.width, b[1] * im.height, b[2] * im.width, b[3] * im.height
                    draw.rectangle((x0, y0, x1, y1), outline="#ff00ff", width=3)
                    draw.rectangle((x1 + 4, y0, x1 + 44, y0 + 40), fill=swatches[name]["hex"], outline="white")
                    draw.text((x0, y1 + 3), name, fill="#ff00ff", font_size=18)
            im.save(debug / files[key].name)

    return {
        "_meta": {
            "generated_by": "pipeline/spec/extract_spec.py (do not edit by hand)",
            "measured": ["plates", "swatches"],
            "estimated": ["looks", "materials", "proportions"],
            "colour_space": "sRGB, after the plate's own grading and lighting, so these are target screen colours and not albedo",
        },
        "plates": plates,
        "swatches": swatches,
        "looks": est["looks"],
        "materials": est["materials"],
        "proportions": est["proportions"],
    }


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--debug")
    args = ap.parse_args()
    text = json.dumps(build(args.debug), indent=2) + "\n"
    if args.check:
        if not OUT.exists() or OUT.read_text("utf-8") != text:
            sys.exit("art_bible_spec.json is out of date: run `npm run spec`")
        print("art_bible_spec.json is up to date")
    else:
        OUT.write_text(text, "utf-8")
        print(f"wrote {OUT.relative_to(ROOT)}")
