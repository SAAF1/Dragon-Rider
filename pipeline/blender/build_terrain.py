"""Build the natural terrain: sea stacks, floating isles, arches, their textures, plants and waterfall paths.

    .venv/bin/python pipeline/blender/build_terrain.py                       everything
    .venv/bin/python pipeline/blender/build_terrain.py --only stack_mesa     one formation (names in terrain/shapes.py)
    .venv/bin/python pipeline/blender/build_terrain.py --only textures plants
    add --dress to redo only the plants and waterfalls of the last build
    add --review for turntable stills, or --stills to render them from the last build without sculpting again

Writes assets/processed/: <name>.glb (three LODs), terrain_<name>.webp (normal and occlusion), terrain_<name>.json
(plants and waterfalls), and the shared terrain_*.webp. Use --jobs to sculpt several formations at once.
"""
import argparse
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import common
from terrain.shapes import SHAPES


def formation(name, review):
    import bpy
    import numpy as np
    from PIL import Image

    from terrain import scatter, sculpt
    common.fresh()
    s = sculpt.Sculpt(name)
    lods = s.lods()
    image = Image.fromarray(sculpt.bake(s, lods[0], s.shape.texture))
    image.save(common.PROCESSED / f"terrain_{name}.webp", quality=84, alpha_quality=80, method=6, exact=True)
    falls = dress(s, lods[0])
    for o in lods:
        mesh = o.data
        where = np.empty(len(mesh.vertices) * 3, np.float32)
        mesh.vertices.foreach_get("co", where)
        # Red: grotto light. Green: wet from a waterfall.
        glow, wet = scatter.cave_mask(where.reshape(-1, 3), s.rows), scatter.wet_mask(where.reshape(-1, 3), falls)
        colour = mesh.color_attributes.new("glow", "FLOAT_COLOR", "POINT")
        colour.data.foreach_set("color", np.stack([glow, wet, np.zeros_like(glow), np.ones_like(glow)], 1).ravel())
        o.data.materials.clear()
    common.export(lods, name)
    sculpt.log(f"{name}: LODs {[common.triangles(o) for o in lods]}")
    bpy.ops.wm.save_as_mainfile(filepath=str(common.ROOT / ".cache" / f"{name}.blend"), compress=True)
    if review:
        stills(name)


def dress(s, rock):
    """Work out the plants and waterfalls for a finished LOD0."""
    import numpy as np

    from terrain import scatter, sculpt
    name = s.name
    co, no, _ = sculpt.arrays(rock)
    plants = scatter.plants(s, co, no, s.seed)
    falls = []
    for start, degrees, width, drop in s.shape.falls:
        path = scatter.waterfall(s, start, np.radians(degrees), width, drop)
        falls.append({"width": width, "path": path})
    plants = scatter.clear_water(plants, falls)
    game = [{"width": f["width"], "path": [[x, z, -y] for x, y, z in f["path"]]} for f in falls]
    # Game axes: (x, y, z) here is (x, z, -y) there.
    rows = [[int(c), *(round(float(v), 1) for v in (x, z, -y, tall)), round(turn), round(float(b), 2)] for c, x, y, z, tall, turn, b in plants]
    (common.PROCESSED / f"terrain_{name}.json").write_text(json.dumps({"plants": rows, "falls": game}, separators=(",", ":")) + "\n")
    sculpt.log(f"{name}: {len(rows)} plants, {len(falls)} waterfalls")
    return falls


def redress(name):
    import bpy

    from terrain import sculpt
    bpy.ops.wm.open_mainfile(filepath=str(common.ROOT / ".cache" / f"{name}.blend"))
    dress(sculpt.Sculpt(name, mesh=False), bpy.data.objects[f"{name}_LOD0"])


def stills(name):
    from terrain import review
    review.stills(name)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", nargs="+", default=["textures", "plants", *SHAPES])
    parser.add_argument("--review", action="store_true")
    parser.add_argument("--stills", action="store_true")
    parser.add_argument("--dress", action="store_true")
    parser.add_argument("--jobs", type=int, default=1)
    args = parser.parse_args()
    if args.jobs > 1:
        flags = [f for f in ("--review", "--stills", "--dress") if getattr(args, f[2:])]
        with ThreadPoolExecutor(args.jobs) as pool:
            runs = list(pool.map(lambda n: subprocess.run(["nice", sys.executable, __file__, "--only", n, *flags]).returncode, args.only))
        sys.exit(max(runs))
    common.PROCESSED.mkdir(parents=True, exist_ok=True)
    for name in args.only:
        if name == "textures":
            from terrain import textures
            textures.build()
        elif name == "plants":
            from terrain import plants
            plants.photograph()
            plants.assemble()
        elif args.stills or args.dress:
            if args.dress:
                redress(name)
            if args.stills or args.review:
                stills(name)
        else:
            formation(name, args.review)


if __name__ == "__main__":
    main()
