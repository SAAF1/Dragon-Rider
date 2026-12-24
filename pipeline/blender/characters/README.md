# Characters

Turns the generated sculpts in `assets/raw` into rigged, animated game models.

```bash
.venv/bin/python pipeline/blender/characters/kael.py --model      # about 4 minutes on 4 CPUs
.venv/bin/python pipeline/blender/characters/animal.py crag_lynx crag_ram --model
.venv/bin/python pipeline/blender/characters/people.py villager_a villager_b astrid soren halvard --model   # about 2 minutes each
```

Without `--model` only the clips are keyed again on the model kept in `.cache/characters`, which takes under a minute. Delete `.cache/characters/<sculpt>.blend` after changing `outer_skin()`.

| File | What it does |
|---|---|
| `sculpt.py` | Removes hidden inner walls, reduces, unwraps, bakes, makes levels of detail |
| `photo.py` | Finds where the reference picture was taken from and lays its detail on the model |
| `weights.py` | Skin weights measured through the inside of the body |
| `hair.py` | Brows, lashes and stray hairs as strands, and irises, for Kael and Astrid; moist eyes for Soren and Halvard |
| `motion.py`, `kael_clips.py` | Poses from hand, foot and gaze targets; Kael's clips |
| `people.py`, `people_clips.py` | Everybody else, on Kael's skeleton. `photo.fitted()` finds the camera of a new picture by itself |
| `animal_clips.py` | Clips of the lynx and ram, on top of `../creatures/gaits.py` |
| `hatchling.py` | Vael just hatched: own stance, cut mouth, real eyes and lids |
| `props.py` | Storm egg, folding glider, carved prow |
| `rivals.py` | Crimson drake, Cinder-Blood and Ignis-Maw on Vael's skeleton, by way of `../import_sculpt.py`. `--draft` skips the slow texture compression, `--no-render` the pictures. Fits, unwraps and bakes are kept in `.cache/characters` until something they depend on changes |
| `../maw.py` | Mouths that open and eyes with lids, for any dragon with a sculpted head: see below |
| `gear.py` | Saddle, tail fin and winch with lantern, fitted to Vael's body. Run it again when `vael.glb` changes shape |
| `finish.py` | Keys clips, adds sockets and clip facts |
| `look.mjs` | Pictures from the game's renderer: `node .../look.mjs kael face`, `portrait`, `levels`, or `clips walk,run front` |

Soren has no use for `soren_head_base` (its beard is open underneath) and Halvard's never came out of the generator. Both get their portrait laid straight onto the body sculpt's own head.

## Giving a dragon a mouth and eyes

`maw.Maw` replaces `head_graft.Graft`, and `maw.eye_parts` with `maw.marked_eye` replace the importer's search for the eye. All they need are marks in `assets/raw/<name>_head_base.marks.json`, in the sculpt's own coordinates; the top of `maw.py` lists them. Place them from pictures of the sculpt seen square from the side and the front.

- The jaws are parted along the cheapest cut between snout and chin, so sculpted teeth stay as they are, and fused ones are cut free one by one and capped.
- Behind them go a throat, cheeks seen from both sides, and a tongue. All of it follows the bones `jaw` and `head` of the common skeleton.
- In the game, give the dragon a line in `NATURES` in `src/dragon/dragon.ts`: `eye` turns on the eyes of `src/dragon/eye.ts` (a slit that follows `gaze.light`, a wet cornea, blinking lids), `gape` says how far the jaw drops.
- `head_graft.Graft` is the common base: `Maw` adds sculpted teeth, a cut found by itself and marked eyes, and the hatchling's `Smile` adds curved lips.
- Vael: set `importer.Graft = Maw`, `importer.find_eye = marked_eye(notes, importer.find_eye)` and `importer.eye_parts = eye_parts` before `importer.main()`, and add `"jaws"`, `"hinge"`, `"gaze"` and `"eye_size"` to the marks. `rivals.make()` shows how. Lips that are sculpted shut want `"teeth": "built"`.

In the game, `src/characters/figure.ts` loads and plays them, and `src/characters/skin.ts` holds the skin and leather shader. `src/characters/rider.ts` puts Kael and the gear on Vael.

## Sources

| What | From | Licence |
|---|---|---|
| Sculpts `gear_*` (`gear_saddle` twice, for Vael and for Cinder-Blood), `kael_base`, `kael_head_base`, `crag_lynx_base`, `crag_ram_base`, `villager_a_base`, `villager_b_base`, `astrid_base`, `astrid_head_base`, `soren_base`, `halvard_base`, `storm_egg_base`, `kael_glider_base`, `prow_base`, `crimson_drake_base`, `crimson_drake_head_base`, `cinder_blood_base`, `ignis_maw_base`, `ignis_maw_head_base`, `hatchling_base` | Made for this project with TRELLIS.2 from the pictures below | MIT tool, own output |
| Pictures `art_bible/turnarounds/*_three_quarter.jpg` | Made for this project | Own |
| Clips | Posed in code here. No motion capture was used: mocap.cs.cmu.edu did not answer | Own |

Nothing was downloaded.
