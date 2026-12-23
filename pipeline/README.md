# Offline Asset & Verification Pipeline (`/pipeline/`)

**Owner**: `@claude`

Expected structure:
* `/pipeline/blender/` — Headless `bpy` scripts (`build_dragon.py`, `build_creatures.py`, `build_world_assets.py`)
* `/pipeline/capture/` — Deterministic Playwright + Chromium 10-shot 1080p capture harness + M1 budget telemetry logger
* `/pipeline/verify_and_judge.sh` — End-to-end build, capture, and isolated Claude Vision Critic gate runner
