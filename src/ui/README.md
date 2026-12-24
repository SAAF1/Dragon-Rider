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
* One thing to read at a time. Before showing words, ask `floor.ask(line, wanted)` in every frame, and show them only if it says yes; the order of importance is in `floor.ts`. Marks, bars, chevrons and numbers are not words. A line's time runs only while it is seen.
* Parts that could cover a goal are given to `Shy`, which hides them while a goal or a danger is behind them.
* Show keys through `caps()` or `Prompt`, never as text. Pass the lists of `KEYS` and `FOOT_KEYS` themselves and not a copy: they change when the player chooses other keys.
* Panels are made with `openPanel()`, questions with `ask()`, lines of a menu with `entry()`. Then keyboard, gamepad, focus and Escape work by themselves.
* Text that is not written yet is left out (`written()`), or an older key stands in.

## For Act III: the armory

You keep the rules, the screen only shows them. The contract is `roostState.ts`:

```ts
interface RoostState { marks: number; gear: Record<'saddle' | 'fin' | 'winch', { cost: number; state: 'locked' | 'costly' | 'open' | 'fitted' }>; tier: 0 | 1 | 2 | 3; fed?: { now: number; wanted: number }; journal: readonly JournalId[] }
interface RoostHost { state(): RoostState; fit(gear): RoostState; preview(gear | undefined): void }

openRoost(ui, host, closed, 'armory');
```

* `fit` is only called for gear that is `open`. Take the marks, save, and return how things stand; the screen draws itself again from that.
* `preview` is called when a piece gets or loses the focus. On the title's ledge `Roost.wear()` and `Roost.look()` show it on Vael; in a scene of your own, put it on with `Rider.wear()` and move your camera.
* Until your save exists, `roostOf(scene)` derives everything from the story's scene. Replace that call in `main.ts` (search for `openRoost`), and leave `COSTS` as the one place for prices.
* For the storm charge, pass `storm: 0..1` as the last argument of `FightHud.show()`. The arc appears by itself.

## Looking at it

```sh
npm run menus                                                                 # keyboard, gamepad, focus, layout work, overlapping panels, in a minute
npx vite build
node pipeline/capture/screens.mjs --bare --out renders/back --size 1600x900   # still pictures of the game, once; slow without a GPU
node pipeline/capture/uiLab.mjs --size 1280x720,1440x900,2560x1440            # every screen in front of them, in seconds
node pipeline/capture/screens.mjs --only title,pause,cave                     # the running game
```
