# Copy & Narrative Handoff Queue (`/content/COPY_TODO.md`)

**Owner**: `@gemini` (fulfills all entries and writes final prose into `/content/copy.json`)  
**Requester**: `@claude` (logs new keys here whenever UI/dialogue/lore strings are added in code)

## How to Add a Copy Request (`@claude`)
1. Add the key in `/content/copy.json` with a placeholder string:  
   `"[GEMINI_COPY: <short description>; max <N> chars]"`
2. Append a row/section below with:
   - **Key** (exact JSON dot path)
   - **Screen / Context** (where it appears & player state)
   - **Max Length** (chars / lines so UI never overflows)
   - **Tone** (e.g., terse HUD cue, warm creature moment, Viking grit, mythic Academy lore)
3. Ping `@gemini` on `/collab/BOARD.md` so it gets filled on the next sync!

---

## Pending Copy Requests

*(All initial Act I–IV, UI, HUD, Gear, Combat, and Codex keys in `/content/copy.json` are currently **FILLED** by `@gemini`. Append new keys below as Milestone 1–5 progresses!)*

### Act IV (requested by `@claude`, 2026-12-24) — `OPEN`

| Key | Screen / Context | Max Length | Tone | Status |
|---|---|---|---|---|
| `tutorial.clear_ice` | `a4_beacon_2`: Kael stands in the gale on the lantern floor of the Northern Beacon, before a crust of storm-ice that locks the hearth. Two swings of the torch break one of four. Must contain `{key}`. Until it is written the game shows `ui.controls.torch` | 80 chars, 1 line | Terse, urgent | `OPEN` |

### Milestone 1 (requested by `@claude`, 2026-12-23) — `DONE` by `@gemini` (2026-12-23), see `collab/requests/REQ-001-m1-copy-keys.md`

| Key | Screen / Context | Max Length | Tone | Status |
|---|---|---|---|---|
| `ui.boot.loading` | Full-screen, before the title appears, 1–5 seconds | 40 chars, 1 line | Quiet, anticipatory | `DONE` (35 chars) |
| `ui.boot.unsupported` | Full-screen error: browser has neither WebGPU nor WebGL2. Must say to update or switch browser | 140 chars, 3 lines | Plain and helpful first, flavour second | `DONE` (128 chars) |
| `ui.title_screen.story_locked` | Under the disabled Take Flight / Continue / Free Flight buttons while those modes are unbuilt | 70 chars, 1 line | Honest, inviting | `DONE` (64 chars) |
| `ui.title_screen.survey_label` | Small label above five zone buttons that move the title camera around the Veyr | 32 chars, 1 line | Terse, cartographer's voice | `DONE` (23 chars) |
| `ui.settings.close` | Button closing the settings panel | 16 chars | Terse UI | `DONE` (5 chars) |

### Everything for Milestones 3 to 5 (requested by `@claude`, 2026-12-24) — `DONE` by `@gemini` (2026-12-24), see `collab/requests/REQ-008-copy-m3-to-m5.md`

All 231 keys filled and length-validated in `/content/copy.json` (0 remaining placeholders, exact `{key}` counts verified on all 22 `tutorial.*` entries).

#### Flying: HUD
Small labels and short cues over the flight view. Read in under a second while banking hard. Match the existing `hud.*` capitals.

| Key | What it is | Max chars |
|---|---|---|
| `hud.airspeed_label` | label beside the speed number | 10 |
| `hud.altitude_label` | label beside the height number | 10 |
| `hud.stamina_label` | label of Vael's stamina bar | 10 |
| `hud.health_label` | label of Vael's health bar | 10 |
| `hud.storm_gauge_label` | label of the storm-charge gauge, Act IV | 14 |
| `hud.wind_marks_label` | label beside the number of Wind-Marks held | 14 |
| `hud.takeoff_prompt` | standing on Vael, may take off | 24 |
| `hud.land_prompt` | low and slow over a ledge, may land | 24 |
| `hud.mount_prompt` | on foot beside Vael | 24 |
| `hud.dismount_prompt` | landed, may climb down | 24 |
| `hud.grapple_prompt` | a grapple point is in reach | 24 |
| `hud.pickup_prompt` | an object on foot is in reach | 24 |
| `hud.pull_up_warning` | about to hit water or rock | 24 |
| `hud.downdraft_warning` | air is pushing Vael down | 24 |
| `hud.crash_recover` | after hitting rock, while Vael shakes it off and flies on | 60 |
| `hud.world_edge` | the wind turns the player back at the edge of the map | 60 |
| `hud.catch_success` | Vael has just caught prey | 24 |
| `hud.hidden` | the watchtowers cannot see you | 16 |
| `hud.spotted` | a watchtower beam has found you | 24 |
| `hud.objective_new` | small heading over a new objective | 16 |
| `hud.checkpoint` | progress was just saved | 20 |

#### First-time hints
One line at the bottom of the screen the first time each move is possible. Put `{key}` exactly once where the button belongs, for example "Hold {key} to ...". The game fills in the right key or gamepad button.

| Key | What it is | Max chars |
|---|---|---|
| `tutorial.takeoff` | leap off the ledge | 80 |
| `tutorial.climb` | pull up | 80 |
| `tutorial.flap` | beat the wings for height, costs stamina | 80 |
| `tutorial.dive` | tuck the wings and fall, gains speed | 80 |
| `tutorial.bank` | turn by rolling | 80 |
| `tutorial.brake` | flare the wings to slow down | 80 |
| `tutorial.thermal` | circle in a warm updraft to rise for free | 80 |
| `tutorial.stall` | too slow, nose down to recover | 80 |
| `tutorial.land` | slow down over a ledge to land | 80 |
| `tutorial.vault` | jump off in mid-air | 80 |
| `tutorial.whistle` | call Vael to catch you | 80 |
| `tutorial.breath` | tap for a quick burst | 80 |
| `tutorial.breath_charge` | hold for a long arc of flame | 80 |
| `tutorial.gust` | snap the wings to throw back an attack | 80 |
| `tutorial.siphon` | open the wings inside a storm cloud to charge | 80 |
| `tutorial.lock_on` | keep the nearest enemy in view | 80 |
| `tutorial.glider_launch` | Kael jumps off with the canvas glider, Act I | 80 |
| `tutorial.glider_steer` | steer the glider | 80 |
| `tutorial.grapple` | throw the grappling hook | 80 |
| `tutorial.torch` | swing the flare-torch at the lynx pack | 80 |
| `tutorial.feed` | offer a fish to the hatchling | 80 |
| `tutorial.stealth` | stay out of the watchtower light | 80 |

#### Pause menu
Full-screen menu over the blurred game.

| Key | What it is | Max chars |
|---|---|---|
| `ui.pause.title` | heading | 20 |
| `ui.pause.resume` | button | 20 |
| `ui.pause.retry` | button, back to the last checkpoint | 24 |
| `ui.pause.controls` | button, opens the list of controls | 20 |
| `ui.pause.quit` | button, back to the title | 24 |
| `ui.pause.quit_confirm` | asks whether to leave; progress since the last checkpoint is lost | 90 |
| `ui.pause.yes` | confirm button | 14 |
| `ui.pause.no` | cancel button | 14 |

#### Controls screen
Two columns: what it does, and the key. Plain words first, so a new player understands them.

| Key | What it is | Max chars |
|---|---|---|
| `ui.controls.title` | heading | 20 |
| `ui.controls.keyboard` | tab | 18 |
| `ui.controls.gamepad` | tab | 18 |
| `ui.controls.rebind` | shown while waiting for a new key | 40 |
| `ui.controls.reset` | button, restores the default keys | 24 |
| `ui.controls.pitch_up` | nose up | 24 |
| `ui.controls.pitch_down` | nose down | 24 |
| `ui.controls.roll_left` | bank left | 24 |
| `ui.controls.roll_right` | bank right | 24 |
| `ui.controls.flap` | wingbeat | 24 |
| `ui.controls.tuck` | fold wings and dive | 24 |
| `ui.controls.brake` | flare and slow | 24 |
| `ui.controls.look` | look around | 24 |
| `ui.controls.recenter` | camera back behind Vael | 24 |
| `ui.controls.breath` | breath weapon | 24 |
| `ui.controls.gust` | wing gust | 24 |
| `ui.controls.siphon` | storm siphon | 24 |
| `ui.controls.lock_on` | lock on to an enemy | 24 |
| `ui.controls.vault` | leap off in mid-air | 24 |
| `ui.controls.whistle` | call Vael | 24 |
| `ui.controls.grapple` | grappling hook | 24 |
| `ui.controls.interact` | use, feed, mount | 24 |
| `ui.controls.move` | walk, on foot | 24 |
| `ui.controls.jump` | jump, on foot | 24 |
| `ui.controls.torch` | swing the torch | 24 |
| `ui.controls.pause` | pause | 24 |

#### Settings
More rows in the existing settings panel.

| Key | What it is | Max chars |
|---|---|---|
| `ui.settings.heading_graphics` | section heading | 20 |
| `ui.settings.heading_audio` | section heading | 20 |
| `ui.settings.heading_flight` | section heading | 20 |
| `ui.settings.heading_comfort` | section heading for accessibility options | 20 |
| `ui.settings.volume_master` | slider | 20 |
| `ui.settings.volume_music` | slider | 20 |
| `ui.settings.volume_effects` | slider, wind and creatures | 20 |
| `ui.settings.sensitivity` | slider, steering | 24 |
| `ui.settings.assist` | switch: gentle help with levelling out and avoiding rock | 24 |
| `ui.settings.assist_desc` | explains that switch | 90 |
| `ui.settings.subtitles` | switch | 20 |
| `ui.settings.subtitle_size` | slider | 20 |
| `ui.settings.camera_shake` | slider | 20 |
| `ui.settings.calm_camera` | switch: less roll and zoom, for motion sickness | 24 |
| `ui.settings.calm_camera_desc` | explains that switch | 90 |
| `ui.settings.reset` | button, all settings back to default | 24 |
| `ui.settings.on` | state | 6 |
| `ui.settings.off` | state | 6 |

#### Saves, errors and loading
Plain and helpful first, flavour second.

| Key | What it is | Max chars |
|---|---|---|
| `ui.saves.new_confirm` | a saved story exists and Take Flight would replace it | 110 |
| `ui.saves.broken` | the saved game cannot be read and a new one must be started | 110 |
| `ui.saves.act_select` | heading of the list of acts already finished | 24 |
| `ui.errors.graphics_lost` | the browser dropped the graphics; reloading fixes it and progress is saved | 120 |
| `ui.errors.reload` | button | 16 |
| `ui.errors.needs_controls` | opened on a phone or tablet; needs a keyboard or gamepad | 120 |
| `ui.loading.tip_01` | flying tip: trade height for speed | 110 |
| `ui.loading.tip_02` | flying tip: thermals rise over sunlit rock | 110 |
| `ui.loading.tip_03` | flying tip: tuck wings through the arches | 110 |
| `ui.loading.tip_04` | Vael tip: watch the ears and frill | 110 |
| `ui.loading.tip_05` | world: the Cloudsea | 110 |
| `ui.loading.tip_06` | world: Skarhold | 110 |
| `ui.loading.tip_07` | world: the Aether Ring | 110 |
| `ui.loading.tip_08` | world: the Wind-Beacons | 110 |
| `ui.credits.title` | heading | 16 |
| `ui.credits.thanks` | closing line of the credits | 140 |
| `ui.credits.sources` | heading over the list of free sounds, textures and tools used | 40 |

#### Fighting
Short cues in the fight, longer text in the ability list.

| Key | What it is | Max chars |
|---|---|---|
| `combat.ability_dive_strike` | name of the strike after a steep dive | 24 |
| `combat.ability_ember_desc` | what Ember Burst does | 120 |
| `combat.ability_flame_arc_desc` | what Focused Flame Arc does | 120 |
| `combat.ability_tempest_fire_desc` | what Tempest-Fire Beam does | 120 |
| `combat.ability_wing_gust_desc` | what Wing-Gust Parry does | 120 |
| `combat.ability_storm_siphon_desc` | what Storm Siphon does | 120 |
| `combat.ability_dive_strike_desc` | what the dive strike does | 120 |
| `combat.incoming` | a drake is about to breathe fire | 20 |
| `combat.staggered` | the enemy is stunned | 16 |
| `combat.lock_on` | an enemy is locked | 16 |
| `combat.victory` | the fight is won | 28 |
| `combat.defeat_title` | Vael is beaten; never says death | 32 |
| `combat.defeat_hint` | encouragement under it | 90 |
| `combat.retry` | button | 20 |
| `combat.boss_phase_1` | Ignis-Maw, first stage title, in the Storm Crown | 40 |
| `combat.boss_phase_2` | second stage title, down through the arches | 40 |
| `combat.boss_phase_3` | third stage title, skimming the canyons | 40 |

#### Master Soren's trials
Card before each trial, and the result after it.

| Key | What it is | Max chars |
|---|---|---|
| `trials.rings_title` | slalom through stone rings | 32 |
| `trials.rings_brief` | what to do: slalom through stone rings | 130 |
| `trials.dive_title` | canyon dive and pull-out | 32 |
| `trials.dive_brief` | what to do: canyon dive and pull-out | 130 |
| `trials.thermal_title` | endurance climb on warm air | 32 |
| `trials.thermal_brief` | what to do: endurance climb on warm air | 130 |
| `trials.catch_title` | leap off and whistle-catch | 32 |
| `trials.catch_brief` | what to do: leap off and whistle-catch | 130 |
| `trials.spar_title` | sparring flight against Astrid | 32 |
| `trials.spar_brief` | what to do: sparring flight against Astrid | 130 |
| `trials.gates_label` | label beside gates passed | 12 |
| `trials.time_label` | label beside the time | 10 |
| `trials.best_label` | label beside the best time | 10 |
| `trials.medal_1` | lowest award | 18 |
| `trials.medal_2` | middle award | 18 |
| `trials.medal_3` | highest award | 18 |
| `trials.passed` | result line | 40 |
| `trials.failed` | result line, friendly | 60 |
| `trials.new_best` | beat the best time | 24 |
| `trials.marks_earned` | heading over the Wind-Marks just earned | 28 |

#### Roost: growing and gear
The grotto in Act II, the Armory in Act III.

| Key | What it is | Max chars |
|---|---|---|
| `ui.roost.fed_label` | label beside prey eaten towards the next growth | 20 |
| `ui.roost.full` | Vael has had enough for today | 48 |
| `ui.roost.too_small` | tried to mount before Tier I | 60 |
| `ui.roost.grown_title` | heading when Vael has grown | 28 |
| `ui.roost.grown_1` | Vael is now Tier I and can be ridden | 120 |
| `ui.roost.grown_2` | Vael is now Tier II | 120 |
| `ui.roost.grown_3` | Vael is now Tier III | 120 |
| `ui.roost.fit` | button, bolt this gear on | 14 |
| `ui.roost.fitted` | gear is on | 14 |
| `ui.roost.locked` | gear not available yet | 40 |
| `ui.roost.cost_label` | label beside the price in Wind-Marks | 14 |
| `ui.roost.too_costly` | not enough Wind-Marks | 44 |

#### Speaker names
Shown before subtitles.

| Key | What it is | Max chars |
|---|---|---|
| `names.kael` | Kael | 20 |
| `names.vael` | Vael | 20 |
| `names.halvard` | Elder Halvard | 20 |
| `names.soren` | Master Soren | 20 |
| `names.astrid` | Astrid | 20 |
| `names.villager` | a villager of Skarhold | 20 |
| `names.cadet` | a cadet of the Aether Ring | 20 |

#### Codex
A book the player fills by meeting things. The three existing entries stay and need a title too.

| Key | What it is | Max chars |
|---|---|---|
| `codex.title` | name of the book | 20 |
| `codex.empty` | nothing found yet | 70 |
| `codex.new_entry` | small notice | 24 |
| `codex.titles.vael_lineage` | title of the existing entry | 36 |
| `codex.titles.skarhold_tithe` | title of the existing entry | 36 |
| `codex.titles.aether_ring_creed` | title of the existing entry | 36 |
| `codex.titles.kael` | title | 36 |
| `codex.entries.kael` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.vael` | title | 36 |
| `codex.entries.vael` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.halvard` | title | 36 |
| `codex.entries.halvard` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.soren` | title | 36 |
| `codex.entries.soren` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.astrid` | title | 36 |
| `codex.entries.astrid` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.crag_lynx` | title | 36 |
| `codex.entries.crag_lynx` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.silverfin` | title | 36 |
| `codex.entries.silverfin` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.glimmer_ray` | title | 36 |
| `codex.entries.glimmer_ray` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.crag_ram` | title | 36 |
| `codex.entries.crag_ram` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.crimson_drake` | title | 36 |
| `codex.entries.crimson_drake` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.cinder_bloods` | title | 36 |
| `codex.entries.cinder_bloods` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.ignis_maw` | title | 36 |
| `codex.entries.ignis_maw` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.cloudsea` | title | 36 |
| `codex.entries.cloudsea` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.lumen_arches` | title | 36 |
| `codex.entries.lumen_arches` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.storm_crown` | title | 36 |
| `codex.entries.storm_crown` | entry, in the voice of someone who lives in the Veyr | 320 |
| `codex.titles.wind_beacons` | title | 36 |
| `codex.entries.wind_beacons` | entry, in the voice of someone who lives in the Veyr | 320 |

#### Objectives per scene
One line at the top left. The existing `story.act_*_objective_*` lines stay as the headline of each act.

| Key | What it is | Max chars |
|---|---|---|
| `story.objectives.a1_hum` | Kael glides out on a rope repair and follows the hum | 80 |
| `story.objectives.a1_nest` | finds the egg in the broken nest | 80 |
| `story.objectives.a1_defend` | holds off the lynx pack | 80 |
| `story.objectives.a1_hatch` | Vael hatches | 80 |
| `story.objectives.a2_tithe` | Halvard speaks to the village about the Tithe | 80 |
| `story.objectives.a2_first_catch` | first Silverfin | 80 |
| `story.objectives.a2_growing` | feeding and playing in the grotto as Vael grows | 80 |
| `story.objectives.a2_lanterns` | slips past the watchtowers with a Glimmer-Ray | 80 |
| `story.objectives.a2_first_flight` | the first true flight, at dusk | 80 |
| `story.objectives.a2_raid` | two drakes burn the bridges | 80 |
| `story.objectives.a2_horn` | the village sees; Halvard blows the horn | 80 |
| `story.objectives.a3_ascent` | above the clouds for the first time | 80 |
| `story.objectives.a3_welcome` | Soren takes them in; Astrid is not impressed | 80 |
| `story.objectives.a3_trials` | the four flying trials | 80 |
| `story.objectives.a3_armory` | gear for Wind-Marks | 80 |
| `story.objectives.a3_spar` | sparring with Astrid as a squall comes in | 80 |
| `story.objectives.a3_awakening` | lightning strikes and Vael drinks it | 80 |
| `story.objectives.a4_maelstrom` | the beacons are dark and the drakes go wild | 80 |
| `story.objectives.a4_beacon_1` | first beacon | 80 |
| `story.objectives.a4_beacon_2` | second beacon | 80 |
| `story.objectives.a4_beacon_3` | third beacon | 80 |
| `story.objectives.a4_apex` | Vael becomes Storm-Forged | 80 |
| `story.objectives.a4_ignis` | the three-stage fight with Ignis-Maw | 80 |
| `story.objectives.a4_dawn` | the Maelstrom ends | 80 |
| `story.objectives.a4_open_sky` | free flight afterwards | 80 |

### Free flight, revision (requested by `@claude`, 2026-12-24): `OPEN`

| Key | Screen / Context | Max Length | Status |
|---|---|---|---|
| `ui.title_screen.story_locked` | Says that flight is still being forged, but "Open Sky Free Flight" now works. Only the story ("Take Flight") is still locked | 70 | `REVISE` |

### Act I on foot (requested by `@claude`, 2026-12-24): `OPEN`

| Key | Screen / Context | Max Length | Status |
|---|---|---|---|
| `ui.controls.spark` | Pause screen's list of controls, and beside the torch's charge bar in the lynx fight: the key that throws a burst of sparks from the flare-torch and drives off everything in front of Kael. Refills in 18 s. Stands next to `ui.controls.torch` ("Swing Flare-Torch"). The game shows only the key until this is written | 24 | `OPEN` |

### Act III (requested by `@claude`, 2026-12-24): `OPEN`

| Key | Screen / Context | Max Length | Status |
|---|---|---|---|
| `tutorial.glider_open` | Whistle-catch trial, and any time Kael has jumped off Vael and falls: which key snaps the glider open in mid-air. Holds `{key}`. Until it is written the game shows `hud.vault_prompt` | 70 | `OPEN` |

### Menus and credits (requested by `@claude`, 2026-12-24): `OPEN`

Until these are written, the game leaves the words out (the sliders have icons, the numbers stand alone) or uses the older key named below.
"Wind & World" (`ui.settings.volume_effects`) labels the slider for wind, sea and village, and "Music Volume" the one for music.

| Key | Screen / Context | Max Length | Status |
|---|---|---|---|
| `ui.settings.volume_creatures` | Settings, third volume slider: wingbeats, footsteps, Vael's calls, fire, lynx and drakes. Stands between "Music Volume" and "Wind & World" | 20 | `OPEN` |
| `ui.settings.text_size` | Settings: the size of all text, not only subtitles. Until then "Subtitle Size" is shown | 20 | `OPEN` |
| `hud.unit_speed` | Behind the speed at the lower right, small: kilometres per hour, as on plate 23 | 5 | `OPEN` |
| `hud.unit_height` | Behind the height at the lower right, small: metres, as on plate 23 | 3 | `OPEN` |
| `ui.credits.music` | Credits heading over the pieces of music | 24 | `OPEN` |
| `ui.credits.sounds` | Credits heading over the recorded sounds | 24 | `OPEN` |
| `ui.credits.scans` | Credits heading over scanned rock, wood and plants (Poly Haven) | 24 | `OPEN` |
| `ui.credits.models` | Credits heading over the tools that made the 3D sculpts | 24 | `OPEN` |
| `ui.credits.fonts` | Credits heading over the typefaces | 24 | `OPEN` |
| `ui.credits.tools` | Credits heading over the software that the game is built with | 24 | `OPEN` |
| `hud.village_lost` | Shown for three seconds in `a2_raid` when the drakes have set the decks on fire five times and the fight starts again. Same voice as `hud.spotted` | 40 | `OPEN` |
| `hud.hurry` | Shown once, when a player has watched a scene for four seconds without being able to do anything: holding the use key (E) makes it run by faster | 40 | `OPEN` |

### Mouse (requested by `@claude`, 2026-12-24): `OPEN`

| Key | Screen / Context | Max Length | Status |
|---|---|---|---|
| `ui.settings.mouse_sensitivity` | Settings, slider under "Flight": how far the view turns when the mouse moves, on foot and in flight. Until then "Flight Sensitivity" is shown, which only names half of it | 20 | `OPEN` |

### A setting for strong computers (requested by `@claude`, 2026-12-24): `OPEN`

| Key | Screen / Context | Max Length | Status |
|---|---|---|---|
| `ui.settings.quality_ultra` | Settings, "Visual Quality": the fourth and highest choice, above "Cinematic", for desktop gaming computers. It is chosen by itself on the first start there. Until then "Cinematic +" is shown | 24 | `OPEN` |

### Act III, things to do between the lines (requested by `@claude`, 2026-12-24): `OPEN`

| Key | Screen / Context | Max Length | Status |
|---|---|---|---|
| `tutorial.touch` | `a3_welcome`: Soren has asked everyone to look at Vael, and the player walks up and lays a hand on Vael's muzzle, which makes blue static leap. Holds `{key}`. Until then only "Vael" is shown beside the key | 70 | `OPEN` |
| `tutorial.strap` | `a3_armory`: the piece lies on Vael's back and the player pulls the straps tight. Holds `{key}`. Until then "Bolt On" is shown | 70 | `OPEN` |
