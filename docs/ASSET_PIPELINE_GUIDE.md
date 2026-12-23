# Zero-Cost Hybrid 3D Asset Pipeline Guide

**Budget**: **$0** (No paid GPU VMs, no paid 3D marketplaces, no paid APIs)  
**Target Hardware**: **Apple M1 MacBook Pro (30–60 FPS via WebGPU / WebGL2)**

---

## Why Hybrid (Image-to-3D + CC0 PBR + Headless Blender)?

Pure Python (`bpy`) procedural sculpting struggles to achieve feature-film organic anatomy for creatures and intricate stitched leather gear — whereas **free open-source Image-to-3D models** convert our photorealistic `/art_bible/` plates into sculpted `.glb` clay in minutes, and **Headless Blender (`bpy`)** inside Claude Cloud excels at rigging, weight-painting, morph targets, LODs, thickness maps, and procedural basalt/arch rock kits.

---

## Step 1: Generating Sculpted Hero Base Meshes ($0, ~15 Minutes in Browser)

`@saaf1` (or `@gemini` when assisted) generates raw high-detail base meshes from our `/art_bible/` plates using free open-source Hugging Face Spaces and drops them into `/assets/raw/`:

| Target Filename in `/assets/raw/` | Source Plate in `/art_bible/` | Recommended Free Tool (Zero Cost) | Notes |
|---|---|---|---|
| `dragon_base.glb` | `05_orthographic_dragon.jpg` (crop side, top-down, front views) | **Tencent Hunyuan3D 2.0 / 2.1** (HF Space — supports **multi-view**!) or **Microsoft TRELLIS.2-4B** (MIT, HF Space) | Multi-view produces clean symmetrical wingspan & barrel chest |
| `hatchling_base.glb` | `11_egg_and_hatchling.jpg` (crop baby dragon) | **TRELLIS.2-4B** or **Hunyuan3D** | Keeps oversized expressive eyes & proportions |
| `gear_saddle.glb` | `07_modular_gear.jpg` (crop left saddle) | **TRELLIS.2-4B** | Crisp stitched leather + brass chest plate |
| `gear_tail_fin.glb` | `07_modular_gear.jpg` (crop center stabilizer) | **TRELLIS.2-4B** | Articulated spine clasp + canvas wings |
| `gear_winch_lantern.glb` | `07_modular_gear.jpg` (crop right winch + lantern) | **TRELLIS.2-4B** | Emissive storm-crystal core assigned in Blender |
| `rider_base.glb` | Free CC0 humanoid + **Adobe Mixamo** (100% free) | Mixamo rigged `.glb`/`.fbx` | Grab free mount, dismount, walk, crouch, and glide loops |
| `beacon_tower_base.glb` | `04_storm_beacon.jpg` (crop ruined spire) | **TRELLIS.2-4B** | Used as hero Wind-Beacon landmark |

> **Non-Blocking Fallback Rule for `@claude`**: Never sit idle waiting for `/assets/raw/`! Every Blender script in `/pipeline/blender/` MUST check if `/assets/raw/<asset>.glb` exists; if not, generate a clean, anatomically proportioned procedural placeholder mesh with the **exact same armature bone names, socket names, UV channels, and shape key names** so dropping in the sculpted `.glb` later is a zero-code re-bake!

---

## Step 2: Free CC0 4K PBR Material Library ($0)

`@claude` can pull or bundle CC0 textures (no login, commercial-safe, MIT/CC0) from **Poly Haven** (`https://polyhaven.com/textures`) and **AmbientCG** (`https://ambientcg.com`):
* Wet dark basalt rock & cliff strata (Skarhold spires, Sky-Arches)
* Lush forest moss & hanging ivy foliage cards (Pandora Sky-Arches)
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
