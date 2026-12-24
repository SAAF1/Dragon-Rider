"""Find a dragon's skeleton inside a sculpt that has none.

The code-built dragon has a skeleton and skin weights, so it serves as a flexible template: its bones are turned and
stretched until its surface lies on the sculpt (articulated iterative closest point). The sculpt then takes over the
template's weights and is folded back into the rest pose, keeping its own shape and proportions.
Only numpy and scipy, all lengths in metres, z up.
"""
import numpy as np
from scipy.optimize import linear_sum_assignment
from scipy.sparse import csr_matrix, diags
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation

# How far a bone may comfortably turn from its starting pose, in radians. Bones not listed follow their parent.
FREEDOM = {
    "root": 9, "pelvis": 0.2, "spine": 0.12, "neck": 0.3, "head": 0.35, "tail": 0.25, "wing_shoulder": 0.7, "wing_elbow": 0.5, "wing_wrist": 0.4,
    "wing_finger": 0.35, "leg_front": 0.4, "leg_rear": 0.4,
}
STRETCH = 0.12         # comfortable change of a bone's length, as a natural logarithm
CLING = 0.3            # how much paired points hold on to each other, compared with sliding along the surface
STIFF = 4e-5
CLOSEST = 0.12         # pairs much further apart than this no longer count in the last round, in metres
NORMAL_REACH = 0.25    # two surfaces facing opposite ways count as this much further apart, in metres


def extremes(v, f, source, count=24):
    """The points of a surface farthest from the source and from each other, measured along the surface."""
    a, b = f[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2).T
    graph = csr_matrix((np.linalg.norm(v[a] - v[b], axis=1), (a, b)), shape=(len(v),) * 2)
    far = dijkstra(graph, directed=False, indices=source)
    far[~np.isfinite(far)] = -1
    from_body, out = far.copy(), []
    for _ in range(count):
        tip = int(far.argmax())
        out.append(tip)
        away = dijkstra(graph, directed=False, indices=tip)
        far = np.minimum(far, np.where(np.isfinite(away), away, -1))
    return np.array(out), from_body


def oriented(points, normals):
    return np.c_[points, normals * NORMAL_REACH]


class Fit:
    def __init__(self, rig, v, n, w):
        self.rig, self.v0, self.n0, self.w = rig, v, n, w
        self.names = rig.names
        self.parent = np.array([rig.column[rig.bones[b][2]] if rig.bones[b][2] else -1 for b in self.names])
        self.rest = np.array([rig.bones[b][0] for b in self.names], float)
        k = len(self.names)
        self.under = np.zeros((k, k))  # [b, j] is 1 when bone b moves with bone j
        for b in range(k):
            j = b
            while j >= 0:
                self.under[b, j] = 1
                j = self.parent[j]
        self.pull = w @ self.under
        # The wings hold most of the surface. Even it out a little, so that legs and head count too
        self.say = 1 / np.sqrt((w @ w.sum(0)[:, None]).ravel())
        limit = lambda name: next((x for key, x in FREEDOM.items() if name.startswith(key)), 0)
        self.limit = np.array([limit(b) for b in self.names])
        self.free = np.flatnonzero(self.limit)
        self.turn = np.repeat(np.eye(3)[None], k, 0)   # rest to posed, per bone
        self.size = np.ones(k)
        self.pivot = self.rest.copy()
        self.start = np.zeros((k, 3))
        self.grow = np.ones(k)  # last touch on the leg lengths, so that all four feet reach the ground
        self.marks = {}  # joints placed by eye, {bone: position}, for a sculpt the automatic fit gets wrong
        self.feet = {}   # where the sculpt's feet are, {bone: position of the middle of the foot}
        self.tips = {}   # where the sculpt's wing fingers end, {bone: position}

    # Pose -----------------------------------------------------------------------------------------------------------

    def points(self):
        out = np.zeros_like(self.v0)
        for j in np.flatnonzero(self.w.any(0)):
            rows = np.flatnonzero(self.w[:, j])
            out[rows] += self.w[rows, j, None] * ((self.v0[rows] - self.rest[j]) @ self.turn[j].T * self.size[j] + self.pivot[j])
        return out

    def normals(self):
        out = np.zeros_like(self.n0)
        for j in np.flatnonzero(self.w.any(0)):
            rows = np.flatnonzero(self.w[:, j])
            out[rows] += self.w[rows, j, None] * (self.n0[rows] @ self.turn[j].T)
        return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-9)

    def bend(self, turns, stretch=None, shift=(0, 0, 0)):
        """Turn bones by rotation vectors about the world axes, and scale everything beyond them."""
        k = len(self.names)
        m, t = np.repeat(np.eye(3)[None], k, 0), np.zeros((k, 3))  # what happens to each bone's surroundings
        new = self.pivot.copy()
        for j in range(k):
            up = self.parent[j]
            pm, pt = (m[up], t[up]) if up >= 0 else (np.eye(3), np.asarray(shift, float))
            s = np.exp(stretch[j]) if stretch is not None else 1.0
            local = Rotation.from_rotvec(turns[j]).as_matrix() * s
            new[j] = pm @ self.pivot[j] + pt
            m[j] = pm @ local
            t[j] = new[j] - m[j] @ self.pivot[j]
            grown = np.cbrt(np.linalg.det(m[j]))
            self.turn[j] = m[j] / grown @ self.turn[j]
            self.size[j] *= grown
        self.pivot = new

    def bent(self):
        """Each bone's turn relative to its parent, in world axes, and its own stretch."""
        up = np.where(self.parent >= 0, self.parent, 0)
        frame = self.turn[up].copy()
        frame[self.parent < 0] = np.eye(3)
        local = Rotation.from_matrix(np.einsum("kji,kjl->kil", frame, self.turn)).as_rotvec()
        size = np.log(self.size / np.where(self.parent >= 0, self.size[up], 1))
        return frame, local, size

    # Fitting --------------------------------------------------------------------------------------------------------

    def step(self, target, normals, tree, reach, only=None):
        """One round: pair up both surfaces, then the best small turn and stretch of every bone (Gauss-Newton)."""
        v, n = self.points(), self.normals()
        near, there = tree.query(oriented(v, n))
        back_near, here = cKDTree(oriented(v, n)).query(oriented(target, normals))
        at = np.r_[np.arange(len(v)), here]
        q, qn = np.r_[target[there], target], np.r_[normals[there], normals]
        miss = q - v[at]
        trust = (reach ** 2 / (reach ** 2 + (miss ** 2).sum(1))) ** 2
        trust *= self.say[at]
        trust[:len(v)] /= self.say.sum()
        trust[len(v):] /= self.say[here].sum()

        pull_at, spot = self.pull[at], v[at]
        if only is None:
            # A mark says where a joint belongs; a found foot says where the middle of the template's foot belongs
            held = [(b, self.pivot[self.names.index(b)], at, 0.2) for b, at in self.marks.items()]
            held += [(b, v[self.foot(b)].mean(0), at, 0.05) for b, at in self.feet.items() if b not in self.marks]
            held += [(b, self.end(b), at, 0.05) for b, at in self.tips.items()]
            if held:
                bones, own, want, weight = zip(*held)
                spot = np.r_[spot, own]
                pull_at = np.r_[pull_at, self.under[[self.names.index(b) for b in bones]]]
                miss = np.r_[miss, np.array(want) - own]
                qn = np.r_[qn, np.zeros((len(held), 3))]
                trust = np.r_[trust, weight]

        free = self.free if only is None else np.array([j for j in self.free if self.names[j].startswith(only)])
        f = len(free)
        r = spot[:, None] - self.pivot[free][None]
        pull = pull_at[:, free]
        lhs, rhs = np.zeros((4 * f + 3,) * 2), np.zeros(4 * f + 3)
        for axis, weight in ((qn, 1.0), *((np.eye(3)[[i]], CLING) for i in range(3))):
            axis = np.broadcast_to(axis, spot.shape)
            turn = np.cross(r, axis[:, None]) * pull[..., None]
            grow = (r * axis[:, None]).sum(2) * pull
            rows = np.c_[turn.reshape(len(spot), -1), grow, axis]
            err = (miss * axis).sum(1)
            weighted = rows * (trust * weight)[:, None]
            lhs += weighted.T @ rows
            rhs += weighted.T @ err

        # Comfort: stay near the starting pose and the usual proportions, and stretch left and right alike
        frame, local, size = self.bent()
        stiff = STIFF
        for i, j in enumerate(free):
            if self.names[j] != "root":
                k = stiff / self.limit[j] ** 2
                lhs[3 * i:3 * i + 3, 3 * i:3 * i + 3] += np.eye(3) * k
                rhs[3 * i:3 * i + 3] -= k * frame[j] @ (local[j] - self.start[j])
                k = stiff / STRETCH ** 2
                lhs[3 * f + i, 3 * f + i] += k
                rhs[3 * f + i] -= k * size[j]
        place = {self.names[j]: 3 * f + i for i, j in enumerate(free)}
        for name, a in place.items():
            b = place.get(name[:-2] + "_R") if name.endswith("_L") else None
            if b:
                k, gap = 4e-2, size[self.rig.column[name]] - size[self.rig.column[name[:-2] + "_R"]]
                lhs[np.ix_([a, b], [a, b])] += k * np.array([[1, -1], [-1, 1]])
                rhs[[a, b]] -= k * gap * np.array([1, -1])
        lhs[np.diag_indices_from(lhs)] += 1e-7
        x = np.linalg.solve(lhs, rhs)
        turns, stretch = np.zeros((len(self.names), 3)), np.zeros(len(self.names))
        turns[free] = np.clip(x[:3 * f].reshape(-1, 3), -0.3, 0.3)
        stretch[free] = np.clip(x[3 * f:4 * f], -0.15, 0.15)
        self.bend(turns, stretch, x[-3:])
        return float(np.median(np.r_[near, back_near]))

    def end(self, bone):
        """Where the far end of a bone is now."""
        j = self.names.index(bone)
        return self.pivot[j] + self.turn[j] @ (np.array(self.rig.bones[bone][1]) - self.rest[j]) * self.size[j]

    def foot(self, bone):
        """The template points that belong to a foot."""
        mine = [self.names.index(bone), *(i for i, b in enumerate(self.names) if self.parent[i] == self.names.index(bone))]
        return self.w[:, mine].sum(1) > 0.6

    def find_feet(self, v, f, log=print):
        """Look for the four feet among the sculpt's extremities. Nearest surfaces alone let a leg settle on the shin."""
        chest = self.pivot[self.names.index("spine_03" if "spine_03" in self.names else "pelvis")]
        tips, _ = extremes(v, f, cKDTree(v).query(chest)[1])
        posed = self.points()
        feet = [b for b in self.names if b.startswith("leg_") and "foot" in b]
        ends = {b: posed[self.foot(b)].mean(0) for b in feet}
        for b in self.names:  # the other extremities claim their own tips, so that no foot is given a wing tip
            if b not in ends and not any(self.parent == self.names.index(b)) and not b.startswith(("talon", "eyelid")):
                mine = self.w[:, self.names.index(b)] > 0.5
                if mine.any():
                    root = self.pivot[self.names.index(b)]
                    ends[b] = posed[mine][np.linalg.norm(posed[mine] - root, axis=1).argmax()]
        cost = np.linalg.norm(np.array(list(ends.values()))[:, None] - v[tips], axis=2)
        reach = float(np.median([np.linalg.norm(np.ptp(posed[self.foot(b)], axis=0)) for b in feet])) / 2
        for row, tip in zip(*linear_sum_assignment(cost)):
            b = list(ends)[row]
            if b in feet and cost[row, tip] < 2.0:
                self.feet[b] = v[np.linalg.norm(v - v[tips[tip]], axis=1) < reach * 1.3].mean(0)
                log(f"  {b} is {np.linalg.norm(self.feet[b] - ends[b]):.2f} m from where it was expected")

    def find_fingers(self, v, f, side, log=print):
        """Look for the tips of the wing fingers, once the wrist is in place. Nearest surfaces alone let two fingers settle on one strut.

        Fingers fan out from the wrist, so their tips are matched in order round the fan.
        """
        fingers = sorted(b for b in self.names if b.startswith("wing_finger") and b.endswith(side))
        wrist, elbow = (self.pivot[self.names.index(f"wing_{b}_{side}")] for b in ("wrist", "elbow"))
        own = np.array([self.end(b) for b in fingers]) - wrist
        flat = np.linalg.svd(np.r_[own, [elbow - wrist]])[2]
        middle = own.mean(0) - (own.mean(0) @ flat[2]) * flat[2]
        middle /= np.linalg.norm(middle)
        across = np.cross(flat[2], middle)
        angle = lambda p: np.arctan2(p @ across, p @ middle)
        reach = np.linalg.norm(own, axis=1)
        way = v - wrist
        far = np.linalg.norm(way, axis=1)
        near = (np.abs(way @ flat[2]) < 0.15 * reach.mean()) & (far > 0.55 * reach.min()) & (far < 1.25 * reach.max())
        near &= (angle(way) > angle(own).min() - 0.6) & (angle(way) < angle(own).max() + 0.6)
        # A tip is further from the wrist than its neighbours, and than everything close by
        a, b = f[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2).T
        beaten = np.zeros(len(v), bool)
        beaten[a[far[a] < far[b]]] = beaten[b[far[b] < far[a]]] = True
        tips = np.flatnonzero(near & ~beaten)
        close = cKDTree(v).query_ball_point(v[tips], 0.2)
        tips = tips[[far[t] >= far[c].max() for t, c in zip(tips, close)]]
        way, found = way[tips], np.arange(len(tips))
        order, spots = np.argsort(angle(own)), found[np.argsort(angle(way[found]))]
        # The best way to give every finger its own tip without any two crossing
        cost = np.linalg.norm(own[order][:, None] - way[spots][None], axis=2) + 1.2 * np.abs(angle(own[order])[:, None] - angle(way[spots])[None])
        k, m = cost.shape
        log(f"  wing {side}: {m} possible finger tips for {k} fingers")
        if m < k:
            return
        best = np.full((k + 1, m + 1), np.inf)
        best[0] = 0
        for i in range(k):
            for j in range(m):
                best[i + 1, j + 1] = min(best[i + 1, j], best[i, j] + cost[i, j])
        j = m
        for i in range(k, 0, -1):
            while best[i, j] == best[i, j - 1]:
                j -= 1
            j -= 1
            bone = fingers[order[i - 1]]
            self.tips[bone] = v[tips[spots[j]]]
            log(f"  {bone} ends {np.linalg.norm(way[spots[j]] - own[order[i - 1]]):.2f} m from where it was expected")

    def copy(self):
        other = object.__new__(Fit)
        other.__dict__ = {k: x.copy() if k in ("turn", "size", "pivot", "start") else x for k, x in self.__dict__.items()}
        return other

    def begin(self, pose):
        """Start from a pose, given as {bone: (axis, degrees)} like build_dragon.STANDING."""
        turns = np.zeros((len(self.names), 3))
        for bone, moves in pose.items():
            for axis, degrees in moves:
                turns[self.rig.column[bone]] += np.array(axis, float) * np.radians(degrees)
        self.bend(turns)
        self.start = self.bent()[1]
        return self

    def to(self, target, normals, surface=None, log=print):
        """Fit to surface points of a sculpt of any size, turned any way about the vertical."""
        tree = cKDTree(oriented(target, normals))
        v = self.points()
        middle = lambda p: (p.min(0) + p.max(0)) / 2
        size = np.linalg.norm(np.ptp(target, axis=0)) / np.linalg.norm(np.ptp(v, axis=0))
        k = len(self.names)
        best = None
        for quarter in range(4):
            trial = self.copy()
            turns, stretch = np.zeros((k, 3)), np.zeros(k)
            turns[0, 2], stretch[0] = quarter * np.pi / 2, np.log(size)
            trial.bend(turns, stretch)
            trial.bend(np.zeros((k, 3)), None, middle(target) - middle(trial.points()))
            for reach in (0.8, 0.6, 0.5, 0.4, 0.4):
                score = trial.step(target, normals, tree, reach, only=("root", "wing_shoulder"))
            log(f"  facing {quarter * 90:>3} degrees: surfaces {score:.3f} m apart")
            if best is None or score < best[0]:
                best = (score, trial)
        fit = best[1]
        if surface:
            fit.find_feet(*surface, log)
        for i, reach in enumerate(np.geomspace(0.6, CLOSEST, 45)):
            score = fit.step(target, normals, tree, reach)
            if i % 11 == 0 or i == 44:
                log(f"  round {i:>2}: surfaces {score:.3f} m apart")
        if surface:
            for side in "LR":
                fit.find_fingers(*surface, side, log)
            for i, reach in enumerate(np.geomspace(0.5, CLOSEST, 30)):
                score = fit.step(target, normals, tree, reach)
            log(f"  with every finger on its own strut: surfaces {score:.3f} m apart")
        self.__dict__.update(fit.__dict__)
        return score

    # Results --------------------------------------------------------------------------------------------------------

    def joints(self):
        """Joint positions in the rest pose with the sculpt's proportions, and the size of each bone's surroundings."""
        out, size = np.zeros_like(self.rest), self.size / self.size[0] * self.grow
        for j, up in enumerate(self.parent):
            out[j] = self.rest[j] if up < 0 else out[up] + (self.rest[j] - self.rest[up]) * size[up]
        return out, size

    def carry(self, v, n, f, values, rounds=12):
        """Hand values at the template points over to the sculpt's own vertices, from the nearest ones facing the same way."""
        far, pick = cKDTree(oriented(self.points(), self.normals())).query(oriented(v, n), k=6)
        share = 1 / (far + 0.01) ** 2
        w = (values[pick] * (share / share.sum(1, keepdims=True))[..., None]).sum(1)
        a, b = np.concatenate([f, f[:, ::-1]])[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2).T
        near = csr_matrix((np.ones(len(a)), (a, b)), shape=(len(v),) * 2)
        near.data[:] = 1
        mean = diags(1 / np.maximum(np.asarray(near.sum(1)).ravel(), 1)) @ near
        for _ in range(rounds):
            w += 0.5 * (mean @ w - w)
        return w

    def full_wings(self, log=print):
        """A picture shows raised wings foreshortened, so sculpts come with short ones. Give them the template's size."""
        wing = np.array([b.startswith("wing_") for b in self.names])
        size = self.joints()[1]
        log(f"wing bones were {size[wing].min():.0%} to {size[wing].max():.0%} of their full size")
        self.grow[wing] /= size[wing]

    def level(self, v, n, w, side, log=print):
        """Lengthen or shorten the front and rear legs as little as possible, so that their soles are level."""
        rest, joints = self.unfold(v, n, w)[0], self.joints()[0]
        hips, soles, chains = [], [], []
        for leg in ("leg_front", "leg_rear"):
            hip, foot = self.names.index(f"{leg}_{side}"), self.names.index(f"{leg}_foot_{side}")
            mine = w @ (self.under[:, foot]) > 0.6
            hips.append(joints[hip, 2])
            soles.append(np.percentile(rest[mine, 2], 2))
            chains.append((self.under[:, hip] + self.under[:, self.names.index(f"{leg}_{'R' if side == 'L' else 'L'}")]) > 0)
        hips, soles = np.array(hips), np.array(soles)
        ground = np.linspace(soles.min(), soles.max(), 200)
        change = (hips - ground[:, None]) / (hips - soles)
        change = np.clip(change[(np.log(change) ** 2).sum(1).argmin()], 0.75, 1.33)
        for chain, by in zip(chains, change):
            self.grow[chain] = by
        log(f"legs adjusted to reach the ground: front {change[0] - 1:+.0%}, rear {change[1] - 1:+.0%}")

    def unfold(self, v, n, w):
        """The sculpt in the rest pose. Bones turn back but keep their size, so nothing is squashed to the template."""
        joints, _ = self.joints()
        lead = self.size[0]
        turn = self.turn * lead / self.grow[:, None, None]
        m = np.einsum("vk,kij->vij", w, turn)
        t = np.einsum("vk,ki->vi", w, self.pivot - np.einsum("kij,kj->ki", turn, joints))
        back = np.linalg.inv(m)
        normal = np.einsum("vji,vj->vi", m, n)
        return np.einsum("vij,vj->vi", back, v - t), normal / np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)
