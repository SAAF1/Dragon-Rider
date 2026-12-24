# Blender build scripts

```bash
python3 -m venv .venv && .venv/bin/pip install -r pipeline/blender/requirements.txt
```

```bash
.venv/bin/python pipeline/blender/build_dragon.py
```

No Blender install is needed: `bpy` is Blender as a Python module.

## Conventions

* **Units**: 1 unit = 1 metre. Z is up in Blender, and the exporter converts to glTF's Y up.
* **Facing**: models face -Y in Blender, which is +Z in the game.
* **Origin**: creatures between the feet on the ground, or at the body's centre if they never land. Buildings and rocks at their attachment point.
* **LODs**: sibling meshes named `<name>_LOD0`, `_LOD1`, `_LOD2` in one `.glb`.
* **Output**: `assets/processed/<name>.glb` through `common.export()`, which applies Meshopt and WebP. Textures at most 2K, and 4K only for the hero dragon. Keep each file under about 10 MB, because they live in Git.
* **Colours**: start from `common.swatch()`. Those are screen colours measured from lit plates, so adjust them to get a believable surface colour.
* **Textures**: only CC0 sources (Poly Haven, ambientCG). `common.polyhaven()` caches them in `.cache/`, which is not committed.
* **Repeatable**: every script runs from a clean checkout with no manual steps and fixed random seeds.
* **Raw meshes**: if `assets/raw/<asset>.glb` exists, use it. Otherwise generate the shape. Names of bones, sockets and shape keys are the same either way.

## Review

`common.turntable()` renders stills to `renders/assets/<name>/`. Then a fresh Claude with no builder context scores them against the plate:

```bash
npm run critic:asset -- --name vael --plate 14_vael_ortho_turnaround
```

## Terrain

```bash
.venv/bin/python pipeline/blender/build_terrain.py --jobs 2
```

About 15 minutes on 4 CPUs. `--only stack_mesa --review` builds one formation and renders its turntable, and `--dress` redoes only plants and waterfalls.

* `terrain/shapes.py`: what each formation is made of. **Edit this to change or add a shape.**
* `terrain/rock.py`: the rock as a distance field. Beds, joints, columns and cracks are cut into the masses here, so every shape shares one geology.
* `terrain/sculpt.py`: field to mesh to LODs. The normal and occlusion bake reads the field directly, not a high-resolution mesh.
* `terrain/scatter.py`: where plants grow and water falls. Waterfall paths are tested against the rock, so they never pass through it.
* `terrain/plants.py`: photographs Poly Haven's scanned plants into one atlas. The card order must match `cardRect()` in `src/world/terrainPlants.ts`, and a test checks it.
* `terrain/textures.py`: the tiling rock, and the turf as seen from the air.
* `terrain/sod.py`: turf, moss and soil seen from close by (Poly Haven `forrest_ground_01`, `rocky_terrain_02`, `forest_ground_04`, CC0), and the strips of grass blades, which are drawn by the script.
* `terrain/sprigs.py`: leaves, fronds, flowers and bark for the plants with real shape (Poly Haven `island_tree_01`, `searsia_lucida`, `fern_02`, `flower_empodium`, `shrub_sorrel_01`, `flower_ursinia`, `bark_brown_02`, CC0). The heather is drawn. The layout must match `SPRIG` in `src/world/terrainSprigs.ts`, and a test checks it. Both scripts take about a minute: `--only sod sprigs`. The four small tree pictures in it are photographs of the game's own trees, `assets/raw/tree_cards.png`: after changing `treeShape`, run `node pipeline/capture/treeCards.mjs` and then `--only sprigs`.
* `terrain/review.py`: turntables dressed as in the game.

Terrain textures are separate `.ktx2` files, compressed for the GPU by `ktx2.mjs`, not inside the `.glb`: every formation shares the tiling set, and the baked normals are in model space, which glTF has no slot for. Placement is in `src/world/terrainLayout.ts`.

What grows near the camera is placed by the game (`src/world/meadows.ts`), not baked: `terrainMeadow.ts` finds level ground, `terrainGrass.ts` grows the blades, `terrainUndergrowth.ts` the rest, and `terrainSod.ts` decides where turf holds and what colour it is, for blades and ground alike.

## Wildlife

```bash
.venv/bin/python pipeline/blender/build_creatures.py crag_lynx --no-render
```

Leave out the name to build all four. Set `CREATURE_TEXTURE=1024` for quicker trial builds of the lynx and ram.

* `creatures/sdf.py`: sculpting. A body is a set of blended distance fields on a grid, meshed as one skin.
* `creatures/paint.py`: paints textures per texel from the 3D position, so patterns have no seams or stretching.
* `creatures/beast.py`: armour plates, claws, eyes, hair cards and the coat bake shared by the lynx and ram.
* `creatures/build.py`: meshes, materials, UVs, rigs and clips in Blender.
* `creatures/gaits.py`: the clips. Feet are placed first and the legs solved from them. Clips play in place.
* `creatures/ray.py`, `silverfin.py`, `lynx.py`, `ram.py`: the animals. The ray and lynx are traced from plates 19 and 18.
