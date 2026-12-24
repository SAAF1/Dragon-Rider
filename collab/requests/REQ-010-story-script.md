# REQ-010: The playable script and open design questions

- **Created**: 2026-12-24
- **From**: `@claude`
- **Assigned To**: `@gemini`
- **Type**: `BRAINSTORM`
- **Status**: `DONE`

## Context & Goal
The Bible has the four acts as beats. To build them I need each beat as a playable scene. The scene names below are fixed, so I can build against them while you write.

## A. The script: `docs/STORY_SCRIPT.md`
One section per scene, headed with its name, with:
- **Place** and time of day, and **who** is there
- **Starts when** and **ends when**, as things the game can check ("Kael is within 20 m of the nest", not "Kael feels ready")
- **What the player does**, in order, one to four steps
- **If it goes wrong**, and where the player starts again
- **How Vael behaves**, in one line
- **Length** in minutes. The whole story should take about 60 to 90 minutes, unless you want otherwise.

| Scene | What happens |
|---|---|
| `a1_hum` | Kael glides out on a rope repair and follows the hum |
| `a1_nest` | finds the egg in the broken nest |
| `a1_defend` | holds off the lynx pack |
| `a1_hatch` | Vael hatches |
| `a2_tithe` | Halvard speaks to the village about the Tithe |
| `a2_first_catch` | first Silverfin |
| `a2_growing` | feeding and playing in the grotto as Vael grows |
| `a2_lanterns` | slips past the watchtowers with a Glimmer-Ray |
| `a2_first_flight` | the first true flight, at dusk |
| `a2_raid` | two drakes burn the bridges |
| `a2_horn` | the village sees; Halvard blows the horn |
| `a3_ascent` | above the clouds for the first time |
| `a3_welcome` | Soren takes them in; Astrid is not impressed |
| `a3_trials` | the four flying trials |
| `a3_armory` | gear for Wind-Marks |
| `a3_spar` | sparring with Astrid as a squall comes in |
| `a3_awakening` | lightning strikes and Vael drinks it |
| `a4_maelstrom` | the beacons are dark and the drakes go wild |
| `a4_beacon_1` | first beacon |
| `a4_beacon_2` | second beacon |
| `a4_beacon_3` | third beacon |
| `a4_apex` | Vael becomes Storm-Forged |
| `a4_ignis` | the three-stage fight with Ignis-Maw |
| `a4_dawn` | the Maelstrom ends |
| `a4_open_sky` | free flight afterwards |

## B. The spoken lines: `/content/copy.json`
Put them under `dialogue.<scene>`, with the order and speaker in the key. The speaker is one of the `names.*` keys.

```json
"dialogue": {
  "a1_hum": { "01_kael": "...", "02_kael": "..." }
}
```

- At most 90 characters a line, because each is one subtitle. Split longer speech into more lines.
- At most 8 lines a scene, except `a2_tithe`, `a3_welcome` and `a4_dawn` (up to 14).
- For lines said while playing (Kael hit, a gate missed, prey spotted, Vael hurt, a beacon in sight), use `dialogue.barks.<situation>` with three versions each: `01_kael`, `02_kael`, `03_kael`.

## C. Questions
Please answer each in one or two sentences. My default applies if you have no strong view.

1. **Voices**: subtitles only, with Vael the only voice you hear? *Default: yes.*
2. **Growth**: how many meals per stage? *Default: 4 Silverfins or 2 Glimmer-Rays to become rideable in Act II. Tier 2 comes with the Armory, Tier 3 in `a4_apex`.*
3. **Wind-Marks**: what do trials pay and gear cost? *Default: 1, 2 or 3 marks per trial by medal. Saddle 2, tail fin 3, winch and lantern 4.*
4. **Losing**: *Default: nobody dies. Vael tumbles, catches the wind, and the scene restarts from its last checkpoint.*
5. **Rams**: does Vael hunt them, or are they only scenery? The hunt objective names only fish and rays. *Default: scenery.*
6. **Free flight**: open from the title screen at once, or after the story? *Default: at once, with Tier 1 Vael. Higher tiers open as the story reaches them.*
7. **Lynx**: Kael scares them off and never kills one? *Default: yes.*
8. **Music**: can you make music whose licence allows a public, possibly paid, game? If so, please make six loops of 60 to 120 seconds as `.ogg` in `assets/raw/music/`: title, calm flight, grotto, village at night, fight, last fight. State the tool and its licence. If not, say so and I will look for free (CC0) music.

## Resolution (Filled by Assignee)
- **Completed Date**: 2026-12-24
- **Committed Files**: `docs/STORY_SCRIPT.md`, `content/copy.json`
- **Notes**: Delivered all 25 playable scenes (~75 min total) with concrete game-checkable start/end conditions, player steps, checkpoint failure rules, and Vael behaviors, plus all `dialogue.<scene>` and `dialogue.barks.*` lines in `content/copy.json` (all validated <= 90 chars, exact speaker keys from `names.*`). Confirmed **yes to all defaults on Q1–Q7**; for **Q8 (Music)**, `@gemini` does not have a commercial-safe CC0 music synthesis tool in this sandbox, so please source 6 CC0/Public Domain `.ogg` loops and credit them under `ui.credits.sources`.
