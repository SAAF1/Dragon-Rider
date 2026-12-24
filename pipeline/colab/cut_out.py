"""Cut a studio plate's subject out of its background for TRELLIS.2.

    python cut_out.py <birefnet.onnx> <plate.jpg>... --out inputs/

Keeps only the largest object, so slices of neighbouring props are dropped, and crops tightly so the model sees the
subject at full resolution. The weights are BiRefNet (MIT), BiRefNet-general-epoch_244.onnx from the rembg releases.
"""
import argparse
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image
from scipy import ndimage

MARGIN = 0.02


def alpha_of(session: ort.InferenceSession, image: Image.Image) -> np.ndarray:
    x = np.asarray(image.resize((1024, 1024), Image.LANCZOS), np.float32) / 255
    x = ((x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]).transpose(2, 0, 1)[None].astype(np.float32)
    logits = session.run(None, {session.get_inputs()[0].name: x})[-1].squeeze()
    mask = Image.fromarray((255 / (1 + np.exp(-logits))).astype(np.uint8))
    return np.asarray(mask.resize(image.size, Image.LANCZOS))


def largest(alpha: np.ndarray) -> np.ndarray:
    labels, count = ndimage.label(alpha > 100)
    sizes = ndimage.sum_labels(np.ones_like(labels), labels, range(1, count + 1))
    keep = ndimage.binary_dilation(labels == 1 + int(np.argmax(sizes)), iterations=3)
    return np.where(keep, alpha, 0).astype(np.uint8)


def cut_out(session: ort.InferenceSession, plate: Path, out: Path) -> None:
    image = Image.open(plate).convert("RGB")
    alpha = largest(alpha_of(session, image))
    ys, xs = np.nonzero(alpha > 204)
    side = int(max(np.ptp(xs), np.ptp(ys)) * (1 + 2 * MARGIN))
    left, top = (xs.min() + xs.max() - side) // 2, (ys.min() + ys.max() - side) // 2
    image.putalpha(Image.fromarray(alpha))
    square = Image.new("RGBA", (side, side))
    square.paste(image, (-left, -top))
    square.save(out / f"{plate.stem}.png", optimize=True)
    print(f"{plate.stem}: {side} px square")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("weights", type=Path)
    parser.add_argument("plates", type=Path, nargs="+")
    parser.add_argument("--out", type=Path, default=Path(__file__).parent / "inputs")
    options = parser.parse_args()
    options.out.mkdir(parents=True, exist_ok=True)
    settings = ort.SessionOptions()
    settings.enable_cpu_mem_arena = False  # otherwise memory from one picture is kept while the next is cut out
    model = ort.InferenceSession(str(options.weights), settings, providers=["CPUExecutionProvider"])
    for path in options.plates:
        cut_out(model, path, options.out)
