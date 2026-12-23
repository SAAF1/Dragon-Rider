# Raw 3D & Texture Inputs (`/assets/raw/`)

Drop free sculpted `.glb` base meshes (from Hugging Face Spaces like **Hunyuan3D 2.0/2.1** or **TRELLIS.2-4B**), Mixamo rider animations, or CC0 Poly Haven / AmbientCG raw texture packs here.

See [`docs/ASSET_PIPELINE_GUIDE.md`](../../docs/ASSET_PIPELINE_GUIDE.md) for the exact expected filenames (`dragon_base.glb`, `hatchling_base.glb`, `gear_saddle.glb`, `gear_tail_fin.glb`, `gear_winch_lantern.glb`, `rider_base.glb`, `beacon_tower_base.glb`).

> **Note for `@claude`**: Blender scripts in `/pipeline/blender/` should automatically consume these `.glb` files when present and gracefully generate anatomically proportioned procedural proxies with identical armatures/sockets when absent.
