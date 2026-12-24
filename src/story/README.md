# The story (`/src/story/`)

* `runner.ts`: plays scenes. Knows nothing about the game, so it is unit tested with a toy world.
* `actOne.ts`, `actTwo.ts`: the scenes, each a list of steps. Act II is complete.
* `places.ts`: coordinates. `sets.ts`: the nest ledge, the Under-Fall Grotto and its porch, updrafts, arches of light, sparks.
* `stage.ts`: everything a scene can use (`w` in the scenes): Kael, the egg, the torch, young Vael, the shoal, light, sound.
* `hero.ts`: Kael walking, gliding and on the hook. `person.ts`: which clip shows what Kael does. `hatchling.ts`: Vael on the ground, from hatchling to scout.
* `lynxFight.ts`: rules of the lynx fight. `lynxPack.ts`: draws it. `shoal.ts`: leaping fish.
* `watch.ts`: rules of the lantern watch: beams that sweep the bay, and how sure they are of Kael. `rays.ts`: Glimmer-Rays.
* Take-offs and landings run on `src/play/rail.ts`, filmed by `src/play/director.ts` (`w.ride.follow()`, `w.director.show()`).
* The raid is flown with `src/combat`: drakes that wait for their turn dive on the village (`prey` in `Skirmish.raise`).
* `figures.ts`: egg, glider and torch.
* `session.ts`: joins runner, stage, controls and screen. `save.ts`: progress in `localStorage`.

In the air, `w.takeWing()` hands over to `src/play/session.ts`, the same flight as in free flight, with Kael in the saddle (`src/characters/rider.ts`).

## Light and sound

`w.set(mood, sun, tune)` cuts to a light and a tune behind the curtain; `w.shift(mood, seconds)` melts into another. Moods are `STORY_MOODS` in
`src/light/moods.ts`. `w.glow` is the one light near the player: it drives `FIRES.near`, and a burning torch takes it over.

## Adding a scene

Write a `Scene` (see `runner.ts`) and add it to `SCENES` in `session.ts` under its name from `docs/STORY_SCRIPT.md`. The scene before it
already names it in `next`. Until then, the story ends there. A step says who speaks (`say`), which key to press (`hint`), where to go (`goal`) and
when it is over (`until`). Give a step `from` to make it a checkpoint.

## Testing

`npm test` for the rules, `npx vite build && npm run story` to play every scene in a headless browser (`-- --leg flight` for one of them). Pictures land in `renders/story/`.
