"""Build the Skarhold, Aether Ring and Wind-Beacon kits.

    .venv/bin/python pipeline/blender/build_architecture.py                      # export both kits
    .venv/bin/python pipeline/blender/build_architecture.py --kit timber         # export one kit
    .venv/bin/python pipeline/blender/build_architecture.py --review skarhold    # render one review set
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import common
from arch import aether, court, court_sheet, house_sheet, mesh, near, near_sheet, review, skarhold

KITS = {"timber": ("arch_timber", skarhold.ASSETS), "stone": ("arch_stone", aether.ASSETS), "near": ("arch_near", near.ASSETS), "court": ("arch_court", court.ASSETS), "house": ("arch_house", skarhold.CLOSE)}
assert near_sheet and court_sheet and house_sheet  # each adds its sheet to the others


def build_kit(sheet, only=None):
    out, assets = KITS[sheet]
    common.fresh()
    objects = []
    for name, make in assets.items():
        if only and name not in only:
            continue
        counts = []
        for lod in range(1 if sheet == "house" else 3):  # a close-up is only ever seen from close by
            kit = mesh.Kit(sheet, lod)
            make(kit)
            reach, floor = (near.AO.get(name, 0.7), 0.0 if name in near.STANDS else None) if sheet == "near" else (court.AO.get(name, 0.8), 0.0 if name in court.STANDS else None) if sheet == "court" else (aether.AO.get(name, 4.0), None)
            objects.append(kit.build(f"{name}_LOD{lod}", ao=reach, samples=24 if lod == 0 else 48, ground=floor))
            counts.append(common.triangles(objects[-1]))
        print(f"{name:12}", *(f"{c:7}" for c in counts))
    return common.export(objects, out)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--kit", choices=KITS)
    p.add_argument("--only", nargs="*")
    p.add_argument("--review")
    p.add_argument("--angles", nargs="*")
    p.add_argument("--samples", type=int, default=48)
    args = p.parse_args()
    if args.review:
        review.render(args.review, args.angles, args.samples)
    else:
        for sheet in [args.kit] if args.kit else KITS:
            build_kit(sheet, args.only)
