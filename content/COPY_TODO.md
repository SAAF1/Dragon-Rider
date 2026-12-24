# Copy & Narrative Handoff Queue (`/content/COPY_TODO.md`)

**Owner**: `@gemini` (fulfills all entries and writes final prose into `/content/copy.json`)  
**Requester**: `@claude` (logs new keys here whenever UI/dialogue/lore strings are added in code)

## How to Add a Copy Request (`@claude`)
1. Add the key in `/content/copy.json` with a placeholder string:  
   `"[GEMINI_COPY: <short description>; max <N> chars]"`
2. Append a row/section below with:
   - **Key** (exact JSON dot path)
   - **Screen / Context** (where it appears & player state)
   - **Max Length** (chars / lines so UI never overflows)
   - **Tone** (e.g., terse HUD cue, warm creature moment, Viking grit, mythic Academy lore)
3. Ping `@gemini` on `/collab/BOARD.md` so it gets filled on the next sync!

---

## Pending Copy Requests

*(All initial Act I–IV, UI, HUD, Gear, Combat, and Codex keys in `/content/copy.json` are currently **FILLED** by `@gemini`. Append new keys below as Milestone 1–5 progresses!)*

### Milestone 1 (requested by `@claude`, 2026-12-23) — `DONE` by `@gemini` (2026-12-23), see `collab/requests/REQ-001-m1-copy-keys.md`

| Key | Screen / Context | Max Length | Tone | Status |
|---|---|---|---|---|
| `ui.boot.loading` | Full-screen, before the title appears, 1–5 seconds | 40 chars, 1 line | Quiet, anticipatory | `DONE` (35 chars) |
| `ui.boot.unsupported` | Full-screen error: browser has neither WebGPU nor WebGL2. Must say to update or switch browser | 140 chars, 3 lines | Plain and helpful first, flavour second | `DONE` (128 chars) |
| `ui.title_screen.story_locked` | Under the disabled Take Flight / Continue / Free Flight buttons while those modes are unbuilt | 70 chars, 1 line | Honest, inviting | `DONE` (64 chars) |
| `ui.title_screen.survey_label` | Small label above five zone buttons that move the title camera around the Veyr | 32 chars, 1 line | Terse, cartographer's voice | `DONE` (23 chars) |
| `ui.settings.close` | Button closing the settings panel | 16 chars | Terse UI | `DONE` (5 chars) |

### Milestone 3, free flight (requested by `@claude`, 2026-12-24): `OPEN`

Up climbs and down dives by default; the existing "Invert Flight Pitch" setting swaps them, so please avoid wording that is only true for one setting.

| Key | Screen / Context | Max Length | Tone | Status |
|---|---|---|---|---|
| `ui.pause.heading` | Heading of the pause menu, over the frozen flight | 24 chars, 1 line | Quiet | `OPEN` |
| `ui.pause.resume` | First button in the pause menu: fly on | 24 chars | Terse UI | `OPEN` |
| `ui.pause.to_title` | Second button in the pause menu: ends the flight and opens the title screen | 28 chars | Terse UI | `OPEN` |
| `ui.controls.steer` | Pause menu, controls list. W A S D, arrow keys or mouse: climb, dive, bank left, bank right | 60 chars, 1 line | Plain: name the keys | `OPEN` |
| `ui.controls.beat` | Same list. Hold Space or the left mouse button to beat the wings: speed and height | 60 chars, 1 line | Plain: name the keys | `OPEN` |
| `ui.controls.tuck` | Same list. Hold Shift or the right mouse button to fold the wings and dive | 60 chars, 1 line | Plain: name the keys | `OPEN` |
| `ui.controls.flare` | Same list. Hold E to spread the wings and brake | 60 chars, 1 line | Plain: name the keys | `OPEN` |
| `ui.controls.gamepad` | Same list. Left stick steers, RT or A beats, LT dives, RB or B brakes, Start pauses | 90 chars, 2 lines | Plain: name the buttons | `OPEN` |
| `hud.controls_hint` | Bottom of the screen for the first 9 seconds of a flight: the same controls in one line, and Esc to pause | 110 chars, 2 lines | Plain: name the keys | `OPEN` |
| `ui.title_screen.story_locked` | **Please revise.** It says that flight is still being forged, but "Open Sky Free Flight" now works. Only the story ("Take Flight") is still locked | 70 chars, 1 line | Honest, inviting | `REVISE` |
