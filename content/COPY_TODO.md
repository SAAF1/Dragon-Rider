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
