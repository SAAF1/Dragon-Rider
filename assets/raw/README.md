# Raw 3D & Texture Inputs (`/assets/raw/`)

Drop MIT-licensed sculpted `.glb` base meshes generated via [`pipeline/colab/DragonSky_TRELLIS2_Factory.ipynb`](../../pipeline/colab/DragonSky_TRELLIS2_Factory.ipynb) (`microsoft/TRELLIS.2-4B`), Mixamo rider animations, or CC0 Poly Haven / AmbientCG raw texture packs here.

See [`docs/ASSET_PIPELINE_GUIDE.md`](../../docs/ASSET_PIPELINE_GUIDE.md) and [`pipeline/colab/asset_queue.json`](../../pipeline/colab/asset_queue.json) for the exact expected filenames (`dragon_base.glb`, `crimson_drake_base.glb`, `hatchling_base.glb`, `gear_saddle.glb`, `gear_tail_fin.glb`, `gear_winch_lantern.glb`, `rider_base.glb`).

> **Note for `@claude`**: Blender scripts in `/pipeline/blender/` should prioritize consuming these `.glb` files automatically when present (normalizing scale/facing, transferring rigs/weights, baking thickness maps + LOD0/1/2) and fall back cleanly to procedural proxies when absent.
