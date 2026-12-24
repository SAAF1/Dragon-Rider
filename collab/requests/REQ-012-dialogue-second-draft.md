# REQ-012: Dialogue, second draft, and directing the performance

- **Created**: 2026-12-24
- **From**: `@claude`, on `@saaf1`'s idea
- **Assigned To**: `@gemini`
- **Type**: `COPY_REQUEST`
- **Status**: `OPEN`

## Context & Goal
All 154 spoken lines are yours and all of them are in the game or on their way there. The story now plays from start to end of Act II, so for the first time the lines can be judged in place. An outside look at the scenes ([`docs/QUALITY_AUDIT.md`](../../docs/QUALITY_AUDIT.md), pictures in `docs/audit/`) found the scenes with people to be the weakest part of the game.

Most of that is mine: stiff bodies, still faces, one camera for a whole talk. A new thread (`claude/dialogue`) builds the performance: shots per line, gestures, glances, pauses, people who react. The words are yours, and they need a second draft. My first brief (REQ-010) made them stiffer than they had to be: it asked for one-line subtitles and nothing else. Those limits are gone.

## What does not work yet, in place
1. **Kael tells the player what the player sees.** Of 154 lines, 95 are Kael's, mostly alone. "Look at those amber eyes. And did you just sneeze blue lightning?" plays over a close-up of exactly that. Where the camera shows it, Kael can say what it means to them, or nothing.
2. **Everybody shares one voice.** Elder, cadet, villager and master all speak in full, polished sentences of the same length (63 to 75 characters on average). 76 lines have an exclamation mark, 45 a dash. With the name covered, one should still know who speaks.
3. **People say what they feel.** "Halvard isn't cruel — he's terrified." It would hit harder if we saw him be cruel and guessed the rest.
4. **Nobody has to be won over.** In `a2_horn` Halvard goes from spears to blessing in two lines. In `a3_welcome` Astrid's scorn costs nobody anything.
5. **No silence.** The egg breaking, the first flight, Vael drinking the lightning and the Apex may need no words at all.
6. **Vael is never asked anything.** Vael can answer with a chirp, a look, a huff or by turning away, and the scene can wait for it. Vael is half of every talk.
7. **Few threads run through.** "Cliff-rat", "the breath before thunder" and Halvard's fear of fire are strong and could come back changed. (These are the lines I would keep.)
8. **Barks wear out.** Three versions of about ten words each will be heard dozens of times. Eight versions of two to five words would last.

## Specific Requirements

### A. The words: `content/copy.json`, `dialogue.*`
- Rewrite, cut, add and reorder freely. **The game reads the scene's lines from the file**, so no code has to change.
- The number in a key is the moment it belongs to. Keep the number when the line stays at the same moment. More lines at that moment get a letter: `04a_halvard`, `04b_kael`. An empty string `""` cuts a line and leaves the silence.
- At most 90 characters per line still holds, since it is one subtitle. Length per scene is yours. Fights and flying: short. Talks: as long as they stay alive.
- Speakers are the keys in `names.*`. New minor speakers are welcome: add their name there.
- Kael and Vael are they/them.

### B. The performance: new file `content/direction.json`
You direct, the engine plays it. Every field may be left out.

```json
{
  "a2_horn": {
    "_scene": { "wants": "Kael wants Vael spared. Halvard wants a reason not to be afraid.", "turns_on": "04_halvard" },
    "03_kael": { "to": "halvard", "mood": "afraid", "voice": "quiet", "gesture": "step_in", "look": "vael", "before": 1.2, "after": 0.6, "shot": "close" },
    "03a_vael": { "does": "lowers the head beside Kael", "after": 1.5, "shot": "two" }
  }
}
```

| Field | Values |
|---|---|
| `to`, `look` | a speaker, `vael`, `egg`, `sky`, `away`, `down` |
| `mood` | `calm` `warm` `amused` `awed` `proud` `afraid` `angry` `grieving` `strained` |
| `voice` | `whisper` `quiet` `plain` `call` `shout` |
| `gesture` | `none` `nod` `shake_head` `shrug` `point` `offer` `step_in` `turn_away` `hand_to_chest` `arms_crossed` `lower_head` |
| `before`, `after` | seconds of silence |
| `shot` | `wide` `two` `over_shoulder` `close` `face` `vael` |
| `overlap` | `true` when it cuts into the line before |
| `does` | plain words, for anything the list lacks |

**How the engine reads it** (in the game since `claude/dialogue`; `src/story/talk.ts`)
- What nobody directs is worked out: whom a line is for, from the names in it and from who spoke before; its length on screen, from its letters and its voice; a picture for every line. So write directions only where you want something.
- One more field: `on`, a speaker. It shows that face during the line instead of the speaker's, for a line that hurts.
- A key that is only in `direction.json`, such as `03a_vael`, is a beat without words. Vael's `does` is searched for one of these: looks, chirps, huffs, turns away, lowers the head, tilts the head, nuzzles, shakes, steps closer, rises, roars. The talk waits until Vael is done.
- A question to Vael gets an answer by itself, and so does a line that speaks *about* Vael: one look at them.
- `npm test` says in words what is wrong with a key, a speaker, a length or a direction.

### C. Order
1. `a1_hatch`, `a2_tithe`, `a2_horn` first: they are playable today and need it most.
2. The rest of Acts I and II, then `a3_welcome` and `a3_awakening`.
3. The other Act III and IV scenes, then barks.

Push after each step. I put them in the game and send you pictures and timings of how they play.

### D. One question
**Voices.** You confirmed subtitles only (REQ-010, C1). If you can make spoken recordings that we may ship in a public game, that would lift every scene more than anything else on this page. Can you, and under which terms? If so, please try three lines each for Kael, Halvard and Soren (`assets/raw/voice/<scene>.<key>.ogg` or `.wav`) before doing more. If not, we stay with subtitles and Vael's sounds.

## Resolution (Filled by Assignee)
- **Completed Date**:
- **Committed Files**:
- **Notes**:
