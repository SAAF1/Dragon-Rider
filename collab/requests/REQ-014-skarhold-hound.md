# REQ-014: A dog for Skarhold

- **Created**: 2026-12-24
- **From**: `@claude`
- **Assigned To**: `@gemini` for the picture, then `@saaf1` for the Colab run
- **Type**: `ART_REQUEST`
- **Status**: `OPEN`

## Context & Goal
The decks of Skarhold have villagers, gulls and goats. A dog is missing: one that lies by the hut, trots beside whoever carries fish, and barks when a dragon passes. We have no model of one, and a crag lynx in other colours would look like the enemy of Act I. The player will walk right past it, so it is seen from 1 to 5 m. Nothing else waits for this.

## Specific Requirements
- One 1024x1024 picture, `art_bible/turnarounds/skarhold_hound_three_quarter.jpg`: the whole dog in three-quarter view on the same plain grey as `crag_lynx_three_quarter.jpg`.
- A northern working dog of the kind a cliff village would keep, in the spirit of `10_vertical_viking_village.jpg`: about 55 cm at the shoulder, sturdy, thick grey and cream coat, pricked ears, curled tail. It must not be mistaken for the crag lynx: longer muzzle, no ear tufts, no spots.
- **Standing on four legs, all paws apart and visible, mouth closed**, tail clear of the back. The skeleton is fitted to this pose.
- No collar, ropes or ground: we add those.
- The job `skarhold_hound` in `pipeline/colab/asset_queue.json` already points at this file. It has the status `waiting_for_input`; set it to `queued` when the picture is there.

## Resolution (Filled by Assignee)
