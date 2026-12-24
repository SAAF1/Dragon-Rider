"""Posing a person by where the hands, feet and gaze should be, and turning a few such poses into a clip.

Space: x to the left side, -y ahead, z up, metres and degrees. Side values are given as (outwards, ahead, up) and mirror by themselves.
All bone turns are kept in model space (turn from the rest pose), so nothing depends on how a bone is rolled.
"""
import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.spatial.transform import Rotation

FPS = 30


def turn(lean=0.0, tilt=0.0, yaw=0.0):
    """lean: forwards. tilt: to the left. yaw: to the left."""
    x, y, z = np.radians([lean, tilt, yaw])
    cx, sx, cy, sy, cz, sz = np.cos(x), np.sin(x), np.cos(y), np.sin(y), np.cos(z), np.sin(z)
    rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return rz @ ry @ rx


def about(axis, degrees):
    axis = np.asarray(axis, float)
    return Rotation.from_rotvec(axis / np.linalg.norm(axis) * np.radians(degrees)).as_matrix()


def between(a, b, t):
    """Part of the way from one turn to another."""
    step = Rotation.from_matrix(a.T @ b).as_rotvec()
    return a @ Rotation.from_rotvec(step * t).as_matrix()


def unit(v):
    return v / max(np.linalg.norm(v), 1e-9)


def frame(along, across):
    along = unit(along)
    across = unit(across - along * (across @ along))
    return np.stack([along, across, np.cross(along, across)], 1)


def twist_of(r, axis):
    """Degrees that r turns about axis."""
    q = Rotation.from_matrix(r).as_quat()
    a = np.degrees(2 * np.arctan2(q[:3] @ axis, q[3]))
    return (a + 180) % 360 - 180


STAND = {
    "pos": (0, 0, 0), "hip": (0, 0, 0), "spine": (0, 0, 0), "head": (0, 0, 0),
    **{f"foot{s}": (0, 0, 0) for s in "LR"},     # sole, moved from where it stands at rest
    **{f"step{s}": (0, 0) for s in "LR"},        # pitch (heel up is positive) and yaw outwards
    **{f"knee{s}": (0.12, 1, 0) for s in "LR"},  # the way the knee points
    **{f"shrug{s}": (0, 0) for s in "LR"},       # shoulder up and forwards, degrees
    **{f"hand{s}": (0.075, 0.03, -0.475) for s in "LR"},   # wrist, from the shoulder joint, in the chest's or the model's space
    **{f"elbow{s}": (0.35, -1, 0) for s in "LR"},  # the way the elbow points
    **{f"wrist{s}": (0, 0) for s in "LR"},       # bend towards the palm, and towards the thumb
    **{f"point{s}": (0, 0, -1) for s in "LR"},   # with aim 1: the way the fingers point ...
    **{f"palm{s}": (-1, 0, 0) for s in "LR"},    # ... and the palm faces
    **{f"aim{s}": (0,) for s in "LR"},
    **{f"grip{s}": (0.22,) for s in "LR"},
    "hang": (0,),  # 1: legs hang from the hips instead of standing, and leg/toes below say how
    **{f"leg{s}": (0.03, 0.02, -0.76) for s in "LR"},  # ankle from the hip joint, turning with the hips
    **{f"toes{s}": (0,) for s in "LR"},          # with hang: how far the toes point down from a right angle with the shin
    "world": (0,),  # 1: hands are placed in model space, not relative to the chest
}


def both(**values):
    return {f"{k}{s}": v for k, v in values.items() for s in "LR"}


class Person:
    def __init__(self, bones):
        """bones: {name: (head, tail, parent)}, parents first."""
        self.head = {k: np.asarray(b[0], float) for k, b in bones.items()}
        self.tail = {k: np.asarray(b[1], float) for k, b in bones.items()}
        self.parent = {k: b[2] for k, b in bones.items()}
        self.way = {k: unit(self.tail[k] - self.head[k]) for k in bones}
        self.hinge, self.palm, self.spread = {}, {}, {}
        ahead = np.array([0, -1.0, 0])
        for s, side in (("L", 1), ("R", -1)):
            self.hinge[f"arm{s}"] = unit(np.cross(self.way[f"upper_arm_{s}"], ahead))
            self.hinge[f"leg{s}"] = np.array([1.0, 0, 0])
            d = self.way[f"hand_{s}"]
            across = np.array([0, -1.0, 0])  # little finger to forefinger
            across = unit(across - d * (across @ d))
            palm = np.cross(d, across) * side
            self.palm[s], self.spread[s] = palm if palm[0] * side < 0 else -palm, across
        self.sole = {s: self.head[f"foot_{s}"] * [1, 1, 0] for s in "LR"}

    def limb(self, start, goal, pole, first, second, hinge):
        """Turns of two bones that take the end of the second to the goal, bent towards the pole."""
        l1 = np.linalg.norm(self.tail[first] - self.head[first])
        l2 = np.linalg.norm(self.tail[second] - self.head[second])
        d = goal - start
        far = np.linalg.norm(d)
        reach = np.clip(far, abs(l1 - l2) + 0.02, (l1 + l2) * 0.9985)
        a = unit(d)
        p = unit(pole - a * (pole @ a))
        along = (l1 ** 2 + reach ** 2 - l2 ** 2) / (2 * reach)
        out = np.sqrt(max(l1 ** 2 - along ** 2, 0))
        middle = a * along + p * out
        h = np.cross(p, a)
        r1 = frame(middle, h) @ frame(self.way[first], hinge).T
        r2 = frame(a * reach - middle, h) @ frame(self.way[second], hinge).T
        return r1, r2, far - reach

    def solve(self, pose):
        """({bone: turn in model space}, offset of the hips)."""
        p = {k: np.asarray(v, float) for k, v in {**STAND, **pose}.items()}
        out = {"root": np.eye(3)}
        at = {}
        out["hips"] = turn(*p["hip"])
        at["hips"] = self.head["hips"] + p["pos"] * [1, -1, 1]

        def place(bone):
            up = self.parent[bone]
            at[bone] = at[up] + out[up] @ (self.head[bone] - self.head[up])

        for i in (1, 2, 3):
            place(f"spine_0{i}")
            out[f"spine_0{i}"] = out["hips"] @ turn(*(p["spine"] * (0.25, 0.6, 1.0)[i - 1]))
        chest = out["spine_03"]
        gaze = turn(*p["head"])
        place("neck")
        out["neck"] = between(chest, gaze, 0.45)
        place("head")
        out["head"] = gaze
        self.short = 0
        for s, side in (("L", 1), ("R", -1)):
            own = lambda v: np.array([v[0] * side, -v[1], v[2]])
            # Leg: the sole turns about the ball when the heel lifts, about the heel when the toes lift
            pitch, yaw = p[f"step{s}"]
            flat = turn(0, 0, yaw * side)
            foot = flat @ turn(pitch)
            pivot = np.array([0, (self.head[f"toe_{s}"] if pitch > 0 else self.head[f"foot_{s}"] + [0, 0.035, 0])[1], 0]) - self.sole[s] * [0, 1, 0]
            ankle = np.array([0, 0, self.head[f"foot_{s}"][2]])
            goal = self.sole[s] + own(p[f"foot{s}"]) + flat @ pivot + foot @ (ankle - pivot)
            place(f"thigh_{s}")
            hang = p["hang"][0]
            pole = own(p[f"knee{s}"])
            if hang:
                goal = goal * (1 - hang) + (at[f"thigh_{s}"] + out["hips"] @ own(p[f"leg{s}"])) * hang
                pole = pole * (1 - hang) + out["hips"] @ pole * hang
            out[f"thigh_{s}"], out[f"shin_{s}"], short = self.limb(at[f"thigh_{s}"], goal, pole, f"thigh_{s}", f"shin_{s}", self.hinge[f"leg{s}"])
            self.short = max(self.short, short)
            out[f"foot_{s}"] = foot
            if hang:
                loose = out[f"shin_{s}"] @ turn(p[f"toes{s}"][0])
                out[f"foot_{s}"] = between(foot, loose, hang)
            grounded = np.clip(1 - p[f"foot{s}"][2] / 0.08, 0, 1)
            out[f"toe_{s}"] = flat @ turn(pitch if pitch < 0 else pitch * (1 - grounded) * 0.8)
            if hang:
                out[f"toe_{s}"] = between(out[f"toe_{s}"], out[f"foot_{s}"], hang)
            # Arm
            up, ahead = p[f"shrug{s}"]
            place(f"clavicle_{s}")
            out[f"clavicle_{s}"] = chest @ turn(0, -up * side, -ahead * side)
            place(f"upper_arm_{s}")
            free = p["world"][0]
            space = between(chest, np.eye(3), free) if free else chest
            home = (at["spine_03"] + chest @ (self.head[f"upper_arm_{s}"] - self.head["spine_03"])) * (1 - free)
            goal = home + space @ own(p[f"hand{s}"])
            out[f"upper_arm_{s}"], out[f"forearm_{s}"], _ = self.limb(
                at[f"upper_arm_{s}"], goal, space @ own(p[f"elbow{s}"]), f"upper_arm_{s}", f"forearm_{s}", self.hinge[f"arm{s}"])
            fore = out[f"forearm_{s}"]
            bend, thumb = p[f"wrist{s}"]
            d, palm, across = self.way[f"hand_{s}"], self.palm[s], self.spread[s]
            curl = np.cross(d, palm)
            follow = fore @ about(curl, bend) @ about(np.cross(d, across), thumb)
            aim = p[f"aim{s}"][0]
            if aim > 0:
                there = frame(space @ own(p[f"point{s}"]), space @ own(p[f"palm{s}"])) @ frame(d, palm).T
                follow = between(follow, there, min(aim, 1))
            out[f"hand_{s}"] = follow
            axis = self.way[f"forearm_{s}"]
            out[f"forearm_twist_{s}"] = fore @ about(axis, 0.6 * twist_of(fore.T @ follow, axis))
            grip = p[f"grip{s}"][0]
            for part, share in (("01", 78), ("02", 170)):
                out[f"fingers_{part}_{s}"] = follow @ about(curl, share * grip)
            across_palm = about(d, 0) @ about(np.cross(self.way[f"thumb_01_{s}"], palm), 1)
            tuck = np.cross(self.way[f"thumb_01_{s}"], palm)
            for part, share in (("01", 28), ("02", 62)):
                out[f"thumb_{part}_{s}"] = follow @ about(tuck, share * grip)
        return out, p["pos"] * [1, -1, 1]


def curve(keys, loop, seconds, lag=None, smooth=False):
    """Pose at any time through (seconds, pose) keys. Eases in and out of every key and holds still between equal ones.

    smooth: keep moving through the keys instead, for steady motion. lag: {name: seconds} lets parts trail behind.
    Values that a key leaves out stay as they were. A loop ends in its first pose.
    """
    lag = lag or {}
    full = []
    held = {k: np.asarray(v, float) for k, v in STAND.items()}
    for t, pose in keys:
        unknown = set(pose) - set(STAND)
        if unknown:
            raise KeyError(unknown)
        held = {**held, **{k: np.asarray(v, float) for k, v in pose.items()}}
        full.append((t, held))
    if loop:
        full[-1] = (full[-1][0], full[0][1])
    times = np.array([t for t, _ in full], float)
    lines = {}
    for name in STAND:
        values = np.array([pose[name] for _, pose in full])
        if len(times) == 1:
            lines[name] = lambda t, v=values[0]: v
        elif loop:
            if times[-1] != seconds:
                raise ValueError("the last key of a loop must be at its end")
            if smooth:
                lines[name] = CubicSpline(times, values, bc_type="periodic")
            else:
                n = len(times) - 1
                around = np.r_[times[:-1] - seconds, times, times[1:] + seconds]
                lines[name] = PchipInterpolator(around, np.r_[values[:-1], values, values[1:]])
        else:
            lines[name] = PchipInterpolator(times, values)

    def pose(t):
        late = lambda k: (t - lag.get(k, lag.get(k[:-1], 0)))
        wrap = (lambda x: x % seconds) if loop else (lambda x: np.clip(x, times[0], times[-1]))
        return {k: line(wrap(late(k))) for k, line in lines.items()}
    return pose
