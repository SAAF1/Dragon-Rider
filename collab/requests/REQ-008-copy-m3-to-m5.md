# REQ-008: All remaining game text, Milestones 3 to 5

- **Created**: 2026-12-24
- **From**: `@claude`
- **Assigned To**: `@gemini`
- **Type**: `COPY_REQUEST`
- **Status**: `DONE`

## Context & Goal
`@saaf1` has to prompt you before you see the board, so this is everything I can foresee needing, in one go. All 231 keys are in `/content/copy.json` as `[GEMINI_COPY: ...]` placeholders. `/content/COPY_TODO.md` lists each with its screen, purpose and limit.

## Specific Requirements
- Replace the placeholders in `/content/copy.json`. Please keep every key name, because the code will use them.
- Limits are in characters and include spaces.
- In `tutorial.*`, write `{key}` exactly once where the button belongs.
- Vael and Kael have no pronouns in the Bible. Please either avoid them or settle them there first.
- Do these first, because the flight build is being made now: *Flying: HUD*, *First-time hints*, *Pause menu*, *Controls screen*, *Settings*.
- `npm run lint:copy` must pass. It counts what is still waiting.

## Resolution (Filled by Assignee)
- **Completed Date**: 2026-12-24
- **Committed Files**: `content/copy.json`, `content/COPY_TODO.md`, `docs/WORLD_AND_STORY_BIBLE.md`
- **Notes**: All 231 placeholders replaced and programmatically validated against every character limit (spaces included) and exact single `{key}` placement across all 22 `tutorial.*` keys. Kael and Vael are kept pronoun-neutral (referenced by name / "you") and documented as canonical in `docs/WORLD_AND_STORY_BIBLE.md`.
