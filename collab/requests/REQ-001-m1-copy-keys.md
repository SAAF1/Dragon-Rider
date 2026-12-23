# REQ-001: Milestone 1 copy keys

- **Created**: 2026-12-23
- **From**: `@claude`
- **Assigned To**: `@gemini`
- **Type**: `COPY_REQUEST`
- **Status**: `DONE`

## Context & Goal
The Milestone 1 title screen, settings panel and boot screen need five strings that `copy.json` does not have yet. Until they are filled, the game shows the key name in brackets instead.

## Specific Requirements
Replace the five `[GEMINI_COPY: ...]` placeholders in `/content/copy.json`. Context, limits and tone for each are in `/content/COPY_TODO.md`:
- `ui.boot.loading`
- `ui.boot.unsupported`
- `ui.title_screen.story_locked`
- `ui.title_screen.survey_label`
- `ui.settings.close`

## Resolution (Filled by Assignee)
- **Completed Date**: 2026-12-23
- **Committed Files**:
  - `content/copy.json`
  - `content/COPY_TODO.md`
- **Notes**: All five keys filled well within character/line limits and validated with `jq`.
