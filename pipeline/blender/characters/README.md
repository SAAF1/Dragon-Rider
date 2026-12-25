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
| `villagers.py` | `villager_c`, `villager_d`: two more people for the crowd, made of the villagers' bodies and Astrid's and Soren's heads with other hair and skin. The game varies hair, skin and build again for each person (`src/world/folk.ts`) |
| `moments.mjs` | Pictures of Kael in the middle of play, with keys held |
| `cadets.py` | `cadet_a`, `cadet_b`: two academy riders for the background, made of Soren's and Astrid's coats dyed blue and Kael's helmet with the goggles pulled down. 10,000 / 4,200 / 1,150 triangles, one draw each, no moving face. Needs the cached models of all three; run it after they change |
| `hair.py` | Brows, lashes and stray hairs as strands, and irises, for Kael and Astrid; moist eyes for Soren and Halvard |
| `faces.py`, `marks.py` | Cuts eyes and mouth open in a finished model, puts eyeballs, teeth and tongue in, and makes jaw, eye bones and 30 shapes. `marks.py` holds where the features of each head are, and draws the views that they are read from |
| `face.mjs` | Sheets of a face in the game's light: `node .../face.mjs kael moods`, `speech`, `eyes`, `light`, or `shapes smile_L+cheek_L,jaw:9` |
| `motion.py`, `kael_clips.py` | Poses from hand, foot and gaze targets; Kael's clips |
| `people.py`, `people_clips.py` | Everybody else, on Kael's skeleton. `photo.fitted()` finds the camera of a new picture by itself |
| `animal_clips.py` | Clips of the lynx and ram, on top of `../creatures/gaits.py` |
| `hatchling.py` | Vael just hatched: own stance, cut mouth, real eyes and lids |
| `props.py` | Storm egg, folding glider, carved prow |
| `rivals.py` | Crimson drake, Cinder-Blood and Ignis-Maw on Vael's skeleton, by way of `../import_sculpt.py`. `--draft` skips the slow texture compression, `--no-render` the pictures. Fits, unwraps and bakes are kept in `.cache/characters` until something they depend on changes |
| `vael.py` | Vael grown: the portrait laid on the head, eyes with lids, a wet mouth. The body comes from `../import_sculpt.py` |
| `../maw.py` | Mouths that open and eyes with lids, for any dragon with a sculpted head: see below |
| `gear.py` | Saddle, tail fin and winch with lantern, fitted to Vael's body, and `gear_harness`: the folded blanket, straps and rope that Vael wears until there is a saddle. Run it again when `vael.glb` changes shape |
| `finish.py` | Keys clips, adds sockets and clip facts |
| `look.mjs` | Pictures from the game's renderer: `node .../look.mjs kael face`, `portrait`, `levels`, or `clips walk,run front` |

Soren has no use for `soren_head_base` (its beard is open underneath) and Halvard's never came out of the generator. Both get their portrait laid straight onto the body sculpt's own head.

## Giving a dragon a mouth and eyes

`maw.Maw` replaces `head_graft.Graft`, and `maw.eye_parts` with `maw.marked_eye` replace the importer's search for the eye. All they need are marks in `assets/raw/<name>_head_base.marks.json`, in the sculpt's own coordinates; the top of `maw.py` lists them. Place them from pictures of the sculpt seen square from the side and the front.

- The jaws are parted along the cheapest cut between snout and chin, so sculpted teeth stay as they are, and fused ones are cut free one by one and capped.
- Behind them go a throat, cheeks seen from both sides, and a tongue. All of it follows the bones `jaw` and `head` of the common skeleton.
- In the game, give the dragon a line in `NATURES` in `src/dragon/dragon.ts`: `eye` turns on the eyes of `src/dragon/eye.ts` (a slit that follows `gaze.light`, a wet cornea, blinking lids), `gape` says how far the jaw drops.
- `head_graft.Graft` is the common base: `Maw` adds sculpted teeth, a cut found by itself and marked eyes, and the hatchling's `Smile` adds curved lips.
- Vael keeps the built teeth of `Graft` and takes the eyes: `vael.py`.

In the game, `src/characters/figure.ts` loads and plays them, and `src/characters/skin.ts` holds the skin and leather shader. `src/characters/rider.ts` puts Kael and the gear on Vael.

## Faces

`kael.py` and `people.py` call `faces.open_up()` last, on the model kept in `.cache/characters`, so a change to a face takes no new `--model`. To work on one:

```bash
.venv/bin/python pipeline/blender/characters/marks.py soren 1530 1690        # painted, clay and side view with a grid in mm; add a middle x for a close view
.venv/bin/python pipeline/blender/characters/faces.py soren --poses '[{},{"jaw":9},{"blink_L":1}]'   # quick sheet, under a minute; --again skips the building
.venv/bin/python pipeline/blender/characters/people.py soren && node pipeline/blender/characters/face.mjs soren moods
```

- A shape is a rule for how far any point in space moves (`Shapes.all`), so skin, lids, lashes, brows and both levels of detail use the same ones.
- Lids turn round the middle of the eyeball. A morph target moves in a straight line and would pass through the ball, so `blink_mid_*` puts back what is missing halfway: its share is 4b(1-b).
- The part that moves is an object of its own, `<name>_FACE0` and `_FACE1`. Only that one carries shapes, which keeps them small.
- three.js tells shaders with morph targets apart by attribute ids, which attributes of compressed files lack. `ownShapes()` in `src/characters/figure.ts` gives them some; without it one face wears the shapes of another.
- `compress.mjs` works out how normals turn with each shape. Blender cannot do it with our own normals.
- What a face costs: two draws more within 3.8 m (skin, eyes with teeth), a third within 3 m (the shadow under the lids) and a fourth for Soren's blind eye; one more beyond, where eyes and teeth sit in small pictures on the skin's texture. The sharp shadow of body and face together is one draw. A face out of view or beyond 15 m does not move.
- Crowds (`src/world/herd.ts`) put the parts together again with `wholeLevel()`, and use `<name>_CROWD` of 2000 triangles from 5 m on.
- `_FACE0` has a second UV layer, "Chart", with the features of every head in the same places. The game draws wrinkles there (`creases()` in `src/characters/skin.ts`), as deep as `Face.creases` says: forehead with the brows, between the brows, corners of the eyes, beside the mouth. A model exported before this layer existed simply has none.
- Judge a face in motion, not only on sheets: `npm run -s talk -- --scene a2_tithe --only 03 --strip 2 --face halvard --size 400x400` films two seconds of a line, one picture every 0.1 s, large and from the camera of the shot.
- The face replaces some paint as well: the shadow between closed lips, grey smears from the backdrop, and the lids.

In the game, `src/characters/face.ts` belongs to a `Figure` and reads `figure.expression` (`src/characters/expression.ts`): mood and strength, speaking, the line with its time, what to look at, and blink. `src/characters/speech.ts` makes mouth shapes from letters. For a recorded voice, set `speaking` to its volume and leave `line` in place, so that the letters go on choosing the shapes.

## Sources

| What | From | Licence |
|---|---|---|
| Sculpts `gear_*` (`gear_saddle` twice, for Vael and for Cinder-Blood), `kael_base`, `kael_head_base`, `crag_lynx_base`, `crag_ram_base`, `villager_a_base`, `villager_b_base`, `astrid_base`, `astrid_head_base`, `soren_base`, `halvard_base`, `storm_egg_base`, `kael_glider_base`, `prow_base`, `crimson_drake_base`, `crimson_drake_head_base`, `cinder_blood_base`, `ignis_maw_base`, `ignis_maw_head_base`, `hatchling_base` | Made for this project with TRELLIS.2 from the pictures below | MIT tool, own output |
| Pictures `art_bible/turnarounds/*_three_quarter.jpg` | Made for this project | Own |
| `gear_harness` and the strands at the back of Soren's hair | Woven, twisted and painted in code: there was no sculpt or picture of them | Own |
| Clips | Posed in code here. No motion capture was used: mocap.cs.cmu.edu did not answer | Own |

Nothing was downloaded.
