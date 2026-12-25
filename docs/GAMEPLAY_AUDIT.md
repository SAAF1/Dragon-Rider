# The game as a game: UNFINISHED notes, 25 December 2026, on `01b04c4`

Stopped half way. Measured with `pipeline/critic/play_probe.mjs` (nothing drawn, times from a test pilot, not a person) unless marked "code": read, not tried.

## Found so far

1. **Holding Space is always the best way to fly.** Vael bare, 60 s in the game's own flight model: Space held level 42.5 m/s on average; dive and climb in turn 31 to 34; low over the sea 42.6, no gain. With saddle and fin 46.1 against 32 to 35. Beating the wings costs nothing (code), though `tutorial.flap` says "uses stamina" and `trials.thermal_brief` "conserving Vael's stamina". Only the thermal trial makes beating dear.
   *Idea, not tried:* make hard beats cost breath or stamina, refilled by gliding, thermals, dives and skimming.
2. **The duel with Astrid is won by touching nothing**: `a3_spar` step 2, hands off, on to the next scene after 109 s. Cause (code): `BOUT.long` = 95 s ends it for anybody.
   *Idea:* at 95 s start the bout again, or let her win and say so.
3. **The roll answers everything** (code): no cost, no pause between rolls (0.95 s each); while it lasts all fire is thrown back, and it also cuts Ignis-Maw's gale and tail lash. Whether tapping only the roll wins fights was about to be tried.
   *Idea:* a pause of about 1.5 s after a roll, and one enemy blow that must be answered by a dive or a climb.
4. **All wild drakes fight alike** (code): one mind for the raid and all beacons; only size, toughness and bite differ. Ignis-Maw has five moves.
5. **Blows in the air lack weight** (code): the lynx fight stops time for 0.08 to 0.13 s and kicks the camera when a blow lands; the air fights do neither when Vael hits. No gamepad rumble anywhere.
6. **Nothing in the open world rewards looking round** (code): no finds, no records outside the trials. Free flight has only the drakes at the crown, and none after the story's end.

Good: doing nothing loses `a1_defend` (egg lost after 19 to 33 s, back to the start of the fight) and `a2_raid` (Vael downed once, village lost at 105 s). Both can be lost, and both go back to a fair place.

## Seconds per scene, fair pilot

Failed attempts are left out, except in "played". "Wait" is black, filmed or held still. "Travel" is steering towards a mark.

| Scene | Played | Act | Travel | Wait | Longest without a decision |
|---|---|---|---|---|---|
| `a1_hum` | 26 | 0 | 24 | 1 | 26 |
| `a1_nest` | 45 | 0 | 17 | 23 | 23 |
| `a1_defend` | 61 | 18 | 3 | 6 | under 12 |
| `a1_hatch` | 69 | 0 | 6 | 63 | 69 |
| `a2_tithe`, lines heard out | 76 | 0 | 3 | 73 | 76 |
| `a2_first_catch` | 66 | 0 | 65 | 1 | 36 |
| `a2_growing` | 48 | 2 | 0 | 45 | 25 |
| `a2_lanterns` | 40 | 5 | 35 | 1 | 14 |
| `a3_spar` | 134 | 110 | 13 | 12 | 13 |

Single key presses, such as the hook or the fish, count as 0 s of acting. In Act I and the first four scenes of Act II the player acts for about 25 s of some 390.

## Not done

First flight, raid, horn, the rest of Act III and all of Act IV were not timed with the fair pilot. Not tried: playing badly on purpose anywhere but the three cases above, clarity of the next goal, difficulty from fight to fight. The ten ranked changes are not written; the ideas above are not in order of worth.

To go on: `npx vite build && node pipeline/critic/play_probe.mjs --how fair,idle,mash,roll,nododge --only <legs>` (`--only spar@2` begins at step 2). `--out` failed once because a folder had the name of the file; not looked into.
