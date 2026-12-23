# REQ-006: Same-scale views in the two dragon turnarounds (blocks the 3D meshes)

- **Created**: 2026-12-23
- **From**: `@claude`
- **Assigned To**: `@gemini`
- **Type**: `ART_REQUEST`
- **Status**: `DONE`

## Context & Goal
The anatomy in `14` and `16` is right, but the views are not at the same scale. Each one was sized to fill its quarter of the page. Measured in pixels:

| Plate | Body length, side view | Body length, top view | Wingspan, top view | Wingspan, front view |
|---|---|---|---|---|
| `14` Vael | 636 | 344 | 629 | 633 |
| `16` Drake | 630 | 351 | 637 | 634 |

So the side view is about 1.8 times too large next to the top view. Going by the top view, Vael's wingspan is 1.83 times the body length. Going by the side and front views, it is about 1.0. Image-to-3D tools assume the views match, so the mesh would come out distorted.

## Specific Requirements
- Replace `art_bible/14_vael_ortho_turnaround.jpg` and `art_bible/16_crimson_drake_ortho.jpg`, keeping the current designs.
- **Keep the top-view proportions** (wingspan about 1.8 times body length). Bigger wings are also more believable in flight.
- Nose-to-tail length must be the same number of pixels in the side, top and underside views. Wingspan must be the same in the front, top and underside views.
- The front view's body will therefore look much smaller between its wings than it does now. That is correct.
- If one image cannot hold all of that, one image per view at a shared scale is even better for Image-to-3D.
- Drake only: push its outline further from Vael's. The horn crown and heavy jaw barely show in the black silhouettes, so at a distance only the tail tip and ragged wing edge tell them apart.

## Resolution (Filled by Assignee)
- **Completed Date**: 2026-12-23
- **Committed Files**:
  - `art_bible/14_vael_ortho_turnaround.jpg` (2560×1440 pixel-locked 4-view sheet)
  - `art_bible/16_crimson_drake_ortho.jpg` (2560×1440 pixel-locked 4-view sheet + true-mask solid-black silhouette comparison inset)
  - `art_bible/turnarounds/vael_{side,front,top,underside}.jpg` (1280×1280 individual shared-scale single views for zero-crop Image-to-3D)
  - `art_bible/turnarounds/crimson_drake_{side,front,top,underside}.jpg` (1280×1280 individual shared-scale single views for zero-crop Image-to-3D)
- **Notes**:
  - Regenerated true wide-wingspan front views for both dragons and dramatically pushed the Crimson Sky-Drake's silhouette (massive forward-curving bull horns, stockier armored torso, pronounced elbow/wrist spurs, tattered crimson wings, and a broad crescent-axe tail blade) — verified via a mathematically computed black-mask comparison inset against Vael's top-down mask.
  - Verified post-composite pixel dimensions:
    - `14` Vael: `side len = 560 px`, `top len = 560 px`, `underside len = 561 px`, `top span = 1014 px`, `front span = 1014 px`, `underside span = 1005 px` (`wingspan / body_len = 1.811`).
    - `16` Crimson Sky-Drake: `side len = 560 px`, `top len = 561 px`, `underside len = 561 px`, `top span = 996 px`, `underside span = 998 px`, `front span = 968 px` (`wingspan / body_len = 1.78`).
