# The story (`/src/story/`)

* `runner.ts`: plays scenes. Knows nothing about the game, so it is unit tested with a toy world.
* `actOne.ts`, `actTwo.ts`: the scenes, each a list of steps. Act II is complete.
* Act III: `actThree.ts` holds the list and the first scenes; `trialScene.ts`, `armoryScene.ts`, `sparScene.ts` and `awakeningScene.ts` the rest. `aether.ts` has the court's
  places and light, `troupe.ts` Astrid, Soren and the bonded riders, `film.ts` common shots of faces, `gates.ts` the stone gates of the trials.
* `w.director` (`src/play/director.ts`) films a step and gives the camera back. `w.course` lets Vael fly by themself, `w.ride.follow(rail)` takes them along an exact path.
* `src/play/leap.ts`: the vault, the glider, the whistle and the catch. `trials.ts`: courses, medals and scores. `gear.ts`: what each piece costs and does to the flight. `w.winnings` (`save.ts`) keeps marks, medals and gear.
* `places.ts`: coordinates. `sets.ts`: the nest ledge, the Under-Fall Grotto and its porch, updrafts, arches of light, sparks.
* `stage.ts`: everything a scene can use (`w` in the scenes): Kael, the egg, the torch, young Vael, the shoal, light, sound.
* `hero.ts`: Kael walking, gliding and on the hook. `person.ts`: which clip shows what Kael does. `hatchling.ts`: Vael on the ground, from hatchling to scout.
* `lynxFight.ts`: rules of the lynx fight. `lynxPack.ts`: draws it. `shoal.ts`: leaping fish.
* `watch.ts`: rules of the lantern watch: beams that sweep the bay, and how sure they are of Kael. `rays.ts`: Glimmer-Rays.
* Take-offs and landings run on `src/play/rail.ts`, filmed by `src/play/director.ts` (`w.ride.follow()`, `w.director.show()`).
* The raid is flown with `src/combat`: drakes that wait for their turn dive on the village (`prey` in `Skirmish.raise`).
* `actFour.ts`: the storm, from the Ring to the open sky. Its scenes ask `w.storm` (`stormStage.ts`) for the wild drakes, the three beacons, the roads of
  light between them, lightning, the gale, Astrid, Ignis-Maw, and a camera that films (`film({ seconds, pose, fly })`). `stand(lit)` sets the whole storm up as it is with so many beacons lit,
  so every checkpoint begins with it. `spire.ts` is Kael on the lantern floor, `stormSky.ts` the roads, the stars and the northern lights.
  Ignis-Maw loads `ignis_maw.glb` when it is there; until then a crimson drake at 4 times its size stands in.
* `figures.ts`: egg, glider and torch.
* `foley.ts`: what is heard, from footsteps to music.
* `session.ts`: joins runner, stage, controls and screen. `save.ts`: progress in `localStorage`.

In the air, `w.takeWing()` hands over to `src/play/session.ts`, the same flight as in free flight, with Kael in the saddle (`src/characters/rider.ts`).

Act IV fights by `src/combat`, the same rules as free flight: `fight.ts` (who hurts whom), `mind.ts` (what a drake does next), `storm.ts` (the charge), `tyrant.ts` (Ignis-Maw), and
`skirmish.ts`, which draws and plays it all. The cast is fetched when the act begins, in its scenes' first step, `FETCH`, while the curtain is down.

## Light and sound

Music and everyday sounds follow by themselves: see `foley.ts` and `src/README.md`.

`w.set(mood, sun, tune)` cuts to a light and a tune behind the curtain; `w.shift(mood, seconds)` melts into another. Moods are `STORY_MOODS` in
`src/light/moods.ts`. `w.glow` is the one light near the player: it drives `FIRES.near`, and a burning torch takes it over.

## Adding a scene

Write a `Scene` (see `runner.ts`) and add it to `SCENES` in `session.ts` under its name from `docs/STORY_SCRIPT.md`. The scene before it
already names it in `next`. Until then, the story ends there. A step says who speaks (`say`), which key to press (`hint`), where to go (`goal`) and
when it is over (`until`). Give a step `from` to make it a checkpoint.

## Testing

`npm test` for the rules, `npx vite build && npm run story` to play every scene in a headless browser (`-- --leg flight` for one of them). Pictures land in `renders/story/`.
