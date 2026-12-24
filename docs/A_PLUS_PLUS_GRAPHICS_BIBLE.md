# Dragon-Rider — 2026 A++ Photorealistic Graphics Bible & Mini-Engine Architecture

> **Purpose:** Define what **utter, live-action, "reach out and touch it" A++ graphics** actually means in 2026—not as a checklist of isolated features ("add clouds", "add grass", "add water"), but as a **coupled physical rendering engine** built on `Dragon-Rider`'s Three.js WebGPU + TSL (`three@0.188+`) stack.
>
> **Visual North Star:** Compare the six raw game captures in [`collab/requests/paintover/`](../collab/requests/paintover/) directly against the six live-action film paintovers in [`art_bible/paintovers/`](../art_bible/paintovers/) and [`art_bible/paintovers/NOTES.md`](../art_bible/paintovers/NOTES.md). Same camera, same silhouettes—vastly different reality.

---

## 1. The Core Truth: Why "Feature Checklists" Still Look Like a Game

Most game renderers fail the photorealism test **not** because they lack polygon count or shader features, but because they treat the world as **disconnected props sitting inside a void**:

- You add **volumetric clouds**, yet the terrain below isn't darkened by moving cloud shadows, the cloud underside doesn't bounce warm golden light onto floating rock arches, and waterfalls clip straight through the cloud deck with a hard polygon seam.
- You add **wetness**, yet "wet rock" is just darker matte paint (`roughness >= 0.28`) instead of a porous darkened substrate coated by a razor-sharp dielectric water film (`roughness 0.02–0.08`, IOR `1.333`) with gravity-driven water droplets beading, sliding down slopes, leaving drying trails, and pooling in horizontal crevices.
- You add **weather & wind**, yet wind moves the dragon while ocean whitecaps ignore wind direction, waterfall spray drops straight down, chimney smoke rises vertically, grass sways with uniform sine waves instead of travelling gust fronts, and neither cliffs nor Vael's scales look damp when flying through rain or waterfall mist.
- You add **post-processing contrast**, yet sharpening luminance in post creates artificial HDR halos instead of real **micro-contrast**: multi-scale contact shadows, bent-normal specular occlusion in crevices, and physically grounded light wrap.

### What Defines A++ Real-Time Graphics in 2026
Across the 2025–2026 industry benchmarks—**Unreal Engine 5.5–5.7** (Lumen, Nanite Foliage, MegaLights, production-ready Substrate layered materials), **Guerrilla / Kojima's Decima** (*Horizon Forbidden West: Burning Shores*, *Death Stranding 2*), **Ubisoft Anvil** (*Assassin's Creed Shadows* dynamic weather/seasons/foliage), **Rockstar RAGE** (*Red Dead Redemption 2* / *GTA VI* atmospheric & wetness simulation), and **Asobo / Snowdrop** (*MSFS 2024*, *Avatar: Frontiers of Pandora*)—A++ realism rests on **five non-negotiable pillars**:

1. **One Coupled World Simulation (Weather, Wind, Wetness, Light):** Nothing exists in isolation. Rain, mist, wind, sun, and fire simultaneously alter *every* surface's albedo, roughness, clearcoat, normals, motion, particles, and sound.
2. **Multi-Scale Light & Micro-Contrast:** From 10-kilometer aerial perspective down to 2-millimeter contact shadows under a roof shingle or dragon scale—every scale has accurate shadowing, bounce light, and specular occlusion.
3. **Layered Physical Materiality (Substrate Mindset):** Real surfaces are *never* single-layer matte textures. They are **stacked media**: porous basalt + damp moss + thin clearcoat water film + running droplets; weathered silvered oak + soot + wet rain sheen; matte keratin scales + dermal dust + mist condensation + translucent blood-veined wing leather.
4. **Participating Media Everywhere (Air Has Weight):** Real air is never empty vacuum. Light scatters forward around the sun (Mie), scatters blue into distant shadows (Rayleigh), pools cold mist in canyon floors, glows around beacons and lanterns, and softens hard silhouettes via optical light wrap.
5. **Large-Format Cinema Optics & Color Formation:** Physical exposure, **AgX / ACES 2.0** gamut-mapped highlight roll-off (bright fire and backlit wings desaturate naturally to warm gold-white, never clipping to neon CG orange), energy-conserving multi-mip optical bloom + subtle halation, and clean natural film texture—never artificial post-sharpening.

---

## 2. Forensic Audit: What Separates Our 6 Game Frames from Our 6 Live-Action Paintovers

Looking directly at [`collab/requests/paintover/`](../collab/requests/paintover/) vs. [`art_bible/paintovers/`](../art_bible/paintovers/), **eight exact visual giveaways** separate "3D game" from "shot on location on ARRI Alexa 65":

| # | The "Game Giveaway" Seen in Raw Captures | What the Live-Action Paintover Actually Does | Target Shots |
|---|---|---|---|
| **1** | **Flat contrast at distance:** Far floating islands and cliffs keep nearly the same black levels and warm tan tint as foreground rocks. | **Multi-plane aerial perspective:** Distant shadows lift aggressively toward sky luminance and shift cool blue-grey (away from sun) or luminous pale gold (toward sun), immediately creating kilometer-scale monumentality. | All 6 (`01`, `04`, `05`, `06`, `08`, `11`) |
| **2** | **Solid low-poly cloud dunes:** Cloud decks read like faceted white/purple plaster hills with plastic specular reflections (`05`, `08`, `11`). | **Multi-scattering volumetric cumulus & thunderheads:** Soft backlit silver/gold rims, deep cool shadowed troughs, wispy mist tendrils wrapping around submerged stone rings and cliff undersides, zero hard polygon intersections. | `05`, `08`, `11` |
| **3** | **Matte "dry" rock everywhere:** Even beside roaring waterfalls and ocean surf, rock looks dry, uniform, and tiled. | **Physical wetness & porosity:** Rock darkens 50–65% near waterlines and waterfall spray zones, drops to near-mirror clearcoat specular (`roughness 0.03–0.08`), shows dark vertical seepage streaks, and breaks tiling with geological strata and deep dark crevices. | `01`, `04`, `05`, `06` |
| **4** | **Ribbon waterfalls & sprite puffs:** Waterfalls read as opaque vertical strips ending in round translucent smoke puffs. | **3-layer fluid waterfall system:** Fast refractive core + wind-sheared aerated white filaments + billowing volumetric mist/spray clouds at plunge pools + wet darkened rock halos surrounding the fall. | `01`, `04`, `05`, `06`, `08`, `11` |
| **5** | **Uniform plastic sea:** Repeating bump noise and painted-on foam blotches that ignore wind direction and cliff impact. | **Wind-coupled spectral/Gerstner ocean:** Deep dark cold North Atlantic color absorption (refracting submerged fish in `04`), wind-aligned whitecap foam streaks (Langmuir rows), energetic breaking surf collars around every sea stack, and broken glittering sun-path reflections. | `01`, `04`, `06` |
| **6** | **Flat ambient crevices & floating props:** Timber stilts, roof eaves, stairs, overlapping stone rings, and bushes lack deep anchoring shadows; lanterns don't visibly light wet wood/stone. | **Micro-contrast & local light transport:** Deep contact shadows where beams meet rock, cast shadows where Academy rings cross each other (`08`), warm golden-amber lantern/brazier pools contrasting against cool coastal daylight (`06`, `08`), and golden bounce light rising from sunlit cloud seas onto arch undersides (`05`). | `05`, `06`, `08`, `11` |
| **7** | **Billboard/sponge foliage:** Trees read as fuzzy olive blobs (`06`) and island shrubs as flat green clumps (`05`, `08`). | **Real layered wind-sculpted flora:** Individual silhouette-breaking branches and leaf clusters, backlit leaf subsurface translucency, thick damp highland turf/heather blending into crevices, and fine trailing vines casting real shadows on cliffs. | `04`, `05`, `06`, `08` |
| **8** | **Neon CG translucency & hard beams:** Vael's wings read slightly flat neon-orange (`01`), and the Storm Crown beam reads like a rigid white tube (`11`). | **Filmic highlight roll-off & organic SSS:** Vael's wings are dark matte leather in shadow and glow veined warm amber-russet *only* where thin skin is backlit; the Storm Crown beam is an incandescent spiraling plasma column tearing a glowing swirling eye into the storm deck with intense halation and bounce light across the ruined stone. | `01`, `04`, `05`, `11` |

---

## 3. Audit of `Dragon-Rider`'s Current Rendering Stack (What Exists vs. What's Missing)

`Dragon-Rider` already has an **outstanding foundation** on `three@0.188` (`three/webgpu` + `three/tsl`):
- **Already built & worth keeping/evolving:**
  - `src/rendering/clouds.ts`: Raymarched 3D `Data3DTexture` volumetric `CloudField` projecting cloud shadows onto terrain.
  - `src/rendering/nearLight.ts`: Half-res temporally stabilized screen-space indirect bounce + contact shadows + AO (`NearLight`).
  - `src/rendering/atmosphere.ts` & `src/light/`: Unified sky dome, dual shadow maps (`sun` 1100 m + sharp `hero` 14 m), spherical harmonics / sky light, fire lights, and distance haze (`fogNode`).
  - `src/rendering/sea.ts`: Radial camera-following Gerstner ocean rings + `shoreMap` distance field + ripple normals.
  - `src/rendering/develop.ts`: Log-luminance eye adaptation + bloom + film grain + split-toning.

- **Exact technical bottlenecks currently holding the look back from A++ realism:**
  1. **Wet rock is clamped matte (`src/world/terrainMaterials.ts:118`):** `roughnessNode` is clamped to **`[0.28, 1.0]`** and uses `MeshStandardNodeMaterial` (no clearcoat!). Real wet stone requires a **dual-lobe wet film** (`MeshPhysicalNodeMaterial` clearcoat with `clearcoatRoughness 0.03–0.08`, IOR `1.333`). Worse, wetness is static—not coupled to weather, rain, waterfall spray volumes, or dragon cloud-transit!
  2. **Artificial post-process sharpening in `src/rendering/develop.ts:105-107`:** `crisp = clamp(fine, -0.8, 0.8) * 0.42` + `detail * 1.16` boosts local contrast in post, creating digital/HDR edge crunch instead of relying on true physical contact shadows, bent normals, and filmic highlight roll-off (AgX / ACES 2.0).
  3. **No universal coupled Wind / Weather / Wetness GPU field:** `src/physics/wind.ts`, `src/light/weather.ts`, `clouds.ts`, `sea.ts`, `terrainPlants.ts`, `terrainWater.ts`, `skarhold.ts`, and `dragon.ts` do not yet read from a single coherent GPU wind/gust/downwash/wetness/humidity bus.
  4. **No animated water droplets, rivulets, or drying trails:** Neither cliffs, timber, village roofs, dragon scales, nor the camera lens react dynamically to rain, cloud transit, or waterfall spray with beading water, gravity streaks, puddle ripples, or drying hysteresis.
  5. **Specular leaks in occluded crevices:** Standard AO (`aoNode`) only darkens diffuse indirect light, not specular IBL—causing rocks, timber eaves, and dragon scales in deep shadow to catch plastic sky highlights. Needs **Bent Normals + Specular Occlusion**.

---

## 4. The 7-System A++ Mini-Engine Blueprint (For Three.js WebGPU + TSL)

To make the world feel like you can **reach out and touch it**, architect the renderer as **seven tightly coupled systems** rather than ad-hoc per-asset tweaks.

---

### System 1: The Unified World Environment Bus (`WorldField`)
**Rule:** One shared GPU uniform/texture bus drives *every* shader, particle system, and material in the engine.

- **Global & Regional Wind Field (`windField(worldPos, time)`):**
  - Base directional wind vector `(dirX, dirZ, speed)` + scrolling 2D **gust turbulence noise** (travelling pressure waves ~40–120 m wide so grass, trees, and ocean chop ripple in *visible rolling waves*, not synchronized sine bobbing!).
  - **Dynamic Dragon Wingbeat Downwash Impulse:** A rolling spherical/cone velocity impulse at Vael's position & wingbeat phase—when Vael skims low over the fjord (`04_canyon_skim`) or dives past village roofs (`06_viking_village`), grass flattens radially, ocean surface churns into a spray wake, mist swirls outward, and chimney smoke/banners whip violently!
- **Global & Spatial Wetness / Humidity State:**
  - `globalRain` (`0..1`), `surfaceWetness` (`0..1`, with **slow drying hysteresis**: gets wet in 10–30 s of rain/cloud-transit, dries slowly over 2–5 minutes—faster in sun/wind, slower in shadow!).
  - **Local Wetness Volumes:** Waterline height band (tidal splash + wave run-up), waterfall spray cylinders/spheres, cloud-deck altitude immersion (flying through clouds makes Vael's scales wet!), and village shelter masks (under eaves/caves stays dry while exposed planks glisten!).

---

### System 2: Physical Materiality, Wetness & Beading Water (`Substrate` Mindset in TSL)
**Rule:** Every major material (rock, timber, masonry, foliage, Vael's scales) uses a shared TSL material-layering library on `MeshPhysicalNodeMaterial`—never one-off hacks.

#### A. Physically-Based Wetness (Sébastien Lagarde Porosity + Dual-Lobe Clearcoat Model)
Real wetness is **two physical effects**, not one:
1. **Porosity Darkening (Internal Light Trapping):**
   - Water fills microscopic pores in stone, wood, earth, and keratin. Because water's refractive index (`1.333`) is closer to stone/wood than air (`1.0`), light refracts deeper into the pores and undergoes more internal bounces before escaping—**nonlinearly darkening and slightly saturating albedo** (strongest on mid-albedo porous materials like sandstone, limestone, weathered oak, and dry moss; weak on already-black wet basalt or non-porous metal):
     ```ts
     // Nonlinear porosity darkening (Lagarde approximation):
     // porous albedo darkens toward albedo^2 * saturationBoost as wetness rises
     const darkened = pow(albedo, vec3(mix(1.0, 1.85, porosity.mul(wetness))));
     const wetAlbedo = mix(albedo, darkened.mul(mix(1.0, 0.52, porosity)), wetness);
     ```
2. **Thin Dielectric Water Film (Dual-Lobe Clearcoat):**
   - Once pores saturate (`wetness > 0.35`), a smooth liquid film forms *on top* of the rough surface. Do **not** just flatten the base roughness to plastic—instead:
     - Drive **`clearcoat = smoothstep(0.3, 0.9, wetness)`** with **`clearcoatRoughness = mix(0.18, 0.03, wetness)`** and **`ior = 1.333`** (`F0 = 0.02`), while lowering base roughness modestly (`baseRoughness *= mix(1.0, 0.65, wetness)`).
     - Flatten the **clearcoat normal** slightly relative to the underlying rock/wood micro-normal (water bridges microscopic valleys first, creating glossy micro-pools inside rough stone grain!).

#### B. Animated Water Droplets, Beading & Gravity Rivulets (The "Reach Out and Touch It" Layer)
This is what sells rain, waterfall spray, and storm flight up close (on Vael's scales, cliff walls, timber beams, stone masonry, and camera lens):
1. **Horizontal Up-Facing Surfaces (`normal.y > 0.75` — roofs, stone plazas, cliff ledges, dragon back):**
   - **Puddle Accumulation:** Mask puddles using inverted height/cavity noise (`puddleMask = smoothstep(threshold, threshold + 0.08, wetness - heightNoise)`). Inside puddles: `clearcoat = 1.0`, `clearcoatRoughness = 0.015`, flattened world-up normal (`vec3(0, 1, 0)`), and **animated concentric raindrop ripple normals** (3–4 offset procedural expanding ring cells driven by `globalRain + sprayIntensity`, fading radially and temporally!).
2. **Sloped & Vertical Surfaces (`abs(normal.y) < 0.75` — cliff faces, timber walls, Academy rings, Vael's flanks/wings):**
   - **Beading Static Micro-Droplets:** World-space triplanar Voronoi/cellular droplet normal map (`staticDropMask`) perturbed by surface micro-slope—tiny high-specularity water beads (`roughness = 0.02`, subtle refraction/normal bulge) that appear when exposed to mist/rain/cloud-transit.
   - **Gravity-Driven Sliding Rivulets & Wet Trails:** Vertical/slope-aligned scrolling cellular columns where a lead droplet accelerates downward in jerky gravity pulses (stick-slip motion via `sin(t + phase) + t`), leaving behind a **fading wet clearcoat trail** (`trailWetness`) with **low roughness (`0.04`) and darkened albedo** along its exact path down the rock, plank, or scale!
   - **Seepage & Runoff Alignment:** On cliffs (`01`, `04`, `06`), bias rivulets along vertical crack/crevice masks so water visibly collects in rock fissures and streams down into the sea.
3. **Camera Lens Moisture (Subtle, Physical, Non-Gimmicky):**
   - When flying through waterfall spray (`04_canyon_skim`), storm clouds (`11_storm_crown`), or heavy rain, spawn a subtle transient **screen-space condensation mist + 2–6 sparse, softly defocused edge droplets** that slide slowly and evaporate as you climb into dry sunlit air (toggleable under Comfort settings).

#### C. Micro-Detail & Tiling Elimination (Macro / Meso / Micro Triple-Scale Rule)
Every terrain and architectural surface must read cleanly at **500 m, 20 m, and 0.5 m**:
- **Macro (50–500 m):** Geological bedding strata, large moisture/erosion masks, altitude vegetation zones, slow warm/cool mineral variation (kills every trace of repeating textures).
- **Meso (2–20 m):** Real silhouette-breaking geometry (rock ledges, roof overhangs, buttresses, stone joints, bevels) + triplanar normal & height blending (using height-aware transitions—moss fills rock cracks first, never soft linear alpha fades!).
- **Micro (0.05–1 m):** Distance-adaptive detail normal + cavity/micro-AO maps + grain roughness variation (`0.15–0.95` dynamic range—**never uniform roughness!**).

---

### System 3: Micro-Contrast, Grounding & Multi-Scale Light Transport
**Rule:** If two objects touch and you can't feel the weight of their contact, it looks pasted together.

1. **Upgrade `NearLight` (`src/rendering/nearLight.ts`) to True GTAO + Bent Normals + Specular Occlusion:**
   - **Ground-Truth Ambient Occlusion (GTAO):** Horizon-based visibility integral (already close to `NearLight`'s slice-stepping!)—ensure radius operates at **two scales**: tight **contact scale (0.3–1.5 m)** for roof eaves, planks, claws, and rock cracks, plus **medium architectural scale (4–18 m)** for cliff overhangs, alcoves, and interlocking Academy rings.
   - **Bent Normals:** Output the **average unoccluded direction** from the GTAO horizon integration. Sample indirect sky/IBL diffuse and specular along the *bent* normal instead of the geometric normal—immediately making cliff crevices and under-eaves receive dark ground bounce instead of bright sky!
   - **Specular Occlusion (Lagarde / Jiménez formula):**
     ```ts
     // Prevents bright sky reflections from leaking into shadowed crevices!
     const specAO = clamp(pow(NdotV.add(ao), exp2(roughness.mul(-16.0).sub(1.0))).sub(1.0).add(ao), 0.0, 1.0);
     ```
     *Single biggest "kills plastic CG" shader line in modern graphics.*
2. **Crisp Screen-Space Contact Shadows:**
   - Short-range raymarch toward `SUN.direction` in depth buffer (already started in `nearLight.ts`—ensure it is crisp, bias-free, and applied cleanly to foliage tufts, grass blades, roof shingles, wooden stairs, and dragon feet/claws where the 1100 m landscape shadow map has 0.5 m+ texels).
3. **Directional Multi-Bounce Fill (Warm-vs-Cool Separation):**
   - Real outdoor lighting is *never* neutral grey ambient. Every shadow must carry the **color of what surrounds it**:
     - **Above cloud sea (`05`, `08`):** Undersides of floating arches and islands catch **warm golden-cream bounce light** reflected upward from the sunlit cloud tops (`hemisphere groundColor` driven dynamically by `cloudBelow` luminance & sun color!).
     - **Coastal fjords (`01`, `04`, `06`):** Shadows catch **cool Atlantic sky blue-slate** from above and **deep dark teal** from the sea below.
     - **Village & Academy (`06`, `08`, `11`):** Every lantern, hearth brazier, and the Storm Crown beacon must inject **real warm local point/clustered light** (inverse-square falloff, subtle flame flicker, warm specular glints on wet timber & flagstones!) plus small soft **volumetric halo sprites** so lights feel like burning fire inside humid air, not emissive dots.

---

### System 4: Participating Media — Sky, Aerial Perspective & Volumetric Clouds
**Rule:** Air is a physical medium that creates scale, depth, and mood.

1. **Physically-Based Sky & Multi-Plane Aerial Perspective (Hillaire 2020 Standard):**
   - Replace simple exponential fog with **physically-coupled Rayleigh + Mie scattering**:
     - **Rayleigh (blue-grey scatter):** Lifts shadow black levels smoothly with distance so far cliffs (`01`, `04`, `06`) lose dark contrast and recede into cool blue-grey haze.
     - **Mie (forward aerosol/mist scatter):** Produces a bright, warm golden atmospheric halo around the sun direction (`01`, `05`, `08`, `11`), softening the silhouettes of backlit islands, arches, and dragon wings.
     - **Height-Stratified + Regional Humidity Fog:** Separate **altitude falloff** (dense cold mist pooling at fjord water level in `04` and sea-stack bases in `06`, crisp thinner air at high altitude) from **regional fog volumes** (thick mist plumes anchored to every waterfall plunge pool and canyon corridor).
2. **Multi-Scattering Volumetric Clouds (Schneider / Nubis & Hillaire Standard):**
   - **Never render cloud decks as solid displaced meshes** (the #1 giveaway in `05`, `08`, `11`!). Every cloud deck—above AND below—must be volumetric raymarched density (or hybrid volumetric top layer with soft depth-blended edges).
   - **Dual-Lobe Phase Function:** Combine strong forward Mie silver-lining (`g1 ≈ +0.72`, `w ≈ 0.7`) with soft backward scattering (`g2 ≈ -0.28`, `w ≈ 0.3`) so clouds glow brilliantly when looking toward the sun and stay softly sculpted when looking away.
   - **Multi-Scattering Octave Approximation (Oz Volumes / Wrenninge):** Sum 3–4 attenuated scattering octaves (`a^n`, `b^n`, `c^n`) instead of single Beer-Lambert extinction—this gives cumulus clouds their unmistakable **creamy, glowing internal volume** instead of muddy dark grey blobs!
   - **Beer-Powder Dark-Edge Scattering:** Subtle `1 - exp(-2 * opticalDepth)` modulation so thick cloud edges retain luminous depth and fine billowing detail.
   - **Cloud-Geometry Soft Integration & Shadow Casting:**
     - Raymarch up to the scene depth buffer (`sceneDepth`) with soft transmittance falloff so waterfalls, floating rock roots, and Academy stone rings **sink seamlessly into swirling translucent mist**—zero hard polygon seams!
     - Project dynamic **volumetric cloud shadow maps** onto terrain, sea, village roofs, and Vael, and add **subsurface internal sheet-lightning pulses** inside storm clouds (`11_storm_crown`).
   - **Temporal Reprojection + Blue-Noise Jitter:** Half-res raymarch with spatio-temporal blue-noise jitter and bilateral depth-aware upsampling + temporal accumulation (8–16 frames) achieves film-smooth 60 fps clouds in WebGPU with zero stepping artifacts.

---

### System 5: Physical Water, Surf, Waterfalls & Fluid Coupling
**Rule:** Water has depth, refraction, foam history, wind alignment, and violence where it hits stone.

1. **Cold North Atlantic Ocean (`src/rendering/sea.ts`):**
   - **Spectral / Multi-Octave Waves:** Combine large Gerstner swells with **tiled multi-scale FFT (or 4-octave directional capillary) normal maps** scrolling along the exact `WorldField` wind vector—giving crisp micro-sparkle in the sun path (`01_cloud_bank`) without static tiling!
   - **True Depth-Based Beer-Lambert Absorption & Refraction:** Sample scene depth under the water surface: shallow water near cliffs and over the silver fish school (`04_canyon_skim`) is translucent emerald-slate revealing refracted rock/fish; deep water absorbs red→green→blue into dark cold Atlantic indigo-teal.
   - **Fresnel Reflection + Sky/Cliff Mirroring:** Accurate Schlick Fresnel (`F0 = 0.02`) reflecting sky, clouds, sun path, and inverted vertical cliff silhouettes (via planar/SSR or dual-paraboloid/cube fallback) at grazing angles.
   - **Wind-Aligned Foam Streaks & Crashing Shore Surf:**
     - **Langmuir Wind Streaks:** Anisotropic stretched foam filaments aligned strictly parallel to the `WorldField` wind direction across open swells (`01`).
     - **Energetic Cliff Surf Collars:** Drive multi-layered surging foam + animated spray particles from `shoreMap` wave-crest intersection (not flat white painted bands!).
     - **Subsurface Wave-Crest Scattering:** Backlit wave crests near the sun glow translucent emerald-jade when thin.
2. **3-Layer Film-Grade Waterfalls (`src/world/terrainWater.ts`):**
   - **Layer 1 (Core Torrent):** High-speed vertically stretched aerated flow with animated normal distortion, varying opacity (thicker white foam ribs, semi-translucent edges), and subtle lateral wind-drift curve at the bottom.
   - **Layer 2 (Volumetric Plunge Mist & Wind-Sheared Spray):** Multi-scale soft depth-faded mist clouds billowing upward from the impact pool/cloud-deck entry, lit by the sun (warm backlit mist in `05`/`08`, cool silver in `04`, golden beacon-lit in `11`) and drifting downwind.
   - **Layer 3 (Rock Wetness Halo):** Automatically injects `wetness = 1.0` + animated runoff streaks onto cliff faces within 5–15 m of every waterfall!

---

### System 6: Living Foliage & Biological Hero Shading (Vael & Wildlife)
**Rule:** Organic matter transmits light, bends with physics, and never looks like cut-out cardboard.

1. **Real Foliage & Trees (`src/world/terrainPlants.ts`):**
   - **GPU-Instanced Layered Geometry:** No sphere-blob trees (`06`) or flat single-quad olive clumps (`05`, `08`). Build wind-sculpted coastal trees with gnarled trunks + layered alpha-tested branch/leaf clusters, real highland grass/sedge tufts, heather, and dangling cliff vines.
   - **Foliage Subsurface Translucency (Backlit Leaves):** When `dot(viewDir, -sunDir)` is positive, transmit warm yellow-green sunlit glow through leaves and grass blades—immediately bringing vegetation alive against golden-hour light!
   - **Hierarchical Wind Coupling:** Trunk bends slowly at low frequency, branches sway at medium frequency, individual leaf tips flutter at high frequency—all driven by `WorldField` travelling gust waves + Vael's wingbeat downwash!
   - **Root Ground-Color Blending:** Blend the bottom 20% of grass/shrub normals and albedo smoothly toward the underlying terrain color/normal so foliage grows *out of* damp moss and turf instead of looking stuck on top.
2. **Biological Hero Shading — Vael (`src/dragon/dragon.ts`) & Glimmer Rays:**
   - **Layered Keratin Scales:** High-frequency scale micro-normal + cavity AO (dark creases between scales!) + subtle anisotropic/iridescent cool sky sheen on raised scale ridges + **specular occlusion** so underbelly shadows stay deep and sculptural.
   - **Thickness-Mapped Wing Subsurface Scattering (Critical!):** Bake a **wing membrane thickness map** (thick & opaque along wing bones/fingers/trailing edge, paper-thin in membrane webbing with branching capillary vein dark lines). Compute physical wrap/backlit SSS:
     - When wings face *away* from sun (or in shadow): dark rich slate-umber leather (matching plates 05 & 14).
     - When strong sunlight passes *through* the thin membrane toward the camera: **glowing veined amber-russet translucency**—never flat unlit orange!
   - **Dynamic Moisture on Vael:** Flying through clouds, rain, or waterfall spray coats Vael's scales in a glossy clearcoat sheen with fine sliding water beads that evaporate gradually in dry sun; skimming water or banking hard in humid air spawns **wingtip condensation ribbons** and **water spray wakes**!

---

### System 7: Large-Format Cinema Optics & Filmic Color Formation (`src/rendering/develop.ts`)
**Rule:** Let real lighting and materials create contrast; let the camera pass form filmic color and optical atmosphere.

1. **Replace Artificial Post-Sharpening with True AgX / ACES 2.0 Image Formation:**
   - Remove the aggressive post-process fine-luminance sharpening (`crisp * 0.42` / `detail * 1.16` in `develop.ts`)—it creates digital HDR halos and fights natural optical softness.
   - Use **AgX** (or **ACES 2.0**): apply a slight gamut-inset matrix before the sigmoid tone curve and outset afterward. Result: **high-energy light sources (sun breaks, village fire, Storm Crown plasma beam, backlit amber wings) naturally desaturate toward warm incandescent white without hue-skewing or neon clipping!**
2. **Physical Multi-Mip Optical Bloom + Subtle Film Halation:**
   - Replace single-threshold bloom with a **6–7 mip dual-Kawase energy-conserving bloom pyramid** (wide soft atmospheric veil around the sun and Storm Crown beam, tight bright core around village lanterns).
   - Add a restrained **red-orange halation halo** around extreme highlights (> 4.0 linear luminance) for unmistakable live-action 65mm film warmth.
3. **Backlit Atmospheric Light Wrap:**
   - Gently bleed bright sky/sun pixels 2–4 px across dark foreground silhouettes (Vael's wing edges, Storm Crown tower arches, foreground cliff rims) based on depth discontinuity. This single subtle pass erases the "CG cutout pasted on sky" look.
4. **Restrained Physical Camera Imperfections:**
   - Subtle anamorphic edge falloff (vignette), micro-chromatic aberration only in the outer 15% corners, **velocity-scaled subtle motion blur** during high-speed dives and rapid wingbeats, and clean luminance-weighted film grain (strongest in mid-tones, quiet in deep blacks and pure highlights).

---

## 5. The 2026 "Instant Game-Giveaway" Anti-Checklist (For Automated Critic & Reviews)

Before any Milestone 4 look is considered "A++", test every frame against these **12 instant giveaways**:

1. **Are far shadows as dark as near shadows?** → Aerial perspective / Rayleigh lifting is too weak.
2. **Do shadowed crevices look shiny/plastic?** → Missing specular occlusion / bent normals.
3. **Does wet rock look matte or grey instead of dark + sharp clearcoat?** → Roughness floor too high (must reach `0.03–0.08` clearcoat) or missing porosity darkening.
4. **Do clouds intersect cliffs/waterfalls/rings with a hard line?** → Missing depth-aware volumetric soft fade.
5. **Do ocean foam, waterfall spray, smoke, and trees move in different directions?** → Not coupled to a single `WorldField` wind vector.
6. **Are waterfalls opaque vertical ribbons with round ball puffs at the bottom?** → Missing 3-layer core + mist + wet-rock halo.
7. **Do backlit dragon wings look flat neon orange even in shadow?** → Missing thickness-mapped directional backlit SSS + AgX highlight roll-off.
8. **Do village lanterns/braziers glow without warming the wet planks and stone beside them?** → Emissive-only lights without local illumination + volumetric air halo.
9. **Can you spot a repeating rock or water tile pattern?** → Missing macro geological variation / multi-octave directional wave breakup.
10. **Do trees or bushes look like opaque blobs or flat cards?** → Missing silhouette-breaking branch/frond instancing + backlit leaf translucency.
11. **Do bright highlights (sun, fire, Storm Crown beam) clip to flat harsh color?** → Missing AgX gamut-inset tone mapping + wide multi-mip optical bloom/halation.
12. **Is the air uniform everywhere?** → Missing height-stratified canyon/coastal mist vs. crisp high-altitude air.

---

## 6. Prioritized Implementation Roadmap for `Dragon-Rider` (Highest Visual ROI First)

Build this as a cohesive WebGPU/TSL mini-engine in **`src/rendering/`** and **`src/light/`**—measuring every step directly against the six paintovers in `art_bible/paintovers/` via the blind critic:

1. **Phase 1 — Filmic Color, Optical Bloom & Micro-Contrast Foundation (Biggest Immediate Leap Across All 6 Shots):**
   - Upgrade `src/rendering/develop.ts`: replace custom sharpening (`crisp`/`detail` boost) with **AgX** gamut-inset tone mapping, 6-mip dual-Kawase optical bloom + subtle halation, and depth-aware backlit light wrap.
   - Upgrade `src/rendering/nearLight.ts`: output **Bent Normals** + **Specular Occlusion** alongside GTAO and crisp contact shadows; verify dark crevices stop glowing plastic.
2. **Phase 2 — Multi-Plane Aerial Perspective & True Volumetric Cloud Sea (Transforms `01`, `05`, `08`, `11`):**
   - Upgrade `src/rendering/atmosphere.ts` & `src/light/sky.ts`: physical Rayleigh + Mie sun-halo scattering, height-stratified fjord/coastal mist, and warm cloud-deck bounce light onto floating island undersides.
   - Upgrade `src/rendering/clouds.ts`: eliminate all faceted solid cloud-deck meshes; add multi-octave scattering + dual-lobe Henyey-Greenstein + Beer-Powder + depth-softened geometry integration + storm internal sheet lightning (`11_storm_crown`).
3. **Phase 3 — The `WorldField` + Physical Wetness & Beading Water Engine (Makes Surfaces Touchable):**
   - Create `src/light/worldField.ts` (shared GPU wind, travelling gusts, Vael wingbeat downwash, rain/mist intensity, wetness hysteresis).
   - Upgrade `src/world/terrainMaterials.ts` & architecture/dragon materials to **`MeshPhysicalNodeMaterial`** with shared TSL mixins: Lagarde porosity darkening, `0.03–0.08` clearcoat film, animated gravity-driven water beads & dripping rivulets with drying trails, horizontal puddle ripples, and dynamic waterfall-spray / cloud-transit wetness.
4. **Phase 4 — Wind-Coupled Ocean, 3-Layer Waterfalls & Local Firelight (`01`, `04`, `06`):**
   - Upgrade `src/rendering/sea.ts`: depth-based Beer-Lambert absorption (revealing refracted fish in `04`), wind-aligned Langmuir foam streaks, crashing shore surf collars, and backlit wave-crest translucency.
   - Upgrade `src/world/terrainWater.ts`: 3-layer waterfalls (refractive/aerated core + volumetric wind-drifted plunge mist + automatic wet-rock halo).
   - Upgrade `src/light/fires.ts` & `src/world/skarhold.ts`: warm flickering local lantern/brazier light pools on wet timber & flagstones + volumetric air halos + wind-drifted woodsmoke wisps.
5. **Phase 5 — Living Foliage & Hero Biological Shading (`01`, `04`, `05`, `06`, `08`):**
   - Couple `claude/real-grass` foliage & coastal trees to `WorldField` travelling gust waves + wingbeat downwash + backlit leaf translucency + root ground-color blending.
   - Upgrade `src/dragon/dragon.ts`: thickness-mapped directional wing SSS (veined translucent leather when backlit, dark matte slate in shadow), wet scale clearcoat & beads after cloud/spray transit, and wingtip condensation vortices.
6. **Phase 6 — Blind Critic Verification Loop:**
   - Re-capture all 6 shots in `collab/requests/paintover/` and run the blind critic side-by-side against `art_bible/paintovers/` until the critic can no longer reliably separate the live WebGPU frame from the live-action paintover!
