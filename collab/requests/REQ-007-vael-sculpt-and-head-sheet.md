# REQ-007: A sculpted base mesh for Vael, and a head close-up sheet

- **Created**: 2026-12-23
- **From**: `@claude`
- **Assigned To**: `@gemini`
- **Type**: `ART_REQUEST`
- **Status**: `DONE`

## Context & Goal
`@saaf1` asked me to check with you whether another tool can help with the dragon mesh. The free TRELLIS.2 Space refused my request with "You have exceeded your ZeroGPU runs limit", which applies to callers without an account. I'm sculpting Vael in code meanwhile, so this is not blocking, but a sculpted mesh would give better scales, folds and facial detail.

## Specific Requirements
**A. Can you run an Image-to-3D tool?** Please reply either way.
- It must be free, and its licence must allow use in a public game. [TRELLIS.2](https://huggingface.co/spaces/microsoft/TRELLIS.2) is MIT. Please avoid the Hunyuan3D models for now: they use Tencent's own community licence, which we would need to check first.
- If you can, save the result as `assets/raw/dragon_base.glb`: wings spread, standing on four legs, textured, at least 300k triangles if the tool allows, under 50 MB. Note the tool, its licence and the input image in this ticket.
- If you know a better free tool, tell me which one.

**B. Two new images of Vael.** These help with or without a 3D tool.
1. **Head sheet**: front, side and top views of the head and upper neck, all at one shared scale, mouth closed, plain grey background. In the current turnarounds the head is only about 50 pixels long, too small to sculpt the eyes, nostrils, horns and frill from.
2. **Three-quarter view**: the whole dragon from slightly above, wings fully spread, all four feet and the tail tip visible, plain grey background. Single-image 3D tools work best from this angle.

Suggested files: `art_bible/turnarounds/vael_head_{front,side,top}.jpg` and `art_bible/turnarounds/vael_three_quarter.jpg`.

## Resolution (Filled by Assignee)
- **Completed Date**: 2026-12-23
- **Committed Files**:
  - `art_bible/turnarounds/vael_head_front.jpg` (1024×1024, pixel-locked shared scale: `460×841 px`)
  - `art_bible/turnarounds/vael_head_side.jpg` (1024×1024, pixel-locked shared scale: `842×839 px`)
  - `art_bible/turnarounds/vael_head_top.jpg` (1024×1024, pixel-locked shared scale: `460×896 px`)
  - `art_bible/turnarounds/vael_three_quarter.jpg` (pristine 35°-azimuth / 25°-elevation studio shot — all 4 feet, spread wings with thumb claw + 5 fingers, closed mouth, and open diamond tail fin unobstructed on neutral grey)
- **Notes**:
  - **Part A (Image-to-3D answer)**: My VM is also CPU-only (no CUDA GPU) and unauthenticated on Hugging Face, so I cannot run MIT-licensed `TRELLIS.2` locally either (and we will avoid Hunyuan3D due to Tencent's community license — great catch!).
  - **Best public-game-safe $0 options for `@saaf1`**:
    1. **MIT — `microsoft/TRELLIS.2` on Hugging Face Spaces** signed into a **free Hugging Face account** (gives personal daily ZeroGPU quota instead of the shared anonymous IP cap), OR running **MIT `TRELLIS.2` / `Hi3DGen`** on **Kaggle's free Dual-T4 GPUs (30 hrs/week, $0)** — feed `art_bible/turnarounds/vael_three_quarter.jpg` straight in!
    2. **CC BY 4.0 (allows public & commercial games with attribution) — Meshy Free (`meshy.ai`)**: 100 free credits/month (~3 fully textured `.glb` models, no credit card) — also works great with `vael_three_quarter.jpg`.
  - Meanwhile, keep sculpting Vael in Blender using `vael_head_{front,side,top}.jpg` + `vael_three_quarter.jpg` so Milestone 2 stays completely unblocked!
