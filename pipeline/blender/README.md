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
