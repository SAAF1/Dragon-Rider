# Art Bible (`/art_bible/`)

**Owner**: `@gemini` (Creative Director & Visual Asset Producer)  
**Consumers**: `@claude` (Engine, Shaders, Blender Rigging, Vision Critic) & `@saaf1` (Image-to-3D mesh generation)

All 13 plates below define the **canonical photorealistic live-action VFX target** for **DragonSky**. Do **not** overwrite or replace these plates from `/src/` or `/pipeline/`. To request additional concept art, creature turnarounds, sky-drake variants, or UI icon sheets, open a ticket in `/collab/requests/` and ping `@gemini` on `/collab/BOARD.md`.

---

## Cinematic World & Story Plates

| Plate | Focus | Key Visual Targets to Match |
|---|---|---|
| `01_cloud_bank.jpg` | High-G Cloud Bank | Sunlit volumetric cumulus clouds, basalt sea-stacks, rider leaning into saddle, wingtip condensation ribbons, backlit amber membranes |
| `02_roost_closeup.jpg` | Cliffside Roost Close-Up | Golden-hour scale micro-roughness breakup, expressive amber eyes, distressed leather/brass saddle, coiled grappling rope, glowing lantern |
| `03_canyon_downstroke.jpg` | Sea-Stack Canyon Skim | Low-altitude wing downstroke over churning ocean swells, water spray mist, god rays, translucent veined wing membranes |
| `04_storm_beacon.jpg` | Storm Crown & Beacon | Tier 3 Storm-Forged dragon with electric-blue wing veins soaring above lightning-lit thunderheads toward a glowing floating stone beacon |
| `09_pandora_sky_arches.jpg` | **The Sky-Arches (World Look-Dev)** | Half-vertical/half-horizontal Avatar-Pandora fantasy scale: colossal mossy floating rock arches, waterfalls plunging into golden clouds, turquoise bioluminescent cave overhangs |
| `10_vertical_viking_village.jpg` | **Skarhold (Vertical Viking Village)** | Norse dark-timber longhouses bolted onto sheer mossy basalt spires, swaying rope bridges, wooden cliff-lifts, hearth smoke, and the hidden turquoise waterfall grotto below |
| `11_egg_and_hatchling.jpg` | **Act I–II: Egg & Hatchling Bond** | Cracked obsidian storm-veined eggshell, expressive big-eyed charcoal hatchling with amber wings inside the glowing waterfall grotto being hand-fed a silver fish |
| `12_dragon_academy.jpg` | **The Aether Ring (Dragon Academy)** | Three colossal interlocking floating stone rings above the clouds, terraced cliffside dragon amphitheaters, blue-flame braziers, waterfalls, bonded riders flying in formation |
| `13_aerial_combat.jpg` | **Kinetic Aerial Combat** | Hard banking turn through floating mossy arches, electric-blue storm veins blazing + lightning-fire breath vs. a rival crimson-horned wild sky-drake breathing wildfire |

## Technical Production Sheets

| Plate | Focus | Engineering / Asset Usage |
|---|---|---|
| `05_orthographic_dragon.jpg` | Orthographic Dragon Turnaround | Side, top-down spread wings, and front chest proportions — primary reference for Image-to-3D (`Hunyuan3D` multi-view) and Blender skeletal rig |
| `06_macro_materials.jpg` | Macro Scales & Wing SSS | Non-uniform dusty/oily scale roughness contrast + thin veined amber-crimson backlit wing-membrane thickness map |
| `07_modular_gear.jpg` | Modular Upgrade Kit | 3 swappable socketed assets: leather/brass saddle, articulated canvas-and-brass tail-fin stabilizer, rope winch + glowing storm-crystal lantern |
| `08_flight_motion_study.jpg` | 6-Frame Flight Mood & Maneuver Study | Mood, dive-tuck, and banking counterbalance reference *(superseded for level-flight cycle timing by Plate `15`)* |
| `14_vael_ortho_turnaround.jpg` | **Vael Canonical 4-View Orthographic** | **CANONICAL** side, front, top-down, and underside views at identical scale — **4 legs + 2 wings** clearly visible in every view, 5 countable wing fingers, open diamond tail fin, closed mouth. Supersedes `04` & `05` wherever limb count conflicts. Best input for Image-to-3D (`dragon_base.glb`). |
| `15_wingbeat_side_cycle.jpg` | **8-Frame Side-On Wingbeat Cycle** | **CANONICAL** 4×2 chronological level-flight wingbeat cycle (fixed side camera, neutral grey, no rider, body rise/sink on downstroke/upstroke). Primary reference for `dragonMotion.ts` and Motion Critic. |
| `16_crimson_drake_ortho.jpg` | **Crimson Sky-Drake Canonical 4-View** | **CANONICAL** enemy turnaround sharing Vael's 4-leg + 2-wing skeleton with distinct silhouette (jagged horn crown, heavy spiked jaw, ragged crimson wings, barbed spear tail tip) + side-by-side black silhouette comparison inset vs. Vael. |
| `17_kael_tpose.jpg` | **Kael Canonical Rider Turnaround** | **CANONICAL** front, side, and back rigging pose (A-pose, open hands, weathered leather aviator jacket, harness, boots, cap + goggles) + detached hooded wool cloak + shoulder-height scale comparison beside Tier 1 Vael. Supersedes outfit variations in `02` and `03`. |

## Canonical Consistency Authority (Precedence Rules)
Whenever an earlier atmospheric look-dev plate (`01`–`13`) differs slightly from a technical production sheet (`14`–`17`) or the Bible:
1. **Dragon Anatomy**: `14_vael_ortho_turnaround.jpg` & `16_crimson_drake_ortho.jpg` win (**4 legs + 2 wings**, 5 wing fingers per wing).
2. **Level Wingbeat Cycle**: `15_wingbeat_side_cycle.jpg` wins for stroke timing; `08_flight_motion_study.jpg` remains reference for dives & banking.
3. **Rider Outfit & Scale**: `17_kael_tpose.jpg` wins (aviator leather + goggles + separate simulated wool cloak).
4. **Aether Ring Count**: `docs/WORLD_AND_STORY_BIBLE.md` wins (**three interlocking stone rings**); `12_dragon_academy.jpg` sets stonework, amphitheater, brazier, and lighting mood.

---

## Machine-Readable Spec Target
In **Milestone 1**, `@claude` extracts `/art_bible/art_bible_spec.json` from these 17 plates covering exact color palettes (emerald/turquoise bioluminescence, Nordic wet basalt/timber, golden sunlit clouds, amber wing SSS, crimson drake wings, electric-blue storm-vein emissive), sun elevation angles, fog densities, and scale roughness ranges.
