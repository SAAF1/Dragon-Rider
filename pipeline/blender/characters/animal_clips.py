"""Clips of the lynx and the ram. The walks, runs and leaps come from creatures/gaits.py; the rest is posed here in the same way.

Each clip: seconds, whether it loops, pose(0..1) giving (turns in model space, offset of the body), and facts for the game.
"stalk", "pounce" and "leap" are the names that the wandering packs in src/world/wildlife.ts use.
"""
from types import SimpleNamespace

import numpy as np

from creatures import gaits
from creatures.gaits import STILL, Animal, keys, legs, tail, wave
from creatures.sdf import rot_x, rot_y, rot_z

FEET = ("fore.L", "fore.R", "hind.L", "hind.R")


def library(clips, bones):
    """The poses that creatures/gaits.py would have keyed: {name: (seconds, pose)}."""
    found = {}
    real = gaits.build
    gaits.build = SimpleNamespace(bake_clip=lambda rig, name, frames, pose: found.update({name: (frames / 30, pose)}))
    try:
        clips(None, bones)
    finally:
        gaits.build = real
    return found


def ears(turns, back, out=0.0):
    for e, s in (("L", 1), ("R", -1)):
        turns[f"ear.{e}"] = turns["head"] @ rot_y(out * s) @ rot_x(back)


def lynx(bones):
    a = Animal(bones)
    old = library(gaits.lynx_clips, bones)

    def low(t, sink, stare=0.0, tremble=0.0, wiggle=0.0):
        """Pressed to the ground, weight back, eyes on the prey."""
        turns = {"hips": rot_z(5 * wiggle) @ rot_x(-3 * sink), "spine1": rot_z(2 * wiggle) @ rot_x(2 * sink), "spine2": rot_x(4 * sink), "chest": rot_x(9 * sink),
                 "neck1": rot_x(24 * sink), "neck2": rot_x(17 * sink), "head": rot_x(4 * sink + 2 * stare)}
        turns["jaw"] = turns["head"] @ rot_x(5 * sink + tremble)
        ears(turns, 15 * sink, 4 * sink)  # never flat, however angry: the pricked, tufted ears are what tells a lynx from afar
        # The end of the tail lashes
        tail(turns, lambda i: (16 - 6 * i) * sink, lambda i: (2 + 7 * i) * sink * np.sin(2 * np.pi * (t * 2 - 0.09 * i)))
        feet = {k: (0.05 * sink if k.startswith("fore") else 0.10 * sink, 0, 0, (9 if k.startswith("fore") else 0) * sink) for k in FEET}
        return turns, feet

    def crouch(t):
        sink = keys(t, (0, 0), (0.42, 1.06), (0.55, 1), (1, 1))
        wiggle = np.sin(t * 44) * keys(t, (0, 0), (0.55, 0), (0.72, 1), (0.92, 1), (1, 0))
        turns, feet = low(t, sink, wiggle=wiggle)
        return a.pose(turns, (0.014 * wiggle, 0.06 * sink, -0.235 * sink), feet)

    def lunge(t):
        k = lambda *p: keys(t, *p)
        sink = k((0, 1), (0.10, 1.12), (0.24, 0), (1, 0))
        turns, feet = low(0, sink)
        rise = k((0, -0.235), (0.10, -0.27), (0.26, 0.10), (0.44, 0.34), (0.64, 0.0), (0.74, -0.16), (1, 0))
        ahead = k((0, 0.06), (0.10, 0.09), (0.26, -0.10), (0.60, -0.05), (1, 0))
        pitch = k((0, 0), (0.10, 4), (0.26, -24), (0.44, -8), (0.62, 16), (0.76, 6), (1, 0))
        air = k((0, 0), (0.18, 0), (0.28, 1), (0.56, 1), (0.66, 0), (1, 0))
        claw = k((0, 0), (0.20, 0), (0.34, 1), (0.50, 0.9), (0.64, 0.15), (1, 0))
        bite = k((0, 0), (0.18, 0), (0.32, 1), (0.52, 1), (0.60, 0.1), (1, 0))
        turn = lambda name, angle: turns.__setitem__(name, turns.get(name, np.eye(3)) @ rot_x(angle))
        for name, angle in (("root", pitch), ("spine1", pitch), ("spine2", pitch), ("hips", pitch + 8 * air), ("chest", pitch - 8 * air), ("neck1", pitch * 0.5 + 4 * air), ("neck2", pitch * 0.2), ("head", -6 * air)):
            turn(name, angle)
        turns["jaw"] = turns["head"] @ rot_x(5 * sink + 27 * bite)
        ears(turns, k((0, 15), (0.3, 26), (0.7, 18), (1, 0)), 4)
        tail(turns, lambda i: (16 - 6 * i) * sink + (22 - 6 * i) * air + 0.4 * pitch, lambda i: 5 * i * np.sin(9 * t) * air)
        push = k((0, 0.10), (0.18, 0.06), (0.32, -0.42), (0.50, -0.08), (0.68, 0.16), (1, 0))
        reach = k((0, 0.05), (0.14, 0.05), (0.32, 0.44), (0.52, 0.46), (0.66, 0.16), (1, 0))
        fore_up = k((0, 0), (0.12, 0), (0.28, 0.42), (0.44, 0.46), (0.62, 0), (1, 0))
        hind_up = k((0, 0), (0.22, 0), (0.36, 0.16), (0.50, 0.30), (0.67, 0), (1, 0))
        for e, d in (("L", 0.0), ("R", -0.06)):
            feet[f"fore.{e}"] = (reach + d * claw, fore_up, -38 * claw, 9 * sink - 14 * air)
            feet[f"hind.{e}"] = (push - d * air, hind_up, 40 * air, 40 * air)
        return a.pose(turns, (0, ahead, rise), feet)

    def snarl(t):
        shake = np.sin(2 * np.pi * 9 * t)
        breath = wave(t, 0.1)
        turns = {"hips": rot_x(-1), "chest": rot_x(5 + breath), "neck1": rot_z(3 * wave(t)) @ rot_x(17 + 2 * breath), "neck2": rot_z(5 * wave(t)) @ rot_x(8), "head": rot_z(7 * wave(t)) @ rot_x(-7 + 2 * breath + 0.7 * shake)}
        turns["jaw"] = turns["head"] @ rot_x(23 + 4 * breath + 1.4 * shake)
        ears(turns, 17, 5)
        tail(turns, lambda i: 12 - 4 * i, lambda i: (3 + 7 * i) * wave(t * 2, 0.08 * i))
        return a.pose(turns, (0, 0.03, -0.075 + 0.006 * breath), {k: ((0.05 if k.startswith("fore") else -0.02), 0, 0, 5) for k in FEET})

    def flee(t):
        """The run, low and flat out: ears back, tail tucked, head turned a little to look behind."""
        turns, _ = old["run"][1](t)
        flex = wave(t, 0.08)
        feet = legs(t, {"hind.L": 0.0, "hind.R": 0.07, "fore.L": 0.45, "fore.R": 0.55}, 0.86, 0.18, 0.27, blade=22, curl=70, heel=38)
        turns = {"hips": rot_x(18 * flex), "spine1": rot_x(9 * flex), "spine2": rot_x(-5 * flex), "chest": rot_x(4 - 12 * flex),
                 "neck1": rot_x(17 - 7 * flex), "neck2": rot_z(6) @ rot_x(13), "head": rot_z(12) @ rot_x(5 * flex + 4)}
        turns["jaw"] = turns["head"] @ rot_x(8)
        ears(turns, 36, 8)
        tail(turns, lambda i: -10 - 7 * i + 6 * wave(t, 0.1 * i), lambda i: 4 * wave(t, 0.1 * i))
        return a.pose(turns, (0, 0, -0.085 + 0.05 * wave(t, 0.62)), feet)

    def hit(t):
        """Recoils from fire: head thrown aside, one paw snatched up, then a step back into place."""
        k = lambda *p: keys(t, *p)
        jolt = k((0, 0), (0.14, 1), (0.40, 0.75), (1, 0))
        paw = k((0, 0), (0.12, 1), (0.42, 0.9), (0.66, 0), (1, 0))
        shake = np.sin(t * 30) * k((0, 0), (0.2, 1), (0.8, 0), (1, 0))
        turns = {"hips": rot_z(5 * jolt) @ rot_x(5 * jolt), "spine1": rot_x(2 * jolt), "spine2": rot_z(-5 * jolt) @ rot_x(-4 * jolt), "chest": rot_z(-11 * jolt) @ rot_y(8 * jolt) @ rot_x(-9 * jolt),
                 "neck1": rot_z(-19 * jolt) @ rot_x(-6 * jolt), "neck2": rot_z(-29 * jolt) @ rot_x(-4 * jolt), "head": rot_z(-40 * jolt + 5 * shake) @ rot_y(15 * jolt) @ rot_x(6 * jolt)}
        turns["jaw"] = turns["head"] @ rot_x(24 * jolt)
        ears(turns, 50 * k((0, 0), (0.1, 1), (0.7, 0.9), (1, 0)), 12 * jolt)
        tail(turns, lambda i: 12 * jolt - 3 * i * jolt, lambda i: (8 + 9 * i) * jolt)
        feet = {**STILL, "fore.L": (0.06 * paw, 0.17 * paw, 50 * paw, -10 * paw)}
        return a.pose(turns, (-0.03 * jolt, 0.11 * jolt, -0.09 * jolt), feet)

    def stalk(t):
        """A cat close to its prey: belly low, back level, neck stretched out and the head held dead still, while the shoulder blades rise over it in turn."""
        sway = wave(t)
        feet = legs(t, {"hind.L": 0.0, "fore.L": 0.23, "hind.R": 0.5, "fore.R": 0.73}, 0.36, 0.07, 0.68, blade=20)
        turns = {"hips": rot_z(4 * sway) @ rot_x(-4), "spine1": rot_z(1.5 * sway) @ rot_x(1), "spine2": rot_x(4), "chest": rot_z(-4 * sway) @ rot_x(7),
                 "neck1": rot_z(-1.5 * sway) @ rot_x(33), "neck2": rot_x(25), "head": rot_x(2)}
        turns["jaw"] = turns["head"]
        ears(turns, 6, 0)
        tail(turns, lambda i: 14 - 5 * i, lambda i: (3 + 5 * i) * wave(t, 0.12 * i + 0.2))
        for e, start in (("L", 0.23), ("R", 0.73)):
            # The blade is pushed up while the leg carries, most when the paw is under the shoulder
            turns["move", f"scapula.{e}"] = np.array([0, 0, 0.055 * np.cos(2 * np.pi * (t - start - 0.34)) + 0.030])
        return a.pose(turns, (0.014 * sway, 0, -0.20 + 0.006 * wave(t * 2, 0.1)), feet)

    return {
        "idle": (old["idle"][0], True, old["idle"][1], {}),
        "prowl": (28 / 30, True, stalk, {"speed": 0.36 / 0.68 / (28 / 30)}),
        "run": (old["run"][0], True, old["run"][1], {"speed": 0.78 / 0.30 / old["run"][0]}),
        "crouch": (1.3, False, crouch, {}),
        "lunge": (1.05, False, lunge, {"at": 0.36}),
        "hit": (0.75, False, hit, {}),
        "flee": (14 / 30, True, flee, {"speed": 0.86 / 0.27 / (14 / 30)}),
        "snarl": (2.0, True, snarl, {}),
        "stalk": (old["stalk"][0], True, stalk, {"speed": 0.36 / 0.68 / old["stalk"][0]}),
        "pounce": (old["pounce"][0], True, old["pounce"][1], {}),
    }


def ram(bones):
    a = Animal(bones)
    old = library(gaits.ram_clips, bones)

    def graze(t):
        """Head in the grass: tearing, chewing, and now and then a small step of the muzzle."""
        tear = np.exp(-((t - 0.20) / 0.030) ** 2) + np.exp(-((t - 0.34) / 0.030) ** 2) + np.exp(-((t - 0.70) / 0.030) ** 2)
        side = 7 * wave(t)
        turns = {"hips": rot_x(-1), "spine2": rot_x(2), "chest": rot_x(13), "neck1": rot_z(side * 0.3) @ rot_x(88), "neck2": rot_z(side * 0.7) @ rot_x(108 - 2 * tear), "head": rot_z(side) @ rot_x(42 - 7 * tear)}
        turns["jaw"] = turns["head"] @ rot_z(3 * wave(t * 8)) @ rot_x(5 + 4 * wave(t * 8, 0.25))
        flick = np.exp(-((t - 0.52) / 0.012) ** 2) + np.exp(-((t - 0.57) / 0.012) ** 2)
        turns["ear.L"] = turns["head"] @ rot_y(-22 * flick)
        turns["ear.R"] = turns["head"] @ rot_y(9 * wave(t * 3))
        turns["tail1"] = rot_z(18 * wave(t * 10) * np.exp(-((t - 0.85) / 0.05) ** 2))
        feet = {**STILL, "fore.L": (0.05, 0, 0, 4), "fore.R": (-0.07, 0, 0, -2)}
        return a.pose(turns, (0.004 * wave(t), -0.02, -0.055 + 0.003 * wave(t * 3)), feet)

    def grounded(pose):
        """gaits.py places the knee and lets the cannon bone swing with the forearm, which drags the hoof. Here it stands under the knee and folds with the hoof."""
        def fixed(t):
            turns, offset = pose(t)
            for e in "LR":
                bend = np.degrees(np.arctan2(turns[f"paw.{e}"][2, 1], turns[f"paw.{e}"][1, 1]))
                turns[f"cannon.{e}"] = rot_x(bend * abs(bend) / (abs(bend) + 14))
            return turns, offset
        return fixed

    def still_tail(pose):
        """The short tail sits deep in the wool of the rump, which would flare up with it."""
        return lambda t: (lambda turns, offset: ({k: v for k, v in turns.items() if k != "tail1"}, offset))(*pose(t))

    old = {name: (seconds, grounded(pose)) for name, (seconds, pose) in old.items()}
    return {
        "idle": (old["idle"][0], True, old["idle"][1], {}),
        "graze": (5.0, True, grounded(graze), {}),
        "walk": (old["walk"][0], True, old["walk"][1], {"speed": 0.50 / 0.64 / old["walk"][0]}),
        "leap": (old["leap"][0], True, still_tail(old["leap"][1]), {}),
    }
