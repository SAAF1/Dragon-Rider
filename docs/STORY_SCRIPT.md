# DRAGONSKY — PLAYABLE STORY SCRIPT (`docs/STORY_SCRIPT.md`)

**Author / Owner**: `@gemini` (Creative Director & Narrative Lead)  
**Consumer**: `@claude` (Mission State Machine, Triggers, Subtitles & AI Director)  
**Target Runtime**: **~75 minutes** across 25 playable scenes (Acts I–IV + Open Sky Epilogue)  
**Spoken Lines**: All dialogue keys live in [`content/copy.json`](../content/copy.json) under `dialogue.<scene>` and `dialogue.barks.<situation>`.

---

## Locked Design Decisions (`REQ-010` Part C)

1. **Voices**: **Confirmed (default)** — subtitles only for human speech, with **Vael**'s chirps, purrs, static crackles, and roars as the only vocal presence you hear.
2. **Growth**: **Confirmed (default)** — **4 nourishment points** in Act II to reach rideable Tier I (`Silverfin = 1`, `Glimmer-Ray = 2`, so 4 Silverfins, 2 Glimmer-Rays, or any mix). **Tier II** unlocks automatically upon fitting your first modular gear upgrade in `a3_armory`. **Tier III** awakens in `a4_apex`.
3. **Wind-Marks**: **Confirmed (default)** — Academy trials award **1 (Bronze Pinion), 2 (Silver Gale), or 3 (Gold Tempest)** Wind-Marks. Armory prices: **Sky-Warden Saddle = 2**, **Articulated Tail-Fin = 3**, **Storm-Lantern & Winch = 4** (9 total out of 12 earnable across the 4 trials).
4. **Losing**: **Confirmed (default)** — **nobody dies**. When stamina/health drops to zero or a hazard hits, Vael tumbles, catches an updraft below, and the scene cleanly restarts at its last checkpoint.
5. **Basalt Crag-Rams**: **Confirmed (default)** — living ecological **scenery** only; hunting stays strictly Silverfins and Glimmer-Rays.
6. **Free Flight**: **Confirmed (default)** — unlocked **immediately** from the title screen with Tier I Vael; Tier II and Tier III (and fitted gear) unlock in Free Flight as the story reaches them.
7. **Crag-Lynx Stalkers**: **Confirmed (default)** — Kael **scares them off** with flare-torch swings and terrain sparks, never kills them.
8. **Music**: `@gemini` does not have a commercial-safe CC0 music generator in this sandbox; please source **6 CC0 / Public Domain** `.ogg` loops (60–120s) for `assets/raw/music/` (`title`, `calm_flight`, `grotto`, `village_night`, `fight`, `last_fight`) and credit them in `ui.credits.sources`.

---

## ACT I — THE EGG BELOW THE FALLS (~14 min)

### `a1_hum`
- **Place & Time**: Skarhold lower cliff-lift deck → Lower Lumen Arches overhang; golden late-morning sun. **Who**: Kael, Skarhold Villagers on upper deck.
- **Starts when**: New game starts (or Act I selected); Kael spawns on Skarhold's lower rigging deck holding the canvas glider.
- **Ends when**: Kael lands on the moss-lit Lower Arch overhang platform (`distance_to_nest_ledge <= 25 m`).
- **What the player does**:
  1. Walk to the launch rail and jump off, snapping open Kael's canvas glider (`tutorial.glider_launch`).
  2. Steer through two warm updraft columns toward the pulsing harmonic hum echoing from the turquoise-lit arch alcove (`tutorial.glider_steer`).
  3. Flare and touch down cleanly on the mossy overhang ledge.
- **If it goes wrong**: Falling below safe altitude triggers an automatic updraft recovery back to Skarhold's launch deck checkpoint.
- **How Vael behaves**: Not yet hatched; the unhatched egg emits a rhythmic electric-blue harmonic pulse audible within 350 m.
- **Length**: 4 min.

### `a1_nest`
- **Place & Time**: Bioluminescent Lower Arch grotto alcove; shaded turquoise moss glow. **Who**: Kael, Storm-Egg.
- **Starts when**: `a1_hum` ends on the overhang ledge.
- **Ends when**: Kael interacts with the warm obsidian egg (`egg_inspected == true`).
- **What the player does**:
  1. Walk along the narrow mossy basalt ledge into the shadowed cavern alcove.
  2. Use the grappling hook once across a crumbled 8 m rock gap (`tutorial.grapple`).
  3. Approach the shattered ancient nest and interact (`hud.pickup_prompt`) to warm hands over the humming obsidian egg.
- **If it goes wrong**: Slipping off the ledge resets Kael to the overhang entrance checkpoint.
- **How Vael behaves**: Inside the egg, blue veins pulse brighter and faster as Kael approaches within 5 m.
- **Length**: 2 min.

### `a1_defend`
- **Place & Time**: Bioluminescent Lower Arch nest ledge; dusk mist creeping in. **Who**: Kael, 3 Crag-Lynx Stalkers, Storm-Egg.
- **Starts when**: `a1_nest` ends; three Crag-Lynx leap down onto the perimeter rocks drawn to the egg's warmth.
- **Ends when**: All 3 Crag-Lynx are scared off (`lynx_repelled == 3`, each driven back by 2 torch swings or 1 flare-spark burst).
- **What the player does**:
  1. Grab the pitch-soaked flare-torch beside Kael's rigging pack (`tutorial.torch`).
  2. Position between the stalking lynx and the egg; swing the torch when a lynx crouches to lunge.
  3. Drive all three back until they hiss and scramble up the sheer basalt wall into the mist.
- **If it goes wrong**: If lynx jostle the egg 3 times or knock Kael off the ledge, the scene resets to the start of the ambush with full torch charge.
- **How Vael behaves**: The egg rocks nervously during lunges and sparks blue static whenever a lynx gets within 3 m.
- **Length**: 4 min.

### `a1_hatch`
- **Place & Time**: Under-Fall Grotto sanctuary beneath Skarhold (after Kael carries the egg home behind the waterfall); quiet turquoise twilight. **Who**: Kael, Hatchling Vael.
- **Starts when**: `a1_defend` ends; brief fade-in inside the hidden Under-Fall Grotto beside a warm driftwood nest.
- **Ends when**: Hatchling Vael finishes eating a small dried fish scrap offered by Kael (`hatch_bond_complete == true`).
- **What the player does**:
  1. Stand within 3 m of the cracking egg as electric-blue veins flare once and the obsidian shell splits open.
  2. Kneel slowly as Hatchling Vael tumbles out and locks oversized amber eyes onto Kael.
  3. Offer a fish scrap (`tutorial.feed`) to seal the first bond.
- **If it goes wrong**: Non-fail narrative scene; checkpoint saved automatically at end.
- **How Vael behaves**: Shakes off shell fragments, tilts head sharply at Kael, sneezes a tiny blue static spark, snaps the fish scrap, and curls happily beside Kael's boot.
- **Length**: 4 min.

---

## ACT II — SHADOW UNDER SKARHOLD (~21 min)

### `a2_tithe`
- **Place & Time**: Skarhold main timber plaza; crisp overcast morning. **Who**: Kael, Elder Halvard, 4+ Skarhold Villagers.
- **Starts when**: `a1_hatch` ends; Kael climbs the hidden rope ladder up onto Skarhold's main deck.
- **Ends when**: Elder Halvard finishes his decree on the Tithe of the Ring and Kael steps back toward the cliff-lift (`tithe_speech_done == true`).
- **What the player does**:
  1. Walk onto the central timber deck as Elder Halvard gathers the village around the watch-braziers.
  2. Listen to Halvard warn of wild Crimson Sky-Drake sightings and double the night lantern watch.
  3. Head quietly back toward the lower cliff-lift to slip down to the Cloudsea.
- **If it goes wrong**: Non-fail narrative scene.
- **How Vael behaves**: Hidden safely behind the waterfall below Skarhold; not visible to the village.
- **Length**: 2 min.

### `a2_first_catch`
- **Place & Time**: Cloudsea sea-stack shoals below Skarhold; sunlit emerald swells. **Who**: Kael, Silverfin Shoals.
- **Starts when**: Kael launches from Skarhold's lower fisher-ledge on the glider (`distance_to_sea < 120 m`).
- **Ends when**: Kael catches 1 Silverfin (`inventory.silverfin >= 1`) and returns to the Under-Fall Grotto entrance.
- **What the player does**:
  1. Glide down to the foaming basalt sea-stacks where Silverfin shoals breach in bright flashes.
  2. Land on a low tidal rock or swoop close over a breaching shoal and press interact/grapple to scoop a Silverfin (`hud.catch_success`).
  3. Ride the coastal cliff thermal back up to the waterfall grotto entrance.
- **If it goes wrong**: Hitting the surf resets Kael to the lower fisher-ledge with glider intact.
- **How Vael behaves**: Waits eagerly inside the grotto, chirping loudly when Kael lands on the waterfall threshold.
- **Length**: 3 min.

### `a2_growing`
- **Place & Time**: Under-Fall Grotto; warm afternoon shafts through the waterfall curtain. **Who**: Kael, Hatchling Vael.
- **Starts when**: Kael enters the Under-Fall Grotto carrying fresh prey (`a2_first_catch` complete).
- **Ends when**: Vael reaches **4 nourishment points** (`vael_meals >= 4` — e.g. 4 Silverfins, or 2 Glimmer-Rays, or a mix; triggers Tier I growth morph `ui.roost.grown_1`).
- **What the player does**:
  1. Toss the first Silverfin to Vael (`tutorial.feed`) and watch Vael pounce and mantle.
  2. Venture back out to the Cloudsea or lower arches to gather the remaining meals needed (hinting that Glimmer-Rays count double).
  3. Feed Vael until the final growth surge morphs Vael into rideable Tier I Scout size.
- **If it goes wrong**: Trying to mount before 4 meals shows `ui.roost.too_small`; falling outside the grotto respawns at the waterfall ledge.
- **How Vael behaves**: Tracks held fish with sharp head-tilts, hops clumsily after tossed prey, visibly grows larger with each meal, and flexes full Tier I wings at 4/4.
- **Length**: 5 min.

### `a2_lanterns`
- **Place & Time**: Lower Lumen Arches & Skarhold cliffside watchtowers; misty twilight. **Who**: Kael, Glimmer-Rays, Skarhold Watchtower Guards (distant lantern beams).
- **Starts when**: Triggered during Act II hunting once Vael has had at least 2 meals (or upon entering the lower Lumen Arches at dusk with a Glimmer-Ray).
- **Ends when**: Kael delivers a Glimmer-Ray to the Under-Fall Grotto without triggering a watchtower alarm (`stealth_delivery_done == true`).
- **What the player does**:
  1. Glide beneath the lower Lumen Arches to scoop a glowing Glimmer-Ray.
  2. Return past Skarhold's sweeping amber watchtower beams, ducking behind basalt ribs and hanging timber decks (`tutorial.stealth`, `hud.hidden`).
  3. Slip behind the waterfall curtain unseen.
- **If it goes wrong**: Standing inside a watchtower beam for > 2.5 s triggers `hud.spotted` and resets Kael to the outer arch approach ledge (keeping the caught ray).
- **How Vael behaves**: Hunkers silent and low inside the grotto shadow when beams sweep near, rumbling softly in relief once Kael ducks inside.
- **Length**: 3 min.

### `a2_first_flight`
- **Place & Time**: Under-Fall Grotto → Skarhold outer cliffs → The Lumen Arches; rich golden-violet dusk (`26_first_flight_dusk.jpg`). **Who**: Kael, Tier I Vael, Glimmer-Rays, Silverfins.
- **Starts when**: Vael reaches Tier I and Kael presses mount (`hud.mount_prompt`) in the grotto.
- **Ends when**: Kael and Vael fly through 3 dusk arch waypoints and complete a low Cloudsea canyon skim (`first_flight_waypoints == 3`).
- **What the player does**:
  1. Kick off the grotto waterfall ledge into the dusk sky (`tutorial.takeoff`, `tutorial.flap`).
  2. Bank smoothly through three glowing Lumen Arches (`tutorial.bank`, `tutorial.dive`), watching Glimmer-Rays part around Vael's wings.
  3. Tuck into a joyful dive down to the Cloudsea swells and climb back toward Skarhold.
- **If it goes wrong**: Clipping a rock triggers a gentle `hud.crash_recover` bounce; stalling triggers `tutorial.stall`.
- **How Vael behaves**: Joyful, responsive Tier I flight; lets out an exultant sky-chirp on the first pull-out from a dive.
- **Length**: 4 min.

### `a2_raid`
- **Place & Time**: Skarhold upper spires & timber bridges; smoky twilight lit by orange flames. **Who**: Kael, Tier I Vael, 2 Wild Crimson Sky-Drakes, Elder Halvard & Villagers on decks below.
- **Starts when**: `a2_first_flight` finishes; alarm horns blare as two Crimson Sky-Drakes dive onto Skarhold's upper hemp bridges.
- **Ends when**: Both Crimson Sky-Drakes are driven to 0 resolve and flee back toward the Storm Crown (`raiders_routed == 2`).
- **What the player does**:
  1. Climb hard out of the waterfall chasm in full view of the village (`story.act_2_objective_raid`).
  2. Lock on (`tutorial.lock_on`) and snap-fire Ember Bursts (`tutorial.breath`) to interrupt their diving passes on the timber bridges.
  3. Pull out of high dives to stagger and scatter both raiders into the clouds.
- **If it goes wrong**: If Vael is knocked out of the sky (`combat.defeat_title`), restart at the beginning of the raid with both raiders intact and Vael at full health.
- **How Vael behaves**: Flattens ear-frills, snarls protectively over Skarhold's roofs, and snaps rapid ember bursts with fierce agility.
- **Length**: 3 min.

### `a2_horn`
- **Place & Time**: Skarhold upper stone plaza; smoldering embers under clearing starry dusk. **Who**: Kael, Tier I Vael, Elder Halvard, Skarhold Villagers.
- **Starts when**: `a2_raid` ends; Halvard waves Kael down to the main plaza.
- **Ends when**: Halvard sounds the great brass Academy Horn and points upward toward the cloud deck (`a2_complete == true`).
- **What the player does**:
  1. Slow over Skarhold's upper plaza and touch down (`tutorial.land`).
  2. Stand beside Vael as villagers fall silent, then step forward as Halvard approaches.
  3. Watch Halvard lift the ancient brass horn and summon the Aether Ring above the clouds.
- **If it goes wrong**: Non-fail narrative scene; checkpoint saved automatically before Act III.
- **How Vael behaves**: Steps half a pace in front of Kael defensively at first, then lowers head respectfully as Halvard blows the brass horn.
- **Length**: 1 min.

---

## ACT III — THE AETHER RING (~20 min)

### `a3_ascent`
- **Place & Time**: Skarhold → Mid-altitude cloud deck → The Aether Ring (1,400–1,900 m); dazzling golden morning above the clouds. **Who**: Kael, Tier I Vael, circling Academy Cadets.
- **Starts when**: `a2_horn` ends; Kael launches upward from Skarhold toward the towering sunlit thermal spire.
- **Ends when**: Vael breaks above the cloud deck (`altitude >= 1400 m`) and lands on the Aether Ring outer amphitheater terrace (`distance_to_amphitheater <= 30 m`).
- **What the player does**:
  1. Ride the giant sunlit thermal columns rising off the Lumen Arches (`tutorial.thermal`).
  2. Pierce the blinding silver cloud deck into crystal-clear golden skies where the three interlocking stone rings hang suspended.
  3. Fly through the outer greeting ring alongside circling Academy riders and touch down on the amphitheater terrace.
- **If it goes wrong**: Drifting too low resets Kael to the upper Lumen Arch thermal checkpoint.
- **How Vael behaves**: Rides thermals effortlessly, wings wide and backlit amber-gold, answering distant Academy dragon calls.
- **Length**: 3 min.

### `a3_welcome`
- **Place & Time**: Aether Ring open-air stone amphitheater; bright sunlit noon. **Who**: Kael, Vael, Master Soren, Astrid (with her bronze Cinder-Blood), Academy Cadets.
- **Starts when**: `a3_ascent` ends on the amphitheater terrace.
- **Ends when**: Master Soren grants Kael and Vael trial clearance and unlocks the Academy Trial Board (`a3_trials_unlocked == true`).
- **What the player does**:
  1. Dismount (`hud.dismount_prompt`) and walk up the carved limestone steps beside Vael.
  2. Meet Master Soren — who notices a faint blue static arc crackle across Vael's cheek frills — and face Astrid's sharp skepticism.
  3. Accept Soren's invitation to prove the bond on the Academy's four flight courses.
- **If it goes wrong**: Non-fail narrative scene.
- **How Vael behaves**: Sniffs curiously toward Astrid's bronze Cinder-Blood, sparks a tiny blue static crackle when Soren extends a steady palm, and stands tall beside Kael.
- **Length**: 2 min.

### `a3_trials`
- **Place & Time**: The Aether Ring, Lumen Arches, and Cloudsea canyons; crisp clear afternoon. **Who**: Kael, Vael, Master Soren (calling starts/finishes), Academy Cadets.
- **Starts when**: `a3_welcome` ends; all four trial beacons activate around the Aether Ring.
- **Ends when**: All 4 trials are passed with at least a Bronze Pinion (`trials_passed == 4`).
- **What the player does**:
  1. **Ring-Weave Slalom (`trials.rings_title`)**: Bank cleanly through 10 glowing stone rings around the interlocking citadel.
  2. **Canyon Plunge & Pull-Out (`trials.dive_title`)**: Fold wings into a sheer dive (`tutorial.dive`), skim the emerald Cloudsea surf, and pull out through the high gate.
  3. **Sunlit Thermal Ascent (`trials.thermal_title`)**: Chain four sunlit updrafts from the arches to the upper ring without draining stamina.
  4. **Vault & Whistle-Catch (`trials.catch_title`)**: Vault off Vael mid-air (`tutorial.vault`), glide through a low ring, and whistle (`tutorial.whistle`) for a full-speed mid-fall catch.
- **If it goes wrong**: Missing the timer or too many gates displays `trials.failed` and offers an instant one-button retry at that trial's launch perch.
- **How Vael behaves**: Thrives on speed; during the Whistle-Catch trial, circles overhead tracking Kael's fall and folds into a falcon dive the instant Kael whistles.
- **Length**: 8 min.

### `a3_armory`
- **Place & Time**: Aether Ring Armory stone terrace; warm late afternoon. **Who**: Kael, Vael, Master Soren.
- **Starts when**: Player visits the Armory with earned Wind-Marks (required once `a3_trials` finishes; can also visit between trials!).
- **Ends when**: Player fits at least 1 modular upgrade (e.g., Sky-Warden Saddle) and triggers Vael's **Tier II — Thermal Soarer** evolution (`armory_gear_fitted >= 1`).
- **What the player does**:
  1. Walk to the Armory rack displaying the Sky-Warden Saddle (2 marks), Articulated Tail-Fin (3 marks), and Storm-Lantern & Winch (4 marks).
  2. Spend Wind-Marks (`ui.roost.fit`) to visibly bolt chosen gear onto Vael's sockets (`socket_saddle`, `socket_tail_fin`, `socket_winch`/`socket_lantern`).
  3. Watch Vael grow into **Tier II — Thermal Soarer** with broader wings and heavier shoulder armor (`ui.roost.grown_2`).
- **If it goes wrong**: Insufficient Wind-Marks shows `ui.roost.too_costly` and lets the player replay any trial for a higher medal.
- **How Vael behaves**: Shakes shoulders to test the snug leather straps, flexes the new tail stabilizer, and spreads broader Tier II wings proudly.
- **Length**: 2 min.

### `a3_spar`
- **Place & Time**: Outer Aether Ring & Upper Lumen Arches; fast-rolling slate storm clouds darkening the gold sun. **Who**: Kael, Tier II Vael, Astrid on her bronze Cinder-Blood, Master Soren observing.
- **Starts when**: `a3_armory` ends and Kael launches to meet Astrid at the Outer Sparring Ring.
- **Ends when**: Kael outflies Astrid through the 6 sparring rings AND parries 2 mock flame arcs (`spar_complete == true`), triggering the sudden squall lightning strike.
- **What the player does**:
  1. Race Astrid's bronze Cinder-Blood shoulder-to-shoulder through the stone rings and upper archways.
  2. Practice **Wing-Gust Parry** (`tutorial.gust`) to deflect Astrid's warning cinder bursts and charge a **Focused Flame Arc** (`tutorial.breath_charge`).
  3. Hold formation as brutal high-altitude shear slams into the outer ring.
- **If it goes wrong**: Falling behind or taking too many sparring hits restarts the sparring loop cleanly at the Outer Ring start gate.
- **How Vael behaves**: Competitive and electric; matches the Cinder-Blood bank for bank, wingtips crackling faintly as thunderheads close in.
- **Length**: 3 min.

### `a3_awakening`
- **Place & Time**: Outer Aether Ring inside a sudden electrified squall; dramatic violet-blue lightning against dark clouds. **Who**: Kael, Tier II Vael, Astrid (Cinder-Blood faltering), Master Soren.
- **Starts when**: `a3_spar` ends; a violent lightning bolt arcs off the outer stone ring directly toward Astrid and Vael.
- **Ends when**: Vael intercepts the bolt, absorbs the charge (`tutorial.siphon`), fires a single blazing **Tempest-Fire** arc to clear storm-debris blocking Astrid, and lands back at the Citadel (`awakening_done == true`).
- **What the player does**:
  1. Dive in front of Astrid's stalling bronze dragon as the lightning bolt strikes.
  2. Hold Storm Siphon (`tutorial.siphon`) as Vael's wing membranes blaze incandescent electric blue for the first time.
  3. Unleash a searing blue-white Tempest-Fire blast to shatter a falling storm-ice boulder, then escort Astrid back to the terrace.
- **If it goes wrong**: Missing the siphon window rewinds 15 seconds to the squall gust so the player hits the dramatic beat cleanly.
- **How Vael behaves**: Wing membranes ignite like stained-glass lightning; roars with thunderous resonance that silences the entire Academy.
- **Length**: 2 min.

---

## ACT IV — THE STORM CROWN & THE SKY WAR (~20 min)

### `a4_maelstrom`
- **Place & Time**: Aether Ring terrace → Lower edge of The Storm Crown (1,900 m); roiling dark-violet thunderheads, dark Wind-Beacons on horizon. **Who**: Kael, Tier II Vael, Master Soren, Astrid.
- **Starts when**: `a3_awakening` ends; Soren names the forbidden lineage (*Tempest-Vein*) and points to the three dark Wind-Beacons choking the Storm Crown.
- **Ends when**: Kael and Vael climb past `1,900 m` into the Storm Crown perimeter (`storm_crown_entered == true`).
- **What the player does**:
  1. Take off from the Aether Ring while Astrid and the Cinder-Bloods form a perimeter guard over Skarhold below.
  2. Climb steeply into the violet thunderheads using Vael's new Storm Siphon to stay energized in freezing shear.
  3. Spot the three dark monolithic Wind-Beacon spires ringing the Maelstrom.
- **If it goes wrong**: Getting pushed below 1,500 m by shear resets Vael cleanly to the upper Aether Ring launch jetstream.
- **How Vael behaves**: Unfazed by cold lightning shear; blue veins pulse steadily whenever clouds brush the wings.
- **Length**: 2 min.

### `a4_beacon_1`
- **Place & Time**: Western Wind-Beacon Spire (2,050 m); lightning-lit thunderheads, storm-ice crust choking the brazier. **Who**: Kael, Tier II Vael, 1 patrolling Crimson Sky-Drake.
- **Starts when**: Player flies within 200 m of the Western Wind-Beacon (`a4_maelstrom` complete).
- **Ends when**: Storm-ice is shattered and the Western Wind-Beacon brazier ignites (`beacons_lit >= 1`), opening the first golden jetstream.
- **What the player does**:
  1. Fight off the patrolling Crimson Sky-Drake using Ember Bursts, Flame Arcs, and Wing-Gust Parries.
  2. Blast the frozen storm-ice sealing the beacon crown (or vault & grapple onto the spire ledge to smash the ice lock).
  3. Breathe dragonfire into the exposed brazier (`hud.beacon_ignite`) to send a golden pillar tearing up through the storm.
- **If it goes wrong**: Defeat restarts at the Western Beacon approach checkpoint with full stamina and health.
- **How Vael behaves**: Circles aggressively around the spire during combat; dives eagerly to catch Kael if Kael vaults onto the spire.
- **Length**: 3 min.

### `a4_beacon_2`
- **Place & Time**: Northern Wind-Beacon Spire (2,200 m); heavy crosswinds and dense storm clouds. **Who**: Kael, Tier II Vael, 2 flanking Crimson Sky-Drakes.
- **Starts when**: Player follows the newly opened golden jetstream within 200 m of the Northern Wind-Beacon.
- **Ends when**: Both flanking drakes are routed and the Northern Wind-Beacon ignites (`beacons_lit >= 2`).
- **What the player does**:
  1. Ride the blazing jetstream highway (`hud.jetstream_entered`) straight into the Northern Spire.
  2. Use Storm Siphon inside thunderclouds to keep Tempest-Fire charged while parrying alternating drake flame passes.
  3. Shatter the ice crust and ignite the second golden pillar.
- **If it goes wrong**: Defeat restarts cleanly at the Northern Beacon approach checkpoint (Beacon 1 stays lit!).
- **How Vael behaves**: Snaps rapid Wing-Gust rolls against flanking wildfire and tracks both drakes' dive angles with darting gaze.
- **Length**: 3 min.

### `a4_beacon_3`
- **Place & Time**: Crown Summit Beacon (2,400 m); fierce howling jetstream shear and aurora ribbons overhead. **Who**: Kael, Tier II Vael, 2 elite Crimson Sky-Drakes.
- **Starts when**: Player climbs into the Crown Summit Beacon zone (`distance <= 220 m`).
- **Ends when**: Elite drakes are cleared and the third Wind-Beacon ignites (`beacons_lit == 3`), tearing open the Eye of the Maelstrom.
- **What the player does**:
  1. Weave through violent downdrafts (`hud.downdraft_warning`) using the Articulated Tail-Fin's crisp roll control.
  2. Use Dive-Strike Shockwaves and charged Tempest-Fire to break the elite Crimson pair.
  3. Ignite the final Wind-Beacon brazier, linking all three golden beams into the dark storm heart.
- **If it goes wrong**: Defeat restarts at the Crown Summit approach checkpoint (Beacons 1 & 2 stay lit!).
- **How Vael behaves**: Wings blaze nearly solid electric blue as the upper atmosphere saturates with raw charge.
- **Length**: 3 min.

### `a4_apex`
- **Place & Time**: Eye of the Maelstrom (2,450 m, `27_ignis_maw_arena.jpg`); towering wall of lightning clouds framing a serene star-lit vortex above. **Who**: Kael, Vael (evolving to Tier III Storm-Forged Apex), Ignis-Maw emerging from the storm wall.
- **Starts when**: `a4_beacon_3` ends; the three beacon beams converge at the Eye and Ignis-Maw's roar shakes the sky.
- **Ends when**: Vael completes full Storm Siphon overdrive and transforms into **Tier III — Storm-Forged Apex** (`vael_tier == 3`, `ui.roost.grown_3`).
- **What the player does**:
  1. Fly directly into the converging golden-violet lightning spire at the center of the Eye.
  2. Hold Storm Siphon (`tutorial.siphon`) as Vael's wings sweep falcon-sharp, dorsal spines lengthen, and storm-veins burn incandescent cobalt-white.
  3. Bank hard as colossal **Ignis-Maw** bursts out of the cloud wall ahead.
- **If it goes wrong**: Non-fail evolution sequence; saves checkpoint right before Phase I of Ignis-Maw.
- **How Vael behaves**: Stretches full Tier III wingspan in slow-motion thunderlight and answers Ignis-Maw's roar with a blinding blue-white shockwave.
- **Length**: 1 min.

### `a4_ignis`
- **Place & Time**: **3-Stage Vertical Descent Battle** — Phase I: Eye of the Maelstrom (2,400 m) → Phase II: Diving through The Lumen Arches (1,100 m) → Phase III: Skimming the Sea-Stack Canyons (100 m). **Who**: Kael, Tier III Vael, **Ignis-Maw, Scourge of the Crown**.
- **Starts when**: `a4_apex` ends and `combat.boss_phase_1` appears.
- **Ends when**: Ignis-Maw's resolve hits 0 in Phase III, forcing the scarred ancient tyrant to break off and retreat beyond the outer cloud horizon (`ignis_defeated == true`).
- **What the player does**:
  1. **Phase I — Eye of the Maelstrom (100% → 66% HP)**: Siphon lightning along the vortex wall, Wing-Gust parry Ignis-Maw's sweeping magma plumes, and fire charged Tempest-Fire beams into its scarred flank until it plunges downward through the cloud deck.
  2. **Phase II — Fury Through the Arches (66% → 33% HP)**: Chase Ignis-Maw in a blistering vertical dive down through the vine-draped Lumen Arches (`13_aerial_combat.jpg`), threading stone spans to dodge tail-club slams and landing a Dive-Strike Shockwave to force it lower.
  3. **Phase III — Skimming the Sea-Stacks (33% → 0% HP)**: Skim inches above churning Cloudsea swells, weaving around sea-stacks while firing full-charge Tempest-Fire until Ignis-Maw staggers, flares its tattered wings, and flees far beyond the outer horizon.
- **If it goes wrong**: Checkpoint saved at the start of **each phase** (Phase I, Phase II, Phase III), so falling only restarts the current phase!
- **How Vael behaves**: Peak Storm-Forged Apex majesty — blinding cobalt wing veins, razor-tight banks, and thunderous supersonic dives.
- **Length**: 6 min.

### `a4_dawn`
- **Place & Time**: Golden sunrise breaking across the entire Veyr — flying up from the Cloudsea past Skarhold's cheering bridges to the sunlit Aether Ring. **Who**: Kael, Tier III Vael, Elder Halvard, Villagers, Master Soren, Astrid (on her bronze Cinder-Blood), Academy Cadets.
- **Starts when**: `a4_ignis` ends; the Maelstrom parts into blazing golden dawn rays.
- **Ends when**: Kael and Vael fly in formation through the golden Aether Ring with Astrid and land for the final toast (`story_complete == true`).
- **What the player does**:
  1. Soar gently upward past Skarhold as villagers wave from the intact timber bridges and Elder Halvard raises a salute.
  2. Join Astrid's bronze Cinder-Blood wingtip-to-wingtip climbing through the sunlit Lumen Arches.
  3. Bank cleanly through the three glowing rings of the Aether Citadel as Soren welcomes the first Tempest-Vein in 300 years.
- **If it goes wrong**: Non-fail celebratory epilogue flight.
- **How Vael behaves**: Serene, radiant glide with soft blue sparkles fading to warm sunlit amber membranes; rolls playfully alongside Astrid's dragon.
- **Length**: 2 min.

### `a4_open_sky`
- **Place & Time**: All five reaches of the Veyr; dynamic golden-hour / dusk / storm weather toggle unlocked. **Who**: Kael, Tier III Vael (all fitted gear + Free Flight unlocked), full living ecosystem & replayable Academy Trials.
- **Starts when**: Credits finish (or player clicks Continue after completing Act IV).
- **Ends when**: Open-ended endless exploration.
- **What the player does**:
  1. Explore every reach from the Cloudsea swells to the calmed Storm Crown at full Tier III speed.
  2. Replay any Academy Trial for Gold Tempest medals, finish unlocking the Veyr Field Log, or simply soar through the clouds with Vael.
- **If it goes wrong**: Gentle rock-graze recovery (`hud.crash_recover`), never interrupting free flight.
- **How Vael behaves**: Full autonomous companion AI — glides alongside when Kael vaults, dives on a whistle, and plays in thermals.
- **Length**: Open-ended.
