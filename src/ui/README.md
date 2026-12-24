# The interface (`/src/ui/`)

Target: plates 23 to 25 of the art bible. Principle: **the world is the screen**. In the game nothing has a box, and nothing stays longer than it is needed.

## The look

| | Where |
|---|---|
| **Hammered brass** | the one thing that has the focus, and nothing else |
| **Dark leather**, brass edge, knot corners | menus that lie over the world |
| **Thin gold line** | signs, bars, marks |

Colours, shadows and margins are CSS variables at the top of `style.css`. Everything hangs on one left margin, `--spine`. All sizes are in `rem`, and a `rem` grows with
the window, so that 1280x720 and 2560x1440 show the same picture; the text size of the settings multiplies it (`--text`).
Display face: Caudex. Text: Alegreya Sans. The name of the game: outlines of Metamorphous. All SIL OFL, see `assets/raw/fonts/SOURCES.json`.
The brass and leather tiles come from `pipeline/ui/`. Icons are paths in `icons.ts`, drawn on one 24 unit grid.

## Files

* `screens.ts`: title, settings, controls, pause. `credits.ts`: reads the `SOURCES.json` files. `roostScreen.ts`: Vael, armory, field log.
* `roost.ts`: Vael on the ledge behind the title and the roost. `veil.ts`: the mist between title and game.
* `menus.ts`: panels, focus, arrow keys, gamepad. `device.ts`: what the player used last. `prompts.ts`: keys and buttons as they look, and the line that asks for one.
* `floor.ts`: who may be read now. `hudParts.ts`: what the three screens in the game are made of. `flightScreens.ts`: free flight. `fightHud.ts`: wild dragons. `storyHud.ts`: the story.

## Rules

* In a frame, write `transform`, `translate` and `opacity` only, and only when they change. `Fade`, `Meter`, `Counter`, `moveTo` do that. Text changes when something happens, not every frame.
* One thing to read at a time. Before showing words, ask `floor.ask(line, wanted)` in every frame, and show them only if it says yes; the order of importance is in `floor.ts`. Marks, bars, chevrons and numbers are not words. A line's time runs only while it is seen. Keys may stand beside speech without their words (`Prompt.tick(dt, may, sign)`), so nobody waits for the end of a talk to learn what to press.
* Parts that could cover a goal are given to `Shy`, which hides them while a goal or a danger is behind them.
* Show keys through `caps()` or `Prompt`, never as text. Pass the lists of `KEYS` and `FOOT_KEYS` themselves and not a copy: they change when the player chooses other keys.
* Panels are made with `openPanel()`, questions with `ask()`, lines of a menu with `entry()`. Then keyboard, gamepad, focus and Escape work by themselves.
* Text that is not written yet is left out (`written()`), or an older key stands in.

## The armory

Its rules are in `play/gear.ts` (prices) and `story/save.ts` (`Winnings`). They have two faces: in the scene `a3_armory`, `shopCard.ts` puts a tag beside the stand
one steps up to; from the title, `roostScreen.ts` lists everything, shows it on Vael behind it and can bolt it on. The roost talks to the game through `roostState.ts` only:

```ts
interface RoostHost { state(): RoostState; fit(gear): RoostState; preview(gear | undefined): void }
```

`roostOf(save)` derives all of it from the save. For the storm charge, pass `storm: 0..1` as the last argument of `FightHud.show()`; the arc appears by itself.

## Trials, bouts and the watch

`trialHud.ts` is told once when something changes, except for `run()`. What a trial asks for has the floor before anybody speaks, for four seconds. A bout and the
watch are fields of the state of `StoryHud.update()`: `bars` and `watch`.

## Looking at it

```sh
node pipeline/capture/firstMinutes.mjs --game 60                              # what a new player gets to read in the first scene, and when
npm run menus                                                                 # keyboard, gamepad, focus, layout work, overlapping panels, in a minute
npx vite build
node pipeline/capture/screens.mjs --bare --out renders/back --size 1600x900   # still pictures of the game, once; slow without a GPU
node pipeline/capture/uiLab.mjs --size 1280x720,1440x900,2560x1440            # every screen in front of them, in seconds
node pipeline/capture/screens.mjs --only title,pause,cave                     # the running game
```
