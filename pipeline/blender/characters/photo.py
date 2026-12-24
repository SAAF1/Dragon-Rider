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
    """yaw, pitch and roll in degrees, distance, focal length in picture widths, and where it looks (across, up).

    crop: look only at a part of the picture, enlarged to the full size again: (middle x, middle y, how many times)."""

    def __init__(self, *values, crop=(512, 512, 1)):
        self.crop = crop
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
        return Camera(-yaw, pitch, -roll, far, focal, -across, up, crop=(1024 - self.crop[0], *self.crop[1:]))

    def picture(self, name):
        """What it sees of a picture in art_bible/turnarounds, 1024 wide, as 0..1 screen values."""
        x, y, times = self.crop
        image = Image.open(common.ROOT / "art_bible/turnarounds" / name).convert("RGB")
        if image.width != image.height:  # the camera looks at a square, so the missing strips get the colour of the backdrop
            wide = max(image.size)
            square = Image.new("RGB", (wide, wide), image.getpixel((2, 2)))
            square.paste(image, ((wide - image.width) // 2, (wide - image.height) // 2))
            image = square
        k, half = image.width / 1024, 512 / times
        image = image.resize((1024, 1024), Image.LANCZOS, box=((x - half) * k, (y - half) * k, (x + half) * k, (y + half) * k))
        return np.array(image, np.float32) / 255

    def pixels(self, p, size=1024):
        q = (p - self.at) @ self.axes.T
        x, y, times = self.crop
        whole = np.c_[512 + 1024 * self.focal * q[:, 0] / -q[:, 2], 512 - 1024 * self.focal * q[:, 1] / -q[:, 2]]
        return ((whole - [x, y]) * times + 512) * size / 1024

    def ray(self, x, y):
        """Unit direction through a pixel."""
        cx, cy, times = self.crop
        way = np.array([((x - 512) / times + cx - 512) / 1024 / self.focal, -((y - 512) / times + cy - 512) / 1024 / self.focal, -1]) @ self.axes
        return way / np.linalg.norm(way)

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
        x, y, times = self.crop
        data.sensor_width, data.lens, data.clip_end = 36, 36 * self.focal * times, 100
        data.shift_x, data.shift_y = (x - 512) * times / 1024, (512 - y) * times / 1024
        scene.camera, scene.render.engine = cam, "CYCLES"
        world, scene.world = scene.world, None  # black behind the figure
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
        scene.world = world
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
    def __init__(self, name, obj, camera, picture, mirror, grey=False, margin=None, hold=0.14, leave=None):
        """obj: the sculpt in the space the camera was found in. grey: the backdrop has no tint, so go by smoothness from the edges inwards.
        margin: pixels to stay away from the outline. hold: see registered(). leave: a part (left, right, top, bottom) not to use."""
        size = 1024
        raw = camera.picture(picture)
        v, f = build.arrays(obj)
        self.tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
        self.views, self.whole = [], []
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
            half = registered(grey(seen), grey(photo), (seen.max(2) > 0.01)[::2, ::2], figure[::2, ::2], hold)
            flow = np.stack([ndimage.zoom(k, 2, order=1) * 2 for k in half])
            print(f"{name}: features moved {np.median(np.hypot(*flow)[figure]):.1f} pixels")
            solid = ndimage.binary_erosion(figure, iterations=margin or round(5 * max(1, camera.crop[2] * 0.8)))  # enlarged pictures have wider soft edges
            if leave:
                left, right, top_, bottom = leave
                solid[top_:bottom, slice(size - right, size - left) if flip else slice(left, right)] = False
            self.views.append((cam, evened(photo, figure), solid, flow))
            self.whole.append(ndimage.binary_erosion(figure, iterations=4) & (solid if leave else True))

    def look(self, p, n, clear=0.006, loose=False):
        """For points p facing n: [(colour, trust 0..1, (down, right) in the picture)] of each view.

        clear: how far in front of a point something must be to hide it. loose: also trust slanting surfaces and the outline."""
        out, clear = [], np.broadcast_to(clear, len(p))
        for (cam, photo, solid, flow), whole in zip(self.views, self.whole):
            to = cam.at - p
            far = np.linalg.norm(to, axis=1)
            to /= far[:, None]
            facing = (n * to).sum(1)
            x, y = cam.pixels(p).T
            dy, dx = (ndimage.map_coordinates(k, [y, x], order=1, mode="nearest") for k in flow)
            at = [y + dy, x + dx]
            colour = np.stack([ndimage.map_coordinates(photo[..., k], at, order=3, mode="nearest", prefilter=True) for k in range(3)], 1)
            trust = np.clip((facing - 0.02) / 0.15 if loose else (facing - 0.18) / 0.45, 0, 1) * (ndimage.map_coordinates((whole if loose else solid).astype(np.float32), at, order=1) > 0.9)
            for i in np.flatnonzero(trust > 0):
                if self.tree.ray_cast(Vector(p[i] + n[i] * 0.006 + to[i] * (clear[i] - 0.006)), Vector(to[i]), far[i] - 0.01)[0] is not None:
                    trust[i] = 0
            out.append((np.clip(colour, 0, 1), trust, at))
        return out


def guessed(obj, picture, yaws, pitches=(-5, 0, 5, 10, 15), far=2.6):
    """A first idea of a picture's camera, from the outline alone: try directions, make the frames agree, and compare the shapes."""
    raw = Camera(0, 0, 0, far, 2, 0, 0).picture(picture)
    figure = ndimage.binary_opening(np.abs(raw - raw[:8].mean((0, 1))).max(2) > 0.10, iterations=2)
    rows, cols = np.nonzero(figure)
    box = np.percentile(cols, [0.3, 99.7]), np.percentile(rows, [0.3, 99.7])
    p = sculpt.sculpts.scatter(*build.arrays(obj), 60000)[2]
    small = figure[::8, ::8]
    best = (0, None)
    for yaw in yaws:
        for pitch in pitches:
            values = [yaw, pitch, 0, far, 2.0, 0, 0]
            for _ in range(3):
                q = Camera(*values).pixels(p)
                low, high = np.percentile(q, 0.3, axis=0), np.percentile(q, 99.7, axis=0)
                scale = np.mean([(box[k][1] - box[k][0]) / (high[k] - low[k]) for k in (0, 1)])
                values[4] *= scale
                per = 1024 * values[4] / far
                values[5] += ((low[0] + high[0]) / 2 - np.mean(box[0])) / per
                values[6] += (np.mean(box[1]) - (low[1] + high[1]) / 2) / per
            q = (Camera(*values).pixels(p) / 8).astype(int)
            seen = np.zeros_like(small)
            ok = ((q >= 0) & (q < 128)).all(1)
            seen[q[ok, 1], q[ok, 0]] = True
            seen = ndimage.binary_closing(seen, iterations=1)
            match = (seen & small).sum() / (seen | small).sum()
            if match > best[0]:
                best = (match, Camera(*values))
    print(f"{picture}: outlines agree {best[0]:.0%} from {[round(float(c), 3) for c in best[1].values]}")
    return best[1]


def fitted(name, obj, picture, start, rounds=3, pixel=(0, 1024, 0, 1024), hold=0.05, grey_backdrop=False):
    """The camera of a picture, starting from that of a similar one: render, see how far each feature is off, move the camera, repeat.

    pixel: the part of the picture (left, right, top, bottom) to go by."""
    from scipy.optimize import least_squares
    raw = start.picture(picture)
    v, f = build.arrays(obj)
    tree = BVHTree.FromPolygons(v.tolist(), f.tolist())
    part = np.zeros((1024, 1024), bool)
    part[pixel[2]:pixel[3], pixel[0]:pixel[1]] = True
    backdrop = ((raw[..., 2] - raw[..., 0]) > 0.012) & (ndimage.gaussian_gradient_magnitude(raw.mean(2), 2) < 0.02)
    if grey_backdrop:
        backdrop = np.abs(raw - raw[:8].mean((0, 1))).max(2) < 0.07
    figure = ndimage.binary_opening(~backdrop, iterations=2) & part
    grey = lambda im: (im @ np.float32([0.3, 0.59, 0.11]))[::2, ::2]
    # What tells most is the outline, so the backdrop of the picture is made as black as that of the render
    target = grey(raw * ndimage.gaussian_filter(figure.astype(np.float32), 1)[..., None] + 0.0)
    cam = start
    for _ in range(rounds):
        seen = cam.render(obj, sculpt.CACHE / f"{name}_fit.png")
        solid = seen.max(2) > 0.01
        everywhere = np.ones_like(target, bool)
        flow = registered(grey(seen), target, everywhere, everywhere, hold=hold, windows=((24, 5), (13, 3), (8, 2)))
        yy, xx = np.nonzero(ndimage.binary_erosion(solid, iterations=3))
        some = np.random.default_rng(0).choice(len(yy), min(2500, len(yy)), replace=False)
        points, pixels = [], []
        for y, x in zip(yy[some], xx[some]):
            hit = tree.ray_cast(Vector(cam.at), Vector(cam.ray(x, y)))[0]
            if hit is not None:
                down, right = flow[:, y // 2, x // 2] * 2
                if part[y, x]:
                    points.append(hit), pixels.append((x + right, y + down))
        points, pixels = np.array(points), np.array(pixels)
        # Distance and focal length do nearly the same thing, so the distance stays as it was
        whole = lambda c: Camera(*c[:3], start.far, *c[3:], crop=start.crop)
        fit = least_squares(lambda c: (whole(c).pixels(points) - pixels).ravel(), np.delete(cam.values, 3), loss="soft_l1", f_scale=2, x_scale=[10, 10, 5, 1, 0.1, 0.1])
        cam = whole(fit.x)
        print(f"{name}: features off by {np.median(np.linalg.norm(fit.fun.reshape(-1, 2), axis=1)):.1f} pixels at {[round(float(c), 4) for c in cam.values]}")
    return cam


def canvas_blur(canvas, values, sigma):
    return ndimage.gaussian_filter(canvas.spread(values), sigma)[canvas.mask]


def matched(base, photo, trust, p, skinny, near=250, tint=9.0):
    """The generator's colours, shifted to the picture's. Each place follows the nearest places of a like colour that the camera saw.

    tint: how far the colours may drift apart from each other, which matters where they are carried far."""
    known = np.flatnonzero(trust > 0.6)
    known = np.random.default_rng(0).choice(known, min(len(known), 60000), replace=False)
    key = np.c_[p, base * 0.12, skinny * 0.3]
    some = np.arange(0, len(p), 40)  # the shift changes slowly, so a sample of places is enough
    near = cKDTree(key[known]).query(key[some], k=near, workers=-1)[1]
    level = lambda c: np.log(c + 0.05)  # the offset keeps near-black from turning into a colour
    shift = (level(photo[known]) - level(base[known]))[near].mean(1)
    shift = shift[cKDTree(key[some]).query(key, k=6, workers=-1)[1]].mean(1)
    shift = shift.mean(1, keepdims=True) + np.clip(shift - shift.mean(1, keepdims=True), -tint, tint)
    return np.clip(np.exp(level(base) + np.clip(shift, -0.6, 0.9)) - 0.05, 0.02, 1)
