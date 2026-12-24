# Game Runtime Source (`/src/`)

**Owner**: `@claude`

Three.js (`WebGPURenderer` with WebGL2 fallback) + TypeScript + Vite source tree.
Expected modules:
* `/src/physics/` — Aerodynamic lift/drag flight model & 3D wind-field system
* `/src/animation/` — Multi-layer procedural dragon & rider flight rig + wing-membrane flutter
* `/src/ai/` — Creature personality AI (`creaturePersonality.ts`), wildlife, and Crimson Sky-Drake combat AI
* `/src/combat/` — Breath weapons (Ember → Flame Arc → Tempest-Fire), wing-gust parry, grapple/whistle-catch
* `/src/world/` — Unified 5-zone archipelago streaming (Cloudsea, Skarhold, The Lumen Arches, Aether Ring, Storm Crown) & 4-Act mission state machine
* `/src/rendering/` — Half-res temporally reprojected volumetric clouds, atmospheric scattering, backlit wing SSS & storm-vein shaders, bioluminescent bloom
* `/src/audio/` — Sound: music moods, placed effects, Vael's voice, wind, sea and waterfalls (see below)
* `/src/ui/` — Copy-driven HUD, Roost/Armory upgrade panel, and M1 graphics quality toggles (zero hardcoded strings; all copy loaded from `/content/copy.json`)

## Small effects (`/src/effects/`)

One pool, two draws, for everything small that burns, sparks, smokes or drifts. The big fire of a fight stays in `src/combat/flames.ts`.

| Call | What it does |
|---|---|
| `EFFECTS.crackle(from, to, { power, floor })` | Static leaps: a branching thread for two or three pictures, an afterglow, light on what is near, specks that bounce off `floor` |
| `EFFECTS.sparks(n, at, way, spread, { colour, size, floor })` | Glowing specks that fly, fall and bounce |
| `new Torchlight(size)`, `.burn(tip, dt, fierce)`, `.out()` | The flame of a torch: leans with wind and movement, leaves a sheet of fire when swung |
| `new Blaze(places, size)`, `.burn(dt)`, `.shine()`, `.out()` | Burning wood with its smoke, embers and light. `shine` once per picture |
| `new SmokeColumns(feet, {...})`, `.out()` | Smoke from chimneys, or from a village on fire seen from the sea |
| `RisingAir`, `Shaft` (`air.ts`) | What an updraft carries; a sunbeam without edges |
| `EFFECTS.shimmer.over(at, wide, high)` | Hot air that bends the view, asked for in every picture |
| `LAMPS.shine(at, colour, strength)` (`src/world/lamps.ts`) | A small light on every surface near it, for one picture |

`node pipeline/capture/effects.mjs --only torch,sneeze` films each of them alone in the finished game. The films of the flame and the smoke puff come from a
simulation: `pipeline/effects/bake_fire.py`.

## Sound (`/src/audio/`)

```ts
import { audio } from '../audio';
```

Every call is safe at any time, also in tests, before the first key press, and where sound is blocked: it then does nothing.
Positions are world metres, `{ x, y, z }`, so a `THREE.Vector3` fits. Without a position a sound is right at the listener.
`main.ts` already starts the engine, moves the listener with the camera, and handles pause and hidden tabs.

| Call | What it does |
|---|---|
| `audio.mood('grotto')` | Crosses over to other music in 3 s; a second argument sets the seconds, `null` ends the music. Moods: `title`, `calm_flight`, `grotto`, `village_night` (also turns the village's day sounds to night), `fight`, `last_fight` |
| `audio.play('lynx_growl', position)` | Plays an effect once, with a random take. A third argument may hold `{ gain, speed }` |
| `audio.vael('question', position)` | Vael speaks: `chirp` (hello, look here), `question` (curious), `joy`, `worry`, `anger`, `roar`. Set `audio.stage` to `'hatchling'`, `'scout'` or `'grown'` when he grows; free flight uses `'grown'` |
| `audio.flight(motion)` | Every frame in the air: wind, wingbeats, folding, flaring, and a call of joy after a dive. `FlightState` fits as it is. `FlightSession` already does this. `audio.flight(null)` on landing |
| `audio.flight(motion, 'glider')` | The same for Kael's glider; only `position` and `airspeed` are needed. Opening, closing and flapping canvas come with it |
| `const egg = audio.egg(position)` | The humming egg, heard from 350 m. `egg.warm(0..1)` makes it beat faster and brighter; `egg.move(p)`, `egg.stop()` |
| `const fire = audio.loop('torch_burn', position)` | A sound that goes on: `torch_burn`, `vael_hatchling_purr`, `vael_scout_purr`, `vael_grown_purr`. Then `fire.move(p)`, `fire.level(0..1)`, `fire.stop(seconds)` |
| `audio.prepare('fight', 'lynx_snarl')` | Fetches music or effects ahead of a scene, so the first one is on time. Call it a few seconds before |

Effects for `play`: `step_rock` `step_wood` `step_grass` (one call per footfall), `hook_throw` `hook_catch`, `torch_whoosh`,
`lynx_growl` `lynx_snarl` `lynx_yelp`, `egg_crack` (up to the hatching) `egg_hatch` (the shell opens),
`vael_hatchling_sneeze`, and `wing_beat` `wing_fold` `wing_flare` `glider_open` `glider_close`, which `flight` plays by itself.

An effect that has not been fetched yet plays only if it arrives within 0.3 s. At most 24 effects sound at once; the least
important give way. Volumes are `settings.volumes` (`music`, `effects`, `ambience`, each 0 to 1); call `audio.setVolumes()` after a change.

To add a sound: a recipe in `pipeline/audio/build_audio.py`, a line in `src/audio/bank.ts`. `pipeline/audio/check_audio.py`
measures every file, `npm run hear` starts the game with sound on, muted and blocked.
