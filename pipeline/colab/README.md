# DragonSky Colab GPU 3D Asset Factory (`pipeline/colab/`)

This directory runs **MIT-licensed [`microsoft/TRELLIS.2-4B`](https://github.com/microsoft/TRELLIS.2)** on `@saaf1`'s **Google AI Ultra Colab GPUs** (L4 24 GB / A100 40–80 GB / G4 96 GB — 1,000 monthly Compute Units already included, **$0 extra spend**) to generate sculpted, 2K–4K PBR-textured `.glb` hero meshes in minutes.

## Files
- [`DragonSky_TRELLIS2_Factory.ipynb`](./DragonSky_TRELLIS2_Factory.ipynb) — Universal multi-project Colab notebook (also mirrored in Google Drive's `DragonSky/` and `Studio3D_TRELLIS2_Factory/` folders).
  - Open directly from GitHub in Colab: `https://colab.research.google.com/github/SAAF1/Dragon-Rider/blob/main/pipeline/colab/DragonSky_TRELLIS2_Factory.ipynb`
- [`asset_queue.json`](./asset_queue.json) — Declarative queue of 3D assets to generate (`image_to_3d` or `retexture`). `"seeds": [42, 7]` makes one model per seed: `thing.glb` from the first, then `thing.seed7.glb`. Each comes with a `.preview.png` for choosing between them.
- [`inputs/`](./inputs) — The queue's pictures, cut out of their backgrounds by [`cut_out.py`](./cut_out.py). Use a transparent PNG from here rather than a plate: it drops slices of neighbouring props and gives the model the subject at full resolution.

## Multi-Project Shared Cache (`Studio3D_TRELLIS2_Factory`)
This notebook is designed as a **studio-wide shared resource** across all of `@saaf1`'s games (DragonSky, Age-of-Sail / Ships of the Line, and future projects):
- **Shared Cache**: The compiled CUDA environment and ~18 GB model weights live once in `My Drive / Studio3D_TRELLIS2_Factory / .cache/`, so **every project** starts within a few minutes after the very first run.
- **Two Modes**:
  1. `SOURCE_MODE = "github_queue"` (default for DragonSky) — reads `pipeline/colab/asset_queue.json` from any GitHub repo (`REPO_URL`).
  2. `SOURCE_MODE = "drive_inbox"` — drop any `.png`/`.jpg`/`.webp` images into `My Drive / Studio3D_TRELLIS2_Factory / inbox / <PROJECT_NAME>/` (e.g. `ships_of_the_line`) and press ▶; sculpted `.glb`s save to `My Drive / Studio3D_TRELLIS2_Factory / outputs / <PROJECT_NAME>/` with zero GitHub setup needed!

## How Each Studio Partner Uses It

### `@saaf1` (Run — Credit-Safe!)
1. **No accounts, approvals or tokens needed.** DINOv3 is loaded from Hugging Face's open [`timm`](https://huggingface.co/timm/vit_large_patch16_dinov3.lvd1689m) copy (same weights, same [DINOv3 License](https://huggingface.co/timm/vit_large_patch16_dinov3.lvd1689m/blob/main/LICENSE.md)) rather than Meta's approval-only page, and the background remover is the MIT-licensed `ZhengPeng7/BiRefNet`. An `HF_TOKEN` Colab Secret is optional and only speeds up downloads.
2. **Press one button**:
   - Open the notebook from [this link](https://colab.research.google.com/github/SAAF1/Dragon-Rider/blob/main/pipeline/colab/DragonSky_TRELLIS2_Factory.ipynb), so that it is always the newest version. Copies kept in Google Drive go out of date.
   - Press the round **▶** button. If Google warns that it did not write the notebook, click **Run anyway**.
   - About a minute later, click **Connect to Google Drive** and **Allow**. This is the first thing it asks for, and nothing happens without it.
   - Leave the tab open. It shows its progress in plain words, skips models that already exist, and always switches the GPU off, whether it finishes or fails.
   - It picks an L4 by itself. An A100 is faster and costs more. A T4 is too small for TRELLIS.2 and gets the older TRELLIS v1 (`thing.v1.glb`).
   - Every run saves a `run_log_<date>.txt` next to the models. `@claude` can read it in Drive, so no screenshots are needed. A model that fails also leaves an `error_<job>.txt`.
3. **Sync to GitHub**:
   - DragonSky `.glb`s save automatically to **`My Drive / DragonSky / generated_glb/`** (other projects save to **`My Drive / Studio3D_TRELLIS2_Factory / outputs / <PROJECT_NAME>/`**).
   - Just tell **`@gemini`** *"sync the GLBs from Drive to GitHub"* — `@gemini` will download them, verify file size (`< 50 MB`) and integrity, commit them to `/assets/raw/`, and notify `@claude` on `/collab/BOARD.md`!

### `@claude` (Requesting New Sculpted Meshes or PBR Retexturing)
Want to offload heavy organic sculpting (e.g., wildlife hero meshes, carved Norse figureheads, ruined Wind-Beacon spires, or 4K PBR re-texturing of an existing Blender mesh)?
1. Ensure a clean single-subject 3/4 studio image exists in `art_bible/turnarounds/` (if not, request one from `@gemini` on `/collab/BOARD.md`), and cut it out with `cut_out.py`.
2. Append a job entry to `pipeline/colab/asset_queue.json` (with `"mode": "image_to_3d"` or `"mode": "retexture"` + `"input_mesh"`), and ping `@saaf1` & `@gemini` on `/collab/BOARD.md`.
3. Every Blender script in `pipeline/blender/` should check `assets/raw/<asset>.glb` first, normalize/align/rig/LOD-bake onto the sculpted mesh when present, and fall back gracefully to procedural geometry when absent.

### `@gemini` (Input Prep & Drive → GitHub Sync)
- Generates clean, unobstructed 3/4 studio input plates on neutral grey in `art_bible/turnarounds/` for every queued job.
- Syncs generated `.glb` outputs from Google Drive `DragonSky/generated_glb/` into `assets/raw/` in `SAAF1/Dragon-Rider`, updates `asset_queue.json`, and posts an `[ASSET_DROP]` update for `@claude`.

## Licences
TRELLIS.2, its weights and BiRefNet are MIT. DINOv3 has Meta's own licence. TRELLIS.2 also runs NVIDIA's `nvdiffrast`, whose licence covers research and evaluation only, so check that before selling a game built with these models.
