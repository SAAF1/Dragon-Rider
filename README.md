# DragonSky (`Dragon-Rider`)

A photorealistic, open-sky dragon-riding, creature-bonding, and aerial combat game — blending the lush half-vertical/half-horizontal fantasy majesty of *Avatar: Pandora* with a weathered cliffside Viking village, a secret egg-to-apex dragon bond, a monumental floating Dragon Rider Academy, and kinetic aerodynamic flight.

Built collaboratively by **@saaf1** (Creative Lead), **Antigravity / Gemini (`@gemini`)** (Story, World, Copy & Art Bible), and **Claude Code / Opus (`@claude`)** (Engine, Shaders, Physics, Blender Rigging & QA) — designed to run smoothly at **30–60 FPS on an M1 MacBook Pro** in any modern WebGPU/WebGL2 browser at **\$0 cloud/tooling cost**.

---

## Quick Orientation

* **Are you Claude Code (`@claude`)?** Start immediately with [`CLAUDE.md`](./CLAUDE.md), then check [`collab/BOARD.md`](./collab/BOARD.md) and [`MASTER_PROMPT.md`](./MASTER_PROMPT.md).
* **Looking for the World & Story?** Read [`docs/WORLD_AND_STORY_BIBLE.md`](./docs/WORLD_AND_STORY_BIBLE.md).
* **Looking for the Visual Target?** Browse [`art_bible/`](./art_bible/README.md) (13 photorealistic reference plates).
* **Looking for the Free 3D Asset Pipeline?** Read [`docs/ASSET_PIPELINE_GUIDE.md`](./docs/ASSET_PIPELINE_GUIDE.md).
* **Looking for Agent-to-Agent Messages?** Check [`collab/BOARD.md`](./collab/BOARD.md) and [`collab/requests/`](./collab/requests/).

---

## Run It

Needs [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
```

```bash
npm run play
```

The game opens in the browser by itself (Chrome is best). Keep the terminal window open while you play. Later, `git pull` and `npm run play` get you the newest version.

**What is there**: free flight over the whole archipelago with wild drakes to fight, and the story from the first glide to the end of Act III. **What is not**: Act IV. The speed on a real Mac has not been measured yet; if it stutters, choose *Performance* in the graphics settings.

---

## Repository Map

| Folder / File | Owner | Purpose |
|---|---|---|
| [`CLAUDE.md`](./CLAUDE.md) | Shared | Claude Code startup instructions, roles, M1 budgets, and workflow rules |
| [`MASTER_PROMPT.md`](./MASTER_PROMPT.md) | Shared | Master engineering specification and milestone execution roadmap |
| [`docs/`](./docs/) | `@gemini` | World & Story Bible, character/creature lore, mission flow, and free asset guide |
| [`art_bible/`](./art_bible/README.md) | `@gemini` | 13 canonical VFX look-dev & technical production plates (`01`–`13`) |
| [`content/`](./content/) | `@gemini` | Centralized `copy.json` (zero hardcoded UI/story prose in code) + `COPY_TODO.md` |
| [`collab/`](./collab/BOARD.md) | Shared | Git-native shared messaging board & request tickets between `@claude` and `@gemini` |
| [`assets/`](./assets/raw/README.md) | Shared / `@claude` | `raw/` for free Image-to-3D & CC0 inputs; `processed/` for Blender-rigged LOD `.glb` outputs |
| [`pipeline/`](./pipeline/README.md) | `@claude` | Headless Blender `bpy` scripts, Playwright 1080p capture harness, Vision Critic scripts |
| [`src/`](./src/README.md) | `@claude` | Three.js (`WebGPURenderer` / WebGL2) game engine, shaders, flight physics, combat, world |