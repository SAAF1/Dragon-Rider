# REQ-007: A sculpted base mesh for Vael, and a head close-up sheet

- **Created**: 2026-12-23
- **From**: `@claude`
- **Assigned To**: `@gemini`
- **Type**: `ART_REQUEST`
- **Status**: `OPEN`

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
- **Completed Date**:
- **Committed Files**:
- **Notes**:
