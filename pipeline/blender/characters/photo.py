"""Put the detail of a reference picture on the sculpt that was generated from it.

The generator keeps the shape but loses skin, stitching and wear. The picture still has them, taken from a camera that can be
recovered: a few matching points give the camera, then comparing the picture with a render of the sculpt from there
moves every feature the last few pixels into place. The side the camera did not see uses the mirrored picture.
"""
import math

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree

import build_dragon as build
import common
import sculpt


class Camera:
    """yaw, pitch and roll in degrees, distance, focal length in picture widths, and where it looks (across, up)."""

    def __init__(self, *values):
        self.values = yaw, pitch, roll, self.far, self.focal, across, up = values
        a, e, r = np.radians([yaw, pitch, roll])
        back = np.array([math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)])
        right = np.cross([0, 0, 1], back)
        right /= np.linalg.norm(right)
        above = np.cross(back, right)
        right = right * math.cos(r) + above * math.sin(r)
        above2 = np.cross(back, right)
        flat = np.cross([0, 0, 1], back) / np.linalg.norm(np.cross([0, 0, 1], back))
        self.axes = np.stack([right, above2, back])
        self.at = back * self.far + flat * across + above * up

    def mirrored(self):
        yaw, pitch, roll, far, focal, across, up = self.values
        return Camera(-yaw, pitch, -roll, far, focal, -across, up)

    def pixels(self, p, size=1024):
        q = (p - self.at) @ self.axes.T
        return np.c_[size / 2 + size * self.focal * q[:, 0] / -q[:, 2], size / 2 - size * self.focal * q[:, 1] / -q[:, 2]]

    def render(self, obj, path, size=1024):
        """The object's own colours without light, as 0..1 screen values."""
        scene = bpy.context.scene
        for mat in obj.data.materials:
            tree = mat.node_tree
            colour = next(l.from_socket for l in tree.links if l.to_socket.name == "Base Color")
            glow = tree.nodes.new("ShaderNodeEmission")
            tree.links.new(colour, glow.inputs[0])
            end = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
            before = end.inputs[0].links[0].from_socket
            tree.links.new(glow.outputs[0], end.inputs[0])
        data = bpy.data.cameras.new("photo")
        cam = bpy.data.objects.new("photo", data)
        scene.collection.objects.link(cam)
        cam.matrix_world = Matrix([[*self.axes.T[i], self.at[i]] for i in range(3)] + [[0, 0, 0, 1]])
        data.sensor_width, data.lens, data.clip_end = 36, 36 * self.focal, 100
        scene.camera, scene.render.engine = cam, "CYCLES"
        scene.cycles.samples, scene.cycles.use_denoising = 8, False
        scene.render.resolution_x = scene.render.resolution_y = size
        scene.view_settings.view_transform = "Standard"
        shown = [(o, o.hide_render) for o in scene.objects]
        for o in scene.objects:
            o.hide_render = o != obj
        scene.render.filepath = str(path)
        bpy.ops.render.render(write_still=True)
        for o, was in shown:
            o.hide_render = was
        bpy.data.objects.remove(cam)
        for mat in obj.data.materials:
            tree = mat.node_tree
            end = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
            tree.links.new(next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED").outputs[0], end.inputs[0])
            tree.nodes.remove(next(n for n in tree.nodes if n.type == "EMISSION"))
        return np.array(Image.open(path).convert("RGB"), np.float32) / 255


def evened(picture, figure, keep=0.55, width=45):
    """Take out part of the broad light and shade of the picture, so that the game's own light can do that work."""
    grey = picture @ np.float32([0.3, 0.59, 0.11])
    # Skin and leather are evened separately, so that a dark strap does not brighten the cheek beside it. Eyes and brows count as skin
    skin = (grey > 0.36) & (picture[..., 0] - picture[..., 2] > 0.14) & figure
    skin = ndimage.binary_opening(ndimage.binary_closing(skin, iterations=22), iterations=6).astype(np.float32)
    out = picture.copy()
    for part, keep in ((skin, 0.3), (figure * (1 - skin), keep)):
        if part.sum() < 100:
            continue
        soft = ndimage.gaussian_filter(part, width) + 1e-4
        light = ndimage.gaussian_filter(grey * part, width) / soft
        middle = (light * part).sum() / part.sum()
        gain = np.clip((middle / np.maximum(light, 0.02)) ** (1 - keep), 0.7, 1.5)
        out += picture * ((gain - 1) * ndimage.gaussian_filter(part, 1.5))[..., None]
    return np.clip(out, 0, 1)


def local_contrast(grey, mask, size):
    """The picture as light and dark relative to its surroundings, which a render and a photograph have in common."""
    near = ndimage.gaussian_filter(np.where(mask, grey, grey[mask].mean()), size)
    around = ndimage.gaussian_filter(near, size * 6)
    return (near - around) / (np.sqrt(ndimage.gaussian_filter((near - around) ** 2, size * 6)) + 0.02)


def registered(a, b, in_a, in_b, hold=0.14, windows=((18, 4), (13, 3), (9, 2), (6.5, 1.2))):
    """How far (down, right) to move at each pixel of a to find the same feature in b. hold keeps it from wandering where nothing matches."""
    yy, xx = np.mgrid[:a.shape[0], :a.shape[1]].astype(np.float32)
    d = np.zeros((2, *a.shape), np.float32)
    for window, size in windows:
        first, second = local_contrast(a, in_a, size), local_contrast(b, in_b, size)
        for _ in range(6):
            at = [yy + d[0], xx + d[1]]
            moved = ndimage.map_coordinates(second, at, order=1, mode="nearest")
            both = ndimage.map_coordinates(in_b.astype(np.float32), at, order=1) * in_a
            gy, gx = np.gradient((moved + first) / 2)
            miss = first - moved
            trust = both / (1 + miss ** 2)
            mean = lambda x: ndimage.gaussian_filter(x * trust, window)
            yy_, yx_, xx_, y_, x_ = mean(gy * gy), mean(gy * gx), mean(gx * gx), mean(gy * miss), mean(gx * miss)
            k = hold * (yy_ + xx_)[in_a].mean() + 1e-6
            yy_, xx_, y_, x_ = yy_ + k, xx_ + k, y_ - k * d[0], x_ - k * d[1]
            det = yy_ * xx_ - yx_ ** 2
            d += np.clip(np.stack([xx_ * y_ - yx_ * x_, yy_ * x_ - yx_ * y_]) / det, -3, 3).astype(np.float32)
        d = np.stack([ndimage.gaussian_filter(k, window * 0.35) for k in d])
    return d


class Projection:
    def __init__(self, name, obj, camera, picture, mirror, grey=False):
        """obj: the sculpt in the space the camera was found in. grey: the backdrop has no tint, so go by smoothness from the edges inwards."""
        size = 1024
        raw = np.array(Image.open(common.ROOT / "art_bible/turnarounds" / picture).convert("RGB").resize((size, size)), np.float32) / 255
        v, f = build.arrays(obj)
        self.tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
        self.views = []
        for flip in ([False, True] if mirror else [False]):
            cam = camera.mirrored() if flip else camera
            photo = raw[:, ::-1] if flip else raw
            seen = cam.render(obj, sculpt.CACHE / f"{name}_{'mirror' if flip else 'view'}.png")
            # The backdrop is plain grey-blue: anything as smooth and as blue as that is not the figure
            backdrop = ((photo[..., 2] - photo[..., 0]) > 0.012) & (ndimage.gaussian_gradient_magnitude(photo.mean(2), 2) < 0.02)
            if grey:
                plain = (ndimage.gaussian_gradient_magnitude(photo.mean(2), 1.5) < 0.012) & (np.ptp(photo, axis=2) < 0.07)
                part = ndimage.label(plain)[0]
                rim = np.unique(np.r_[part[0], part[:, 0], part[:, -1], part[-1]])
                backdrop = ndimage.binary_dilation(np.isin(part, rim[rim > 0]), iterations=2)
            figure = ndimage.binary_opening(~backdrop, iterations=2)
            # Goggles reflect the backdrop. Lower down, a gap between chin and strap really is backdrop
            top = size * 3 // 10
            figure[:top] = ndimage.binary_fill_holes(figure)[:top]
            grey = lambda im: (im @ np.float32([0.3, 0.59, 0.11]))[::2, ::2]
            half = registered(grey(seen), grey(photo), (seen.max(2) > 0.01)[::2, ::2], figure[::2, ::2])
            flow = np.stack([ndimage.zoom(k, 2, order=1) * 2 for k in half])
            print(f"{name}: features moved {np.median(np.hypot(*flow)[figure]):.1f} pixels")
            solid = ndimage.binary_erosion(figure, iterations=5)
            self.views.append((cam, evened(photo, figure), solid, flow))

    def look(self, p, n):
        """For points p facing n: [(colour, trust 0..1, (down, right) in the picture)] of each view."""
        out = []
        for cam, photo, solid, flow in self.views:
            to = cam.at - p
            far = np.linalg.norm(to, axis=1)
            to /= far[:, None]
            facing = (n * to).sum(1)
            x, y = cam.pixels(p).T
            dy, dx = (ndimage.map_coordinates(k, [y, x], order=1, mode="nearest") for k in flow)
            at = [y + dy, x + dx]
            colour = np.stack([ndimage.map_coordinates(photo[..., k], at, order=3, mode="nearest", prefilter=True) for k in range(3)], 1)
            trust = np.clip((facing - 0.18) / 0.45, 0, 1) * (ndimage.map_coordinates(solid.astype(np.float32), at, order=1) > 0.9)
            for i in np.flatnonzero(trust > 0):
                if self.tree.ray_cast(Vector(p[i] + n[i] * 0.006), Vector(to[i]), far[i] - 0.01)[0] is not None:
                    trust[i] = 0
            out.append((np.clip(colour, 0, 1), trust, at))
        return out


def canvas_blur(canvas, values, sigma):
    return ndimage.gaussian_filter(canvas.spread(values), sigma)[canvas.mask]


def matched(base, photo, trust, p, skinny):
    """The generator's colours, shifted to the picture's. Each place follows the nearest places of a like colour that the camera saw."""
    known = np.flatnonzero(trust > 0.6)
    known = np.random.default_rng(0).choice(known, min(len(known), 60000), replace=False)
    key = np.c_[p, base * 0.12, skinny * 0.3]
    some = np.arange(0, len(p), 40)  # the shift changes slowly, so a sample of places is enough
    near = cKDTree(key[known]).query(key[some], k=250, workers=-1)[1]
    level = lambda c: np.log(c + 0.05)  # the offset keeps near-black from turning into a colour
    shift = (level(photo[known]) - level(base[known]))[near].mean(1)
    shift = shift[cKDTree(key[some]).query(key, k=6, workers=-1)[1]].mean(1)
    return np.clip(np.exp(level(base) + np.clip(shift, -0.6, 0.9)) - 0.05, 0.02, 1)
