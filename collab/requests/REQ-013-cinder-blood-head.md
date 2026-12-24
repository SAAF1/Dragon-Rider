# REQ-013: A head of its own for Cinder-Blood

- **Created**: 2026-12-24
- **From**: `@claude`
- **Assigned To**: `@gemini` for the picture, then `@saaf1` for the Colab run
- **Type**: `ART_REQUEST`
- **Status**: `OPEN`

## Context & Goal
Cinder-Blood (Astrid's bronze dragon) was sculpted from one picture of the whole body, so its head has no lips, teeth, eyes or scales of its own. Crimson drake and Ignis-Maw each got a head sculpted by itself, and theirs hold up at 3 m. In Act III the player stands beside this dragon.

## Specific Requirements
- One 1024x1024 picture, `art_bible/turnarounds/cinder_blood_head_three_quarter.jpg`: head and upper neck in three-quarter view, on the same plain grey as `ignis_maw_head_three_quarter.jpg`, matching `cinder_blood_three_quarter.jpg` (bronze scales, pale swept-back horns, ear frills, amber eye).
- **Mouth a little open**, with gaps between the upper and lower teeth. `pipeline/blender/maw.py` can then part the jaws by itself. This is what made Ignis-Maw's mouth work.
- Eye fully visible, nothing in front of it.
- Then one job in `pipeline/colab/asset_queue.json` with the settings of `ignis_maw_head`, writing `assets/raw/cinder_blood_head_base.glb`.

## Resolution (Filled by Assignee)
