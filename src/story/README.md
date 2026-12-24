# The story (`/src/story/`)

* `runner.ts`: plays scenes. Knows nothing about the game, so it is unit tested with a toy world.
* `actOne.ts`: the four scenes of Act I. Each scene is a list of steps.
* `places.ts`: coordinates. `sets.ts`: the nest ledge, the Under-Fall Grotto, updrafts, sparks.
* `stage.ts`: everything a scene can use (`w` in the scenes): Kael, the egg, the torch, the hatchling, light, sound.
* `hero.ts`: Kael walking, gliding and on the hook. `lynxFight.ts`: rules of the lynx fight. `lynxPack.ts`: draws it.
* `figures.ts`, `puppet.ts`: stand-in figures, and loading of finished ones.
* `session.ts`: joins runner, stage, controls and screen. `save.ts`: progress in `localStorage`.

## Adding a scene

Write a `Scene` (see `runner.ts`) and add it to `SCENES` in `session.ts` under its name from `docs/STORY_SCRIPT.md`. The scene before it
already names it in `next`. Until then, the story ends there. A step says who speaks (`say`), which key to press (`hint`), where to go (`goal`) and
when it is over (`until`). Give a step `from` to make it a checkpoint.

## Dropping in finished models

Put the file in `assets/processed/`; nothing else has to change.

| File | Needs |
|---|---|
| `kael.glb`, `villager_a.glb` | 1.7 m tall, feet at the origin, facing +z. Clips named `idle walk run air glide hook swing kneel offer stagger`; a missing one falls back to `idle`. An empty `socket_hand_R` |
| `kael_glider.glb` | origin at the harness, nose towards +z, about 6 m across |
| `storm_egg.glb` | standing on the origin, about 0.9 m tall. An emissive map for the veins, which then pulse |

Only nodes ending in `_LOD0`, or without a level, are drawn.

## Testing

`npm test` for the rules, `npx vite build && npm run story` to play all of Act I in a headless browser. Pictures land in `renders/story/`.
