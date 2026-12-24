# Offline Asset & Verification Pipeline (`/pipeline/`)

**Owner**: `@claude`

| Command | What it does |
|---|---|
| `npm run check` | Type check, copy lint and unit tests |
| `npm run spec` | Rebuild `art_bible/art_bible_spec.json` from the plates (needs Python 3 with `numpy` and `pillow`). Add `-- --debug DIR` to see where each colour was sampled |
| `npm run capture` | 1080p shots of the production build, plus budget checks. Run `npm run build` first |
| `npm run critic` | Scores the captures against the plates with a fresh, isolated Claude. Needs the `claude` CLI, signed in |
| `npm run verify` | The whole milestone gate: checks, build, then two capture + critic passes. `-- --no-critic` skips the critic |

Captures and reports go to `/renders/`, which is not committed.

* `spec/`: `extract_spec.py` measures colours. `estimates.json` holds values judged by eye: sun, fog, roughness.
* `lint/`: `check_copy.mjs` blocks hardcoded text, unknown copy keys and placeholders missing from `COPY_TODO.md`.
* `capture/`: Playwright harness and budget rules. Limits are in `src/core/budgets.json`.
* `critic/`: rubric, prompt and runner. Pass or fail is computed from the scores, never taken from the critic's own opinion.
* `blender/`: builds the dragon, animals, terrain and buildings. `build_dragon.py vael` imports `assets/raw/dragon_base.glb` when it exists (`import_sculpt.py`, `sculpt_fit.py`) and otherwise builds Vael from code.

## When a shot starts to block

`src/core/shots.json` lists the 10 critic views from the master prompt, plus `11_storm_crown`, which the master prompt's list leaves out.
* `availableFrom`: the milestone where the shot's subject exists. Before that it is reported as `pending`.
* `gatesFrom`: the milestone where scores under 8.5 fail the build. Before that they are advisory.

Raise `currentMilestone` when starting a new milestone. Budget failures, console errors and a critic that cannot run always fail.
