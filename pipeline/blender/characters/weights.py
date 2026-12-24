"""Skin weights for a sculpt: fill it with small cells, give each cell to the bone that is nearest through the body, then blur the borders.

Measuring through the body keeps an arm from pulling at the ribs beside it, or one thigh at the other.
"""
import numpy as np
from scipy import ndimage
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

import import_sculpt as sculpts

STEPS = (3, 8, 18, 36, 72)


class Volume:
    def __init__(self, v, f, segments, blur, cell=0.007, gaps=2):
        """segments: {bone: [(start, end), ...]}. blur: {bone: metres over which it blends into its neighbours}. gaps: cells of leak to close."""
        self.names = list(segments)
        low = v.min(0) - 4 * cell
        shape = np.ceil((v.max(0) - low) / cell).astype(int) + 4
        area = np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1).sum() / 2
        points = sculpts.scatter(v, f, int(area / cell ** 2 * 12))[2]
        wall = np.zeros(shape, bool)
        wall[tuple(((points - low) / cell).astype(int).T)] = True
        wall = ndimage.binary_closing(wall, iterations=gaps)
        free = ndimage.label(~wall)[0]
        solid = free != free[0, 0, 0]
        self.solid, self.low = solid, low
        at = np.argwhere(solid)
        index = np.full(shape, -1)
        index[solid] = np.arange(len(at))
        rows, cols, far = [], [], []
        for step in np.ndindex(3, 3, 3):
            step = np.array(step) - 1
            if not step.any():
                continue
            there = index[tuple((at + step).T)]
            ok = there >= 0
            rows.append(np.flatnonzero(ok)), cols.append(there[ok]), far.append(np.full(ok.sum(), np.linalg.norm(step) * cell))
        rows, cols, far = map(np.concatenate, (rows, cols, far))
        graph = coo_matrix((far, (rows, cols)), shape=(len(at),) * 2).tocsr()
        self.cells = low + (at + 0.5) * cell
        self.cell, self.tree = cell, cKDTree(self.cells)
        seeds, owner = [], []
        for j, name in enumerate(self.names):
            for a, b in segments[name]:
                a, b = np.asarray(a, float), np.asarray(b, float)
                line = a + np.linspace(0.02, 0.98, max(int(np.linalg.norm(b - a) / cell), 2))[:, None] * (b - a)
                hit = self.tree.query(line)[1]
                seeds.append(hit), owner.append(np.full(len(hit), j))
        seeds, first = np.unique(np.concatenate(seeds), return_index=True)
        owner = np.concatenate(owner)[first]
        _, _, source = dijkstra(graph, indices=seeds, min_only=True, return_predecessors=True)
        lookup = np.zeros(len(at), int)
        lookup[seeds] = owner
        near = self.tree.query(self.cells[source < 0], k=1)[1] if (source < 0).any() else None
        label = lookup[np.where(source < 0, seeds[0], source)]
        if near is not None:  # loose bits: whatever is closest in the open
            settled = np.flatnonzero(source >= 0)
            label[source < 0] = label[settled[cKDTree(self.cells[settled]).query(self.cells[source < 0])[1]]]
        self.label = label
        spread = (graph > 0).astype(np.float32)
        spread = (spread + diags(np.ones(len(at), np.float32))).tocsr()
        spread = diags(1 / np.asarray(spread.sum(1)).ravel()) @ spread
        w = np.eye(len(self.names), dtype=np.float32)[label]
        reach = np.array([blur[n] for n in self.names], np.float32)
        stages, widths = [w], [0.0]
        for step in range(1, STEPS[-1] + 1):
            w = spread @ w
            if step in STEPS:
                stages.append(w)
                widths.append(cell * np.sqrt(0.69 * step))
        # Each place blurs as widely as the bones that meet there ask for
        want = np.clip(stages[3] @ reach, widths[0], widths[-1] - 1e-6)
        i = np.clip(np.searchsorted(widths, want, side="right") - 1, 0, len(widths) - 2)
        t = (want - np.take(widths, i)) / (np.take(widths, i + 1) - np.take(widths, i))
        stack = np.stack(stages)
        each = np.arange(len(at))
        self.w = stack[i, each] * (1 - t)[:, None] + stack[i + 1, each] * t[:, None]
        print(f"{len(at)} cells, {(source < 0).sum()} loose")

    def at(self, v, n):
        """Weights at surface points v with normals n: (points, bones), before trimming to four."""
        d, i = self.tree.query(v - n * self.cell, k=6)
        share = 1 / (d + self.cell / 4) ** 2
        return np.einsum("ij,ijk->ik", share / share.sum(1, keepdims=True), self.w[i])

    def surface(self):
        """A closed skin around the body, for levels of detail that are too coarse for the sculpt's own layers and gaps."""
        from skimage.measure import marching_cubes
        soft = ndimage.gaussian_filter(np.pad(self.solid.astype(np.float32), 2), 0.8)
        v, f, _, _ = marching_cubes(soft, 0.5)
        return self.low + (v - 2 + 0.5) * self.cell, f[:, ::-1].astype(int)
