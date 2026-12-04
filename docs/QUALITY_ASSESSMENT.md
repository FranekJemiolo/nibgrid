# Nibgrid Generated Output Quality Assessment

Generated directly by `node scripts/run-ts-script.mjs scripts/assess-generated-quality.ts` using Nibgrid’s deterministic `$0.00` offline generators and validators.

## 1. Visual Art Output Quality (`richPixelArt.ts` + `styleHealth.ts`)

- **Mean Style Health Score across 6 asset classes:** **96/100**
- **Palette Lock:** **100%** of opaque pixels conform to the active 7-color Art Bible ramp.
- **Directional Shading:** Tangent normal correlation dot ranges from **+0.978 to +0.999** matching `top-left` Art Bible lighting.

| Subject | Preview (4× Crisp Nearest) | Style Score | Palette Compliance | Outline Mean (Var) | Light Dot | Grid Status |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `hero` | ![hero](screenshots/samples/hero-shaded.png) | **100%** | 100% | 1.05px (0.26) | 0.994 | `pass` |
| `enemy` | ![enemy](screenshots/samples/enemy-shaded.png) | **100%** | 100% | 1px (0) | 0.978 | `pass` |
| `boss` | ![boss](screenshots/samples/boss-shaded.png) | **88%** | 100% | 1px (0) | 0.998 | `warn` |
| `breakable-crate` | ![breakable-crate](screenshots/samples/breakable-crate.png) | **100%** | 100% | 1.04px (0.07) | 0.999 | `pass` |
| `prop` | ![prop](screenshots/samples/prop-lantern.png) | **88%** | 100% | 1px (0) | 0.989 | `warn` |
| `biome-tile` | ![biome-tile](screenshots/samples/biome-tile.png) | **100%** | 100% | 1px (0) | 0.997 | `pass` |

## 2. 7-Clip Animation Coherence (`animationSetCore.ts`)

- **Coherent Clips:** **7/7** (29 total frames via inverse 9×9 MLS puppet warp)

| Clip | Frames | Loop | Max Adjacent Delta | Mean Delta | Loop Seam Delta | Status |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `idle` | 4 | Yes | 0 | 0 | 0 | Pass |
| `run` | 6 | Yes | 0.0845 | 0.0678 | 0.0471 | Pass |
| `jump` | 4 | No | 0.1806 | 0.1252 | 0.0766 | Pass |
| `fall` | 3 | Yes | 0.0135 | 0.0106 | 0.0058 | Pass |
| `attack` | 5 | No | 0.0814 | 0.0592 | 0.056 | Pass |
| `hurt` | 3 | No | 0.0529 | 0.0411 | 0.0367 | Pass |
| `death` | 4 | No | 0.1344 | 0.1074 | 0.2078 | Pass |

## 3. Campaign, Quests, Boss Telegraphs & Audio Readiness

- **Multi-Biome Campaign Reachability:** **6/6** rooms pass kinematic jump-arc BFS (`worldAudit.ok === true`, **3** biomes: Sunken Courtyard `rain`, Bioluminescent Grotto `spores`, Clockwork Spire `embers`, **5** weighted loot drops).
- **Quest Chains & Boss Telegraphs:** **2** multi-step NPC quests + **3** multi-phase boss telegraph cues exported alongside typed Godot 4.3+ GDScript.
- **Procedural Audio Synthesis (22.05 kHz 16-bit WAV):** `sfx:jump` (-3.11 LUFS), `sfx:hit` (-3 LUFS), `sfx:pickup` (-3.04 LUFS), `sfx:boss_phase` (-3 LUFS) and `music_explore` (-7.02 LUFS), `music_combat` (-7 LUFS), `music_boss` (-7.1 LUFS).

## 4. Honest Qualitative Critique: `$0.00` Offline Procedural vs. Live GenAI Providers

### Strengths (Verified in Sample PNGs & Studio Captures)
- **Strict Style Discipline:** Offline multi-ramp sprites obey Art Bible lighting directions, hold clean 1px dark outer sel-out borders without stray anti-aliased fringes, and achieve 100% palette lock right out of generation.
- **Zero-Broken-Reference GameKit Output:** All 6 rooms, component scripts (`BreakableCrateComponent.gd`, `WeatherAmbienceController.gd`, `QuestChainOverlay.gd`), animations, and audio assets export cleanly with `0 broken res:// refs`.
- **Fast Iteration:** Full multi-room expansion, 29-frame MLS animation synthesis, and WAV audio generation execute locally in milliseconds with `$0.00` API cost.

### Honest Limitations & When to Route to Live GenAI
- **Geometric Abstraction in `$0.00` Mode:** Because `$0.00` offline sprites are synthesized analytically from SDF primitives and directional luminance ramps (without a diffusion model or LLM), sprites like `breakable-crate` and `biome-tile` look immediately recognizable, whereas character silhouettes read as bold chibi mascots with floating feet and complex props (`prop-lantern`, `boss`) can read abstractly (e.g., pawn-like statuettes) and trigger subtle `gridSeverity: warn` pixel-alignment advisories.
- **Recommendation for Production Polish:** Use `$0.00` mode for rapid grayboxing, pipeline validation, hitboxes, reachability proofs, and CI checks; route `sprite-inpaint` to **Gemini BYOK** or **Local ComfyUI (ControlNet)** and `game-design-architect` / `mechanics-coder` to **Ollama / OpenRouter / Gemini** when final illustrated key art and bespoke boss patterns are desired.

