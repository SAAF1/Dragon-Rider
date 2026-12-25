# Quality audit of the story

## Third report: for someone who has never seen the game, 25 December 2026, on `051afcc`

All four acts, for the first time. The older reports follow below unchanged. Pictures: `docs/audit/third/`.

**Verdict.** The game opens and ends beautifully, and the new daylight clouds are a clear step up. Between those points three causes make most of the bad pictures: a dark hero on a dark ground, light that turns the air into flat colour, and a walking camera that does not avoid Vael. The blind score has not moved: 4.6 now, 4.5 before.

### The three worst pictures, and why (`worst.jpg`)

1. **The camera inside Vael's skull**, `a3_armory`. When Soren has spoken and the player stands still, the walking camera settles in Vael's head after 1.6 s and is still there at 4 s, the last picture taken. *Cause, read in the code and not tested by a change:* the camera keeps 4.3 m behind Kael, Vael stands 5 m behind Kael with the head towards them, and Vael does not seem to count as something to avoid. Every scene on foot with a grown Vael behind Kael is open to it.
2. **The lit beacon as a beige card**, `a4_beacon_1` (also seen at beacons 2 and 3 on the older build `8d6c49b`). The reward for the whole scene is a blank picture. *Likely cause, not tested:* the glow of the pillar fills the air so strongly that sky, clouds and tower vanish. The orange haze behind Vael in `a2_first_flight` (`also.jpg`) looks like the same family: light in the air too strong at short range.
3. **A black glider on a black cliff**, `a2_lanterns`. The blind reviewer's lowest score, 3. *Cause, engine-wide:* the player is always seen from behind, on the shadow side, with nothing to part them from the ground. The same in `a3_awakening`, `a2_first_flight`, `a2_horn` and `a4_maelstrom`. A rim of light on Vael and Kael would help more scenes than any other single change.

### The three best, and why (`best.jpg`)

1. **Sunrise after the storm**, `a4_dawn`. 2. **The title.** Both have a low sun behind the scene, and Vael as a clear dark shape on bright air.
3. **Vael's face at the hatching**, `a1_hatch`. A close face with a light in the eye. Act IV has not one like it.

### The first five minutes

| Part | What a new player feels |
|---|---|
| Title | Beautiful at once. The second volume slider still has no name (`ui.settings.volume_creatures`); 18 texts in `content/copy.json` are placeholders |
| `a1_hum` | Beautiful. Confusing: keys appear without words while anyone speaks. Kael drops out of sight under the deck's edge at the jump |
| `a1_nest` | Beautiful, above all Kael's face. "Lumen-Moss everywhere", but none can be seen to glow. Dark scraps hang in the sky |
| `a1_defend` | The weakest: lynxes like bears, Kael often with the back to the egg, only "F" to go by |
| `a1_hatch` | A black bush covers the first picture; then the best scene of the act |

### Act IV

- **Works:** the storm's mood, the apex, the end of Ignis-Maw, the dawn, the open sky.
- **Confusing:** `a4_beacon_1`. A wrong tower stands in front, and two look-alike marks lie over each other.
- **Missing:** a face. No close picture of a person in the whole act, and Ignis-Maw shows theirs only in flight.
- **Cheap:** flat blue ice and a camera inside the torch flame on foot in `a4_beacon_2`; Vael's smoke as a string of cotton balls; wind as thick straight lines, even at the calm sunrise.

### Also found (`also.jpg`)

- The "E ▶▶" sign is drawn over the altitude number: `a3_ascent`, `a3_trials` (whistle-catch).
- Storm clouds still break into dark speckles at their edges. Daylight clouds no longer do.
- `a3_ascent`: a stretch of almost empty grey, Vael a speck.
- `a4_ignis` ran out of memory in two of three runs on this build, on a machine without a graphics card. The one good run peaked at about 8 GB for all browser processes. That is no proof of a fault on a player's computer, but the scene should be measured on one.

### Blind second opinion (`blind.jpg`)

Twelve pictures drawn by seed 20261225 from 152 (`pipeline/critic/blind_draw.py`), mixed with the same eight plates, for a reviewer who knew nothing of the project.

| Mean | Light | Materials | Composition | Believability | Overall |
|---|---|---|---|---|---|
| Ours | 5.0 | 4.9 | 4.7 | 4.0 | **4.6** (3 to 6.5) |
| Plates | 9.1 | 9.1 | 8.9 | 8.8 | **9.1** (8.5 to 9.5) |

Round two: ours 4.5, plates 8.6. **Read this as no measurable change.** Different scenes, another reviewer, and in round two some of ours were chosen to show faults. Every plate again ranked above every picture of ours. Best of ours: `a2_first_catch` (6.5), `a1_nest` and `a2_growing` (6). One of the twelve, `apex_01`, was caught while the curtain was still lifting and is paler than the game.

Their five worst faults, in order: the hero cannot be read against the ground; cliffs like wallpaper on blocks; flat or badly graded light; the camera frames badly; lifeless or malformed figures. Two pictures were called broken: `apex_01`, and `a3_welcome` for spectators like legless dolls.

### Corrections to what I reported along the way

- The armory fault is at the hand-over to the player. I first said the scene's opening; I saw it there once and could not repeat it.
- An earlier memory crash was my own tool hoarding undrawn pictures. That is mended; the `a4_ignis` crashes above came after it.
- Hatchling's torn wings and Kael's torn jacket, seen on `8d6c49b`, did not show in seven late pictures of `a1_hatch` on this build. They were not the same instants, so this is no proof of a cure.

### What was not done

- About six pictures a scene: faults between them were missed. Three trials (rings, dive, thermal) were not photographed this round.
- The end of `a4_ignis`, the lighting of beacons 2 and 3 and the part of beacon 2 on foot were seen only on `8d6c49b`.
- No waiting times were measured, and the times come from a test pilot, not a person. Nobody has played this with a graphics card for this report.

---

## Second report: as a player, 24 December 2026, on `b0339e4`

Ranked by how much a player minds, not by how a picture looks. The first report, on `21626ba`, follows below unchanged. Pictures: `docs/audit/second/`.

**Verdict.** Nothing stops a player from finishing any scene. What they will mind most is a camera that jumps onto Kael's head on the deck, light beams that look like solid sheets, and Act II and III scenes where they only watch for up to 55 seconds.

### The list

| # | Fault | Evidence | Owner |
|---|---|---|---|
| 1 | The camera leaps onto Kael's head while walking to the rail, and Kael vanishes from the picture | 4.07 m in one frame while Kael moves 3 cm, then 0.61 m twice, at x -1600.4, z 526.2 to 526.6. Three runs of three, in `a2_lanterns` and `a2_first_catch`. `camera_leap.jpg` | lead |
| 2 | Lantern beams, updrafts and the shaft of light in the cave look like solid sheets with black shreds in them. In `a2_lanterns` they hide the way | `beams_and_wings.jpg`. The blind reviewer called three of them broken | effects, lead |
| 3 | The player only watches, if they do not skip lines with E | `a3_welcome` 54.9 s, `a2_tithe` 48.6 s, `a2_horn` 43.4 s, `a3_armory` 10.6 + 14.6 s, `a1_hatch` 16.9 and 10.0 s, `a1_nest` 15.5 s, `a3_awakening` up to 14.3 s | act-one, act-three, dialogue |
| 4 | `a2_growing`: the scene that should make us love Vael hides Vael. At the first meal a small dark shape stands behind Kael's leg; none of the pictures taken of the meals is a close-up | `growing.jpg` | dragons, dialogue |
| 5 | Wings: ragged patches and swollen skin on Astrid's dragon in close-up; Vael's folded wings stick out like a plank under the line "Look at your wingspan now" | `beams_and_wings.jpg`, `strip_spar_10_strip.jpg` | dragons |
| 6 | Voices from nowhere: Halvard speaks in `a2_raid` steps 0 to 2 without being on stage; Soren is in the picture for 42 % of their last 17.7 s in `a3_welcome` | `--checks` | act-three, dialogue |
| 7 | The folded glider is a tangle of flaps over Kael's head and back, seen from behind for the whole walk | `catch.jpg` | characters |
| 8 | In the last shot of `a2_growing` the shaft of light starts at Vael's mouth, as if Vael breathed it, and Kael is cut off by the edge | `beams_and_wings.jpg` | lead |
| 9 | The trials open on tiny, stiff figures on a big empty floor | `trial_rings.jpg` | act-three, places |
| 10 | Catch trial, step 5: 5.0 s without a word, a mark or a key, and 8.8 s of only watching | `--checks` | act-three |
| 11 | The second volume slider has no name. Twelve texts in `content/copy.json` are still placeholders, this one (`ui.settings.volume_creatures`) among them | `menus.jpg` | menus, writer |
| 12 | Kael's planted foot slides at 100 % of walking speed in `a1_defend` and 93 % in `a2_growing`, against 4 to 15 % elsewhere. Few samples: 20 and 14 | `--checks` | characters |
| 13 | Dive trial: the spray at a waterfall's foot ends in a hard cut edge, and sparks are squares | `trial_dive.jpg` | water, effects |
| 14 | Trembling on the deck at 120 fps: Kael turns back and forth by 1 to 6 mm while walking | `shake.mjs` | lead |

**Likely causes, read in the code and not tested.** No. 1: in `src/play/footCamera.ts` the camera pulls in at once (`this.reach = Math.min(free, ...)`) and `free` bottoms out at 0.25 m; 4.3 - 0.25 is about the leap, so the sweep probably starts inside something beside or above Kael. No. 2: `picture.ts` darkens creases of the solid world last. Water tells it to keep off with `overSolid` (`src/rendering/behind.ts`); the beams in `stage.ts` and the updraft streaks in `flightEffects.ts` do not, so creases of the rock behind are drawn over them.

### Looked at and found good

- Vael does not hover. The toe joints read 13 to 16 cm above the ground, but that is the thickness of a toe: in close pictures the soles that can be seen rest on the grass and the boards.
- No panels cover each other at 1280x720 in the nine scenes that were checked at that size.
- 12 of 17 scenes are steady over their first 12 s at 120 fps. `a1_defend` has only six camera jolts, in the fight, and `a1_nest` moves by about 1 mm.

### Image scores next to the first report

| Scene | First | Now |
|---|---|---|
| `a2_first_catch` | 6 | 5.5: better deck and sea, spoiled by the updraft sheets |
| `a2_growing` | 3 | 5: light and grass are good, Vael is still hidden |
| Title | 6.5 | 6.5 |
| Pause, settings | 3.5 | 7: a finished look, one name missing |
| `a2_lanterns` | – | 3.5 |
| `a3_spar` | – | 5.5 |
| `a3_trials` | – | 6 |

### Blind second opinion

A reviewer who knew nothing of the project scored twelve of our pictures and eight plates, mixed, without names. Overall: **ours 4.5 on average (2 to 6), the plates 8.6 (8 to 9)**. Every plate ranked above every picture of ours. The twelve were partly chosen to show faults, so 4.5 is not an average of the game. Best of ours: the dive trial (6), the title and the sparring rings (5.5). Worst: the lantern beams (2) and the updraft (3). Their five worst faults, in order: beams drawn as solid objects; wings and body shape of dragons; subjects dark, tiny or hidden; crude rock and stone; things that do not sit in the same world.

### What was not done

- Trembling was measured only in the first 12 s of each scene.
- Motion strips are 0.8 s long, not the 2 s that were asked for.
- New pictures on `b0339e4` cover `growing` (the browser ran out of memory near its end), `lanterns`, `catch`, `spar`, the dive, rings and thermal trials and the menus. The other scenes were only played through by the checks, so they have no new score.
- Random free flights were not repeated.

---

# First report

First report, 24 December 2026, on `21626ba` (the merge of the raid and the horn scene).

**Verdict.** The open air already looks like a game people pay for. The scenes with people do not. They fail for five reasons that return in every one: people who do not act, a camera that does not direct, story sets built apart from the good landscape, effects made of simple shapes, and near lights that turn the air into coloured fog. Cure these five once and most of the list below goes away.

## 1. How it was judged

`pipeline/critic/story_sheet.mjs` plays each scene with the keys of `tests/story.play.mjs` and takes pictures of 1280x720 at quality `balanced`. I looked at them at full size, next to the plates, but for a few near-identical frames of a burst. Contact sheets are in `docs/audit/`; the full-size pictures are made again with

    npx vite build && node pipeline/critic/story_sheet.mjs [--only hatch,raid]

In the names, `game` is the player's camera, `close` is a camera that I placed, and `a`, `b`, `c` are 0.1 s apart.

## 2. The scenes

Scores from 0 to 10 as a harsh art director would give them: 5 is a decent hobby game, 8 a finished commercial one, 10 the plate. They are one person's opinion after one pass. "Play" is judged from what the scene asks of the player and how a test pilot fared, not from my own hands on the keys.

| Scene | Image | Staging | Motion | Play | Worst fault |
|---|---|---|---|---|---|
| `a1_hum` | 6.5 | 4 | 4 | 5 | Pale striped tubes stand in front of the arch the player should admire |
| `a1_nest` | 4 | 3 | 3 | 3 | The secret, glowing nest is a bare slab in full daylight |
| `a1_defend` | 3 | 2.5 | 3 | 4 | Torch fog hides Kael and the lynx that is about to jump |
| `a1_hatch` | 2.5 | 2 | 1.5 | 2 | The most important minute of the game: frozen Kael, stand-in shell, a face nobody sees |
| `a2_tithe` | 4 | 1 | 1.5 | 1 | Nearly a minute of talk by a man who is not there |
| `a2_first_catch` | 6 | 4 | 4 | 5 | The caught fish is hardly seen, and the hint still speaks of the "harmonic hum" |
| `a2_growing` | 3 | 2 | 2 | 2 | Vael grows up as a black shape in the dark |
| `a2_first_flight` | 7 | 4.5 | 6 | 6 | The take-off is a fade to black |
| `a2_raid` | 5 | 3 | 4.5 | 4 | Broken health bars, a village without people, no danger |
| `a2_horn` | 4.5 | 2 | 2 | 1 | The horn is never blown |
| Free flight | 7 | 6 | 6 | 4 | Tiny serif numbers that vanish over bright cloud, and nothing to do outside the crown |
| Duel (`?duel=`) | 6.5 | – | – | – | The Storm Crown has no storm: a calm golden evening where plates 04 and 27 show violet thunderheads |
| Title | 6.5 | 6 | – | – | Good landscape under a web form |
| Pause, settings | 3.5 | – | – | – | Plain boxes; plate 25 is not begun |
| Roost, armory | – | – | – | – | Do not exist yet |

## 3. The faults, worst first

Size of the work: **S** hours, **M** one to three days, **L** about a week or more, for one thread. These are rough. Causes come from reading the code and were not tested by changing it; "likely" marks a guess.

### A. People do not act

**1. Nobody's body does what the story says.** *General cure: a small acting layer.* **L**
- *Seen*: Kael "offers" the fish with the fist hanging at the hip (`hatch_11_offer_game`, `hatch_12_hand_close`). The fish then leaves by itself, while the body stays frozen (`hatch_13_throw_game_a` to `c`). It is the same in `growing_01_leap1_game_a` to `d`, with both arms hanging. The villager at the crane hauls thin air (`hum_02_villager_close`).
- *Should be*: plate 11, an open palm with the fish lying on it, the hatchling leaning in.
- *Cause*: scenes move the prop, not the person. `actOne.ts:247-269` and `actTwo.ts:127-135` animate `fishAt` only. The act `offer` (clip `reach`) exists in `person.ts:36` and no scene uses it. There is no throwing clip.
- *Cure*: actions that own body, hand, prop and the moment of release together (offer, throw, pick up, put down, touch, mount), with the hand led to its target by the same solver that holds the rider's grips (`src/characters/rider.ts`).

**2. Faces are masks.** *General cure: faces for all human models.* **L**
- *Seen*: the same closed mouth and level stare for a warning, a hatching and "YES! We're flying!" (`tithe_07_kael_face_close`, `horn_05_kael_face_close`, `flight_06_rider_close`). Halvard's lips do not move while he speaks (`horn_04_halvard_close`).
- *Cause*: all human models have 33 bones and no face shapes. No code blinks or aims eyes.
- *Cure*: jaw, lids, brows and eyes on the six human models; blinking and looking at the speaker always on; a mouth that moves with the subtitle, plus four or five moods.

**3. Elder Halvard is not in his own scenes.** **S** for the model, **M** with staging
- *Seen*: in `a2_tithe` he speaks for most of 54 s of dialogue and is nowhere (`tithe_02_halvard_speaks_game`, `tithe_05_where_is_halvard_close`). In `a2_horn` a villager plays him, the same man who hauled at the crane in Act I (`horn_09_horn_game`, `hum_02_villager_close`).
- *Cause*: `stage.ts:102` loads `villager_a`, `villager_b` and `kael`. `halvard.glb`, with talk, listen and **horn** clips, is never loaded.

**4. The horn that ends Act II is never blown.** **M**
- *Seen*: "Sound the brass horn for the Ring!" and then nothing: no horn, no gesture (`horn_09_horn_game`). Vael roars instead, and nobody on the deck so much as turns (`horn_11_roar_game_a` to `c`).
- *Cause*: `actTwo.ts:399-403` holds only the roar. The sound bank has no horn.

### B. The camera does not direct

**5. Conversations are one wide shot.** *General cure: a shot list per scene.* **M**
- *Seen*: the 33 s talk of `a2_horn` has one camera (`horn_03`, `horn_07`, `horn_09`, `horn_11` differ only in who gestures). `a2_tithe` is Kael's back in the dark: pictures more than 15 s apart look the same (`tithe_02`, `tithe_06`). Halvard gestures during the villager's line (`horn_07_talk_game_a`), because one looping clip is set for the whole scene (`actTwo.ts:355`).
- *Cause*: `FootCamera.shot` holds a single fixed view (`footCamera.ts`), and it always glides; there is no cut.
- *Cure*: shots as data (on whom, how close, cut or move, how long), chosen by speaker; the speaker gets a gesture, the others listen.

**6. The hatching hides what it is about.** **M**
- *Seen*: "Look at those amber eyes", with Vael a dark shape some 100 pixels long, eyes not visible (`hatch_10_sneeze_game_a`). Kael stands cut in half at the edge of the crack (`hatch_04_crack_game_a`). Vael comes out behind the shell's rim, half out of frame (`hatch_06_tumble_game_c`). The empty shell stays the brightest thing in the picture.
- *Should be*: plate 11: the face fills a third of the frame.
- *Cause*: camera points in `actOne.ts:188, 218, 279`; fill light missing on Vael.

**7. Vael's growth, the reward of Act II, happens in the dark.** **M**
- *Seen*: a black shape behind a shaft of light, an orange flare shining through between the legs, then the caption "Vael Has Grown" (`growing_04_growth_game_a` to `c`, `growing_05_roar_game`).
- *Cause*: `actTwo.ts:177-201`: scale and shape ease over about 2 s while the shot is against the light.

### C. Story sets are built apart from the good landscape

**8. The grotto is a dented ball with flat things in it.** *General cure: build story sets from the world's own rock, plants and water.* **L**
- *Seen*: a round room with smeared rock and an empty floor (`hatch_02_cave_game`, `growing_01_leap1_game_a`). The waterfall is a flat, self-lit curtain with a ruler-straight right edge, cut off by jagged rock. The pool is a flat disc. The moss is made of large flat-sided turquoise chips (`flight_02_mount_wide_close`, `hatch_08_kael_face_close`). There are no ferns, boulders, drips, foam or mist.
- *Should be*: plate 11.
- *Cause*: `sets.ts:261-312`: a deformed `IcosahedronGeometry`, a `PlaneGeometry` with a basic material, a `CircleGeometry`. Moss is a 20-sided ball (`sets.ts:107`). Nothing of `closeRock.ts`, `terrainPlants.ts`, `terrainSprigs.ts` or `terrainWater.ts` is used.

**9. The nest ledge is a bare slab.** **M** with the cure of 8
- *Seen*: Kael kneels like a plastic figure on a flat green sheet in full daylight, beside a ring of sticks with a hovering egg; the hand stays at the hip during "Still warm as a forge coal" (`nest_06_egg_game`). The rock above is made of large smeared triangles. Kael speaks of claw marks, and there are none (`nest_01_start_game`). The pack reads as a clay pot (`defend_06_jostle_game_b`).
- *Should be*: a shaded alcove lit by moss, with old shell, bones, claw marks and roots (script of `a1_nest`).
- *Cause*: three boxes (`slab()`, `sets.ts:81`); the pack is a capsule with two rings (`figures.ts:219`).

**10. The egg turns into another egg when it breaks.** **S to M**
- *Seen*: fine glowing cracks become big blue blotches, the shell changes in size, its rim is a paper crown (`hatch_04_crack_game_a` against `hatch_05_split_game_a`, `hatch_06_tumble_game_a`).
- *Cause*: `Egg.split()` hides the sculpt and shows the old stand-in sphere (`figures.ts:100-127, 147`).
- *Cure*: break the sculpt itself in Blender: 8 to 12 thick pieces with an inside, some of which stay lying.

### D. Effects are made of simple shapes

**11. Fire, sparks and sneeze are cones, balls and squares.** *General cure: one effects system.* **M**
- *Seen*: the torch burns with a hard white paper cone (`defend_05_stand_close`). The first sneeze is a cloud of white squares, the most 1995 picture of all (`hatch_10_sneeze_game_b`). Hits in the raid throw square confetti, and wildfire is a glowing ball (`raid_06_raid_burning_test_game`).
- *Cause*: `ConeGeometry` (`figures.ts:186`), `OctahedronGeometry` sparks (`sets.ts:400`), `IcosahedronGeometry` fireballs (`drakes.ts:33`).
- *Cure*: `src/combat/flames.ts`, made for free flight, already draws soft jets, bolts, sparks and smoke. Use it for all of these, and add a small static-electricity effect.

**12. Updrafts and light shafts are solid striped tubes.** **S to M**
- *Seen*: a curtain of pale stripes hides the arch that the player should fly to (`hum_07_updraft_game`, `hum_08_approach_game`, `raid_10_one_down_game`). In the grotto the shaft starts at a point on closed rock and turns the half of Vael inside it into a pale ghost with a hard edge (`flight_02_mount_wide_close`, `growing_07_after_game`).
- *Cause*: additive cylinders (`sets.ts`, `updraftColumns`, `sunShaft`).
- *Cure*: show rising air by what it carries (birds, leaves, spray, a few thin wisps); draw shafts with the mist that the renderer already has, from a real opening.

### E. Light close to people

**13. Every lamp fills the air with coloured fog.** *General cure: one change to how near lights glow.* **S to M**
- *Seen*: Kael dissolves in the glow of the own torch, and jacket and skin take the same colour (`defend_02_lynx_arrive_game_b`, `defend_06_jostle_game_b`). A lynx about to jump is marked by a red diamond and hidden behind the glow (`defend_03_defend_warning_test_game`). The grotto is one flat green (`hatch_03_cave_wide_close`).
- *Likely cause*: the halo of the near fire is multiplied by the scene's mist (`picture.ts:157`), and story moods are 5 to 10 times as misty as `hum` (`moods.ts:47-53`).
- *Cure*: limit the halo near the source and between camera and hero; light people with a soft fill and a rim.

**14. A burning streak stands on the grotto pool.** **S**
- *Seen*: an orange-white bar on the water in every grotto scene (`hatch_04`, `hatch_05`, `growing_05`, `flight_02`).
- *Likely cause*: the pool never sets `receiveShadow` (`sets.ts:301`), so the sun outside is mirrored through the rock.

**15. Heroes are black shapes in most scenes.** **M** with 13
- *Seen*: Kael from behind at `tithe_02`, `defend_01`, `growing_01`; Vael at `horn_02_landing_game_a`, `flight_07`.
- *Cure*: hero lighting: a weak fill from the camera side and a rim, only on people and dragons.

### F. Dragons and fights

**16. Vael on the ground looks broken.** **M**
- *Seen*: folded wings stand out sideways like two clubs with fists (`horn_06_vael_close`, `horn_03_deck_game`, `growing_07_after_game`). The villager's line "look how calm that dragon stands" plays over it.
- *Should be*: plates 02 and 14: wings folded back along the flanks.
- *Cause*: fold angles in `hatchling.ts:126-131`, tuned for the hatchling and used for the scout.

**17. The raid has no village in it, and no danger.** **L**
- *Seen*: no villagers, no bell, two decks with a bunch of flames (`raid_09_vael_close`). The test pilot drove both drakes off in 42 s with full health; the script plans 3 min. In `a2_horn`, right after, nothing on the deck is burnt (`horn_03_deck_game`).
- *Cause*: `raid.ts` numbers (`every: 0.42`, `cone: 0.5` aims almost by itself); no burnt state of the village. The test pilot is no person, so test this with a player.

**18. The raiders are Vael painted red.** **S to M**
- *Seen*: same head, horns and wings (`raid_09_vael_close`). *Should be*: plate 16.
- *Cause*: `drakes.ts:41` tints `vael`. Free flight already uses `crimson_drake` (`skirmish.ts:52`).

**19. The lynx fight is hard to read.** **M**
- *Seen*: an overhang covers a third of the picture and Kael's head during the swing (`defend_07_defend_swing_test_game`). Three lynx are announced and none is visible (`defend_02_lynx_arrive_game_a` to `c`).
- *Cause*: rock is drawn rougher than it is felt (`footCamera.ts`, comment on `ROOF`); the lynx drop from the wall while the camera is behind the torch.

### G. Interface

**20. The raid's bars cover the top of the screen.** **S, do it today**
- *Seen*: a panel of 1200 px over the objective and the drakes' markers (`raid_01_start_game`); after a stagger a second name slides into it (`raid_08_fight_game_a`). The health panel of free flight is stretched too (`menus_07_pause_flight`).
- *Should be*: plate 24.
- *Cause*: `.bars` is defined twice in `style.css`, at line 72 with `right` and at line 109 with `left`. Both apply.

**21. Too much text at once.** **S**
- *Seen*: act title, objective, speech, key hint and marker together, the title across Kael's body (`hum_04_launch_game_a`). "New objective" and "Checkpoint saved" sit in the middle of emotional moments (`horn_03_deck_game`). "Walk close to Vael" is shown while Kael kneels and cannot walk (`hatch_11_offer_game`).
- *Cure*: a quiet opening for each act; one message at a time; no system messages in talks.

**22. Menus are web forms.** **M**
- *Seen*: plain outlined boxes and a default serif face, while the story uses a sans face (`menus_01_title`, `menus_07_pause_flight`). "Take Flight" starts the story, and "Open Sky Free Flight" starts flying.
- *Should be*: plate 25.
- The settings offer picture quality and one switch. Volumes are stored (`src/core/settings.ts`), but there is no slider for them (`menus_06_settings`).
- *Cause*: `style.css:3-12`; no font is shipped, so every computer shows another one.

### H. Flow

**23. Every arrival and departure is a fade.** **L**
- Mounting, leaving through the waterfall, landing on the deck: the picture goes black and Vael is elsewhere (`actTwo.ts:251, 260, 377`). These are the moments that players remember of a dragon game.

**24. Act II's hunt is one glide and four presses of a key.** **M**
- Four meals happen in the same spot of the same cave with the same motion. The night hunt past the watchtowers (`a2_lanterns`) is missing, so nothing is at stake while Vael is hidden.

**25. Rock looks like bark when it is close or lit from the side.** **M**
- *Seen*: long vertical fibres and black holes (`raid_04_first_game_a`, `flight_05_side_close_a`), stretched triangles behind the deck (`hum_02_villager_close`).
- *Likely cause*: relief stretched on steep faces in `terrainMaterials.ts` and `closeRock.ts`.

**26. "Smoke over Skarhold!" and there is no smoke.** **S**
- *Seen*: the marker points at the village under a clean sunset (`flight_10_skim_game_b`, `flight_12_smoke_game`). The raid is announced by text alone.
- *Cause*: the last step of `a2_first_flight` (`actTwo.ts:288-293`) puts nothing in the world.

**27. A skim at 54 m/s, 3 m over the sea, leaves no mark.** **M**
- *Seen*: no spray, wake or wet wingtips (`flight_10_skim_game_b`, `flight_11_skim_close`). *Should be*: plate 03.

**28. The deck lantern's glow hangs above the lantern.** **S**
- *Seen*: a ball of light about a metre over the lamp (`tithe_08_deck_wide_close`). *Cause*: `actTwo.ts:31`, a height typed by hand.

**29. The fall at the grotto's door is a bright blue plank.** **S** with 8
- *Seen*: a self-lit cyan rectangle in deep shade (`flight_06_rider_close`). *Cause*: `curtain()` in `sets.ts` uses a basic material that ignores the light.

**30. The catch has no catch.** **S to M**
- *Seen*: "Got one! Still wriggling", with no fish to be seen from the player's camera, and only a speck from the side (`catch_04_hooked_game_a`, `catch_05_fish_close`). The hint tells the player to fly "toward the harmonic hum" in a scene about fishing (`catch_02_glide_game`).
- *Cause*: the fish hangs 0.75 m under Kael, 32 cm long (`stage.ts`, `belly()`); the hint is the one of Act I (`tutorial.glider_steer`, `actTwo.ts:70`).

**31. The Storm Crown is a calm golden evening.** **M**
- *Seen*: soft yellow light and tidy layers of cloud behind the fight (`duel_01_vael1`, `duel_03_vael2`, `menus_04_title_crown`). *Should be*: plates 04 and 27: indigo towers, violet lightning, rain. This is the stage of all of Act IV.
- *Cause*: the mood `storm_crown` (`moods.ts:34`) and cloud shapes that only lie flat.

**32. The free-flight numbers cannot be read.** **S**
- *Seen*: small white serif text without a backing, across a waterfall and bright cloud (`free_03_bank_game_a`, `free_02_climb_game_a`). The story has its own, better panel. *Should be*: plate 23.

**33. In the staged duel, no rival breathes fire.** Size unknown
- *Seen*: `?duel=rival,1` and `rival,2,-1` give the same useless picture (`duel_02`, `duel_04`). *Likely cause*: no rival breathed for 0.6 s within the 120 s that `main.ts` plays ahead, so the camera had nothing to look at. Check whether rivals attack at all against a pilot who does not shoot.

**34. The rider is almost never seen in flight.** **S to M**
- *Seen*: from the player's camera, Kael is a bump between Vael's horns (`flight_10_skim_game_b`, `free_04_flare_game_a`, `raid_02_climb_game`). *Should be*: plates 01, 13 and 26, where dragon and rider read as a pair.
- *Cause*: the chase camera sits straight behind and only 2.7 m above (`src/play/chaseCamera.ts:7-8`). A little higher and to one side would help, and so would a cloak or scarf that moves.

## 4. Acts III and IV: what is missing, in the order it is needed

Source: `docs/STORY_SCRIPT.md`, `content/copy.json` (all lines of a3 and a4 are written), and the code and models on `main`.

**Lying ready and unused.** `halvard.glb` (with a `horn` clip), `soren.glb` and `astrid.glb` (talk, listen, walk, wave and four riding clips each), `cinder_blood.glb` (rigged), growth shapes for Vael's tiers II and III, the blue storm veins in the wing material (`src/dragon/hide.ts:64`), a beacon that can be frozen and lit (`src/world/crown.ts:90`), the music `last_fight`. The combat code of free flight (`src/combat/`) is ahead of the raid's own (`src/story/raid.ts`): build Act IV on the first.

| Needed first in | Asset | System | Moment that must land |
|---|---|---|---|
| all of Act III | Cadets: at least 3 different heads and outfits. Today there are 2 villagers and no cadet | **Dialogue staging**: shot and reverse shot, eyelines, who speaks, who listens. Faces that move: no human model has a jaw, eyelid or face shape (33 bones, no morphs) | |
| `a3_ascent` | 2 to 4 ridden dragons in the air (Cinder-Blood with a rider; plate 12 shows six) | Formation flight for others; a landing that is flown and seen, not a fade to black | Breaking through the cloud deck into gold light, rings overhead |
| `a3_welcome` | A terrace to walk on, at eye height: steps, seats, braziers, banners. `src/world/academy.ts` is built to be seen from 1 km | Mount and dismount, on screen. Kael and Vael walking side by side. Two dragons on the ground who notice each other | Soren sees the spark; Astrid's scorn |
| `a3_trials` | 10 stone rings, a start perch, finish markers. No medal or Wind-Mark art | Timer, gates, medals, ghosts of a best time, instant retry. Thermals that chain. **Vault, fall and whistle-catch: nothing of it exists** | The catch: Kael falling, Vael folding into a dive behind |
| `a3_armory` | A workshop set; gear on a rack | Armory screen (plate 25; only copy exists). Gear being fitted, not popping on. Growth to tier II as a scene | Vael shakes, straps creak, wings open wider |
| `a3_spar` | Astrid riding the Cinder-Blood | A rival who races, talks while flying and pulls a punch. Weather that arrives during a scene | Shoulder to shoulder through stone |
| `a3_awakening` | Lightning bolt as a shape: today lightning is only a glow in the clouds (`src/light/fires.ts`). Falling storm-ice and its break-up | Storm Siphon and Tempest-Fire: no code. Veins that fill gradually: today `storm` is 0 or 1 (`src/dragon/dragon.ts:145`) | One bolt, silence, blue wings, one shot |
| `a4_maelstrom` | A storm wall up close, rain and ice in the air | Shear that throws the dragon; storm charge gauge (plate 24) | The wall seen from far, then from inside |
| `a4_beacon_1` to `_3` | **Three** beacons that differ: `crown.ts` builds one. Ice that breaks. A golden jetstream to ride | Beacon state, checkpoints per beacon, elites that fight differently from the first drake | Each lighting is a bigger event than the last |
| `a4_apex` | Stars and aurora (plate 27). The Eye as a place | Growth to tier III in the air, slowed time, camera that leaves the chase position | Vael silhouetted in the bolt |
| `a4_ignis` | Ignis-Maw: the raw sculpts arrived on `main` during this audit (c926ae0). Still missing: cleaned, rigged and finished model, glowing scars, a voice | Boss with phases, tail slam, magma plume, a chase that leads through arches, boss bar | Its size: it must dwarf Vael in one shot |
| `a4_dawn` | Cheering crowd (8 to 12 people on decks), repaired and burnt variants of the bridges | Wingtip formation with Astrid; credits; closing shot | The village seen from above, waving |

**Order of work**: (1) rig and finish Ignis-Maw from the new sculpts, it has the longest pipeline; (2) dialogue staging and faces; (3) landing, mounting and dismounting; (4) the terrace at eye height; (5) others in flight; (6) vault and catch; (7) lightning, siphon, Tempest-Fire as one effects family; (8) three beacons; (9) boss.

### The ten things most likely to come out cheap

1. **Soren and Astrid talking.** Frozen faces and arms on a loop will look worse here than in Act II, because Act III is mostly talk. Need: blinking, eyes that aim, jaw movement, a gesture per line, a cut per speaker.
2. **Ignis-Maw as a red Vael, scaled up.** The raid already did this with the drakes. Need: own sculpt, slower wingbeat, heavier turns, own voice, scars that glow and light the smoke.
3. **Lightning as a white zigzag line.** Need: a branching bolt for two frames, light on every surface and inside the cloud, then an afterglow and a late thunderclap.
4. **Tempest-Fire as blue-tinted orange fire.** Need: a different shape: a thin hot core, forks that jump to nearby surfaces, light on Vael's jaw and wings.
5. **Growth by scaling and sparks.** This is how `a2_growing` does it. Need: a close shot, one body part at a time, a sound, and something that breaks or no longer fits.
6. **The amphitheater empty and flat.** Need: worn steps, people at three distances, banners moving, and rock under the feet that holds up at 2 m.
7. **Trial rings as glowing hoops.** The arches of `a2_first_flight` are marked in this way. Need: real stone rings with a brazier that lights when passed.
8. **The whistle-catch as a teleport.** Need: a fall of at least 3 s, Vael visible above, hands reaching the saddle, weight on impact.
9. **Beacons lit by a key press and a fade.** Need: ice cracking under the breath, a moment of nothing, then the pillar; the storm around must visibly change.
10. **The dawn with two villagers on a deck.** Need: a crowd system with varied bodies, clothes and offsets in time, before this scene is staged.

## 5. The five cures, in order of value

1. **Acting layer and shot list** (faults 1, 3 to 7, 21). People move their own props, the speaker gestures, others listen, and the camera cuts. Build it before Act III, which is mostly talk.
2. **Near light and effects** (11 to 15, 28). The cheapest large gain in image: replace cones, balls and squares by the flames of free flight, tame the fog round lamps, give people a fill and a rim.
3. **Story sets from the world's own material** (8 to 10, 29, and the academy terrace).
4. **Faces** (2).
5. **Arrivals and departures on screen** (23): mount, leave through the fall, land.

**Small jobs for today**: 20 (bars), 3 (load Halvard), 18 (crimson drake), 14 (streak on the pool), 28 (lantern), 26 (smoke), 30 (hint).

## 6. Why our own checks said "passed"

`tests/story.play.mjs` checks that a scene can be finished, that the camera is not inside rock, and the triangle budget. Its pictures are 960x540 at `performance`, and nobody has to look at them. It cannot see a missing Halvard or a covered objective. Two checks could be automatic: that no two interface panels overlap, and that every speaker is on stage while speaking.

## 7. What I could not judge

- **Motion at full speed.** I saw stills 0.1 s apart, not film. Sliding feet, popping and the feel of the camera need a real computer. I report none of these.
- **Sound.** Not listened to. That there is no horn comes from the list of sounds.
- **Feel and difficulty.** A script played, not a person.
- **WebGPU.** All pictures come from WebGL2 in a software renderer. Pictures settle for 3 frames only, so I left fine shimmer and cloud noise out of the list.
- **Free roaming in the scenes.** The pictures follow the script's route and moments.
- **Ten planned pictures** did not come, because the test pilot was quicker than my timetable: Kael's run and face on the deck in `a1_hum`, Vael begging at meals 1, 3 and 4, and the burning deck up close in the raid. The times are corrected for the next run.
- **A rival's attack in a duel**: see fault 33.
