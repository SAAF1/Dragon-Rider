"""Clips for the four-legged animals. Feet are placed first and the leg joints are solved from them, so nothing slides.

Everything loops in place: the game moves the animal. All angles are degrees about the side axis; negative lifts the nose.
"""
import numpy as np

from . import build
from .paint import smooth
from .sdf import rot_x, rot_y, rot_z

TAU = 2 * np.pi


def wave(t, shift=0.0):
    return np.sin(TAU * (t - shift))


def keys(t, *points):
    """Eased curve through (time, value) points."""
    at, val = np.array([p[0] for p in points]), np.array([p[1] for p in points], float)
    i = int(np.clip(np.searchsorted(at, t, side="right") - 1, 0, len(at) - 2))
    return val[i] + (val[i + 1] - val[i]) * smooth(at[i], at[i + 1], t)


class Animal:
    def __init__(self, bones, fore=("scapula", "humerus", "radius", "paw"), hind=("femur", "tibia", "foot", "toes")):
        self.b = {k: (np.asarray(h, float), np.asarray(t, float), p) for k, (h, t, p) in bones.items()}
        self.fore, self.hind = fore, hind

    def place(self, turns, offset):
        """Head position and rotation of every bone after posing. turns may also hold ("move", bone): how far a bone slides on its parent."""
        rot, pos = {}, {}
        for k, (head, _, parent) in self.b.items():
            up = rot[parent] if parent else np.eye(3)
            rot[k] = turns.get(k, up)
            pos[k] = pos[parent] + up @ (head - self.b[parent][0] + turns.get(("move", k), 0)) if parent else head + offset
        return rot, pos

    def _bend(self, a, b, start, goal):
        """Two-bone solve in the side plane. Returns the turns for bones a and b."""
        v1, v2 = self.b[a][1] - self.b[a][0], self.b[b][1] - self.b[b][0]
        l1, l2 = np.hypot(*v1[1:]), np.hypot(*v2[1:])
        side = np.sign(v1[1] * v2[2] - v1[2] * v2[1]) or 1
        d = goal[1:] - start[1:]
        reach = np.clip(np.hypot(*d), abs(l1 - l2) * 1.02 + 1e-4, (l1 + l2) * 0.995)
        base = np.arctan2(d[1], d[0])
        inner = np.arccos(np.clip((l1 ** 2 + reach ** 2 - l2 ** 2) / (2 * l1 * reach), -1, 1))
        one = base - side * inner
        knee = start[1:] + l1 * np.array([np.cos(one), np.sin(one)])
        tip = start[1:] + reach * np.array([np.cos(base), np.sin(base)])
        two = np.arctan2(*(tip - knee)[::-1])
        return [rot_x(np.degrees(q - np.arctan2(v[2], v[1]))) for q, v in ((one, v1), (two, v2))]

    def pose(self, turns, offset, feet):
        """feet: {"fore.L": (forward, up, toe angle, scapula angle or foot angle), ...} in metres and degrees from rest."""
        turns = dict(turns)
        for key, (ahead, up, toe, extra) in feet.items():
            kind, side = key.split(".")
            names = [f"{n}.{side}" for n in (self.fore if kind == "fore" else self.hind)]
            move = np.array([0, -ahead, up])
            if kind == "fore":
                blade, upper, lower, paw = names
                turns[blade] = self.place(turns, offset)[0][self.b[blade][2]] @ rot_x(extra)
                start = self.place(turns, offset)[1][upper]
                turns[upper], turns[lower] = self._bend(upper, lower, start, self.b[lower][1] + move)
                turns[paw] = rot_x(toe)
            else:
                thigh, shin, foot, paw = names
                turns[foot] = rot_x(extra)
                heel = self.b[foot][1] + move - turns[foot] @ (self.b[foot][1] - self.b[foot][0])
                start = self.place(turns, offset)[1][thigh]
                turns[thigh], turns[shin] = self._bend(thigh, shin, start, heel)
                turns[paw] = rot_x(toe)
        return turns, np.asarray(offset, float)


def stride(phase, length, lift, duty, curl_fore=0.0):
    """Foot path for a cycle: flat on the ground for duty, then swung forward. Returns (forward, up, late stance 0..1, swing 0..1)."""
    phase %= 1.0
    if phase < duty:
        q = phase / duty
        return length * (0.5 - q), 0.0, smooth(0.62, 1.0, q), 0.0
    q = (phase - duty) / (1 - duty)
    # Leave and meet the ground at walking speed, so there is no hitch.
    x = -0.5 + smooth(0, 1, q) + 0.10 * np.sin(TAU * q) * -1
    return length * x, lift * np.sin(np.pi * q) ** 1.3, 1 - smooth(0.0, 0.45, q), np.sin(np.pi * q)


def legs(t, phases, length, lift, duty, blade=9.0, roll=34.0, curl=48.0, heel=26.0):
    feet = {}
    for key, shift in phases.items():
        x, z, late, swing = stride(t - shift, length, lift, duty)
        swing_angle = blade * x / max(length, 1e-6) * 2
        if key.startswith("fore"):
            feet[key] = (x, z + 0.028 * late * (swing == 0), roll * late * 0.6 + curl * swing, -swing_angle)
        else:
            feet[key] = (x, z + 0.012 * late * (swing == 0), roll * late * 0.4 + curl * 0.7 * swing, heel * late + heel * 0.7 * swing - 9 * (x / max(length, 1e-6)))
    return feet


def tail(turns, pitch, yaw, names=("tail1", "tail2", "tail3", "tail4", "tail5")):
    for i, n in enumerate(names):
        turns[n] = rot_z(yaw(i)) @ rot_x(pitch(i))


STILL = {k: (0.0, 0.0, 0.0, 0.0) for k in ("fore.L", "fore.R", "hind.L", "hind.R")}


def lynx_clips(rig, bones):
    a = Animal(bones)

    def idle(t):
        breath = wave(t * 2)
        look = 9 * wave(t) + 3 * wave(t * 2, 0.2)
        turns = {"chest": rot_x(-0.7 * breath), "spine2": rot_x(-0.3 * breath), "neck1": rot_z(look * 0.3) @ rot_x(0.6 * breath),
                 "neck2": rot_z(look * 0.65), "head": rot_z(look) @ rot_x(2.0 * wave(t, 0.3)), "jaw": rot_z(look) @ rot_x(2.0 * wave(t, 0.3) - 4 - 3 * breath)}
        flick = np.exp(-((t - 0.62) / 0.018) ** 2) + np.exp(-((t - 0.70) / 0.018) ** 2)
        turns["ear.L"] = turns["head"] @ rot_z(-24 * flick) @ rot_x(8 * flick)
        turns["ear.R"] = turns["head"] @ rot_z(7 * wave(t * 2, 0.1))
        tail(turns, lambda i: 1.5 * i * wave(t, 0.1 * i), lambda i: (4 + 5 * i) * wave(t, 0.09 * i))
        return a.pose(turns, (0.006 * wave(t), 0, 0.0035 * breath - 0.002), STILL)

    def stalk(t):
        sway = wave(t)
        drop = -0.115 + 0.012 * wave(t * 2, 0.1)
        feet = legs(t, {"hind.L": 0.0, "fore.L": 0.23, "hind.R": 0.5, "fore.R": 0.73}, 0.36, 0.075, 0.68, blade=15)
        turns = {"hips": rot_z(3.5 * sway) @ rot_x(2), "spine1": rot_z(1.5 * sway) @ rot_x(1), "spine2": rot_x(2), "chest": rot_z(-3.5 * sway) @ rot_x(3 + wave(t * 2)),
                 "neck1": rot_z(-2 * sway) @ rot_x(19), "neck2": rot_x(15), "head": rot_x(1.5 * wave(t * 2, 0.15) - 3), "jaw": rot_x(-9)}
        for e in "LR":
            turns[f"ear.{e}"] = turns["head"] @ rot_x(26)
        tail(turns, lambda i: 9 - 3 * i + 2 * wave(t * 2, 0.1 * i), lambda i: (3 + 4 * i) * wave(t, 0.12 * i + 0.2))
        return a.pose(turns, (0.012 * sway, 0, drop), feet)

    def run(t):
        flex = wave(t, 0.08)
        feet = legs(t, {"hind.L": 0.0, "hind.R": 0.09, "fore.L": 0.46, "fore.R": 0.58}, 0.78, 0.17, 0.30, blade=20, curl=66, heel=36)
        turns = {"hips": rot_x(15 * flex), "spine1": rot_x(8 * flex), "spine2": rot_x(-4 * flex), "chest": rot_x(-10 * flex),
                 "neck1": rot_x(-6 * flex + 8), "neck2": rot_x(6), "head": rot_x(4 * flex + 2), "jaw": rot_x(4 * flex - 6)}
        for e in "LR":
            turns[f"ear.{e}"] = turns["head"] @ rot_x(32)
        tail(turns, lambda i: 24 - 5 * i + 13 * wave(t, 0.10 * i + 0.1), lambda i: 5 * wave(t, 0.1 * i))
        return a.pose(turns, (0, 0, -0.035 + 0.05 * wave(t, 0.62)), feet)

    def pounce(t):
        k = lambda *p: keys(t, *p)
        rise = k((0, 0), (0.28, -0.20), (0.40, 0.04), (0.60, 0.46), (0.80, 0.02), (0.88, -0.13), (1, 0))
        ahead = k((0, 0), (0.28, 0.07), (0.44, -0.10), (0.75, -0.04), (1, 0))
        pitch = k((0, 0), (0.28, 5), (0.44, -27), (0.60, -8), (0.78, 17), (0.90, 5), (1, 0))
        reach = k((0, 0), (0.34, 0), (0.48, 0.47), (0.72, 0.45), (0.82, 0.10), (1, 0))
        push = k((0, 0), (0.36, 0), (0.50, -0.46), (0.70, -0.10), (0.84, 0.12), (1, 0))
        air = k((0, 0), (0.36, 0), (0.46, 1), (0.74, 1), (0.82, 0), (1, 0))
        fore_up = k((0, 0), (0.34, 0), (0.46, 0.36), (0.60, 0.52), (0.78, 0.0), (1, 0))
        hind_up = k((0, 0), (0.40, 0), (0.52, 0.22), (0.66, 0.44), (0.84, 0.0), (1, 0))
        turns = {"root": rot_x(pitch), "hips": rot_x(pitch + 6 * air), "chest": rot_x(pitch - 9 * air), "neck1": rot_x(pitch * 0.5 + 7 * (1 - air)), "neck2": rot_x(pitch * 0.25),
                 "head": rot_x(pitch * 0.15), "jaw": rot_x(pitch * 0.15 + 15 * air)}
        for e in "LR":
            turns[f"ear.{e}"] = turns["head"] @ rot_x(k((0, 0), (0.2, 30), (0.85, 34), (1, 0)))
        tail(turns, lambda i: 0.4 * pitch + 30 * air - 5 * i * air, lambda i: 9 * i * np.sin(9 * t) * (1 - t) * t * 3)
        feet = {f"fore.{e}": (reach + d, fore_up, -30 * air, -16 * air) for e, d in (("L", 0.0), ("R", -0.05 * air))}
        feet |= {f"hind.{e}": (push + d, hind_up, 40 * air, 44 * air) for e, d in (("L", 0.0), ("R", 0.06 * air))}
        return a.pose(turns, (0, ahead, rise), feet)

    def hit(t):
        k = lambda *p: keys(t, *p)
        jolt = k((0, 0), (0.16, 1), (0.42, 0.45), (1, 0))
        shake = np.sin(t * 26) * k((0, 0), (0.2, 1), (1, 0))
        turns = {"hips": rot_z(4 * jolt) @ rot_x(3 * jolt), "spine2": rot_z(-5 * jolt), "chest": rot_z(-11 * jolt) @ rot_y(9 * jolt) @ rot_x(-6 * jolt),
                 "neck1": rot_z(-20 * jolt) @ rot_x(-10 * jolt), "neck2": rot_z(-30 * jolt) @ rot_x(-12 * jolt),
                 "head": rot_z(-38 * jolt + 5 * shake) @ rot_y(14 * jolt) @ rot_x(-10 * jolt)}
        turns["jaw"] = turns["head"] @ rot_x(17 * jolt)
        for e in "LR":
            turns[f"ear.{e}"] = turns["head"] @ rot_x(40 * k((0, 0), (0.1, 1), (0.7, 0.9), (1, 0)))
        tail(turns, lambda i: 9 * jolt, lambda i: (8 + 9 * i) * jolt)
        return a.pose(turns, (0.05 * jolt, 0.05 * jolt, -0.075 * jolt), STILL)

    build.bake_clip(rig, "idle", 120, idle)
    build.bake_clip(rig, "stalk", 40, stalk)
    build.bake_clip(rig, "run", 16, run)
    build.bake_clip(rig, "pounce", 36, pounce)
    build.bake_clip(rig, "hit", 18, hit)


def ram_clips(rig, bones):
    a = Animal(bones)

    def idle(t):
        breath = wave(t * 2)
        look = 11 * wave(t, 0.1)
        nod = 5 * np.exp(-((t - 0.55) / 0.05) ** 2) - 3 * np.exp(-((t - 0.66) / 0.05) ** 2)
        turns = {"chest": rot_x(-0.5 * breath), "neck1": rot_z(look * 0.35) @ rot_x(0.5 * breath + nod * 0.5), "neck2": rot_z(look * 0.7) @ rot_x(nod), "head": rot_z(look) @ rot_x(nod * 1.6)}
        # Slow cud chewing: the jaw drops and slides sideways.
        turns["jaw"] = turns["head"] @ rot_z(3 * wave(t * 4)) @ rot_x(-3 - 3 * wave(t * 4, 0.25))
        flick = np.exp(-((t - 0.30) / 0.02) ** 2) + np.exp(-((t - 0.38) / 0.02) ** 2)
        turns["ear.L"] = turns["head"] @ rot_y(-20 * flick)
        turns["ear.R"] = turns["head"] @ rot_y(10 * wave(t * 2))
        turns["tail1"] = rot_z(16 * wave(t * 6) * np.exp(-((t - 0.8) / 0.08) ** 2))
        return a.pose(turns, (0.004 * wave(t), 0, 0.003 * breath), STILL)

    def walk(t):
        sway = wave(t)
        feet = legs(t, {"hind.L": 0.0, "fore.L": 0.24, "hind.R": 0.5, "fore.R": 0.74}, 0.50, 0.10, 0.64, blade=10, roll=24, curl=62, heel=18)
        nod = 3.5 * wave(t * 2, 0.12)
        turns = {"hips": rot_z(2.5 * sway) @ rot_y(-1.5 * sway), "spine2": rot_z(0.5 * sway), "chest": rot_z(-2.5 * sway) @ rot_y(1.5 * sway), "neck1": rot_x(4 + nod), "neck2": rot_x(5 + nod),
                 "head": rot_x(3 + 0.5 * nod), "tail1": rot_z(6 * wave(t, 0.2))}
        return a.pose(turns, (0.010 * sway, 0, -0.022 + 0.012 * wave(t * 2, 0.1)), feet)

    def leap(t):
        k = lambda *p: keys(t, *p)
        rise = k((0, 0), (0.24, -0.17), (0.36, 0.05), (0.56, 0.62), (0.78, 0.02), (0.87, -0.12), (1, 0))
        pitch = k((0, 0), (0.24, 4), (0.38, -26), (0.56, -8), (0.76, 20), (0.90, 4), (1, 0))
        air = k((0, 0), (0.33, 0), (0.44, 1), (0.70, 1), (0.80, 0), (1, 0))
        tuck = k((0, 0), (0.33, 0), (0.46, 1), (0.60, 0.8), (0.74, 0), (1, 0))
        push = k((0, 0), (0.33, 0), (0.46, -0.40), (0.64, 0.12), (0.80, 0.10), (1, 0))
        fore_up = k((0, 0), (0.30, 0), (0.44, 0.52), (0.58, 0.74), (0.76, 0.0), (1, 0))
        hind_up = k((0, 0), (0.36, 0), (0.48, 0.20), (0.62, 0.72), (0.82, 0.0), (1, 0))
        reach = k((0, 0), (0.30, 0), (0.44, 0.16), (0.70, 0.34), (0.84, 0.06), (1, 0))
        turns = {"root": rot_x(pitch), "hips": rot_x(pitch + 7 * air), "chest": rot_x(pitch - 6 * air), "neck1": rot_x(pitch * 0.6 - 4 * air), "neck2": rot_x(pitch * 0.4), "head": rot_x(pitch * 0.3 + 6 * air),
                 "tail1": rot_x(pitch + 45 * air)}
        feet = {f"fore.{e}": (reach + d, fore_up, 70 * tuck, -10 * air) for e, d in (("L", 0.0), ("R", -0.05 * air))}
        feet |= {f"hind.{e}": (push + d, hind_up, 40 * air, 30 * air) for e, d in (("L", 0.0), ("R", 0.05 * air))}
        return a.pose(turns, (0, 0, rise), feet)

    build.bake_clip(rig, "idle", 150, idle)
    build.bake_clip(rig, "walk", 36, walk)
    build.bake_clip(rig, "leap", 34, leap)
