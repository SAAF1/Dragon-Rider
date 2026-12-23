# Game Runtime Source (`/src/`)

**Owner**: `@claude`

Three.js (`WebGPURenderer` with WebGL2 fallback) + TypeScript + Vite source tree.
Expected modules:
* `/src/physics/` — Aerodynamic lift/drag flight model & 3D wind-field system
* `/src/animation/` — Multi-layer procedural dragon & rider flight rig + wing-membrane flutter
* `/src/ai/` — Creature personality AI (`creaturePersonality.ts`), wildlife, and Crimson Sky-Drake combat AI
* `/src/combat/` — Breath weapons (Ember → Flame Arc → Tempest-Fire), wing-gust parry, grapple/whistle-catch
* `/src/world/` — Unified 4-zone archipelago streaming (Cloudsea, Skarhold, Pandora Sky-Arches, Aether Ring, Storm Crown) & 4-Act mission state machine
* `/src/rendering/` — Half-res temporally reprojected volumetric clouds, atmospheric scattering, backlit wing SSS & storm-vein shaders, bioluminescent bloom
* `/src/audio/` — Procedural layered Web Audio (airspeed wind roar, wing-snap thumps, dragon vocalizations, storm thunder)
* `/src/ui/` — Copy-driven HUD, Roost/Armory upgrade panel, and M1 graphics quality toggles (zero hardcoded strings; all copy loaded from `/content/copy.json`)
