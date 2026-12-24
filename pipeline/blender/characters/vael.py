"""Vael, grown: import_sculpt.py with the portrait laid on the head, marked eyes with lids that shut, and a mouth that looks wet inside.

    .venv/bin/python pipeline/blender/characters/vael.py [--draft] [--no-render]

The body is what import_sculpt.py makes of it. Run gear.py again if its shape has changed.
"""
import json
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from scipy import ndimage

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import build_dragon as build
import common
import import_sculpt as importer
import rivals
import sculpt
from maw import dress_lids, eye_parts, marked_eye
from photo import Camera

HEAD = "vael_head_base"
rivals.SIGHTS[HEAD] = (Camera(27.3535, 1.5923, -0.8814, 2.6, 2.1376, 0.0185, 0.024), "vael_head_three_quarter.jpg", True)
rivals.CLEAN += (HEAD,)
plain, drop_lining = importer.paint, importer.drop_lining


def paint(baked, uv, v, f, n, deep, slot, folder, coat=None, wing=None):
    if not slot:
        fresh, relief, data, own, inner = coat
        # What is darker than its surroundings in the portrait lies deeper: creases between scales, wrinkles, the grain of the horns
        grey = baked["DIFFUSE"].mean(2)
        fine = np.clip(ndimage.gaussian_filter(grey, 0.8) - ndimage.gaussian_filter(grey, 7), -0.12, 0.12) * own * (1 - inner)
        dy, dx = np.gradient(fine)
        normal = baked["NORMAL"]
        slope = np.dstack([(normal[..., :2] - 0.5) / np.maximum(normal[..., 2:] - 0.5, 0.12), np.ones_like(grey)])
        slope[..., 0] -= 5.0 * dx
        slope[..., 1] -= 5.0 * dy
        baked = {**baked, "NORMAL": slope / np.linalg.norm(slope, axis=2, keepdims=True) / 2 + 0.5}
        # The game's hide shader polishes whatever lies open, which made a metal tongue. The inside of the mouth lies in shade
        meat = rivals.flesh(len(grey))
        tooth = fresh.mean(2) > 0.5
        fresh = np.where(((inner > 0.5) & ~tooth)[..., None], meat * 1.5, fresh)
        data = data.copy()
        data[..., 0] = np.where(inner > 0.5, np.where(tooth, 1.0, 0.7), data[..., 0])
        data[..., 1] = np.where((inner > 0.5) & ~tooth, 0.5, data[..., 1])
        coat = fresh, relief, data, own, inner
    return plain(baked, uv, v, f, n, deep, slot, folder, coat, wing)


def main():
    path = common.RAW / "dragon_base.glb"
    rivals.pictured(common.RAW / f"{HEAD}.glb")
    notes = json.loads((common.RAW / f"{HEAD}.marks.json").read_text())
    importer.load = rivals.load
    importer.drop_lining = lambda obj: None if obj.name.startswith(HEAD) else drop_lining(obj)
    importer.paint = paint
    importer.UNWRAP = {"method": "MINIMUM_STRETCH", "iterations": 25}
    importer.unwrap = lambda v, f: rivals.kept("vael_uv", rivals.digest(v, f), lambda: rivals.unwrap(v, f))
    importer.bake, importer.LID_GRAIN = rivals.baked, 0.008
    importer.find_eye, importer.eye_parts = marked_eye(notes, rivals.find_eye), eye_parts
    marks = path.with_suffix(".marks.json").read_text()
    build.model = lambda *a, **k: rivals.kept("template", (), lambda: rivals.template(*a, **k))
    importer.fitted = lambda *a: rivals.kept("vael_fit", marks, lambda: rivals.fitted(*a))

    def finished(label, rig, out, mats):
        dress_lids(out, common.ROOT / ".cache/vael_sculpt/skin_colour.png", importer.LID_GRAIN)
        rivals.finish(label, rig, out, mats)
    build.finish = finished
    if "--draft" in sys.argv:
        run = subprocess.run
        common.subprocess = SimpleNamespace(run=lambda command, **k: run(["cp", command[-2], command[-1] + ".new"], **k) and run(["mv", command[-1] + ".new", command[-1]], **k))
    importer.main("vael", path)


if __name__ == "__main__":
    main()
