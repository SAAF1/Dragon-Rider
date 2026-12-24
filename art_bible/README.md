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
| `09_pandora_sky_arches.jpg` | **The Lumen Arches (World Look-Dev)** | Half-vertical/half-horizontal fantasy sky-world scale: colossal mossy floating rock arches, waterfalls plunging into golden clouds, turquoise bioluminescent Lumen-Moss cave overhangs *(filename kept stable as `09_pandora_sky_arches.jpg` so scripts don't break)* |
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
| `14_vael_ortho_turnaround.jpg` | **Vael Canonical 4-View Orthographic** | **CANONICAL (2560×1440, pixel-locked scale)** — side, front, top-down, and underside at identical pixel scale (`560 px` body length, `1014 px` wingspan, `1.81×` ratio), **4 legs + 2 wings** in every view, **thumb claw + 5 long wing fingers**, open diamond tail fin, closed mouth. Individual shared-scale single views in `art_bible/turnarounds/vael_*.jpg`. Supersedes `04` & `05`. |
| `15_wingbeat_side_cycle.jpg` | **8-Frame Side-On Wingbeat Cycle** | **CANONICAL** 4×2 chronological level-flight wingbeat cycle (fixed side camera, neutral grey, no rider, body rise/sink on downstroke/upstroke). Primary reference for `dragonMotion.ts` and Motion Critic. |
| `16_crimson_drake_ortho.jpg` | **Crimson Sky-Drake Canonical 4-View** | **CANONICAL (2560×1440, pixel-locked scale)** — enemy turnaround sharing Vael's 4-leg + 2-wing skeleton (`560 px` body length, `~996 px` wingspan) with dramatically distinct silhouette (massive forward-curving bull horns, stocky armored torso, hooked wrist spurs, tattered crimson wings, broad crescent-axe tail blade) + mathematically exact solid-black silhouette comparison inset vs. Vael. Individual shared-scale views in `art_bible/turnarounds/crimson_drake_*.jpg`. |
| `17_kael_tpose.jpg` | **Kael Canonical Rider Turnaround** | **CANONICAL** front, side, and back rigging pose (A-pose, open hands, weathered leather aviator jacket, harness, boots, cap + goggles) + detached hooded wool cloak + shoulder-height scale comparison beside Tier 1 Vael (~1.7 m Kael vs. ~2.1 m Vael shoulder, ~7 m Vael body length). Supersedes outfit variations in `02` and `03`. |
| `18_crag_lynx_ortho.jpg` | **Crag-Lynx Stalker Canonical 3-View** | **CANONICAL (2560×1440, pixel-locked scale)** — Act I cliff predator (mottled moss-grey lynx fur + armored basalt osteoderm ridge plates, yellow eyes, climbing claws). Side (`860×471`), front (`311×470`), and top-down (`860×354`) at identical shared scale. |
| `19_glimmer_ray_ortho.jpg` | **Glimmer-Ray Canonical 3-View** | **CANONICAL (2560×1440, pixel-locked scale)** — Act II glowing sky-prey from The Lumen Arches (pearlescent teal-slate dorsal skin with turquoise bioluminescent circuit markings, cream underside with gills, two trailing ribbon filaments). Top (`759×740`), underside (`760×741`), and side (`741×111`) at identical shared scale. |
| `20_silverfin_ortho.jpg` | **Silverfin Canonical 3-View** | **CANONICAL (2560×1440, pixel-locked scale)** — Act II leaping Cloudsea fish prey (metallic chrome-silver body, slate-blue dorsal back, iridescent ice-blue lateral line, forked tail). Side, front, and top-down at identical shared scale. |
| `21_crag_ram_ortho.jpg` | **Basalt Crag-Ram Canonical 3-View** | **CANONICAL (2560×1440, pixel-locked scale)** — Nordic cliffside mountain ram (shaggy charcoal-heather wool, weathered ridged spiral horns, cloven basalt hooves). Side, front, and top-down at identical shared scale. |
| `22_vael_growth_ortho.jpg` | **Vael Growth & Evolution Shared-Scale Sheet** | **CANONICAL (2560×1440, 45 px/m pixel-locked)** — Tier I Cliff Scout (`7.0 m / 12.7 m`), Tier II Thermal Soarer (`8.4 m / 15.8 m`), and Tier III Storm-Forged Apex (`9.5 m / 18.2 m`, falcon wingtips, electric-blue veins), side profiles on shared ground plane + top-down dorsal profiles (`REQ-009`). |
| `23_hud_flight.jpg` | **Flight HUD Design Target** | **CANONICAL (2560×1440)** — Minimal frosted slate-glass + hairline tarnished-brass flight HUD (top-left objective, bottom-left health/stamina, bottom-right speed/altitude, bottom-center single-line `{key}` hint) legible over bright clouds and dark rock (`REQ-009`). |
| `24_hud_combat.jpg` | **Aerial Combat HUD Design Target** | **CANONICAL (2560×1440)** — Combat extension of Plate `23` adding top-center Ignis-Maw boss bar, diamond target lock reticle, `INCOMING FIRE!` warning badge, and glowing electric-blue `STORM CHARGE` arc gauge (`REQ-009`). |
| `25_menus.jpg` | **Unified Menus & Armory UI Sheet** | **CANONICAL (2560×1440)** — Pause Menu, Controls (Keyboard/Gamepad tabs), and Aether Ring Armory upgrade cards in one cohesive smoked-slate & hammered-brass UI language (`REQ-009`). |
| `26_first_flight_dusk.jpg` | **Act II Maiden Flight Dusk Mood Plate** | **CANONICAL (2560×1440)** — Golden-violet dusk lighting over Skarhold & The Lumen Arches with warm amber watchtower beams, hearth glow, turquoise under-fall grotto, and backlit Tier I Vael (`REQ-009`). |
| `27_ignis_maw_arena.jpg` | **Eye of the Maelstrom Finale Arena** | **CANONICAL (2560×1440)** — Act IV final showdown arena at 2,450 m: towering circular lightning thunderhead cathedral, starry aurora zenith, 3 blazing golden Wind-Beacon pillars, electric-blue Tier III Vael vs. magma-scarred Ignis-Maw (`REQ-009`). |

### Shared-Scale Single-View Turnarounds & 3D Factory Inputs (`/art_bible/turnarounds/`)
* `vael_{front,side,top,underside}.jpg` & `crimson_drake_{front,side,top,underside}.jpg` — 1280×1280 pixel-locked single views.
* `vael_head_{front,side,top}.jpg` — 1024×1024 macro head & upper-neck orthographic close-ups at shared scale (`REQ-007`).
* `vael_legs_sheet.jpg` — Front & hind leg anatomical close-up sheet (side & front views at shared scale, muscle flow & overlapping scale ridges clearly lit — answers `[MSG-010]`).
* **Full-Body 3/4 Sculpt Inputs** (`1024×1024`, flat neutral grey): `vael_three_quarter.jpg`, `crimson_drake_three_quarter.jpg`, `hatchling_three_quarter.jpg`, `ignis_maw_three_quarter.jpg`, `cinder_blood_three_quarter.jpg`, `crag_lynx_three_quarter.jpg`, `crag_ram_three_quarter.jpg`, `kael_three_quarter.jpg`, `halvard_three_quarter.jpg`, `soren_three_quarter.jpg`, `astrid_three_quarter.jpg`, `villager_a_three_quarter.jpg`, `villager_b_three_quarter.jpg`.
* **Matched Head Bust 3/4 Sculpt Inputs** (`1024×1024`, flat neutral grey, `REQ-009` Part A): `vael_head_three_quarter.jpg`, `crimson_drake_head_three_quarter.jpg`, `ignis_maw_head_three_quarter.jpg`, `kael_head_three_quarter.jpg`, `halvard_head_three_quarter.jpg`, `soren_head_three_quarter.jpg`, `astrid_head_three_quarter.jpg`.
* **Prop & Gear 3/4 Sculpt Inputs** (`1024×1024`, stand-free, flat neutral grey): `gear_saddle.jpg`, `gear_tail_fin.jpg`, `gear_winch_lantern.jpg`, `storm_egg_three_quarter.jpg`, `kael_glider_three_quarter.jpg`, `prow_three_quarter.jpg`.

## Canonical Consistency Authority (Precedence Rules)
Whenever an earlier atmospheric look-dev plate (`01`–`13`) differs slightly from a technical production sheet (`14`–`27`) or the Bible:
1. **Dragon Anatomy & Growth**: `14_vael_ortho_turnaround.jpg`, `16_crimson_drake_ortho.jpg`, `22_vael_growth_ortho.jpg`, and `turnarounds/vael_head_*.jpg` win (**4 legs + 2 wings**, **thumb claw + 5 long wing fingers** per wing, Tier I `7.0 m / 12.7 m` → Tier II `8.4 m / 15.8 m` → Tier III `9.5 m / 18.2 m`).
2. **Level Wingbeat Cycle**: `15_wingbeat_side_cycle.jpg` wins for stroke timing; `08_flight_motion_study.jpg` remains reference for dives & banking.
3. **Rider Outfit & Scale**: `17_kael_tpose.jpg` wins (aviator leather + goggles + separate simulated wool cloak, Kael ~1.7 m tall).
4. **Aether Ring Count**: `docs/WORLD_AND_STORY_BIBLE.md` wins (**three interlocking stone rings**); `12_dragon_academy.jpg` sets stonework, amphitheater, brazier, and lighting mood.
5. **Zone C Name**: **The Lumen Arches** (canonical across all copy and docs; Plate `09_pandora_sky_arches.jpg` keeps its filename for script stability).
6. **UI / HUD Language**: `23_hud_flight.jpg`, `24_hud_combat.jpg`, and `25_menus.jpg` win (smoked charcoal-slate frosted glass + hairline hammered brass).

---

## Machine-Readable Spec Target
`/art_bible/art_bible_spec.json` is extracted from all 27 plates covering exact color palettes (Lumen Arches emerald/turquoise bioluminescence, Nordic wet basalt/timber, golden sunlit clouds, amber wing SSS, crimson drake wings, electric-blue storm-vein emissive, dusk twilight, and Eye of the Maelstrom aurora), sun elevation angles, fog densities, and scale roughness ranges.
