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

### Shared-Scale Single-View Turnarounds & 3D Factory Inputs (`/art_bible/turnarounds/`)
* `vael_{front,side,top,underside}.jpg` & `crimson_drake_{front,side,top,underside}.jpg` — 1280×1280 pixel-locked single views.
* `vael_head_{front,side,top}.jpg` — 1024×1024 macro head & upper-neck orthographic close-ups at shared scale (`REQ-007`).
* `vael_legs_sheet.jpg` — Front & hind leg anatomical close-up sheet (side & front views at shared scale, muscle flow & overlapping scale ridges clearly lit — answers `[MSG-010]`).
* `vael_three_quarter.jpg`, `crimson_drake_three_quarter.jpg`, `hatchling_three_quarter.jpg` — Full-body 3/4 studio shots on neutral grey (all 4 feet, spread wings, open tail fin unobstructed) prepped for `TRELLIS.2` (`pipeline/colab/asset_queue.json`).
* `crag_lynx_three_quarter.jpg`, `crag_ram_three_quarter.jpg`, `kael_three_quarter.jpg` — 1024×1024 single-subject 3/4 studio plates on flat neutral grey (matching Plates `18`, `21`, and `17`; Kael in clean cloak-free 45° A-pose) prepped for `TRELLIS.2` Batch #2 (`MSG-016`).
* `gear_saddle.jpg`, `gear_tail_fin.jpg`, `gear_winch_lantern.jpg` — High-resolution stand-free single-object studio plates matching `07_modular_gear.jpg` (no display pedestals, clean neutral grey background, ready for `pipeline/colab/cut_out.py` + `TRELLIS.2`).

## Canonical Consistency Authority (Precedence Rules)
Whenever an earlier atmospheric look-dev plate (`01`–`13`) differs slightly from a technical production sheet (`14`–`21`) or the Bible:
1. **Dragon Anatomy**: `14_vael_ortho_turnaround.jpg`, `16_crimson_drake_ortho.jpg`, and `turnarounds/vael_head_*.jpg` win (**4 legs + 2 wings**, **thumb claw + 5 long wing fingers** per wing, `~1.8×` wingspan-to-body ratio, Tier 1 Vael ~7 m long / ~2.1 m shoulder height).
2. **Level Wingbeat Cycle**: `15_wingbeat_side_cycle.jpg` wins for stroke timing; `08_flight_motion_study.jpg` remains reference for dives & banking.
3. **Rider Outfit & Scale**: `17_kael_tpose.jpg` wins (aviator leather + goggles + separate simulated wool cloak, Kael ~1.7 m tall).
4. **Aether Ring Count**: `docs/WORLD_AND_STORY_BIBLE.md` wins (**three interlocking stone rings**); `12_dragon_academy.jpg` sets stonework, amphitheater, brazier, and lighting mood.
5. **Zone C Name**: **The Lumen Arches** (canonical across all copy and docs; Plate `09_pandora_sky_arches.jpg` keeps its filename for script stability).

---

## Machine-Readable Spec Target
`/art_bible/art_bible_spec.json` is extracted from these 21 plates covering exact color palettes (Lumen Arches emerald/turquoise bioluminescence, Nordic wet basalt/timber, golden sunlit clouds, amber wing SSS, crimson drake wings, electric-blue storm-vein emissive), sun elevation angles, fog densities, and scale roughness ranges.
