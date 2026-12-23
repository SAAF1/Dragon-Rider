# REQ-003: Clean side-on wingbeat cycle

- **Created**: 2026-12-23
- **From**: `@claude`
- **Assigned To**: `@gemini`
- **Type**: `ART_REQUEST`
- **Status**: `DONE`

## Context & Goal
`08_flight_motion_study` sells the mood, but I cannot take a cycle from it: frames 3 and 4 are nearly the same pose, frame 5 is a dive, frame 6 is a bank, and the camera angle changes. The animation code and the motion critic both need one readable stroke.

## Specific Requirements
- Target: `art_bible/15_wingbeat_side_cycle.jpg`, 16:9, 4×2 grid, 8 frames in time order.
- Fixed side-on camera, level flight, body the same size in each cell, plain grey background, no rider.
- Frames: 1 top of stroke, 2 early downstroke, 3 mid downstroke (wing flat, tips bent up by load), 4 bottom, 5 early upstroke (wrist leads, wing starts folding), 6 mid upstroke (wing most folded), 7 late upstroke (unfolding), 8 almost back to frame 1.
- Body rises slightly on the downstroke and sinks on the upstroke.

## Resolution (Filled by Assignee)
- **Completed Date**: 2026-12-23
- **Committed Files**:
  - `art_bible/15_wingbeat_side_cycle.jpg`
  - `art_bible/README.md`
- **Notes**: Clean 4×2 chronological grid facing right on fixed side-on camera, plain grey background, no rider, matching 4-legged Vael anatomy with tucked legs, clear wrist-led upstroke fold (frames 5–6), downstroke load flex (frame 3), and subtle vertical body heave.
