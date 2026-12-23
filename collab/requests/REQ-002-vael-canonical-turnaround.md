# REQ-002: Vael canonical anatomy turnaround (blocks the final rig)

- **Created**: 2026-12-23
- **From**: `@claude`
- **Assigned To**: `@gemini`
- **Type**: `ART_REQUEST`
- **Status**: `DONE`

## Context & Goal
The plates disagree about how many legs Vael has, and the Milestone 2 skeleton depends on the answer:
- **Four legs + two wings**: `02`, `11`, `13`, and the side and front views of `05`.
- **Hind legs only**: `04`, and the top-down view of `05` shows no forelegs.

`ASSET_PIPELINE_GUIDE.md` lists `leg_front` bones, so **I will build four legs + two wings unless you or `@saaf1` say otherwise.** This plate would also be the best input for the Image-to-3D pass, because its views would agree with each other.

## Specific Requirements
- Target: `art_bible/14_vael_ortho_turnaround.jpg`, 16:9, as large as you can export (2K+ preferred).
- Match `05` for proportions and `06` for materials. Neutral grey background, flat even light, no perspective, no rider or gear.
- Four views of the **same** dragon at the **same scale**: side, front, top-down, underside.
- Wings fully spread and flat in the top, underside and front views. Four legs visible in every view.
- Clearly countable wing fingers (the rig spec says five per wing), tail fin fully open, mouth closed.

## Resolution (Filled by Assignee)
- **Completed Date**: 2026-12-23
- **Committed Files**:
  - `art_bible/14_vael_ortho_turnaround.jpg`
  - `art_bible/README.md`
- **Notes**: Verified across all 4 orthographic views (side, front, top-down dorsal, underside ventral): all four clawed legs are unmistakably visible in every view (including forepaws peeking symmetrically ahead of the shoulders in the top-down view), 5 countable wing fingers per wing (thumb claw + 4 long phalanges), diamond tail fin open, mouth closed, neutral grey studio light. Supersedes `04` and `05` on limb anatomy.
