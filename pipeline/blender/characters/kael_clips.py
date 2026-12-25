"""Kael's animation clips. Each entry: seconds, whether it loops, the pose over time, and facts the game needs.

Everything plays in place. `speed` is the ground speed in metres per second at which the feet do not slide, and `at` the moment
something happens (a blow lands, the hook leaves the hand). Clips that do not loop end in the pose they should hold.
In the ride clips the model's origin is the seat; everywhere else it is the ground between the feet.
"""
import numpy as np

from motion import STAND, both, curve

TAU = 2 * np.pi
IDLE = {"pos": (0.012, 0, -0.012), "hip": (1, 1.5, 3), "spine": (-1, -2, -3), "footL": (0.0, 0.03, 0), "footR": (0.0, -0.05, 0), "stepL": (0, 8), "stepR": (0, 14),
        **both(hand=(0.095, 0.05, -0.462), wrist=(6, 0)), "shrugL": (0, 0), "shrugR": (0, 0)}


def eased(q):
    return q * q * (3 - 2 * q)


def swing(a, b, slope, q):
    """From a to b, leaving and arriving at a given speed (per unit of q)."""
    return a * (2 * q ** 3 - 3 * q ** 2 + 1) + b * (3 * q ** 2 - 2 * q ** 3) + slope * ((q ** 3 - 2 * q ** 2 + q) + (q ** 3 - q ** 2))


def line(q, *points):
    """Soft line through (phase, value) points of a cycle."""
    from scipy.interpolate import PchipInterpolator
    x, y = np.array(points, float).T
    return float(PchipInterpolator(np.r_[x - 1, x, x + 1], np.r_[y, y, y])(q % 1))


def footfall(q, front, speed, seconds, duty, pitch, lift):
    """One foot over a cycle that starts when it lands: still on the ground while the body passes, then through the air."""
    q %= 1
    back = front - speed * seconds * duty
    if q < duty:
        ahead = front + (back - front) * q / duty
    else:
        ahead = swing(back, front, -speed * seconds * (1 - duty), (q - duty) / (1 - duty))
    return ahead, (max(line(q, *lift), 0) if q > duty else 0.0), line(q, *pitch)


def walk(seconds=1.0, speed=1.25, front=0.335, far=1.0):
    """far: how much further than at a stroll the body goes along with each step."""
    def pose(t):
        q = t / seconds
        out = {"pos": (0.022 * np.sin(TAU * (q - 0.05)), 0.0, -0.040 * far - 0.017 * far * np.cos(2 * TAU * (q - 0.06))),
               "hip": (3 * far, -3.5 * np.sin(TAU * (q - 0.02)), -7 * far * np.cos(TAU * q)),
               "spine": (1 + 1.2 * np.cos(2 * TAU * (q - 0.1)), 3.5 * np.sin(TAU * (q - 0.04)), 13 * np.cos(TAU * (q - 0.02))),
               "head": (1 + 0.8 * np.cos(2 * TAU * (q - 0.15)), 0.6 * np.sin(TAU * q), 1.2 * np.cos(TAU * q))}
        for s, shift in (("L", 0), ("R", 0.5)):
            ahead, up, pitch = footfall(q - shift, front, speed, seconds, 0.62,
                                        ((0, -17), (0.09, 0), (0.34, 0), (0.50, 20), (0.62, 44), (0.70, 50), (0.84, 12), (0.95, -16)),
                                        ((0.62, 0), (0.70, 0.045), (0.80, 0.055), (0.90, 0.035), (1.0, 0)))
            out[f"foot{s}"], out[f"step{s}"], out[f"knee{s}"] = (-0.045, ahead, up), (pitch, 5), (0.08, 1, 0)
            arm = -np.cos(TAU * (q - shift - 0.03))  # opposite to the leg
            out[f"hand{s}"] = (0.075 - 0.025 * max(arm, 0), 0.055 + 0.175 * far * arm, -0.452 + 0.055 * far ** 2 * max(arm, 0) + 0.012 * min(arm, 0))
            out[f"elbow{s}"], out[f"wrist{s}"] = (0.3, -1, 0), (8 - 7 * np.cos(TAU * (q - shift - 0.13)), 0)
            out[f"shrug{s}"] = (0, 5 * arm)
            out[f"grip{s}"] = (0.3,)
        return out
    return pose


def run(seconds=20 / 30, speed=3.9, front=0.265, duty=0.32):
    def pose(t):
        q = t / seconds
        out = {"pos": (0.012 * np.sin(TAU * (q - 0.02)), 0.0, -0.062 - 0.042 * np.cos(2 * TAU * (q - 0.14))),
               "hip": (11, -4 * np.sin(TAU * (q + 0.02)), -11 * np.cos(TAU * (q - 0.02))),
               "spine": (6 + 2 * np.cos(2 * TAU * (q - 0.2)), 4 * np.sin(TAU * q), 24 * np.cos(TAU * (q - 0.03))),
               "head": (5 + 1.5 * np.cos(2 * TAU * (q - 0.22)), 0, 2.5 * np.cos(TAU * q))}
        for s, shift in (("L", 0), ("R", 0.5)):
            ahead, up, pitch = footfall(q - shift, front, speed, seconds, duty,
                                        ((0, -9), (0.05, 0), (0.15, 2), (0.24, 28), (0.32, 58), (0.44, 88), (0.58, 78), (0.76, 14), (0.92, -8)),
                                        ((0.32, 0), (0.42, 0.14), (0.56, 0.31), (0.72, 0.24), (0.86, 0.10), (1.0, 0)))
            out[f"foot{s}"], out[f"step{s}"], out[f"knee{s}"] = (-0.075, ahead, up), (pitch, 2), (0.05, 1, 0.1)
            arm = -np.cos(TAU * (q - shift - 0.04))
            out[f"hand{s}"] = (0.075 - 0.065 * arm, 0.115 + 0.20 * arm, -0.245 + 0.085 * arm)
            out[f"elbow{s}"], out[f"wrist{s}"] = (0.42, -1, -0.25), (4, 6 * arm)
            out[f"shrug{s}"], out[f"grip{s}"] = (2, 9 * arm), (0.62,)
        return out
    return pose


def idle():
    a = {**IDLE, "head": (0, 0, 2)}
    breath = {"spine": (-3.2, -2.5, -3), **both(shrug=(2.2, -1), hand=(0.10, 0.045, -0.463))}
    shifted = {**IDLE, "pos": (-0.014, 0.004, -0.014), "hip": (1, -1.5, 2), "spine": (-1, 2, -2), "head": (1, 1, -9)}
    return curve([(0, a), (1.4, {**a, **breath, "head": (-1, 0, 5)}), (3.0, shifted), (4.4, {**shifted, **breath, "spine": (-3.2, 2.2, -2), "head": (-0.5, 1, -11)}), (6.0, a)],
                 True, 6.0, lag={"hand": 0.10, "head": 0.05})


CROUCH = {"pos": (0, -0.05, -0.23), "hip": (30, 0, 0), "spine": (14, 0, 0), "head": (8, 0, 0), **both(foot=(0, 0, 0), step=(0, 8), hand=(0.16, -0.24, -0.36), wrist=(0, 0), grip=(0.3,))}
AIR = {"pos": (0, 0, 0.03), "hip": (8, 0, 4), "spine": (4, 0, -8), "head": (6, 0, 0), "hang": (1,),
       "legL": (0.04, 0.30, -0.56), "legR": (0.05, -0.12, -0.70), "toesL": (22,), "toesR": (40,),
       "handL": (0.36, 0.12, 0.05), "handR": (0.33, 0.24, -0.04), **both(elbow=(0.5, -0.7, -0.7), grip=(0.2,), shrug=(8, 0), wrist=(-10, 0))}
FALL = {**AIR, "pos": (0, 0, 0.0), "hip": (12, 0, 3), "spine": (2, 0, -5), "head": (16, 0, 0),
        "legL": (0.06, 0.17, -0.68), "legR": (0.07, -0.13, -0.66), "handL": (0.41, 0.08, 0.10), "handR": (0.40, 0.14, 0.04)}


def jump():
    stand = {**STAND, **both(hand=(0.095, 0.05, -0.462))}
    push = {"pos": (0, 0.03, 0.055), "hip": (6, 0, 0), "spine": (-4, 0, 0), "head": (-8, 0, 0), **both(step=(44, 5), hand=(0.13, 0.36, -0.02), shrug=(10, 0))}
    return curve([(0, stand), (0.15, CROUCH), (0.27, {**stand, **push}), (0.31, {**stand, **push, "hang": (0.0,)}), (0.50, AIR), (0.80, FALL)], False, 0.8, lag={"hand": 0.02})


def fall():
    other = {**FALL, "hip": (13, 2, -2), "spine": (3, -2, 3), "legL": (0.07, 0.10, -0.70), "legR": (0.06, -0.06, -0.69), "handL": (0.40, 0.14, 0.03), "handR": (0.41, 0.06, 0.12)}
    return curve([(0, FALL), (0.55, other), (1.1, FALL)], True, 1.1, lag={"hand": 0.06})


def land():
    touch = {**STAND, "pos": (0, 0, -0.03), "hip": (10, 0, 0), "spine": (2, 0, 0), "head": (12, 0, 0), **both(foot=(0.02, 0, 0), step=(10, 6), hand=(0.36, 0.14, -0.02), elbow=(0.5, -0.7, -0.6), shrug=(6, 0))}
    deep = {"pos": (0, -0.07, -0.30), "hip": (36, 0, 0), "spine": (18, 0, 0), "head": (16, 0, 0), **both(step=(0, 6), hand=(0.22, 0.26, -0.32), elbow=(0.5, -0.8, -0.2), shrug=(0, 6))}
    rise = {"pos": (0, -0.01, -0.06), "hip": (9, 0, 0), "spine": (3, 0, 0), "head": (2, 0, 0), **both(hand=(0.12, 0.10, -0.445), elbow=(0.35, -1, 0))}
    end = {**STAND, **both(foot=(0.02, 0, 0), step=(0, 6), hand=(0.095, 0.05, -0.462))}
    return curve([(0, touch), (0.05, {**both(step=(0, 6)), "pos": (0, -0.01, -0.09)}), (0.17, deep), (0.26, {"pos": (0, -0.07, -0.29)}), (0.58, rise), (0.85, end)],
                 False, 0.85, lag={"hand": 0.04, "head": 0.03})


def glide():
    a = {"pos": (0, 0, 0.0), "hip": (50, 0, 0), "spine": (-6, 0, 0), "head": (12, 0, 0), "hang": (1,), "legL": (0.02, -0.10, -0.74), "legR": (0.0, -0.21, -0.68),
         "toesL": (52,), "toesR": (56,), **both(knee=(0.1, 1, 0), hand=(0.075, 0.375, -0.17), elbow=(0.75, -0.55, -0.55), aim=(1,), point=(-0.12, 0.92, 0.25), palm=(0, 0.25, -1), grip=(0.95,), shrug=(9, 8))}
    b = {**a, "pos": (0.02, 0.01, 0.025), "hip": (48, 2.5, 1), "spine": (-7, -1.5, 0), "head": (10, 1, 3), "legL": (0.03, -0.15, -0.72), "legR": (0.01, -0.15, -0.70)}
    c = {**a, "pos": (-0.02, -0.01, -0.01), "hip": (52, -2.5, -1), "spine": (-5, 1.5, 0), "head": (13, -1, -3), "legL": (0.02, -0.20, -0.69), "legR": (0.0, -0.10, -0.73)}
    return curve([(0, a), (0.9, b), (1.8, {**a, "legL": (0.02, -0.21, -0.68), "legR": (0.0, -0.10, -0.74)}), (2.7, c), (3.6, a)], True, 3.6, lag={"leg": 0.18, "toes": 0.25, "head": 0.08}, smooth=True)


GUARD = {"pos": (0.0, 0.02, -0.075), "hip": (7, 0, -14), "spine": (6, 0, 4), "head": (4, 0, 0), "footL": (0.02, 0.17, 0), "footR": (0.03, -0.17, 0), "stepL": (0, 4), "stepR": (0, 34),
         "kneeL": (0.1, 1, 0), "kneeR": (0.45, 1, 0), "handR": (0.05, 0.36, -0.10), "elbowR": (0.5, -0.5, -1), "aimR": (1,), "pointR": (-0.15, 0.95, 0.20), "palmR": (-1, -0.1, 0), "gripR": (1,),
         "handL": (0.10, 0.27, -0.27), "elbowL": (0.6, -0.8, -0.5), "gripL": (0.45,), "wristL": (0, 0)}


def torch_idle():
    b = {**GUARD, "pos": (0.018, 0.03, -0.085), "spine": (4.5, 1, 7), "head": (3, 0, 5), "handR": (0.06, 0.355, -0.085), "handL": (0.11, 0.26, -0.255), **both(shrug=(2, 0))}
    c = {**GUARD, "pos": (-0.015, 0.012, -0.08), "spine": (6.5, -1, 0), "head": (4, 0, -6), "handR": (0.03, 0.365, -0.09)}
    return curve([(0, GUARD), (0.9, b), (2.0, c), (2.8, GUARD)], True, 2.8, lag={"hand": 0.09, "head": -0.08})


def torch_swing_left():
    back = {"pos": (-0.035, -0.045, -0.095), "hip": (4, 0, -30), "spine": (0, -4, -30), "head": (4, 0, 2), "handR": (0.33, 0.06, 0.10), "elbowR": (0.4, -0.8, -0.7), "pointR": (0.75, 0.45, 0.45), "palmR": (-0.45, 0.9, 0.0),
            "handL": (0.0, 0.36, -0.14), "shrugR": (8, -8)}
    hit = {"pos": (0.03, 0.09, -0.125), "hip": (12, 0, 6), "spine": (10, 2, 16), "head": (5, 0, 4), "handR": (0.05, 0.47, -0.04), "elbowR": (0.7, -0.4, -0.6), "pointR": (-0.1, 1, 0.05), "palmR": (-1, -0.1, 0.0),
           "handL": (0.18, 0.05, -0.32), "shrugR": (4, 14), "stepR": (16, 28)}
    past = {"pos": (0.045, 0.10, -0.13), "hip": (13, 0, 20), "spine": (13, 4, 34), "head": (6, 0, 14), "handR": (-0.27, 0.33, -0.14), "elbowR": (0.9, 0.2, -0.5), "pointR": (-0.95, 0.3, -0.1), "palmR": (-0.3, -0.95, 0.0),
            "handL": (0.23, -0.10, -0.36), "stepR": (24, 26)}
    return curve([(0, GUARD), (0.20, back), (0.25, back), (0.36, hit), (0.46, past), (0.54, {"spine": (12, 3, 32)}), (0.85, GUARD)], False, 0.85, lag={"hip": -0.02, "head": 0.02, "handL": 0.03})


def torch_swing_right():
    back = {"pos": (0.03, -0.02, -0.10), "hip": (8, 0, 14), "spine": (8, 4, 32), "head": (5, 0, 4), "handR": (-0.25, 0.27, 0.02), "elbowR": (0.9, 0.1, -0.5), "pointR": (-0.85, 0.35, 0.40), "palmR": (-0.35, -0.95, 0.0),
            "handL": (0.20, 0.0, -0.34), "shrugR": (4, 14)}
    hit = {"pos": (0.0, 0.07, -0.12), "hip": (11, 0, -12), "spine": (8, -1, -6), "head": (5, 0, -2), "handR": (0.10, 0.475, -0.02), "elbowR": (0.7, -0.3, -0.7), "pointR": (0.0, 1, 0.05), "palmR": (-1, 0.0, 0.0),
           "handL": (0.10, 0.22, -0.27), "shrugR": (5, 6)}
    past = {"pos": (-0.04, 0.03, -0.115), "hip": (7, 0, -34), "spine": (4, -5, -32), "head": (5, 0, -14), "handR": (0.40, 0.20, -0.06), "elbowR": (0.4, -0.7, -0.7), "pointR": (0.9, 0.4, 0.0), "palmR": (-0.4, 0.9, 0.0),
            "handL": (0.02, 0.34, -0.20)}
    return curve([(0, GUARD), (0.20, back), (0.25, back), (0.36, hit), (0.46, past), (0.54, {"spine": (4, -4, -30)}), (0.85, GUARD)], False, 0.85, lag={"hip": -0.02, "head": 0.02, "handL": 0.03})


def stagger():
    struck = {"pos": (-0.02, -0.09, -0.05), "hip": (-6, -2, -12), "spine": (-17, -5, -20), "head": (14, -4, -14), "handL": (0.34, 0.25, -0.12), "handR": (0.38, 0.10, -0.12), **both(elbow=(0.6, -0.8, -0.4), grip=(0.1,), shrug=(10, 0)),
              "footR": (0.03, -0.13, 0.07), "stepR": (10, 14)}
    caught = {"pos": (-0.02, -0.19, -0.13), "hip": (8, -2, -14), "spine": (6, -3, -8), "head": (2, 0, -4), "footR": (0.06, -0.36, 0), "stepR": (4, 22), "stepL": (0, 8), "handL": (0.22, 0.32, -0.25), "handR": (0.30, 0.16, -0.30), **both(shrug=(3, 0))}
    lift = {"pos": (0.022, -0.05, -0.05), "hip": (6, 1, -4), "spine": (4, 0, -3), "head": (2, 0, 0), "footR": (0.03, -0.19, 0.05), "stepR": (26, 16), "handL": (0.13, 0.14, -0.42), "handR": (0.15, 0.10, -0.42)}
    return curve([(0, IDLE), (0.13, struck), (0.32, caught), (0.55, {**caught, "pos": (-0.01, -0.17, -0.14), "spine": (9, -2, -6)}), (0.62, {"footR": (0.06, -0.36, 0), "stepR": (18, 22), "pos": (0.0, -0.14, -0.11)}), (0.80, lift),
                  (0.95, {"footR": IDLE["footR"], "stepR": IDLE["stepR"], "pos": (0.01, -0.02, -0.03)}), (1.2, IDLE)], False, 1.2, lag={"head": 0.045, "hand": 0.03})


def reach():
    ready = {"pos": (0, -0.03, -0.09), "hip": (16, 0, 0), "spine": (6, 0, 4), "head": (20, 0, -4), "handR": (0.10, 0.22, -0.36)}
    low = {"pos": (0.0, -0.09, -0.28), "hip": (47, 0, 8), "spine": (22, -3, 16), "head": (52, 0, -2), "handR": (0.0, 0.40, -0.27), "elbowR": (0.7, -0.6, -0.2), "aimR": (0.8,), "pointR": (-0.1, 0.85, -0.45), "palmR": (-0.55, -0.35, -0.8), "gripR": (0.05,),
           "handL": (0.13, -0.02, -0.40), "elbowL": (0.6, -0.8, 0), "shrugR": (0, 12)}
    taken = {**{k: v for k, v in low.items()}, "gripR": (0.7,), "handR": (0.0, 0.41, -0.275), "head": (50, 0, -3)}
    up = {"pos": (0.01, -0.02, -0.06), "hip": (10, 0, 2), "spine": (4, 0, 2), "head": (12, 0, -2), "handR": (0.02, 0.30, -0.24), "aimR": (0.4,), "handL": (0.10, 0.05, -0.45), "gripR": (0.7,)}
    feet = {k: IDLE[k] for k in ("footL", "footR", "stepL", "stepR")}
    return curve([(0, IDLE), (0.22, {**ready, **feet}), (0.62, low), (0.70, {"gripR": (0.05,)}), (0.84, taken), (0.98, taken), (1.35, up), (1.7, IDLE)], False, 1.7, lag={"head": -0.05, "handR": 0.03})


def kneel():
    start = {**IDLE}
    step = {"pos": (0.03, 0.05, -0.10), "hip": (8, 0, 0), "spine": (4, 0, 0), "head": (14, 0, 0), "footL": (0.0, 0.20, 0.06), "stepL": (-4, 4), "stepR": (12, 6)}
    plant = {"pos": (0.02, 0.09, -0.16), "footL": (0.01, 0.36, 0), "stepL": (0, 4), "stepR": (34, 4), "hip": (14, 0, 0), "spine": (6, 0, 0), "handL": (0.10, 0.26, -0.38), "footR": IDLE["footR"]}
    down = {"pos": (0.015, 0.07, -0.425), "hip": (9, 0, -3), "spine": (12, 0, 4), "head": (26, 0, 0), "footL": (0.01, 0.36, 0), "stepL": (0, 4), "footR": (-0.01, -0.36, 0), "stepR": (72, 0), "kneeR": (0.05, 1, -0.6),
            "handL": (0.0, 0.37, -0.30), "elbowL": (0.8, -0.7, -0.1), "wristL": (20, 0), "gripL": (0.25,), "handR": (0.10, 0.08, -0.45), "gripR": (0.3,)}
    slid = {"footR": (-0.01, -0.20, 0.0), "stepR": (62, 2), "pos": (0.02, 0.09, -0.31), "hip": (16, 0, -2), "spine": (8, 0, 2)}
    return curve([(0, start), (0.22, step), (0.40, plant), (0.66, slid), (0.92, {**down, "pos": (0.015, 0.065, -0.435), "spine": (15, 0, 4)}), (1.25, down)], False, 1.25, lag={"handL": 0.05, "head": 0.03})


def kneel_offer():
    """From where kneel ends: the right hand comes round and holds out something small on the open palm, low and well ahead."""
    down = kneel()(9)
    out = {"hip": (15, 0, 8), "spine": (17, 0, 12), "head": (20, 0, -10), "pos": (0.015, 0.03, -0.425), "shrugR": (2, 14), "handR": (-0.02, 0.44, -0.23), "elbowR": (0.5, -0.5, -1.0), "aimR": (1,),
           "pointR": (-0.1, 0.96, 0.12), "palmR": (-0.25, 0.10, 0.96), "gripR": (0.18,)}
    turn = {"hip": (12, 0, 3), "spine": (15, 0, 6), "handR": (0.12, 0.28, -0.36), "elbowR": (0.7, -0.8, -0.6), "aimR": (0.6,), "pointR": (0.0, 0.8, -0.5), "palmR": (-0.7, 0.1, 0.6), "gripR": (0.3,)}
    return curve([(0, down), (0.32, turn), (0.75, {**out, "handR": (-0.02, 0.45, -0.22)}), (1.0, out)], False, 1.0, lag={"head": -0.05})


def kneel_throw():
    """From what kneel_offer ends in: a dip of the open hand, a short toss, and back to what kneel ends in."""
    out = kneel_offer()(9)
    dip = {"handR": (0.03, 0.33, -0.36), "pointR": (-0.05, 0.98, -0.18), "spine": (20, 0, 9), "pos": (0.015, 0.02, -0.435), "gripR": (0.3,)}
    toss = {"handR": (0.0, 0.46, -0.06), "pointR": (-0.05, 0.78, 0.62), "palmR": (-0.2, -0.6, 0.78), "spine": (13, 0, 14), "head": (14, 0, -8), "pos": (0.015, 0.05, -0.42), "gripR": (0.05,), "shrugR": (6, 14)}
    after = {**toss, "handR": (0.03, 0.38, 0.08), "pointR": (0.0, 0.55, 0.84), "head": (10, 0, -6)}
    return curve([(0, out), (0.22, dip), (0.42, toss), (0.58, after), (0.78, after), (1.35, kneel()(9))], False, 1.35, lag={"head": -0.03})


def still(*beats, seconds, loop=False):
    """Standing: from IDLE through (seconds, pose) beats and back to it."""
    return curve([(0, IDLE), *((t, {**IDLE, **pose}) for t, pose in beats), (seconds, IDLE)], loop, seconds, lag={"hand": 0.05, "wrist": 0.08, "head": -0.04})


def talk():
    """Small and low, for a talk at arm's length: one hand opens, then the other, then a shrug."""
    palm = lambda s, **more: {f"elbow{s}": (0.35, -1, -0.5), f"aim{s}": (0.55,), f"point{s}": (0.0, 0.95, -0.1), f"palm{s}": (-0.8, 0.0, 0.6), f"grip{s}": (0.22,), **{f"{k}{s}": v for k, v in more.items()}}
    right = {**palm("R", hand=(0.07, 0.22, -0.36)), "spine": (1, -2, -5), "head": (4, 0, -3)}
    left = {**palm("L", hand=(0.08, 0.20, -0.37)), "spine": (0, 0, 2), "head": (1, 3, 4), "pos": (-0.006, 0, -0.012)}
    both_ = {**palm("L", hand=(0.13, 0.18, -0.38)), **palm("R", hand=(0.13, 0.18, -0.38)), **both(shrug=(7, 0)), "head": (3, -5, 0)}
    return still((0.7, right), (1.25, {**right, "handR": (0.10, 0.24, -0.34), "head": (7, 0, -3)}), (2.1, {"head": (2, 0, 0)}), (2.9, left), (3.4, {**left, "handL": (0.11, 0.22, -0.35), "head": (5, 3, 4)}), (4.2, both_), (4.6, both_), seconds=5.6, loop=True)


def nod():
    return still((0.22, {"head": (-3, 0, 0)}), (0.50, {"head": (22, 0, 0), "spine": (3, -2, -3)}), (0.76, {"head": (2, 0, 0)}), (1.0, {"head": (14, 0, 0)}), seconds=1.4)


PALM_UP = {"elbowR": (0.35, -0.8, -0.8), "aimR": (1,), "pointR": (-0.08, 0.99, 0.05), "palmR": (-0.10, -0.03, 0.99), "gripR": (0.06,)}


def offer():
    """The arm goes out with the palm open and flat, and stays out."""
    out = {**PALM_UP, "handR": (0.0, 0.45, -0.16), "spine": (5, 0, 12), "hip": (4, 0, 4), "head": (6, 0, -8), "shrugR": (2, 14), "pos": (0.0, 0.03, -0.022)}
    lift = {**PALM_UP, "handR": (0.09, 0.27, -0.33), "aimR": (0.7,), "spine": (2, 0, 4), "head": (8, 0, -3)}
    return curve([(0, IDLE), (0.35, {**IDLE, **lift}), (0.80, {**IDLE, **out, "handR": (0.0, 0.46, -0.15)}), (1.1, {**IDLE, **out})], False, 1.1, lag={"head": -0.04})


def throw():
    """Underarm, easy and high, as to somebody who catches with the mouth."""
    feet = {"footL": (0.0, 0.17, 0), "footR": (0.0, -0.13, 0), "stepL": (0, 6), "stepR": (10, 18)}
    back = {**feet, "pos": (0, -0.04, -0.085), "hip": (10, 0, -10), "spine": (8, -3, -14), "head": (-6, 0, 10), "handR": (0.10, -0.26, -0.40), "elbowR": (0.2, -1, 0.2), "aimR": (0.8,), "pointR": (0, -0.45, -0.9), "palmR": (-0.2, 0.9, -0.4), "gripR": (0.8,), "shrugR": (0, -10), "handL": (0.08, 0.20, -0.42)}
    go = {**feet, "pos": (0, 0.09, -0.04), "hip": (3, 0, 6), "spine": (1, 2, 10), "head": (-10, 0, -4), "handR": (0.03, 0.40, -0.12), "elbowR": (0.4, -0.7, -0.6), "aimR": (0.9,), "pointR": (0, 0.85, 0.5), "palmR": (-0.1, -0.5, 0.85), "gripR": (0.1,), "shrugR": (6, 12), "stepR": (26, 18)}
    after = {**go, "pos": (0, 0.10, -0.03), "spine": (-3, 2, 13), "head": (-15, 0, -5), "handR": (0.05, 0.33, 0.13), "pointR": (0, 0.6, 0.8), "shrugR": (14, 10), "stepR": (32, 18)}
    return curve([(0, IDLE), (0.42, {**IDLE, **back}), (0.68, {**IDLE, **go}), (0.86, {**IDLE, **after}), (1.10, {**IDLE, **after}), (1.6, IDLE)], False, 1.6, lag={"hip": -0.03, "handR": 0.02})


LOW = {"pos": (0.0, -0.10, -0.46), "hip": (50, 0, 5), "spine": (24, -4, 12), "head": (40, 0, -4), "footL": (0.01, 0.17, 0), "footR": (0.01, -0.15, 0), "stepL": (0, 6), "stepR": (34, 12), "handR": (0.02, 0.47, -0.08), "elbowR": (0.7, -0.3, -0.5),
       "aimR": (0.9,), "pointR": (-0.1, 0.95, -0.1), "palmR": (-0.8, -0.1, -0.5), "handL": (0.06, 0.25, -0.30), "elbowL": (0.7, -0.8, 0), "aimL": (0.5,), "pointL": (-0.3, 0.8, -0.5), "palmL": (-0.4, -0.2, -0.9)}
CARRY = {"handR": (0.03, 0.27, -0.27), "elbowR": (0.45, -0.9, -0.3), "aimR": (0.8,), "pointR": (-0.35, 0.9, 0.1), "palmR": (-0.6, -0.1, 0.75), "gripR": (0.75,), "head": (7, 0, -4)}


def pick_up():
    """Down on bent knees to something small, and up with it held before the belt."""
    down = {**LOW, "gripR": (0.05,)}
    return curve([(0, IDLE), (0.55, {**IDLE, **down}), (0.66, {**IDLE, **down}), (0.82, {**IDLE, **LOW, "gripR": (0.75,)}), (0.92, {**IDLE, **LOW, "gripR": (0.75,)}), (1.6, {**IDLE, **CARRY})], False, 1.6, lag={"head": -0.05, "handR": 0.03})


def put_down():
    """The other way round, from what pick_up ends in."""
    down = {**LOW, "gripR": (0.75,)}
    return curve([(0, {**IDLE, **CARRY}), (0.65, {**IDLE, **down}), (0.76, {**IDLE, **down}), (0.92, {**IDLE, **LOW, "gripR": (0.05,)}), (1.02, {**IDLE, **LOW, "gripR": (0.05,)}), (1.65, IDLE)], False, 1.65, lag={"head": -0.05, "handR": 0.03})


def touch():
    """A hand laid on a dragon's neck at the height of her chest, stroking slowly. The first second brings it there; the clip then goes round from 1 s to its end."""
    there = {"pos": (0.0, 0.05, -0.03), "hip": (5, 0, 4), "spine": (3, 0, 12), "head": (4, -5, -6), "handR": (0.02, 0.44, 0.0), "elbowR": (0.7, -0.5, -0.7), "aimR": (1,), "pointR": (-0.35, 0.35, 0.88), "palmR": (-0.15, 0.97, -0.3), "gripR": (0.03,), "shrugR": (5, 14)}
    along = {**there, "handR": (0.13, 0.42, -0.07), "pointR": (-0.15, 0.4, 0.9), "spine": (4, 0, 8), "head": (8, -7, -9), "pos": (-0.006, 0.05, -0.035)}
    near = {**there, "handR": (0.06, 0.30, -0.12), "head": (3, -2, -4), "spine": (2, 0, 6)}
    return curve([(0, IDLE), (0.5, {**IDLE, **near}), (1.0, {**IDLE, **there}), (2.2, {**IDLE, **along}), (2.6, {**IDLE, **along}), (3.6, {**IDLE, **there}), (4.0, {**IDLE, **there})], False, 4.0, lag={"head": 0.05})


def hook_throw():
    ready = {**GUARD, "hip": (3, 0, -20), "handR": (0.12, 0.24, -0.26), "aimR": (0.6,)}
    wind = {"pos": (-0.05, -0.12, -0.11), "hip": (-3, -3, -44), "spine": (-12, -8, -34), "head": (-14, 0, -4), "handR": (0.28, -0.14, 0.16), "elbowR": (0.8, -0.6, -0.4), "pointR": (0.35, -0.55, 0.75), "palmR": (-0.4, 0.7, 0.6), "aimR": (0.7,),
            "handL": (0.02, 0.44, 0.10), "gripL": (0.1,), "shrugR": (12, -8), "stepL": (-8, 4)}
    release = {"pos": (0.02, 0.12, -0.085), "hip": (11, 2, 4), "spine": (8, 4, 20), "head": (-16, 0, 0), "handR": (0.02, 0.34, 0.33), "elbowR": (0.8, 0.0, -0.5), "pointR": (0.0, 0.75, 0.65), "palmR": (-0.1, 0.65, -0.75), "gripR": (0.1,),
               "handL": (0.20, 0.06, -0.30), "shrugR": (16, 14), "stepL": (0, 4), "stepR": (30, 24)}
    follow = {"pos": (0.035, 0.15, -0.13), "hip": (19, 2, 16), "spine": (18, 4, 32), "head": (-10, 0, 4), "handR": (-0.12, 0.42, -0.14), "elbowR": (0.9, -0.1, -0.3), "pointR": (-0.4, 0.8, -0.5), "palmR": (-0.6, -0.2, -0.8),
              "handL": (0.24, -0.10, -0.36), "stepR": (44, 22), "shrugR": (4, 14)}
    return curve([(0, ready), (0.38, wind), (0.46, wind), (0.62, release), (0.78, follow), (0.90, {"spine": (17, 4, 30)}), (1.35, ready)], False, 1.35, lag={"hip": -0.03, "head": 0.0, "handL": 0.03})


SEAT = -0.805  # puts the hip joints a hand's width above the saddle
# Hands and feet fit gear.py: the horn is 0.23 m ahead of the seat, the stirrups hang ahead of the wing roots
RIDE = {"pos": (0, 0.03, SEAT), "hip": (16, 0, 0), "spine": (20, 0, 0), "head": (10, 0, 0), "hang": (1,), "world": (1,),
        **both(leg=(0.37, 0.19, -0.56), knee=(0.75, 1, 0.35), toes=(-4,), hand=(0.055, 0.17, 0.185), elbow=(0.95, -0.5, -0.35), aim=(1,), point=(-0.45, 0.85, -0.25), palm=(-0.45, -0.25, -0.85), grip=(0.95,), shrug=(2, 8))}


def ride(change=None, sway=1.0):
    a = {**RIDE, **(change or {})}
    moved = lambda **by: {k: tuple(np.add(a[k], v)) for k, v in by.items()}
    up = {**a, **moved(pos=(0, 0.004, 0.022 * sway), hip=(-3 * sway, 0, 0), spine=(3.5 * sway, 0, 0), head=(-1, 0, 0), legL=(0, 0, -0.018), legR=(0, 0, -0.018))}
    down = {**a, **moved(pos=(0, -0.004, -0.006 * sway), hip=(2.5 * sway, 0, 0), spine=(-2 * sway, 0, 0), head=(1.5, 0, 0), legL=(0, 0.012, 0.012), legR=(0, 0.012, 0.012))}
    return curve([(0, a), (0.6, up), (1.2, a), (1.8, down), (2.4, a)], True, 2.4, lag={"spine": 0.08, "head": 0.16, "leg": 0.06}, smooth=True)


def lean(side):
    by = {"pos": (0.035 * side, 0.03, SEAT), "hip": (18, 11 * side, 6 * side), "spine": (20, 15 * side, 9 * side), "head": (10, 9 * side, 20 * side)}
    inside, outside = ("L", "R") if side > 0 else ("R", "L")
    by |= {f"elbow{inside}": (0.9, -0.5, -0.8), f"elbow{outside}": (0.9, -0.5, 0.0)}
    return ride(by, 0.8)


CLIPS = {
    "idle": (6.0, True, idle(), {}),
    # As fast as the game lets Kael go, near enough: played much faster than they were made, these look like scuttling
    "walk": (28 / 30, True, walk(28 / 30, 1.75, 0.44, 1.28), {"speed": 1.75}),
    "run": (0.64, True, run(0.64, 4.7, 0.31, 0.29), {"speed": 4.7}),
    "jump": (0.8, False, jump(), {"at": 0.29}),
    "fall": (1.1, True, fall(), {}),
    "land": (0.85, False, land(), {}),
    "glide": (3.6, True, glide(), {}),
    "torch_idle": (2.8, True, torch_idle(), {}),
    "torch_swing_left": (0.85, False, torch_swing_left(), {"at": 0.36}),
    "torch_swing_right": (0.85, False, torch_swing_right(), {"at": 0.36}),
    "stagger": (1.2, False, stagger(), {}),
    "reach": (1.7, False, reach(), {"at": 0.84}),
    "kneel": (1.25, False, kneel(), {}),
    "kneel_offer": (1.0, False, kneel_offer(), {}),
    "kneel_throw": (1.35, False, kneel_throw(), {"at": 0.42}),
    "talk": (5.6, True, talk(), {}),
    "nod": (1.4, False, nod(), {}),
    "offer": (1.1, False, offer(), {}),
    "throw": (1.6, False, throw(), {"at": 0.70}),
    "pick_up": (1.6, False, pick_up(), {"at": 0.82}),
    "put_down": (1.65, False, put_down(), {"at": 0.92}),
    "touch": (4.0, False, touch(), {"at": 1.0}),
    "hook_throw": (1.35, False, hook_throw(), {"at": 0.62}),
    "ride": (2.4, True, ride(), {}),
    "ride_lean_left": (2.4, True, lean(1), {}),
    "ride_lean_right": (2.4, True, lean(-1), {}),
    "ride_crouch": (2.4, True, ride({"hip": (32, 0, 0), "spine": (32, 0, 0), "head": (16, 0, 0), "pos": (0, -0.05, SEAT + 0.05), **both(elbow=(1.0, -0.2, -0.2))}, 0.6), {}),
}
GROUNDED = ("idle", "walk", "run", "land", "torch_idle", "torch_swing_left", "torch_swing_right", "stagger", "reach", "kneel", "kneel_offer", "kneel_throw", "talk", "nod", "offer", "throw", "pick_up", "put_down", "touch", "hook_throw")
