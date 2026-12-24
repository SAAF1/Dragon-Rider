"""Skeleton, skin weights, growth stages and gear sockets for a dragon. Bone names follow docs/ASSET_PIPELINE_GUIDE.md.

Everything is worked out for the +x (left) side and mirrored: names ending in _L become _R.
"""
import numpy as np

from dragon_skin import smoothstep

TUBE = ["head", "neck_04", "neck_03", "neck_02", "neck_01", "spine_04", "spine_03", "spine_02", "spine_01", "pelvis", *[f"tail_0{i}" for i in range(1, 9)]]
TUBE_X = [414, 430, 446, 463, 484, 510, 537, 563, 590, 610, 650, 686, 720, 754, 788, 820, 862]  # joints, in side-view pixels
ARM = ["wing_shoulder_L", "wing_elbow_L", "wing_wrist_L"]
LEGS = {
    "foreleg": (["leg_front_L", "leg_front_lower_L", "leg_front_foot_L"], (0, 1, 3), "forefoot", "talon_front"),
    "hindleg": (["leg_rear_L", "leg_rear_lower_L", "leg_rear_hock_L", "leg_rear_foot_L"], (0, 1, 2, 3), "hindfoot", "talon_rear"),
}

# How each growth stage differs from tier 1. `bones` are uniform scales the game sets on bones, `size` scales the whole dragon,
# and the shape key of the same name reshapes the surface. Bones carry the proportions so that joints stay in the right place.
STAGES = {
    "stage_0_hatchling": {"size": 0.085, "bones": {"head": 1.85, "neck_01": 0.92, "wing_shoulder_L": 0.52, "wing_shoulder_R": 0.52, "tail_01": 0.80}},
    "tier_1_scout": {"size": 1.0, "bones": {}},
    "tier_2_soarer": {"size": 1.12, "bones": {"wing_shoulder_L": 1.25, "wing_shoulder_R": 1.25}},
    "tier_3_storm_apex": {"size": 1.25, "bones": {"wing_shoulder_L": 1.25, "wing_shoulder_R": 1.25, "head": 0.96}},
}


def chain(s, joints, blend):
    """Weights for a row of bones along s, handing over smoothly at each joint. Shape (points, bones)."""
    passed = np.stack([smoothstep(j - b, j + b, s) for j, b in zip(joints, blend)], 1)
    one, zero = np.ones((len(s), 1)), np.zeros((len(s), 1))
    return np.hstack([one, passed]) - np.hstack([passed, zero])


def along(p, points):
    """Distance along a polyline of the nearest point on it, and the running length at each corner."""
    length = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
    best, at = np.full(len(p), np.inf), np.zeros(len(p))
    for a, b, start in zip(points, points[1:], length):
        ab = b - a
        t = np.clip((p - a) @ ab / (ab @ ab), 0, 1)
        d = np.linalg.norm(p - a - t[:, None] * ab, axis=1)
        closer = d < best
        best[closer], at[closer] = d[closer], (start + t * np.linalg.norm(ab))[closer]
    return at, length


class Rig:
    def __init__(self, dragon):
        self.d = d = dragon
        side = d.s.side
        x = d.spine[:, 1] / d.s.k + d.t["side_feet_centre"]
        centre = lambda px: np.array([0, *[np.interp(px, x, d.spine[:, c]) for c in (1, 2)]])
        self.centre = centre
        self.tube_arc = np.interp(TUBE_X, x, d.arc)
        shoulder, elbow, wrist = d.wing_joints()
        self.arm_path = np.array([shoulder + np.array([-12, -2, -6]) * d.s.k, shoulder, elbow, wrist])

        bones = {"root": ((0, 0, 0), (0, 0, 0.3), None), "pelvis": (centre(610), centre(590), "root")}

        def row(names, points, parent):
            for name, a, b in zip(names, points, points[1:]):
                bones[name] = (a, b, parent)
                parent = name

        row(["spine_01", "spine_02", "spine_03", "spine_04", "neck_01", "neck_02", "neck_03", "neck_04"], [centre(p) for p in (590, 563, 537, 510, 484, 463, 446, 430, 414)], "pelvis")
        row([f"tail_0{i}" for i in range(1, 9)], [centre(p) for p in (610, 650, 686, 720, 754, 788, 820, 862, 912)], "pelvis")
        bones["head"] = (centre(414), side(368, 574), "neck_04")
        bones["jaw"] = (side(407, 574), side(368, 589), "head")
        eye, r = d.eyeball
        bones["eyelid_L"] = (eye, eye + d.eye_axes()[1] * r * 2, "head")  # turning about its own length closes the lid
        row(ARM[:2], [shoulder, elbow, wrist], "spine_04")
        fingers = d.fingers()
        bones["wing_wrist_L"] = (wrist, wrist + (fingers[1][-1] - wrist) * 0.08, "wing_elbow_L")
        for i, f in enumerate(fingers):
            bones[f"wing_finger_{i + 1}_L"] = (f[0], f[-1], "wing_wrist_L")
        for region, (names, at, foot, talon) in LEGS.items():
            joints = [side(*d.t[region][i][:3]) for i in at] + [side(*d.t[foot][1][:3])]
            row(names, joints, "spine_04" if region == "foreleg" else "pelvis")
            for i, toe in enumerate(d.toes(foot)):
                bones[f"{talon}_{i + 1}_L"] = (toe[1], toe[-1], names[-1])
        for name in [n for n in bones if n.endswith("_L")]:
            a, b, parent = bones[name]
            flip = np.array([-1, 1, 1])
            bones[name[:-2] + "_R"] = (np.array(a) * flip, np.array(b) * flip, parent[:-2] + "_R" if parent.endswith("_L") else parent)
        self.bones = bones
        self.names = list(bones)
        self.column = {n: i for i, n in enumerate(self.names)}
        swap = lambda n: n[:-2] + {"_L": "_R", "_R": "_L"}.get(n[-2:], n[-2:])
        self.mirror = np.array([self.column[swap(n)] for n in self.names])

    # Weights --------------------------------------------------------------------------------------------------------

    def blank(self, p):
        return np.zeros((len(p), len(self.names)))

    def put(self, out, names, weights, scale=1.0):
        for i, n in enumerate(names):
            out[:, self.column[n]] += weights[:, i] * scale

    def tube(self, p):
        out = self.blank(p)
        gaps = np.diff(np.r_[self.tube_arc[0] - 0.2, self.tube_arc, self.tube_arc[-1] + 0.5])
        self.put(out, TUBE, chain(self.d.arc_at(p), self.tube_arc, 0.45 * np.minimum(gaps[:-1], gaps[1:])))
        return out

    def arm(self, p):
        out = self.blank(p)
        s, length = along(p, self.arm_path)
        self.put(out, ARM, chain(s, [length[2], length[3] - 0.02], [0.13, 0.05]))
        return out

    def leg(self, p, region):
        names, at, foot, talon = LEGS[region]
        out = self.blank(p)
        points = np.array([self.d.s.side(*self.d.t[region][i][:3]) for i in at] + [self.d.s.side(*self.d.t[foot][1][:3])])
        s, length = along(p, points)
        self.put(out, names, chain(s, length[1:-1], [0.10, 0.07, 0.05][:len(names) - 1]))
        # Toes take over from the foot past the first knuckle
        toes = self.d.toes(foot)
        reach = np.stack([np.linalg.norm(p[:, None] - np.linspace(t[1], t[-1], 8)[None], axis=2).min(1) for t in toes], 1)
        nearest = reach.argmin(1)
        for i, toe in enumerate(toes):
            way = toe[-1] - toe[1]
            f = (p - toe[1]) @ way / (way @ way)
            w = smoothstep(-0.15, 0.30, f) * (nearest == i) * (reach[:, i] < 0.11)
            moved = out[:, self.column[names[-1]]] * w
            out[:, self.column[names[-1]]] -= moved
            out[:, self.column[f"{talon}_{i + 1}_L"]] += moved
        return out

    def body(self, p):
        """Weights for points on or near the skin, x >= 0."""
        d = self.d.regions(p)
        share = {k: np.exp(-np.clip(v, 0, None) / 0.035) for k, v in d.items()}
        total = sum(share.values())
        out = self.tube(p) * (share["tube"] / total)[:, None]
        out += self.arm(p) * (share["arm"] / total)[:, None]
        for region in LEGS:
            out += self.leg(p, region) * (share[region] / total)[:, None]
        head = self.column["head"]
        out[:, head] += (share["head"] + share["jaw"]) / total
        # Below the mouth line belongs to the jaw: a clean cut at the lips, fading out behind the corner of the mouth
        m = self.d.mouth
        corner = m[-1, 1]
        line = np.interp(p[:, 1], m[:, 1], m[:, 2])
        jaw = np.where(p[:, 1] < corner, p[:, 2] < line, smoothstep(corner + 0.20, corner, p[:, 1]) * smoothstep(line + 0.03, line - 0.10, p[:, 2]))
        self_jaw = out[:, head] * jaw
        out[:, head] -= self_jaw
        out[:, self.column["jaw"]] += self_jaw
        return out

    def only(self, p, name):
        out = self.blank(p)
        out[:, self.column[name]] = 1
        return out

    def sheet(self, s):
        """Wing skin is stretched between the bones on its two edges."""
        v, name, across = s.get("bind", s["v"]), s["name"].replace("_under", ""), s["across"]
        if name in ("fin", "sail"):
            return self.tube(v)
        if name == "frill":
            return self.only(v, "head")
        if s["a"] == "lead":
            return self.arm(v)
        row = len(np.unique(across))
        a = self.only(v, f"wing_{s['a'][:-1]}_{s['a'][-1]}_L")
        if s["b"] == "inner":
            edge = v[row - 1::row]
            attach = self.arm(edge)
            on_body = smoothstep(self.arm_path[1][0] + 0.05, self.arm_path[1][0] - 0.10, edge[:, 0])[:, None]
            b = np.repeat(attach * (1 - on_body) + self.tube(edge) * on_body, row, 0)
        else:
            b = self.only(v, f"wing_{s['b'][:-1]}_{s['b'][-1]}_L")
        return a * (1 - across)[:, None] + b * across[:, None]

    @staticmethod
    def trimmed(w):
        """At most four bones per vertex, as the game's skinning expects."""
        cut = np.sort(w, 1)[:, -4][:, None]
        w = np.where(w >= np.maximum(cut, 0.004), w, 0)
        return w / w.sum(1, keepdims=True)

    # Growth ---------------------------------------------------------------------------------------------------------

    def growth(self, stage, p, base, kind_part, w):
        """Where each point moves to in a growth stage. base is the root of the horn or spine the point belongs to, if any."""
        d, c = self.d, self.column
        out = p.copy()
        spike = np.isfinite(base[:, 0])
        grow = np.ones(len(p))
        horn, spine, blade = (kind_part == n for n in ("horn", "spine", "blade"))
        sizes = {"stage_0_hatchling": (0.42, 0.45, 0.8), "tier_1_scout": (1, 1, 1), "tier_2_soarer": (1.15, 1.25, 1.35), "tier_3_storm_apex": (1.32, 1.85, 1.55)}
        for mask, g in zip((horn, spine, blade), sizes[stage]):
            grow[mask] = g
        out[spike] = base[spike] + (p[spike] - base[spike]) * grow[spike, None]

        fin = {"stage_0_hatchling": 0.75, "tier_2_soarer": 1.45, "tier_3_storm_apex": 1.6}.get(stage, 1)
        on_fin = kind_part == "fin"
        out[on_fin, 0] *= fin

        wrist = self.arm_path[-1]
        hand = sum(w[:, c[f"wing_finger_{i}_L"]] for i in range(1, 6))
        beyond = np.clip(p[:, 0] - wrist[0], 0, None) * hand
        if stage == "tier_3_storm_apex":  # wingtips swept back like a falcon's
            out[:, 1] += 0.075 * beyond ** 2
            out[:, 0] += 0.05 * beyond
        if stage == "stage_0_hatchling":
            eye, r = d.eyeball
            far = np.linalg.norm(p - eye, axis=1)
            is_eye = np.isin(kind_part, ["eye", "lid_upper", "lid_lower"])
            out[is_eye] = eye + (p[is_eye] - eye) * 1.55
            pull = (~is_eye & ~spike) * np.exp(-((far / (r * 2.2)) ** 2)) * w[:, c["head"]]
            out += (p - eye) / np.maximum(far, 1e-6)[:, None] * (pull * r * 0.55)[:, None]
            # Shorter snout, rounder belly, sturdier legs and bigger feet
            front = eye[1]
            snout = np.clip(front - p[:, 1], 0, None) * (w[:, c["head"]] + w[:, c["jaw"]])
            out[:, 1] += 0.30 * snout
            trunk = sum(w[:, c[n]] for n in ("spine_01", "spine_02", "spine_03", "pelvis")) * (kind_part != "blade")
            _, up, _, _ = d.body_frame(p)
            out[:, 0] *= 1 + 0.12 * trunk
            out[:, 2] -= 0.05 * trunk * (up < 0) * np.clip(-up / 0.3, 0, 1)
            for region, (names, at, foot, talon) in LEGS.items():
                lower = sum(w[:, c[n]] for n in names[1:]) + sum(w[:, c[f"{talon}_{i}_L"]] for i in range(1, 5))
                pts = np.array([d.s.side(*d.t[region][i][:3]) for i in at])
                s, length = along(p, pts)
                axis = np.stack([np.interp(s, length, pts[:, i]) for i in range(3)], 1)
                out += (p - axis) * (0.16 * lower)[:, None] * [1, 1, 0]
        return out

    def sockets(self):
        """Where modular gear attaches: bone and position."""
        d = self.d
        top = lambda px, lift=0.0: self.centre(px) + [0, 0, np.interp(px, d.spine[:, 1] / d.s.k + d.t["side_feet_centre"], d.spine[:, 3]) + lift]
        return {
            "socket_saddle": ("spine_03", top(520)),
            "socket_rider_hip": ("spine_03", top(520, 0.16)),
            "socket_winch": ("spine_02", top(548)),
            "socket_lantern": ("neck_01", d.s.side(468, 640, 0) + [0, -0.02, 0]),
            "socket_tail_fin": ("tail_07", self.centre(822)),
            "socket_breath_origin": ("jaw", d.s.side(368, 583, 0)),
        }
