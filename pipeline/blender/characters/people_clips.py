"""What the people of the islands do. Same form as kael_clips.py, whose everyday clips they share."""
import numpy as np

from kael_clips import CLIPS as KAEL, IDLE
from motion import both, curve


def gesturing(*beats, seconds, base=IDLE):
    """Standing and moving the upper body through a list of (seconds, pose)."""
    return curve([(0, base), *((t, {**base, **pose}) for t, pose in beats), (seconds, base)], True, seconds, lag={"hand": 0.05, "wrist": 0.1, "head": -0.04})


# Hands in front of the body with open palms
OPEN = both(hand=(0.02, 0.30, -0.30), elbow=(0.55, -0.9, -0.5), aim=(0.75,), point=(-0.05, 0.95, 0.25), palm=(-0.75, 0.1, 0.65), grip=(0.25,))


def talk():
    offer = {**OPEN, "hip": (2, 1, 3), "spine": (2, 1, 3), "head": (3, 2, 4)}
    right = {**OPEN, "handR": (0.10, 0.33, -0.22), "handL": (0.0, 0.25, -0.33), "spine": (3, -2, -7), "head": (5, -2, -4), "pos": (-0.006, 0.006, -0.012)}
    left = {**OPEN, "handL": (0.12, 0.31, -0.24), "handR": (0.02, 0.25, -0.34), "spine": (1, 3, 8), "head": (1, 3, 6), "pos": (0.014, 0.004, -0.012), "shrugL": (6, 2)}
    nod = {"head": (9, 0, 2), "spine": (3, 0, 0), "handL": (0.085, 0.10, -0.44), "handR": (0.085, 0.09, -0.445)}
    return gesturing((0.7, offer), (1.3, right), (1.75, {**right, "handR": (0.09, 0.34, -0.25), "head": (8, -2, -4)}), (2.5, left), (3.0, {**left, "handL": (0.11, 0.32, -0.27)}), (3.8, nod), (4.15, {**nod, "head": (2, 0, 1)}), seconds=5.0)


def listen():
    folded = {"handL": (-0.13, 0.215, -0.215), "handR": (-0.13, 0.245, -0.265), **both(elbow=(0.75, -0.35, -0.8), aim=(0.9,), grip=(0.35,), shrug=(1, 6)),
              "pointL": (-0.97, 0.2, 0.18), "pointR": (-0.97, 0.12, 0.2), "palmL": (-0.1, -1, 0), "palmR": (-0.1, -1, 0), "spine": (-2, -2, -2), "head": (2, 3, 2)}
    base = {**IDLE, **folded}
    breath = {"spine": (-4, -1.8, -2), "head": (0, 4, 3), **both(shrug=(3, 6))}
    return gesturing((1.3, breath), (2.4, {"head": (2, -2, -4), "pos": (-0.008, 0, -0.013)}), (2.8, {"head": (10, -2, -4)}), (3.1, {"head": (3, -2, -3)}), (3.4, {"head": (9, -1, -2)}), (3.8, {"head": (2, 0, 0)}), (4.8, breath), seconds=6.0, base=base)


def wave():
    up = {"handR": (0.24, 0.10, 0.27), "elbowR": (0.9, -0.2, -0.6), "aimR": (0.9,), "pointR": (0.10, 0.1, 1), "palmR": (0, 1, -0.1), "gripR": (0.02,), "shrugR": (12, 0), "spine": (-4, 4, -5), "head": (-6, 2, -3), "pos": (0.014, 0, -0.004)}
    out, back = {**up, "handR": (0.31, 0.09, 0.24), "pointR": (0.45, 0.1, 1)}, {**up, "handR": (0.18, 0.11, 0.285), "pointR": (-0.22, 0.1, 1)}
    return curve([(0, IDLE), (0.42, {**IDLE, **out}), (0.70, {**IDLE, **back}), (0.98, {**IDLE, **out}), (1.26, {**IDLE, **back}), (1.54, {**IDLE, **out}), (2.2, IDLE)], False, 2.2, lag={"wrist": 0.05, "head": -0.03})


def cheer():
    low = {**IDLE, "pos": (0, 0, -0.07), "hip": (6, 0, 0), "spine": (4, 0, 0), "head": (-6, 0, 0), **both(hand=(0.16, 0.24, 0.02), elbow=(0.7, -0.6, -0.7), grip=(0.95,), shrug=(6, 0))}
    high = {**IDLE, "pos": (0, 0, 0.045), "hip": (0, 0, 0), "spine": (-9, 0, 0), "head": (-14, 0, 0), **both(step=(30, 10), grip=(1,), shrug=(22, 0), elbow=(0.9, -0.2, -0.3)), "handL": (0.13, 0.08, 0.43), "handR": (0.10, 0.13, 0.42)}
    other = {**high, "spine": (-8, 3, 7), "head": (-14, 2, 6), "handL": (0.18, 0.05, 0.40), "handR": (0.06, 0.18, 0.40)}
    return curve([(0, low), (0.30, high), (0.62, {**low, "pos": (0.01, 0, -0.055)}), (0.92, other), (1.24, low)], True, 1.24, lag={"hand": 0.04})


def cower():
    a = {**IDLE, "pos": (0, -0.07, -0.30), "hip": (32, 0, 0), "spine": (30, 0, 4), "head": (44, 0, 6), "footL": (0.03, 0.10, 0), "footR": (0.03, -0.14, 0), "stepR": (30, 8), "stepL": (0, 6),
         "handL": (0.03, 0.12, 0.215), "handR": (0.01, 0.16, 0.20), **both(elbow=(0.75, 0.75, -0.5), aim=(0.85,), palm=(-0.35, -0.6, -0.7), grip=(0.3,), shrug=(16, 10)), "pointL": (-0.75, -0.55, 0.35), "pointR": (-0.75, -0.5, 0.35)}
    b = {**a, "pos": (0.006, -0.075, -0.325), "spine": (33, 1, 2), "head": (48, 0, 3)}
    c = {**a, "pos": (-0.006, -0.07, -0.31), "spine": (31, -1, 7), "head": (40, 0, 14)}
    return curve([(0, a), (0.35, b), (0.6, {**b, "pos": (0.003, -0.075, -0.315)}), (1.2, c), (1.5, {**c, "pos": (-0.004, -0.07, -0.322)}), (2.0, a)], True, 2.0, lag={"head": 0.04})


def haul():
    """Hand over hand on a rope that comes from ahead and above."""
    stand = {"footL": (0.03, 0.18, 0), "footR": (0.04, -0.16, 0), "stepL": (0, 4), "stepR": (8, 22), "kneeR": (0.4, 1, 0), "head": (-8, 0, 0)}
    fist = both(aim=(1,), grip=(1,), elbow=(0.75, -0.6, -0.7))
    far, near = (0.0, 0.46, 0.02), (0.03, 0.19, -0.24)
    a = {**stand, **fist, "pos": (0.0, 0.03, -0.10), "hip": (6, 0, 6), "spine": (4, 0, 16), "handR": far, "handL": near, "pointR": (-0.6, 0.75, 0.2), "palmR": (-0.55, -0.35, -0.75), "pointL": (-0.75, 0.55, 0.3), "palmL": (-0.5, -0.45, -0.75)}
    b = {**stand, **fist, "pos": (0.0, -0.06, -0.13), "hip": (-3, 0, -6), "spine": (-6, 0, -14), "handL": far, "handR": near, "pointL": (-0.6, 0.75, 0.2), "palmL": (-0.55, -0.35, -0.75), "pointR": (-0.75, 0.55, 0.3), "palmR": (-0.5, -0.45, -0.75)}
    return curve([(0, a), (0.7, b), (1.4, a)], True, 1.4, lag={"hand": 0.04, "head": 0.03})


def hammer():
    """Working at a bench at hip height."""
    stand = {**IDLE, "footL": (0.02, 0.12, 0), "footR": (0.02, -0.08, 0), "stepL": (0, 4), "stepR": (0, 20), "hip": (12, 0, 0), "spine": (12, 0, 4), "head": (26, 0, -4), "pos": (0, 0.0, -0.05),
             "handL": (-0.05, 0.36, -0.36), "elbowL": (0.8, -0.6, -0.3), "aimL": (0.85,), "pointL": (-0.5, 0.85, -0.2), "palmL": (0, -0.15, -1), "gripL": (0.45,), "gripR": (1,), "aimR": (1,), "elbowR": (0.7, -0.8, -0.3)}
    hit = {**stand, "handR": (0.0, 0.36, -0.30), "pointR": (-0.15, 0.95, -0.25), "palmR": (-1, -0.1, 0), "spine": (15, 1, 9)}
    up = {**stand, "handR": (0.14, 0.24, 0.02), "pointR": (0.0, 0.55, 0.85), "palmR": (-1, 0, 0), "spine": (7, -2, -7), "head": (24, 0, 4), "shrugR": (8, 0)}
    return curve([(0, hit), (0.10, {**hit, "handR": (0.01, 0.35, -0.26)}), (0.46, up), (0.52, up), (0.70, hit)], True, 0.70)


EVERYDAY = {k: KAEL[k] for k in ("idle", "walk", "run")}
VILLAGER = {
    **EVERYDAY,
    "talk": (5.0, True, talk(), {}),
    "listen": (6.0, True, listen(), {}),
    "wave": (2.2, False, wave(), {}),
    "cheer": (1.24, True, cheer(), {}),
    "cower": (2.0, True, cower(), {}),
    "haul": (1.4, True, haul(), {}),
    "hammer": (0.70, True, hammer(), {"at": 0.0}),
}


def horn():
    """The great horn, held in both hands and blown towards the sky."""
    hold = {**IDLE, "handR": (-0.02, 0.27, -0.20), "handL": (0.0, 0.40, -0.17), **both(elbow=(0.7, -0.6, -0.7), aim=(1,), grip=(0.9,), palm=(-0.6, -0.3, -0.7), point=(-0.75, 0.6, 0.2))}
    breath = {**hold, "handR": (-0.10, 0.20, 0.12), "handL": (-0.04, 0.42, 0.17), "spine": (-10, 0, 0), "head": (-10, 0, 0), "pos": (0, -0.01, 0.0), **both(shrug=(10, 4), elbow=(0.9, -0.2, -0.5))}
    blow = {**breath, "handR": (-0.10, 0.19, 0.145), "handL": (-0.04, 0.40, 0.24), "spine": (-13, 0, 0), "head": (-20, 0, 0), "pos": (0, -0.015, -0.01), **both(shrug=(4, 4), elbow=(0.9, -0.2, -0.5))}
    return curve([(0, IDLE), (0.6, hold), (1.2, breath), (1.55, blow), (3.8, {**blow, "spine": (-7, 0, 0), "head": (-16, 0, 0)}), (4.4, hold), (5.2, IDLE)], False, 5.2, lag={"head": 0.03})


RIDER = {**EVERYDAY, **{k: VILLAGER[k] for k in ("talk", "listen", "wave")}, **{k: KAEL[k] for k in ("stagger", "ride", "ride_lean_left", "ride_lean_right", "ride_crouch", "nod", "offer")}}
ELDER = {**EVERYDAY, **{k: VILLAGER[k] for k in ("talk", "listen", "wave", "cower")}, "horn": (5.2, False, horn(), {"at": 1.55})}
