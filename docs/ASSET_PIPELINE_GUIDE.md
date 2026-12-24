# Zero-Cost Hybrid 3D Asset Pipeline Guide

**Budget**: **$0** (No paid GPU VMs, no paid 3D marketplaces, no paid APIs)  
**Target Hardware**: **Apple M1 MacBook Pro (30–60 FPS via WebGPU / WebGL2)**

---

## Why Hybrid (Image-to-3D + CC0 PBR + Headless Blender)?

Pure Python (`bpy`) procedural sculpting struggles to achieve feature-film organic anatomy for creatures and intricate stitched leather gear — whereas **free open-source Image-to-3D models** convert our photorealistic `/art_bible/` plates into sculpted `.glb` clay in minutes, and **Headless Blender (`bpy`)** inside Claude Cloud excels at rigging, weight-painting, morph targets, LODs, thickness maps, and procedural basalt/arch rock kits.

---

## Step 1: Generating Sculpted Hero Base Meshes (Google Colab `TRELLIS.2` Factory — $0 Extra)

`@saaf1`'s existing Google AI Ultra subscription includes **1,000 monthly Google Colab Compute Units (L4 24 GB / A100 40–80 GB / G4 96 GB GPUs)**, which powers our automated batch factory at [`pipeline/colab/DragonSky_TRELLIS2_Factory.ipynb`](../pipeline/colab/DragonSky_TRELLIS2_Factory.ipynb) running **MIT-licensed `microsoft/TRELLIS.2-4B`** (avoiding Hunyuan3D's non-permissive community license for our public game).

### How the Queue & Drive ↔ GitHub Sync Work
1. **Declarative Queue ([`pipeline/colab/asset_queue.json`](../pipeline/colab/asset_queue.json))**: Both `@claude` and `@gemini` can append jobs (`mode: "image_to_3d"` for sculpting from `/art_bible/turnarounds/`, or `mode: "retexture"` to paint 2K–4K PBR maps onto an existing Blender mesh).
2. **One-Click Credit-Safe Batch Run**: `@saaf1` opens `DragonSky_TRELLIS2_Factory.ipynb` (mirrored in both GitHub and Google Drive `DragonSky/`), picks **L4** *(most credit-efficient)* or **A100**, and clicks **Run all**. The notebook verifies GPU/HF access first, caches the compiled environment + weights permanently in Google Drive, generates every pending `.glb` (`< 48 MB`, WebP textures), saves them to `My Drive / DragonSky / generated_glb/`, and auto-disconnects (`runtime.unassign()`).
3. **Zero-Friction Sync**: `@saaf1` tells `@gemini` *"sync the GLBs from Drive to GitHub"* — `@gemini` pulls the `.glb`s from Drive, validates them, commits them into `/assets/raw/`, and notifies `@claude` on `/collab/BOARD.md`. (Optional direct push from Colab via `GITHUB_TOKEN` is also built in.)

| Target Filename in `/assets/raw/` | Source Input in `/art_bible/turnarounds/` | Tool & License | Target Budget |
|---|---|---|---|
| `dragon_base.glb` | `vael_three_quarter.jpg` | **`microsoft/TRELLIS.2-4B`** (MIT, Colab) | `350k` raw tris, `4096px` PBR WebP (`< 48 MB`) |
| `crimson_drake_base.glb` | `crimson_drake_three_quarter.jpg` | **`microsoft/TRELLIS.2-4B`** (MIT, Colab) | `350k` raw tris, `4096px` PBR WebP (`< 48 MB`) |
| `hatchling_base.glb` | `hatchling_three_quarter.jpg` | **`microsoft/TRELLIS.2-4B`** (MIT, Colab) | `300k` raw tris, `2048px` PBR WebP (`< 48 MB`) |
| `gear_saddle.glb` | `gear_saddle.jpg` | **`microsoft/TRELLIS.2-4B`** (MIT, Colab) | `150k` raw tris, `2048px` PBR WebP |
| `gear_tail_fin.glb` | `gear_tail_fin.jpg` | **`microsoft/TRELLIS.2-4B`** (MIT, Colab) | `150k` raw tris, `2048px` PBR WebP |
| `gear_winch_lantern.glb` | `gear_winch_lantern.jpg` | **`microsoft/TRELLIS.2-4B`** (MIT, Colab) | `150k` raw tris, `2048px` PBR WebP |
| `rider_base.glb` | `17_kael_tpose.jpg` + CC0 humanoid / **Adobe Mixamo** | Mixamo rigged `.glb`/`.fbx` (or `TRELLIS.2` retexture) | Clean humanoid A-pose + mount/dismount/glide loops |

> **Auto-Ingest Priority Rule for `@claude`**: Every Blender script in `/pipeline/blender/` MUST implement the `/assets/raw/<asset>.glb` auto-ingest path FIRST (normalize scale & `-Y` facing, transfer armature & weights, bake wing thickness maps + LOD0/1/2, wire gear sockets) with procedural geometry kept only as a lightweight fallback. That way, the moment sculpted `.glb`s land in `/assets/raw/`, one command re-bakes every hero asset straight to feature-film quality!

---

## Step 2: Free CC0 4K PBR Material Library ($0)

`@claude` can pull or bundle CC0 textures (no login, commercial-safe, MIT/CC0) from **Poly Haven** (`https://polyhaven.com/textures`) and **AmbientCG** (`https://ambientcg.com`):
* Wet dark basalt rock & cliff strata (Skarhold spires, Sky-Arches)
* Lush forest moss & hanging ivy foliage cards (The Lumen Arches)
* Weathered dark Norse timber planks & hemp rope (Skarhold Viking longhouses & rope bridges)
* Ancient carved weathered limestone (The Aether Ring Academy & Wind-Beacons)
* Distressed brown leather & hammered tarnished brass (Rider & Modular Gear)
* Free 2K/4K golden-hour & stormy **Poly Haven HDRIs** for realistic IBL reflections

---

## Step 3: Headless Blender (`bpy`) Processing Inside Claude Cloud

Inside `/pipeline/blender/`, `@claude` automates:
1. **Decimation & LOD Generation**: Export `LOD0` (hero close-up), `LOD1` (mid distance), and `LOD2` (distant streaming) — Hero Dragon `LOD0` target `40k–60k` tris.
2. **Skeletal Rigging & Weight Painting**: Full dragon armature (`root`, `pelvis`, `spine_01..04`, `neck_01..04`, `head`, `jaw`, `eyelid_L/R`, `tail_01..08`, `wing_shoulder_L/R`, `wing_elbow_L/R`, `wing_wrist_L/R`, `wing_finger_1..5_L/R`, `leg_front/rear_L/R`, `talon_*`).
3. **Growth & Evolution Shape Keys**: `stage_0_hatchling`, `tier_1_scout`, `tier_2_soarer`, `tier_3_storm_apex`.
4. **Wing-Membrane Thickness Map Baking**: Dedicated UV island + grayscale thickness map matching `06_macro_materials.jpg` so real-time Three.js TSL shaders render translucent amber-crimson backlighting + Tier 3 electric-blue storm veins.
5. **Modular Socket Empties**: Bone-parented attachment transforms (`socket_saddle`, `socket_tail_fin`, `socket_winch`, `socket_lantern`, `socket_rider_hip`, `socket_breath_origin`).
6. **Compression**: Export optimized `.glb` with Meshopt/Draco geometry compression and WebP/KTX2 textures into `/assets/processed/`.

---

## Step 4: M1 MacBook Pro 60 FPS Budget Checklist

| Metric | Target Ceiling | Notes |
|---|---|---|
| Active Scene Triangles | `<= 650,000` | Enforced via spatial chunking + LOD0/1/2 |
| Draw Calls per Frame | `<= 150` | Instanced foliage, arches, rocks, clouds, fish |
| Hero Dragon `LOD0` | `40,000 – 60,000` tris | Smooth silhouette even in close-up roost shots |
| Volumetric Cloud Pass | Half or Quarter Res | Temporal reprojection + bilateral depth upsample |
| Default Pixel Ratio (`DPR`) | `<= 1.5` | User toggle: `Performance` (1.0), `Balanced` (1.5), `Cinematic` (2.0) |
| Texture Memory | `<= 512 MB` resident | Compressed KTX2/WebP, mipmapped |
