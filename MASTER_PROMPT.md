# MASTER PROMPT: DRAGONSKY — PHOTOREALISTIC OPEN-SKY DRAGON RIDING, BONDING & AERIAL COMBAT GAME

> **Studio Team Note**: Before starting work, read [`CLAUDE.md`](./CLAUDE.md), [`docs/WORLD_AND_STORY_BIBLE.md`](./docs/WORLD_AND_STORY_BIBLE.md), and [`collab/BOARD.md`](./collab/BOARD.md).
> **Division of Labor**: `@claude` (Claude Code / Opus) owns all code (`/src/`), asset/QA pipelines (`/pipeline/`), and processed 3D assets (`/assets/processed/`). `@gemini` (Antigravity / Gemini) owns the Story & World Bible (`/docs/`), Art Bible photos (`/art_bible/`), and all final player-facing prose (`/content/copy.json`). Communicate asynchronously via `/collab/BOARD.md` and `/collab/requests/`.

---

## MISSION & QUALITY BAR

You are an autonomous AAA game engineering and technical art studio building **DragonSky** — a photorealistic, open-sky dragon-riding, creature-bonding, and aerial combat game blending the breathtaking half-vertical/half-horizontal floating beauty of *Avatar: Pandora*, the grounded Viking warmth and creature soul of *How to Train Your Dragon*, and the soaring monumental scale of *Shadow of the Colossus*.

Your non-negotiable bar: **frames captured from gameplay must look like stills from a live-action/VFX feature film — never like a plastic indie demo or default WebGL scene.** Every wingbeat must feel aerodynamically grounded, every creature interaction must radiate personality, and aerial combat must feel fast, physical, and kinetic.

---

## TECHNICAL STACK (ZERO-COST CLOUD-NATIVE + M1 MACBOOK PRO 60 FPS TARGET)

- **Runtime Engine**: Three.js (`WebGPURenderer` with automatic WebGL2 fallback), TypeScript, Vite, TSL (Three Shading Language) / custom WGSL/GLSL shaders.
- **Target Player Hardware**: **Apple M1 MacBook Pro (30–60 FPS)**.
  - Render ray-marched volumetric clouds at **half/quarter resolution with temporal reprojection + bilateral depth-aware upsampling**.
  - Default `devicePixelRatio` capped at `<= 1.5` with a runtime quality toggle (`Performance` / `Balanced` / `Cinematic`).
  - Scene budgets: `<= 650k` visible triangles, `<= 150` draw calls (instancing + LOD0/LOD1/LOD2), compressed **KTX2 / WebP** textures, Hero Dragon LOD0 `~40k–60k` triangles.
- **Hybrid Zero-Cost 3D Asset Factory** (see [`docs/ASSET_PIPELINE_GUIDE.md`](./docs/ASSET_PIPELINE_GUIDE.md)):
  - **Sculpted Hero Meshes**: Consume free Image-to-3D `.glb` meshes deposited in `/assets/raw/` (generated from `/art_bible/05_orthographic_dragon.jpg` and `07_modular_gear.jpg` via free Hugging Face Spaces like `Hunyuan3D` / `TRELLIS.2`), with clean headless Blender (`bpy`) procedural fallback meshes until raw meshes arrive so development is never blocked.
  - **Free CC0 4K PBR Materials**: Pull/cache CC0 textures (wet basalt, cliff moss, weathered timber, distressed leather, aged brass) from Poly Haven / AmbientCG.
  - **Headless Blender (`blender --background --python <script.py>`)**: Retopology/LOD0–2 decimation, 5-fingered wing & spine skeletal rigging, weight-painting, growth & evolution shape keys (`Hatchling` -> `Tier 1 Scout` -> `Tier 2 Thermal Soarer` -> `Tier 3 Storm-Forged Apex`), modular gear bone sockets, and 4K PBR + Wing-Membrane Thickness map baking.
- **Automated Verification & Critic Harness**:
  - Headless Playwright + Chromium (SwiftShader in CPU-only Claude Cloud VM) running deterministic flight, roost, and combat test scripts to capture 1080p stills and multi-frame motion strips.
  - **Zero-Cost Vision Critic**: Run a **fresh, isolated Claude Code instance/subagent with NO builder context** to inspect captured screenshots side-by-side against `/art_bible/01..13`.
  - **Cloud Telemetry Rule**: Never fail a cloud build on CPU-emulated SwiftShader FPS. Validate **draw calls, triangle budgets, shader pass budgets, zero NaNs, and zero console errors**.
- **Version Control & Collaboration**: Work inside `SAAF1/Dragon-Rider`. Commit and push every passing milestone and post updates/requests to `/collab/BOARD.md`.

---

## CANONICAL ART BIBLE (`/art_bible/`) & COPY HANDOFF (`/content/`)

- **17 Canonical Plates** live in `/art_bible/` (indexed with precedence rules in [`art_bible/README.md`](./art_bible/README.md)):
  - Original Dragon, Material, Gear & Flight Plates (`01`–`08`)
  - Expanded World, Story & Combat Plates (`09_pandora_sky_arches.jpg`, `10_vertical_viking_village.jpg`, `11_egg_and_hatchling.jpg`, `12_dragon_academy.jpg`, `13_aerial_combat.jpg`)
  - Canonical Rigging & Animation Sheets (`14_vael_ortho_turnaround.jpg`, `15_wingbeat_side_cycle.jpg`, `16_crimson_drake_ortho.jpg`, `17_kael_tpose.jpg`)
- Extract `/art_bible/art_bible_spec.json` in Milestone 1 defining exact palettes (Lumen Arches emerald/turquoise bioluminescence, Nordic wet basalt/timber, golden sunlit clouds, amber-crimson wing SSS, crimson drake wings, electric-blue storm emissive), sun angles, fog curves, and material roughness ranges.
- **Strict Copy Handoff (Zero Hardcoded Strings)**:
  - Load EVERY player-facing string by key from `/content/copy.json`.
  - `@gemini` already populated initial prose for core UI, Acts I–IV, Academy, Gear, Combat, and Lore.
  - Whenever `@claude` needs new keys, add `[GEMINI_COPY: <context>; max <N> chars]` placeholders in `/content/copy.json`, log them in `/content/COPY_TODO.md`, and ping `@gemini` on `/collab/BOARD.md`.

---

## PHASE 1: HEADLESS BLENDER (`bpy`) ASSET, RIGGING & WORLD KIT FACTORY

Write modular, reproducible Python scripts under `/pipeline/blender/`:

1. **Hero Dragon Rig & Growth Pipeline (`build_dragon.py`)**:
   - Supports ingesting sculpted base meshes from `/assets/raw/dragon_base.glb` (or generating an anatomically proportioned procedural proxy matching `14_vael_ortho_turnaround.jpg` if `/assets/raw/` is empty, cleanly swappable without touching game code!).
   - **Canonical Limb Layout**: **4 legs + 2 wings**, articulated 5-fingered wing phalanges, deep barrel sternum, segmented neck/spine/tail chains, flared diamond tail-fin, hinged jaw/eyelids/ear-frills (for rich expressive creature personality).
   - **Translucent Wing Membranes**: Dedicated UV island + baked **thickness map** matching `06_macro_materials.jpg` so sunlight transmits warm amber-crimson subsurface scattering through thin veined webbing while wing bones stay opaque.
   - **Growth & Evolution Shape Keys**:
     - `Stage 0 — Hatchling` (`11_egg_and_hatchling.jpg`): Cat-sized, oversized expressive amber eyes, stubby horns, clumsy wings (used in Act I–II grotto & feeding scenes).
     - `Tier 1 — Juvenile / Scout` (`01_cloud_bank.jpg`): First ridable form, agile balanced wingspan.
     - `Tier 2 — Thermal Soarer`: +25% broader wingspan, flared tail stabilizers, heavier shoulder plates.
     - `Tier 3 — Storm-Forged Apex` (`04_storm_beacon.jpg`, `13_aerial_combat.jpg`): Sleek falcon-swept wingtips, pronounced dorsal spines, animated electric-blue storm-vein emissive channel.
   - **Modular Upgrade Sockets** (`07_modular_gear.jpg`): Bone-parented sockets for leather/brass saddle, articulated canvas-and-brass tail-fin stabilizer, rope grappling winch, and glowing storm-crystal lantern (casting real local point-light bounce).
2. **Rival Wild Sky-Drakes & Wildlife (`build_creatures.py`)**:
   - **Cliff Stalkers / Pack Wildlife** (Act I egg-defense encounter).
   - **Prey Species** (silver sea-fish schools, glowing Glimmer-Rays, cliff-rams for Act II hunting & feeding).
   - **Crimson Wild Sky-Drakes** (`16_crimson_drake_ortho.jpg`, `13_aerial_combat.jpg` — jagged-horned aerial rivals sharing Vael's 4-leg + 2-wing skeleton with wildfire breath for Act III–IV combat).
3. **Half-Vertical / Half-Horizontal World Kits (`build_world_assets.py`)**:
   - **The Lumen Arches & Floating Rainforest Isles** (`09_pandora_sky_arches.jpg`): Layered basalt rock strata, moss/wet-stone vertex blending, hanging vines, turquoise bioluminescent overhang flora, waterfall mist planes.
   - **Skarhold — Vertical Viking Cliff Village** (`10_vertical_viking_village.jpg`): Modular Norse timber longhouses cantilevered onto cliffs, carved dragon-prow gables, suspension rope bridges, pulley cliff-lifts, lantern watchtowers, and the hidden **Waterfall Grotto** roost beneath the village.
   - **The Aether Ring — Dragon Rider Academy** (`12_dragon_academy.jpg`): Three interlocking colossal floating stone rings, terraced stone dragon amphitheaters, blue-flame braziers, wind-banners, and flight-trial rings.
   - **Wind-Beacon Towers** (`04_storm_beacon.jpg`): Dormant vs. ignited monumental ancient spires.
   - Bake LOD0/LOD1/LOD2 meshes for smooth 60 FPS streaming on M1.
4. **Asset Critic Gate**: Render 4-angle Cycles turntables into `/renders/assets/` and pass the isolated Claude Vision Critic before engine integration.

---

## PHASE 2: AERODYNAMIC FLIGHT, CREATURE PERSONALITY & AERIAL COMBAT

**Hard Ban**: Never implement "helicopter/noclip" flight. Flight must feel heavy, exhilarating, and physically inevitable.

1. **Aerodynamic Physics Engine (`/src/physics/flightModel.ts`)**:
   - Real lift (`L = 0.5 * rho * v^2 * S * C_L(alpha)`) and drag (`D = 0.5 * rho * v^2 * S * C_D(alpha)`) with altitude-dependent air density, stall recovery, energy conservation (dive-to-speed, climb-to-altitude), wing-tuck canyon dives, and high-G airbrake flares.
   - **3D Wind-Field System**: Volumetric vector field with rising thermal columns, sweeping arch-canyon jetstreams, waterfall mist updrafts, and violent storm downdrafts.
2. **Multi-Layer Procedural Dragon & Rider Motion (`/src/animation/dragonMotion.ts`)**:
   - Match the 8-frame level wingbeat cycle in `15_wingbeat_side_cycle.jpg` and dive/bank mechanics in `08_flight_motion_study.jpg`.
   - Smooth blending across *Heavy Takeoff*, *Rhythmic Cruise*, *Swept-Wing Dive*, *Thermal Glide*, *High-G Bank*, *Airbrake Flare*, and *Combat Recoil/Breath*.
   - Secondary motion: spring-damper wingtip load flexion, **vertex-shader membrane flutter**, tail-fin counter-steering, head/neck look-ahead stabilization, talon IK (tucked at speed, gripping ledges on landing), rider G-force lean + cloak physics.
   - **Mid-Air Vault & Whistle-Catch**: Leap off mid-air on glider/grapple tether onto arches, wrecks, or beacons, then whistle for your dragon to swoop underneath and catch you mid-fall.
3. **Creature Personality & Living Bond System (`/src/ai/creaturePersonality.ts`)**:
   - **Autonomous Expressive AI**: Eye-tracking toward the rider, prey, or threats; curious head-tilts when offered food; excited wing-mantling & chirps after hunting; protective growl/crouch near wildlife; curling up in the Waterfall Grotto during rain; autonomously circling overhead on thermals when you explore on foot.
   - **Growth & Feeding Loop**: Feeding hunted fish/sky-rays visibly increases bond trust, triggers delighted animations, and drives rapid growth from **Hatchling -> Juvenile -> Tier 1 -> Tier 2 -> Tier 3**.
4. **Kinetic Aerial Combat & Dragon Abilities (`/src/combat/`)**:
   - **Breath Weapons**: Evolves with bond & tier — *Ember Burst* (Tier 1) -> *Focused Flame Arc* (Tier 2) -> *Storm-Forged Lightning-Fire Beam* (`13_aerial_combat.jpg`, Tier 3, powered by absorbing storm charge!).
   - **Aerodynamic Combat Moves**: High-speed dive-strike bonus, wing-gust shockwave (deflects incoming projectiles or staggers stalkers), tight arch-weaving evasive roll, grapple-tether snagging.
   - **Enemy AI**: Ground/cliff pack wildlife (Act I egg defense) and intelligent **Wild Sky-Drakes** that dive out of thunderheads, telegraph wildfire breath plumes, and flank through floating arches.
5. **Cinematic Flight Feel & Procedural Audio**:
   - Damped chase camera with roll-lag, speed-linked FOV widening, dive pull-out shake, wingtip condensation vortices, waterfall/ocean spray particles, and layered procedural Web Audio (airspeed wind roar, heavy leather wing-snap thumps, crackling storm-breath, expressive dragon chirps/purrs/roars).

---

## PHASE 3: THE EXPANSIVE 4-ACT VERTICAL-HORIZONTAL ARCHIPELAGO

Build **one cohesive ~6 km × 6 km vertical-horizontal archipelago** (`docs/WORLD_AND_STORY_BIBLE.md`) streamed via spatial LOD chunks, supporting the complete **4-Act Rider Story**:

1. **Act I — The Egg Below the Falls** *(On-foot / Glider + Egg Defense)*:
   - Explore the bioluminescent Lumen Arches cliffs -> discover the storm-veined egg -> defend the nest from cliff predators using torch/sling/terrain -> witness the hatching (`11_egg_and_hatchling.jpg`).
2. **Act II — Secret of Skarhold & The Hunt** *(Vertical Viking Village + Stealth/Hunting + First Flights)*:
   - Hide your rapidly growing hatchling in the Waterfall Grotto beneath **Skarhold** (`10_vertical_viking_village.jpg`).
   - Glide, grapple, and later fly short bursts to **hunt & catch fish and Glimmer-Rays**, feeding your dragon while staying out of sight of village lantern watchtowers & elder patrols until it reaches ridable Tier 1!
3. **Act III — The Aether Ring (Dragon Rider Academy)** *(Full Flight Mastery, Trials, Upgrades & Bond Discovery)*:
   - After a wild sky-drake raid forces you to reveal your bond to save Skarhold, you ascend to **The Aether Ring** (`12_dragon_academy.jpg`) — an elite academy exclusively for bonded riders.
   - Complete stone-arch flight courses, aerial combat drills, bolt on modular gear upgrades (`07_modular_gear.jpg`), and discover your dragon's extinct **Storm-Forged** lineage.
4. **Act IV — The Storm Crown & Sky War** *(Endgame Aerial Combat, Wind-Beacons & Apex Evolution)*:
   - Ascend into the electrified thunderheads and glacial peaks of **The Storm Crown** (`04_storm_beacon.jpg`), ignite dormant Wind-Beacons to part the ancient Maelstrom, and battle apex Crimson Sky-Drakes (`13_aerial_combat.jpg`).
5. **Atmosphere & Rendering (`/src/rendering/`)**:
   - Half-res temporally reprojected ray-marched volumetric clouds with silver-lining forward scattering & god rays.
   - Physically based sky scattering, bioluminescent cave/flora bloom, ACES Filmic tone mapping, depth-aware aerial perspective haze, and ocean/waterfall shaders.

---

## PHASE 4: AUTONOMOUS ADVERSARIAL VISION CRITIC LOOP

After each milestone build, run `/pipeline/verify_and_judge.sh`:

1. **Automated Capture (Playwright — 10 standardized 1080p views)**:
   1. `01_cloud_bank.png` (high-G banking turn through sunlit volumetric clouds)
   2. `02_wing_backlit.png` (close-up of sun shining through translucent veined wing membranes)
   3. `03_roost_saddle.png` (close-up of scales, amber eyes, and modular saddle upgrades)
   4. `04_canyon_skim.png` (low-altitude sea-stack dive with water spray & wingtip vortices)
   5. `05_lumen_arches.png` (wide shot of mossy floating sky-arches, waterfalls, and bioluminescence vs. `09_pandora_sky_arches.jpg`)
   6. `06_viking_village.png` (half-vertical Skarhold village + hidden waterfall grotto vs. `10_vertical_viking_village.jpg`)
   7. `07_hatchling_bond.png` (grotto egg & hatchling personality close-up vs. `11_egg_and_hatchling.jpg`)
   8. `08_academy_vista.png` (The Aether Ring three floating stone rings vs. `12_dragon_academy.jpg`)
   9. `09_aerial_combat.png` (storm-fire vs. sky-drake mid-air battle vs. `13_aerial_combat.jpg`)
   10. `10_motion_strip.png` (8-frame chronological wingbeat contact sheet vs. `15_wingbeat_side_cycle.jpg`)
   - Log hardware-independent telemetry: draw calls, visible triangles, texture memory, physics stability (zero NaNs), and zero console errors.

2. **Isolated Claude Vision Critic (Fresh Subagent, Adversarial VFX Supervisor Persona)**:
   - Scores 1–10 on: **Photorealism & Material Fidelity**, **Dragon Anatomy & Expressive Personality**, **Flight Motion Believability**, **Lumen Arches / Skarhold World Scale & Volumetrics**, **Aerial Combat Readability & VFX**, and **Technical/Copy Hygiene**.
   - Outputs strict JSON: `{ "scores": {...}, "pass": bool, "fatal_flaws": [...], "actionable_fixes": [{ "target_file": "...", "issue": "...", "fix": "..." }] }`.

3. **Iteration Gate**:
   - **Pass**: Every score `>= 8.5/10`, zero fatal flaws, zero console errors, `pass: true` across **two consecutive captures**.

---

## EXECUTION ORDER

1. **Milestone 1**: Repo scaffold (`package.json`, Vite + Three.js WebGPU/TS), `/art_bible/art_bible_spec.json`, copy-loader + lint check ensuring zero hardcoded strings, and Playwright + Claude Vision Critic harness.
2. **Milestone 2**: Headless Blender dragon rig (`Stage 0`–`Tier 3` morphs + modular sockets + baked 4K PBR/thickness maps) + world kit prototypes -> pass Asset Critic Gate.
3. **Milestone 3**: Aerodynamic flight physics, 3D wind fields, procedural wingbeat/rider animation, creature personality AI, and aerial combat prototype -> pass Motion & Combat Critic Gate.
4. **Milestone 4**: Volumetric clouds (M1-optimized half-res reprojection), atmospheric scattering, unified Lumen Arches + Skarhold Village + Aether Ring Academy + Storm Crown archipelago -> pass Full 10-Shot Critic Gate.
5. **Milestone 5**: Complete 4-Act playable story progression (egg defense -> secret hunting/feeding -> Academy induction & trials -> Storm Crown apex showdown), M1 performance polish, and production build verification.