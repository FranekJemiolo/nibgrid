# Nibgrid

**Nibgrid is a local-first, zero-server 2D Asset Foundry & Godot `4.3+` GameKit Studio** for turning rough sketches, game prompts, and vocal hums into style-locked 2D assets and starter **Godot `4.3+`** projects (`main.tscn` + `project.godot` + headless smoke checks), runnable in Chromium browsers, inside the VS Code / Cursor / Antigravity extension, or in the standalone desktop workbench.

- **Live App (GitHub Pages):** https://franekjemiolo.github.io/nibgrid/
- **Zero-to-Godot Game Tutorial:** [Crimson Whisker: Lunar Starbase (`docs/TUTORIAL_RED_CAT_STARBASE.md`)](docs/TUTORIAL_RED_CAT_STARBASE.md) — 10-step visual walkthrough building a 2D platformer (Red Cat with plasma lightsaber vs. rogue lunar robots) through **F5 Godot 4** launch
- **Product Vision & Architecture:** [docs/VISION.md](docs/VISION.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [JOURNAL.md](JOURNAL.md)

---

## Table of Contents

- [Interactive Demo Video](#interactive-demo-video)
- [Quick Start: Zero to Playable Godot 4 Game](#quick-start-zero-to-playable-godot-4-game)
- [How Nibgrid Works](#how-nibgrid-works)
- [Screenshots](#screenshots)
  - [Core Studio Flow: Hub, Wizard & Full-Game Director](#core-studio-flow-hub-wizard--full-game-director)
  - [VS Code Extension & Desktop Workbench](#vs-code-extension--desktop-workbench)
- [Generated Output Quality Assessment](#generated-output-quality-assessment)
- [Capability & Use-Case Matrix](#capability--use-case-matrix)
- [Core Game Factory Workflows](#core-game-factory-workflows)
  - [Direct GDD-as-Code, Modular Abilities & Jump-Arc Reachability (`Director Studio`)](#direct-gdd-as-code-modular-abilities--jump-arc-reachability-director-studio)
  - [Headless Godot 4 Smoke Check, Reachability Audit & Storefront Export (`Ship to Godot`)](#headless-godot-4-smoke-check-reachability-audit--storefront-export-ship-to-godot)
  - [Edit Multi-Asset Projects via Agentic Asset Composer (`Cmd+L`) & Inline `Cmd+K`](#edit-multi-asset-projects-via-agentic-asset-composer-cmdl--inline-cmdk)
  - [10-Task `ModelRouter` UI, Desktop App & Antigravity MCP Linker (`Models`)](#10-task-modelrouter-ui-desktop-app--antigravity-mcp-linker-models)
- [Part 1: End-to-End Hero Tutorial — 2D Platformer Red Cat Warrior](#part-1-end-to-end-hero-tutorial--2d-platformer-red-cat-warrior)
  - [1.1 Lock Your Art Bible (Screen 2)](#11-lock-your-art-bible-screen-2)
  - [1.2 Sketch Ingestion & Web Worker Line Extraction (Screen 3)](#12-sketch-ingestion--web-worker-line-extraction-screen-3)
  - [1.3 Generate Variants & Branch in the Sprite Lineage DAG (Screen 3)](#13-generate-variants--branch-in-the-sprite-lineage-dag-screen-3)
  - [1.4 Side-by-Side Variant & Ancestor Comparison](#14-side-by-side-variant--ancestor-comparison)
  - [1.5 Cutout, De-Mixel, OKLab Sel-Out, Palette Snap & Pivot Export (Screen 4A)](#15-cutout-de-mixel-oklab-sel-out-palette-snap--pivot-export-screen-4a)
  - [1.6 Animated GIF89a & Horizontal Spritesheet Export](#16-animated-gif89a--horizontal-spritesheet-export)
- [Part 2: Specialized 2D Asset Foundry Guides](#part-2-specialized-2d-asset-foundry-guides)
  - [Sprites, Lighting, Rigging & Pose Animation](#sprites-lighting-rigging--pose-animation)
  - [Worlds, Terrain, UI Kits, Fonts & Shaders](#worlds-terrain-ui-kits-fonts--shaders)
  - [Audio, Physics, Atlases & QA](#audio-physics-atlases--qa)
  - [Prefabs, Vault, Sharing & Studio UX](#prefabs-vault-sharing--studio-ux)
- [Part 3: Engine Drop-In Integration Examples](#part-3-engine-drop-in-integration-examples)
  - [Godot 4 (`4.3+`)](#godot-4-43)
  - [Phaser 3 (`3.60+`) + Matter.js](#phaser-3-360--matterjs)
  - [PixiJS v8](#pixijs-v8)
- [Architecture Overview](#architecture-overview)
- [Known Limitations](#known-limitations)
- [Development, Verification & CI](#development-verification--ci)
- [Browser Compatibility & Runtime Notes](#browser-compatibility--runtime-notes)

---

## Interactive Demo Video

Watch **Google Antigravity × Nibgrid** draw a rough cat-and-lightsaber sketch live, normalize it in the Web Worker, and **invoke Google Antigravity models on demand** over the live loopback bridge (`nibgrid_bridge.py v0.3.0` on `127.0.0.1:4188` — no pre-baked outputs) to build a 16-bit cyberpunk sci-fi platformer (**red tabby cat warrior with a glowing cyan lightsaber fighting bad lunar robots on a space moon base**), or click the preview to open the **[Interactive Chaptered Video Player](https://franekjemiolo.github.io/nibgrid/demo/)**:

[![Google Antigravity × Nibgrid Live Predrawing & Model Invocation Walkthrough](docs/media/nibgrid-demo.gif)](https://franekjemiolo.github.io/nibgrid/demo/)

> **[▶ Open Interactive Chaptered Player](https://franekjemiolo.github.io/nibgrid/demo/)** · **[Download HD MP4 (14.8 MiB)](public/demo/nibgrid-demo.mp4)** · **[Download HD WebM (23.0 MiB)](public/demo/nibgrid-demo.webm)** · **[Inspect Live Bridge Wire Log (14 calls JSON)](public/demo/live-bridge-log.json)** · **[Try Live Studio →](https://franekjemiolo.github.io/nibgrid/)**

**Works in the browser, no install:** the hosted player at <https://franekjemiolo.github.io/nibgrid/demo/> is plain static HTML5 (MP4/WebM served with HTTP range support, so chapter seeking works), and the GIF above renders inline on GitHub. Only the *recording* step (below) needs a local toolchain; viewing never does.

**Re-record the demo locally (macOS/Linux/Windows):**

```bash
npm install
npm run setup:demo        # checks/installs Playwright Chromium + ffmpeg; use -- --check to only verify
npm run capture:demo      # needs LIVE_AGENT_QUEUE_DIR or GEMINI_API_KEY (LIVE_BRIDGE_MOCK=1 = pipeline self-test only, not live)
```

`setup:demo` installs ffmpeg through brew/apt/dnf/winget/choco when available. The capture script prefers a system ffmpeg (Playwright's bundled build cannot decode PNG; on macOS it falls back to `sips`+MJPEG). The MP4/GIF encoder step is currently macOS-only (Swift); on other OSes WebM is produced and MP4/GIF encoding is a known limitation.

### Assets Generated Live During Recording via `nibgrid_bridge.py` (`v0.3.0`)

| Crimson Cyber Cat (from Sketch) | Cyan Lightsaber Slash (Stateful Fork) | Rogue Lunar Droid (Enemy) | Cyberpunk Space Moon Base | Overseer Mech-9 (Boss) |
| :---: | :---: | :---: | :---: | :---: |
| ![Cat Lightsaber Hero](public/demo/antigravity-assets/cat-lightsaber-hero.png) | ![Cat Lightsaber Slash](public/demo/antigravity-assets/cat-lightsaber-slash.png) | ![Bad Lunar Robot](public/demo/antigravity-assets/bad-lunar-robot.png) | ![Cyberpunk Moon Base](public/demo/antigravity-assets/lunar-moonbase-bg.png) | ![Overseer Mech-9](public/demo/antigravity-assets/overseer-mech-boss.png) |

| Chapter | Timecode | Workflow Highlighted |
| :---: | :---: | :--- |
| **01** | `0:00 – 0:05` | **Pair Live Antigravity Bridge & `ModelRouter`** — Start real `nibgrid_bridge.py` (`127.0.0.1:4188`), verify health check & 10-task ACP routing |
| **02** | `0:05 – 0:07` | **Create Project & Lock Cyberpunk Art Bible** — Configure side-scroller projection, top-left lighting & neon cyberpunk style rules |
| **03** | `0:07 – 0:13` | **Predraw Rough Cat + Lightsaber & Extract Lines** — Hand-draw rough strokes on `sketch-canvas` and run Web Worker line normalization |
| **04** | `0:13 – 0:26` | **Live `POST /v1/generate` From Sketch & Stateful Fork** — Render `cat-lightsaber-hero.png` from `sketchPngBase64`, critique (`96/100`), & chain `previousInteractionId` into `cat-lightsaber-slash.png` (`97/100`) |
| **05** | `0:26 – 1:05` | **Director Studio: Moon Base & Bad Robots Live** — Lock Style Anchor & execute Full GenAI DAG invoking Antigravity live for `lunar-moonbase-bg.png`, `bad-lunar-robot.png`, `overseer-mech-boss.png`, & animation pose strips |
| **06** | `1:05 – 1:09` | **Live 2D Neon Point Lighting Baker** — Real-time `PointLight2D` tangent-normal specular relighting across the live-generated sprite |
| **07** | `1:09 – 1:13` | **Entities & Live Lightsaber Combat Playtest** — Inspect assembled `Crimson Cyber Cat`, `Rogue Lunar Droid`, & `Overseer Moon Mech` -> slash live in browser |
| **08** | `1:13 – 1:17` | **Ship `Cyber Cat: Moon Base` to Godot 4** — Verified `0` broken `res://` refs, Game-Feel presets, Storefront Kit `.zip` & turnkey `F5` Godot `4.3+` export |

_The live capture ran for `494.58s` end-to-end across `14` real model/critique invocations (compressed to `77.33s` via idle wait-span time-lapse while keeping drawing and live HTTP wire-HUD telemetry intact). Reproduce with real models via `VITE_BASE_PATH=/nibgrid/ npm run build && LIVE_AGENT_QUEUE_DIR=/tmp/nibgrid-queue node scripts/capture-demo-video.mjs` (or `--agent-queue` / `GEMINI_API_KEY`)._

---

## Quick Start: Zero to Playable Godot 4 Game

### Option A — Browser PWA (Zero Install)

1. Open **https://franekjemiolo.github.io/nibgrid/** (works 100% offline with `$0.00` procedural models, or add BYOK/local backends under **Provider Vault** / **Models**).
2. Click **`Load Crimson Whisker Demo`** on **Project Hub** (or open **`Director`** and enter any 1-sentence game prompt to lock your visual anchor and build the 17-node DAG).
3. Inspect abilities (`Plasma Dash`, `Low-G Double Jump`, `Bulkhead Wall Jump`, `Lightsaber Deflect`), boss phases (`Overseer Mech-9`), and music stems inside the **Game Design Spec (GDD-as-Code)** panel.
4. Open **`4. Ship to Godot`**, click **`Run Playtest Audit`** to verify Layer-1 kinematic jump-arc reachability + `0 broken res:// refs`, then click **`Sync Turnkey GameKit + Plugin to res://`** (or **`Download ZIP`**).
5. Open the synced folder in **Godot `4.3+`** and press **`F5`** to play `res://main.tscn`.

### Option B — Local Studio & Headless Godot 4 CLI Verification

```bash
npm install
npm run dev
```

Export and headlessly verify a full playable Crimson Whisker Godot `4.3+` project from the terminal:

```bash
npm run export:demo-godot -- /tmp/crimson-whisker-godot
godot4 --headless --path /tmp/crimson-whisker-godot --import --quit
godot4 --headless --path /tmp/crimson-whisker-godot --quit --check-only
godot4 --headless --path /tmp/crimson-whisker-godot --script res://addons/nibgrid_autotest/run_bot.gd
```

---

## How Nibgrid Works

```mermaid
flowchart LR
  P["1. Pitch & Style Lock<br/>Art Bible + GDD-as-Code<br/>(10-Task ModelRouter)"] --> F["2. Parallel Asset & Scene Foundries<br/>Cast, Auto-Tiles, Parallax, Data, Dialogue & Audio"]
  F --> Q["3. Closed-Loop QA & Physics Proof<br/>Jump-Arc Solver, Self-Heal QA & Headless Bot"]
  Q --> G["4. Godot 4.3+ GameKit & Release<br/>F5 Playable Project + Storefront Capsule Kit (.zip)"]
```

---

## Screenshots

Every core Nibgrid screen below is captured at high DPI (`1440×960 @ 2x`) directly against the production build (`VITE_BASE_PATH=/nibgrid/`).

### Core Studio Flow: Hub, Wizard & Full-Game Director

| Workspace | Preview | Highlights |
| :--- | :---: | :--- |
| **Project Hub (`M1/M28/M63`)** | ![Project Hub](docs/screenshots/feature-01-project-hub.png) | 1-click **Load Crimson Whisker Demo**, project creation, `.nibgrid.zip` snapshots & WebRTC P2P transfer |
| **Guided Game-to-Godot Wizard** | ![Guided Wizard](docs/screenshots/feature-02-guided-wizard.png) | Step-by-step pitch -> Art Bible -> Vertical Slice -> Godot 4 onboarding flow |
| **Director Studio & GDD-as-Code (`M53/M65/M74`)** | ![Director Studio](docs/screenshots/feature-03-director-studio.png) | 5-stage pipeline ribbon, diff-based GDD Change Requests, composable abilities, 17-node DAG & `0 broken res:// refs` |

### Character, Sprites, Lighting & Animation Foundries

| Workspace | Preview | Highlights |
| :--- | :---: | :--- |
| **Art Bible & Palette Ramp (`M2/M6`)** | ![Art Bible](docs/screenshots/feature-04-art-bible.png) | Global OKLab palette ramps, directional top-left lighting lock, grain & `#share=v1.` recipe URLs |
| **Sprite Studio & Hero Identity Lock (`M3/M75/M80`)** | ![Sprite Studio](docs/screenshots/feature-05-sprite-studio.png) | Multi-ramp Hero Sheet turnaround lock, silhouette IoU consistency checks, and Variant Lineage DAG |
| **Post-Process Cleanup & Inpaint (`M4/M16`)** | ![Post-Process Inspector](docs/screenshots/feature-06-postprocess-inspector.png) | AI background cutout, de-mixelization, 1px sel-out borders, palette snapping, Mirror-X & mask inpainting |
| **Normal Map & 2D Lighting Baker (`M9/M66`)** | ![Lighting Baker](docs/screenshots/feature-07-lighting-baker.png) | Sobel-derived 2D tangent normal maps & real-time interactive point-light auditioning |
| **Pose & 7-Clip MLS Animation (`M10/M17/M81`)** | ![Pose & Animation](docs/screenshots/feature-08-pose-animation.png) | Inverse `9×9` MLS puppet warp & 2-bone IK generating coherent `idle`, `run`, `jump`, `fall`, `attack`, `hurt`, `death` clips |

### Worlds, Rooms, Parallax & Shaders

| Workspace | Preview | Highlights |
| :--- | :---: | :--- |
| **TileMapLayer Room Prototyper (`M29/M58/M69`)** | ![Room Prototyper](docs/screenshots/feature-09-room-prototyper.png) | `TileMapLayer` room painter, `SceneBlueprintV2` one-way catwalks/hazards/mechanisms & live `.tscn` codegen |
| **World Map & 3-Biome Campaign (`M26/M82/M90`)** | ![World Map & Biomes](docs/screenshots/feature-10-world-map-biomes.png) | 1-click 6-room interconnected campaign across Sunken Courtyard (`rain`), Grotto (`spores`) & Spire (`embers`) with kinematic BFS softlock proof |
| **Parallax Workshop (`M23`)** | ![Parallax Workshop](docs/screenshots/feature-11-parallax-workshop.png) | Seamless multi-layer horizon/midground/foreground backdrops with atmospheric depth tinting |
| **Live GLSL / `.gdshader` Studio (`M36`)** | ![Shader Studio](docs/screenshots/feature-12-shader-studio.png) | Real-time Godot 4 fragment shaders (hit-flash, foil, outline, dissolve, dissolve/water) + `.tres` export |

### Entities, Data Foundry, Audio, Dialogue, Quests & Bosses

| Workspace | Preview | Highlights |
| :--- | :---: | :--- |
| **Entities Hub & Prompt-to-Prefab (`M31/M68/M84`)** | ![Entities Hub](docs/screenshots/feature-13-entities-hub.png) | Prompt-to-Entity Godot `.tscn` assembly, hitboxes/hurtboxes, sockets, and 4 Game-Feel presets (`Tight`/`Floaty`/`Heavy`/`Mario`) |
| **Data Foundry (`M59/M85`)** | ![Data Foundry](docs/screenshots/feature-14-data-foundry.png) | Typed JSON items, upgrades, quests & loot tables with bidirectional Godot `res://data/` sync |
| **Audio Foundry & Stem Adaptive SFX (`M12/M64/M83`)** | ![Audio Foundry](docs/screenshots/feature-15-audio-foundry.png) | Procedural 22.05 kHz WAV foley (`jump`, `hit`, `pickup`, `boss_phase`), LUFS normalization & adaptive `explore`/`combat`/`boss` stems |
| **Dialogue, Localization, Quests & Boss Telegraphs (`M47/M60/M91`)** | ![Dialogue, Quests & Boss Telegraphs](docs/screenshots/feature-16-dialogue-quests.png) | Branching dialogue CSV matrix, glyph/overflow audits, plus M91 multi-step NPC quests (`quest_chains.json`) & multi-phase boss telegraphs (`boss_telegraphs.json`) |

### Audit, Preset Packs, Vault Security, ModelRouter, Composer & Release

| Workspace | Preview | Highlights |
| :--- | :---: | :--- |
| **Audit Matrix & Style Health Guardrails (`M33/M86`)** | ![Audit Matrix](docs/screenshots/feature-17-audit-style-health.png) | Cross-asset palette lock, 1px outline variance, light-angle alignment, pixel grid checks & Auto-Heal Pre-Flight |
| **Global Vault & Curated Preset Packs (`M89`)** | ![Vault & Preset Packs](docs/screenshots/feature-18-vault-preset-packs.png) | Versioned `.nibgrid-pack.zip` starter packs (`16-Bit Metroidvania`, `Cozy Pastel Farm`, `1-Bit Dungeon`, `Neon Cyber Shmup`, `HD Storybook`) |
| **Encrypted Provider Vault (`M71/M72/M78`)** | ![Provider Vault](docs/screenshots/feature-19-provider-vault.png) | AES-GCM + PBKDF2 passphrase-encrypted IndexedDB credentials, Ollama/OpenRouter/Groq/ComfyUI presets & real health pings |
| **10-Task `ModelRouter` & Cost Ledger (`M40/M73`)** | ![ModelRouter & Cost Ledger](docs/screenshots/feature-20-models-cost-ledger.png) | Enforced per-task routing (`getProviderForTask`), live latency/cost ledger, hard budget cap & Antigravity MCP config generator |
| **Agentic Asset Composer (`Cmd+L`, `M38/M54`)** | ![Agentic Composer](docs/screenshots/feature-21-agent-composer.png) | `@`-mention Studio tools & Director verbs (`create_entity_from_prompt`, `run_preflight_autofix`) with staged Visual Diffs & Dexie checkpoints |
| **Ship to Godot 4 & Release Readiness (`M51–M89`)** | ![Ship & Release Readiness](docs/screenshots/feature-22-ship-release-readiness.png) | Turnkey `F5` compiler, Bidirectional Pull, Jump-Arc Playtest Triage, Live Godot Link, Storefront Kit `.zip` & 100% Readiness checklists |

### VS Code Extension & Desktop Workbench

Nibgrid Studio running directly inside Visual Studio Code (`packages/vscode-extension`) with Custom Editors and Activity Bar views:

![Nibgrid VS Code Extension — Dialogue & Localization Studio](docs/screenshots/vscode-dialogue-l10n.png)

![Nibgrid VS Code Extension — Project Hub](docs/screenshots/vscode-project-hub.png)

_Regenerate all 22 feature screenshots against a local preview (`VITE_BASE_PATH=/nibgrid/ npm run build && node scripts/capture-readme-screenshots.mjs`) or VS Code workbench (`npm run build:ext && node scripts/capture-vscode-screenshot.mjs`)._

---

## Generated Output Quality Assessment

We evaluate Nibgrid's generated artifacts both quantitatively (`node scripts/run-ts-script.mjs scripts/assess-generated-quality.ts`) and via direct visual inspection in [docs/QUALITY_ASSESSMENT.md](docs/QUALITY_ASSESSMENT.md).

- **Visual Art (`richPixelArt.ts` + `styleHealth.ts`):** Mean **96/100** Style Health across 6 asset classes (`hero`, `enemy`, `boss`, `breakable-crate`, `prop`, `biome-tile`), **100%** Art Bible palette lock, uniform `1.00px–1.05px` dark outer borders, and **+0.978 to +0.999** tangent-normal directional lighting correlation (`top-left`).
- **7-Clip MLS Animation Coherence (`animationSetCore.ts`):** **7/7** coherent animation clips spanning **29 frames** (`idle` 4f, `run` 6f, `jump` 4f, `fall` 3f, `attack` 5f, `hurt` 3f, `death` 4f) with bounded inter-frame warping deltas (`<= 0.1806`).
- **Gameplay, Quests & Audio Output:** **6/6** multi-biome rooms pass kinematic jump-arc BFS (`worldReachableOk: true`, `rain` / `spores` / `embers`, `5` loot drops, `2` NPC quests, `3` boss telegraphs, `15` exported campaign/quest files, `0 broken res:// refs`), alongside 22.05 kHz WAV cues (`jump` `-3.11 LUFS`, `hit` `-3 LUFS`, `pickup` `-3.04 LUFS`, `boss_phase` `-3 LUFS`) and stems (`explore` `-7.02 LUFS`, `combat` `-7 LUFS`, `boss` `-7.1 LUFS`).

| `hero` (100%) | `enemy` (100%) | `boss` (88%) | `breakable-crate` (100%) | `prop` (88%) | `biome-tile` (100%) |
| :---: | :---: | :---: | :---: | :---: | :---: |
| ![hero](docs/screenshots/samples/hero-shaded.png) | ![enemy](docs/screenshots/samples/enemy-shaded.png) | ![boss](docs/screenshots/samples/boss-shaded.png) | ![breakable-crate](docs/screenshots/samples/breakable-crate.png) | ![prop](docs/screenshots/samples/prop-lantern.png) | ![biome-tile](docs/screenshots/samples/biome-tile.png) |

**Honest Visual Critique (`$0.00` Offline Procedural vs. Live GenAI):** Offline procedural synthesis (`richPixelArt.ts`) guarantees 100% palette lock, crisp sel-out borders, zero stray fringes, and millisecond grayboxing (`$0.00`), producing clear geometric tiles/crates and chibi silhouettes—though complex props (`prop-lantern`, `boss`) look stylistically abstract (e.g., pawn-like contours) and emit `gridSeverity: warn` pixel advisories. For final illustrated key art and rich multi-limb sprites, route `sprite-inpaint` to **Gemini BYOK** or **Local ComfyUI (ControlNet)** via the 10-task `ModelRouter`. Full per-clip and per-asset metrics are published in [docs/QUALITY_ASSESSMENT.md](docs/QUALITY_ASSESSMENT.md).

---

## Capability & Use-Case Matrix

| Use Case | Screen / Workspace | Compute Cost | Exported Output |
| :--- | :--- | :--- | :--- |
| Full-Game Director & **GDD-as-Code** | **`Director`** / **`Load Demo`** | `$0.00` Draft or Routed LLM | Open-ended LLM or `$0.00` deterministic `GameDesignSpec` (composable ability recipes, enemies, 1–5 phase boss, diff-based Change Requests), selective DAG, `WorldGraph` |
| **10-Task `ModelRouter` UI**, Cost/Budget Guard & Desktop / MCP IDE | **`Models`** / `packages/` + `desktop/` | `$0.00` Local Config / Probes | Enforced per-task routing (`getProviderForTask`), per-task cost/latency ledger & budget cap, VSCodium-style desktop bundle, 14-tool MCP server & `~/.gemini/config/mcp_config.json` link |
| Modular Mechanics Templates | **`Director`** / **`Ship to Godot`** GameKit | `$0.00 Local` (GDScript 4) | `EventBus.gd`, `AbilityModule.gd` (Dash/DoubleJump/WallJump/Deflect), `BossController.gd`, `SceneMechanism.gd` |
| **`SceneBlueprintV2` Levels, Game-Feel Presets & Jump-Arc Solver** | **`Entity Sandbox`** / **`Ship to Godot`** | `$0.00 Local` (Kinematic BFS + Verlet) | 4 Game-Feel presets (`Tight`, `Floaty`, `Heavy`, `Mario`), Velocity-Verlet `PlayerController.gd` + `OneWayPlatforms`/`Hazards`/`MovingPlatforms`/`Mechanisms` auto-bridged to feel apex |
| Runtime Systems, Save v2 & Full UI Flows | **Turnkey Godot 4 GameKit** | `$0.00 Local` (F5 Runtime) | `SaveManager.gd` v2 (slots `1–3`), `MusicManager.gd`, `CutsceneRunner.gd`, `InventoryPanel`, `QuestLogPanel`, `InputRemap` |
| **Headless Godot Smoke Bot, Storefront Kit & 4-Platform Release** | **`Ship to Godot`** + `ci.yml` + `export-game.yml` | `$0.00 Local` + GitHub Actions | `run_bot.gd` (`audio_events`, `music_transitions`, `playtest_report.json`), **4** platform builds (`Web`, `Windows`, `macOS`, `Linux`), Storefront Kit `.zip`, `CHANGELOG.md`, Vault GitHub PAT dispatch & itch.io `butler` upload |
| **Closed-Loop Godot 4 Compiler & Audio-to-Gameplay Wiring** | **`Director`** / **`Audio Foundry`** / **`Ship to Godot`** | `$0.00 Local` (Graph + SFX Validator) | `res://` integrity check, `SfxManager.gd` (`EventBus` signals `jump`/`hit`/`pickup`/`death`/`boss_phase`), `MusicManager.gd` (`explore -> combat -> boss`), real `audio/*.wav` export, Hum-to-Sound checklist deep links, `scaffold-once` lock & `.nibgrid_sync_delta.json` |
| Agentic Asset Composer (`Cmd+L`) & Inline `Cmd+K` | **`Composer`** / Canvas Stage | `$0.00` Mock / BYOK / MCP | Diff-staged edits via 13 Studio tools (8 asset + 5 Director verbs) & instant Dexie checkpoints |
| Zero-Touch Entity Assembly & Self-Healing QA | **`Sprite Studio`**, **`Entities`**, **`Ship`** | `$0.00 Local` (Pure-TS Pipeline) | 1-click Cutout, Palette, Normal, Hull, Sockets, Shader, SFX, `.tscn` + auto-healed glyphs/traps/palette |
| Character Concept-to-Sprite & Pose Branches | `Art Bible` + `Sprite Studio` | `$0.00` Mock / Handoff or BYOK | Branching PNG nodes + `asset.recipe.json` |
| Pixel Cleanup, De-Mixel, Micro-Editor & Inpaint | `Post-Process` (Screen 4A) | `$0.00` Local Worker / BYOK | Clean PNG, `Mirror-X`, masked inpainting, pivot metadata, `.zip` |
| Dynamic 2D Bevel & Normal Maps | `2D Lighting & Normal Map` (Screen 4B) | `$0.00 Local` (WebGL2 + EDT) | Godot (`+Y`) / DirectX (`-Y`) `_n.png` + emissive maps |
| Single-Sprite Idle, Sway & Recoil Loops | `Puppet Warp Animator` (Screen 4C) | `$0.00 Local` (WebGL2 MLS) | Horizontal `_strip.png` + frame JSON + `.zip` |
| 2D OpenPose Keyframer & **7-Clip Anim Set** (`idle/run/jump/fall/attack/hurt/death`) | `Pose Rig` (4O) / **`Entities`** (`7-Clip Anim Set`) | `$0.00` MLS Fallback or ComfyUI ControlNet | 15-joint 2-bone IK rig, per-frame OpenPose ControlNet or MLS warp, loop-seam checks, multi-frame `SpriteFrames` `.tres` + `AnimatedSprite2D` |
| Seamless Tiles, 9-Slice UI & Full `Theme` `.tres` | `Tile & 9-Slice` (4D) / `UI Kit` | `$0.00 Local` or GenAI Sheet | `_stylebox.tres`, 7-slot `<slug>_theme.tres`, Phaser/Pixi JSON |
| Multi-Faction GPU Palette-Swap LUTs & `1×` Sandbox | `Palette-Swap & LUT` (4E) / `Sandbox` (4F) | `$0.00 Local` (OKLCH + Rec.709) | `_idx.png`, `_lut.png`, `.gdshader`, biome contrast telemetry, hitstop/flash juice |
| AI `.gdshader` & `ShaderMaterial` `.tres` Studio | `Shader Studio` (Screen 4N) | `$0.00` Presets or Gemini BYOK | Live WebGL2 uniform preview, `<slug>.gdshader`, `<slug>_mat.tres` |
| 2D Collision Hulls, Hitboxes & Attachment Sockets | `Collider` (4G) / `Sockets` (4J) | `$0.00 Local` (RDP + Barycentric) | `_collider.tres`, `_matter.json`, `_sockets.json`, Godot `Marker2D` |
| Auto-Tiles, Parallax Stacks, VFX & Bitmap Fonts | `Auto-Tile` (4I) / `Parallax` (4L) / `VFX` (4K) / `BMFont` (4M) | `$0.00 Local` / BYOK | `_tileset.tres`, `.tsx`, `Parallax2D` `.tscn`, `GPUParticles2D`, `.fnt` / `.xml` |
| Texture Atlases & Procedural / Hum-to-Sound Audio | `Atlas Packer` (5) / `Audio Foundry` (6) | `$0.00 Local` / Single Gemini Key | `atlas_frames.tres`, Phaser/Pixi atlases, LUFS-normalized WAV16 (`1×`/`4×`/`6×` variations) |
| Audit Matrix, Vision QA, Vault, `#share=` & P2P | `Audit` (7) / `Vault` | `$0.00 Local` / Vision BYOK | `0–100` Readiness batch fixes, contact sheets, `.nibgrid.zip`, `#share=v1.`, WebRTC `NIB-O1:` |

---

## Core Game Factory Workflows

### Direct GDD-as-Code, Modular Abilities & Jump-Arc Reachability (`Director Studio`)

**When to use it:** Move beyond isolated sprites to direct complete game systems from a single prompt—specifying unlocked player abilities, multi-phase boss encounters, progression gates, adaptive music stems, and multi-layer platforming geometry mathematically verified before launching Godot.

**Click-by-Click:**

1. On **Project Hub**, click **`Load Crimson Whisker Demo`** for an instant end-to-end showcase, or open **`1. Style & Vision`** → **`Director`** on any project.
2. In **1. Creative Brief & Production Scope**, enter your game prompt and pick a **Genre**, **Game Scope**, and **Execution Tier** (`Instant Draft ($0.00)` offline or Hybrid/Full GenAI), then click **`Plan & Lock Style Anchor`** → **`Approve Style & Build Full Godot Game`**.
3. In the **Game Design Spec (GDD-as-Code)** panel, toggle modular abilities (`Plasma Dash`, `Low-G Double Jump`, `Bulkhead Wall Jump`, `Lightsaber Deflect`), inspect the 3-phase boss encounter (`Overseer Mech-9`), progression gates, and adaptive stems (`explore` / `combat` / `boss`), or click **`Regenerate GDD`**.
4. During Turnkey GameKit assembly, Nibgrid emits typed Godot `4.3+` scripts wired to a decoupled `EventBus.gd` autoload (`AbilityModule.gd`, `BossController.gd`, `SceneMechanism.gd`, `InventoryQuestManager.gd`, `MusicManager.gd`, `CutsceneRunner.gd`, multi-slot `SaveManager.gd` v2, and pause-menu `OptionsMenu` / `InputRemap`), locking `scripts/runtime/`, `scripts/abilities/`, and `scripts/bosses/` as **`scaffold-once`** so custom gameplay edits survive future asset re-syncs.
5. Each `SceneBlueprintV2` room (`OneWayPlatforms`, `Hazards`, `MovingPlatforms`, `Mechanisms`, `LightingZones`) is checked by Nibgrid's kinematic jump-arc solver (`computePlayerJumpEnvelope` + `auditRoomReachability`), automatically inserting bridging stepping platforms whenever a ledge or pickup exceeds hero jump reach.

### Headless Godot 4 Smoke Check, Reachability Audit & Storefront Export (`Ship to Godot`)

**When to use it:** Prove every generated script, scene, save slot, and room loads cleanly inside real Godot `4.3+` headless and verify platforming jumps analytically before shipping—plus generate Steam / itch.io storefront capsules in one click.

**Click-by-Click:**

1. Open **`4. Ship to Godot`**, choose any of the 4 unified genres (`side-platformer`, `top-down-action`, `cozy-rpg`, `twin-stick`), and confirm **`0 broken res:// refs`** on the closed-loop scene-graph badge.
2. Under **Automated Playtest & Reachability Triage**, click **`Run Playtest Audit`** to run the in-browser Layer-1 jump-arc reachability proof, `GameDesignSpec` coherence check, and `res://` reference audit across all rooms (clicking **`Auto-Repair Unreachable Gaps`** if any room flags an unreachable target).
3. In your synced Godot folder, execute the bundled headless smoke verification bot:
   ```bash
   godot4 --headless --path . --script res://addons/nibgrid_autotest/run_bot.gd
   ```
   The bot compiles core GDScripts, boots `res://main.tscn`, exercises `GameShell`, `EventBus`, `SaveManager` v2, `InventoryQuestManager`, `MusicManager`, `CutsceneRunner`, and `DashAbility`, instantiates every `levels/*.tscn` room, and emits **`playtest_report.json`**—which you can import back into Nibgrid via **`Import playtest_report.json`**.
4. Click **`Storefront Kit (.zip)`** to export palette-locked PNG capsules (`steam_header_capsule_920x430.png`, `steam_small_capsule_462x174.png`, `itch_cover_630x500.png`) + `STOREFRONT_METADATA.json`, or run GitHub Actions `.github/workflows/export-game.yml` to build and upload packaged Godot + `playtest_report.json` artifacts.

### Edit Multi-Asset Projects via Agentic Asset Composer (`Cmd+L`) & Inline `Cmd+K`

**When to use it:** Bring IDE-style `@`-mention multi-asset tool calling, visual diff review, and instant rollback checkpoints directly to your sprites, entities, shaders, SFX, dialogue, game data, and rooms without hopping across tabs.

**Click-by-Click:**

1. Press **`Cmd/Ctrl+L`** (or click **`Composer`** in the top bar), optionally expand **`.nibgridrules`** to append custom studio constraints on top of your locked `ArtBible`, and pick **Offline Mock Agent (`$0.00`)**, **Gemini Function Calling (BYOK)**, or **Antigravity Bridge**.
2. Type `@` inside the prompt to insert context mentions (`@goblin_scout`, `@hit_flash`, `@enemies`, `@art_bible`) or issue high-level Director Verbs (`create enemy frost_bat and autofix preflight`, `create_or_connect_room`, `tune_game_balance`, `author_dialogue_node`)—all **13 Studio tools** (8 asset tools + 5 Director verbs) stage changes into isolated buffers first.
3. Review each staged change inside **Visual Diff** cards (`BeforeAfterWipe`, WAV player, `.gdshader` / room diffs), cherry-pick or click **`Accept All & Checkpoint`**, or revert any committed turn in 1 click via **`Restore`** under **Checkpoints**.
4. For focused single-asset edits, select any sprite stage in **Screen 4A** (or an Entity card in **Entities**) and press **`Cmd/Ctrl+K`** for inline editing.

![Agentic Asset Composer with @ Mentions and Before/After Diff](docs/demo/28-agentic-asset-composer.png)

### 10-Task `ModelRouter` UI, Desktop App & Antigravity MCP Linker (`Models`)

**When to use it:** Run Nibgrid as a local VS Code / Cursor / Antigravity-compatible desktop workbench (`packages/vscode-extension` + `desktop/`) where `.nibgrid.json`, `.gdshader`, and `.room.json` files open Nibgrid visual editors, Antigravity IDE calls Nibgrid's **14 MCP tools**, and you can configure provider profiles and run endpoint health probes in the **Models** panel.

**Click-by-Click:**

1. Click **`Models`** in the top header (or invoke `Models & Google Antigravity Auto-Linker` via **`Cmd/Ctrl+Shift+P`**).
2. Click **`Ping Providers`** to probe local HTTP endpoints (**On-Device LiteRT**, **Ollama / LM Studio**, **Local ComfyUI**) and check configured credentials (**Google Antigravity ACP/MCP**, **Gemini Cloud BYOK**, and **Offline Procedural / Mock (`$0.00`)**).
3. Inspect and configure the **10 task routing slots** (`planning-composer`, `sprite-inpaint`, `vision-qa`, `audio`, `game-design-architect`, `mechanics-coder`, `level-architect`, `narrative-writer`, `music-composer`, and `playtest-agent`)—see [Known Limitations](#known-limitations) regarding current task-routing wiring.
4. Click **`Link Google Antigravity`** to safely back up (`mcp_config.json.bak.<timestamp>`) and merge Nibgrid's secret-free 14-tool MCP entry into `~/.gemini/config/mcp_config.json`.
5. Stage and verify the standalone VSCodium-style desktop bundle locally:
   ```bash
   node --experimental-strip-types desktop/scripts/build-desktop.ts --stage-dir desktop/stage
   npm run smoke:desktop
   ```

![Pluggable 10-Task ModelRouter and 1-Click Google Antigravity MCP Auto-Linker](docs/demo/29-models-and-antigravity-linker.png)

---

## Part 1: End-to-End Hero Tutorial — 2D Platformer Red Cat Warrior

This walkthrough takes a rough sketch from blank project to a palette-locked, animated platformer character on [https://franekjemiolo.github.io/nibgrid/](https://franekjemiolo.github.io/nibgrid/) with zero backend infrastructure. _(Looking to build an entire multi-room game? See [docs/TUTORIAL_RED_CAT_STARBASE.md](docs/TUTORIAL_RED_CAT_STARBASE.md).)_

### 1.1 Lock Your Art Bible (Screen 2)

Every generated sprite, normal map, palette snap, and batch audit inherits the rules stored in your project's **Art Bible**.

**Click-by-Click:**

1. On **Projects** (`Project Hub`), type a project name (`Crimson Whisker Foundry`) and click **Create Project**.
2. In **Art Bible**, set **Camera Projection** → `Side-Scroller`, **Key Lighting** → `Top-Left`, and **Art Mode** → `Pixel Art`.
3. Under **Target Sprite Resolution**, click **`128×128`** (or enter custom dimensions up to `2048×2048`).
4. Paste style rules into **Global Style Prompt** and **Cutout-Safe Negative Prompt** (keeping flat solid backdrops and centered silhouettes with margin).
5. Under **Locked Palette**, click **Import `.gpl`/`.hex`** to load your swatch file (or add hex colors with the picker + **Add Swatch**), and optionally upload up to 3 **Golden Style References**.
6. Click **Open Sprite Studio** in the top-right header.

![Art Bible Style Lock — Red Cat Warrior](docs/demo/01-art-bible-cat-warrior.png)

### 1.2 Sketch Ingestion & Web Worker Line Extraction (Screen 3)

Turn rough paper photos, mouse doodles, or existing blocking PNGs into centered, high-contrast linework inside a Dedicated Web Worker without freezing the UI.

**Click-by-Click:**

1. In the left **Sketch Ingestion** pane of **Sprite Studio**, click **Upload Sketch PNG/JPG** and select your rough drawing.
2. Click **Extract Lines & Center** so Nibgrid runs adaptive local/global thresholding and safe-margin bounding-box centering on a Web Worker.
3. Refine silhouette details directly on the stage using **Sketch Pen**, **Eraser**, and **Brush Size** (or press `Z` to undo and `Space`/`Shift+Drag` to pan).

![Normalized Sketch in Sprite Studio](docs/demo/02-sketch-normalized.png)

### 1.3 Generate Variants & Branch in the Sprite Lineage DAG (Screen 3)

Iterate non-destructively using the **Sprite Lineage DAG** so you can branch poses, weapons, or masked inpaints from any parent without losing earlier versions.

**Click-by-Click:**

1. In the right **Generation Inspector** pane, pick your **Provider**:
   - **Built-in Deterministic Mock** (`$0.00 Local`) for zero-key prototyping and pipeline testing,
   - **Gemini Multimodal BYOK**, **Local ComfyUI**, or **Antigravity Loopback Bridge (`127.0.0.1:4188`)** configured in **Provider Vault**, or
   - **Google Antigravity IDE / Agent Handoff** to click **Copy Prompt Brief**, generate images with an IDE agent, and click **Import Agent PNG into DAG**.
2. Choose **Sketch Adherence** (`Strict` / `Balanced` / `Loose`), select **`2 Variants`**, and click **Generate 2 Variants**.
3. Click any node in the bottom **Sprite Lineage DAG** dock (or its **Fork** icon) to set it as the **Branch Parent**.
4. To surgically edit only one region (e.g., igniting a plasma slash arc), click **Inpaint Mask** in the left toolbar, paint over the blade area on the canvas, enter a **Prompt Delta**, and click **Inpaint Masked Region**.

![Sprite Studio with Antigravity IDE Handoff and Branching DAG](docs/demo/03-antigravity-dag-studio.png)

### 1.4 Side-by-Side Variant & Ancestor Comparison

Evaluate silhouette consistency, weapon arcs, and lighting direction before committing a winner to post-processing.

**Click-by-Click:**

1. In the bottom **Sprite Lineage DAG** dock, click **Compare** (or click the **Compare** icon on any node card).
2. Switch **Left** and **Right** node selectors to inspect sibling variants or parent → child inpaint iterations side by side.
3. Click **Select Winner** / close the modal and click **Open Post-Process** on your chosen node.

![Side-by-Side Comparison of Cat Warrior Stances](docs/demo/04-compare-variants.png)

### 1.5 Cutout, De-Mixel, OKLab Sel-Out, Palette Snap & Pivot Export (Screen 4A)

Clean up AI soft gradients, remove background pixels, lock pixel grid alignment, anchor the physics/feet pivot, and export reproducible PNG + `.recipe.json` bundles.

**Click-by-Click:**

1. Click **Open Post-Process** from **Sprite Studio** (or the **Post-Process** button on any DAG node).
2. Under **1. Background Cutout**, choose **Fast Color-Key (Flood Fill)** (set `Tolerance` ~`12`) or **Local AI Cutout (Worker)** (`@huggingface/transformers`), and check **Interior-RGB Color Decontamination (Defringe)** under Edge Cleanup.
3. Under **3. OKLab Palette Snap**, check **Snap to Art Bible Palette** (and optionally toggle **4×4 Ordered Bayer Dithering** for shaded transitions).
4. Under **Pixel-Art Foundry**, enable **De-Mixel Grid Snap (Auto Period)**, **Orphan-Pixel & Specks Cleaner**, and **Sel-Out Outline** (`Outer 1px (Sel-Out)` + `Top-Left` light angle).
5. Enable downsampling to **`64×64`** Nearest-Neighbor and click **`Bottom-Center`** pivot (`0.50, 1.00` → `(32, 64) px`).
6. Drag the vertical split handle over **Checker**, **Dark**, **Light**, or **Game Green** backdrops, then click **Download ZIP** (or **Export to Local Folder** in Chromium).

![Post-Process Split Comparator, Pivot Anchor, and Export](docs/demo/05-postprocess-and-export.png)

**Exported `64×64` Game-Ready Platformer Sprite:**

![Exported 64x64 Red Cat Warrior Sprite](docs/demo/red-cat-warrior-final-64x64.png)

### 1.6 Animated GIF89a & Horizontal Spritesheet Export

Turn multi-node combat stances into a lightweight GIF preview and engine-ready horizontal strip.

**Click-by-Click:**

1. Return to **Sprite Studio** and click **Animate & GIF** in the **Sprite Lineage DAG** dock header.
2. Add your ordered DAG frames (`#1 Idle` → `#2 Mid-Charge` → `#3 Slash Arc`) using **+ Add Frame**.
3. Set **`64×64`**, **`6 FPS`**, toggle **Ping-Pong Loop**, **Auto Color-Key Cutout**, and **OKLab Palette Snap**.
4. Click **Play** to inspect motion, then click **Download GIF** and **Download Spritesheet PNG** (`192×64`).

![Animation & GIF Studio Modal](docs/demo/06-animation-gif-studio.png)

![Animated Red Cat Warrior Lightsaber GIF](docs/demo/red-cat-warrior-lightsaber.gif)
![Red Cat Warrior Horizontal Spritesheet](docs/demo/red-cat-warrior-spritesheet.png)

---

## Part 2: Specialized 2D Asset Foundry Guides

Once a sprite is inside **Post-Process & Export Inspector** (`Screen 4`), switch tabs along the top bar—or navigate to **Entities**, **World Map**, **Data Foundry**, **Dialogue & L10n**, **Atlas Packer**, **Audio Foundry**, and **Audit**—for deep asset control.

### Sprites, Lighting, Rigging & Pose Animation

#### Surgical Pixel Micro-Editor & Region Inpainting (Screen 4A)

Close the final 5% polish gap directly inside **Screen 4A** without leaving Nibgrid:

1. **Pixel Micro-Editor Rail (`Pencil (B)`, `Eraser (E)`, `Eyedropper (I)`, `Flood Fill (G)`, `Mirror-X (M)`):** Pick an Art Bible swatch from the bottom strip (or click **`Unlock Free Color`**), toggle **`Mirror-X (M)`** for live bilateral symmetry, choose `1px`/`2px`/`3px` brush size, and draw with 50-step Undo/Redo (`Cmd/Ctrl+Z`).
2. **Region-Masked AI Inpaint (`Inpaint Mask Brush (K)`):** Paint a red mask strictly over the area to redraw, enter a prompt (e.g., `"add glowing visor"`), pick **Offline Mock (`$0.00`)**, **Antigravity Bridge**, or **Gemini BYOK**, and click **`Inpaint Region`**.
3. Unmasked texels remain 100% byte-identical and `manualPixelEditCount` / `inpaintHistory` persist across reloads and `asset.recipe.json` exports.

#### Bake 2D Normal Maps & Audition Live Point Lighting (Screen 4B)

1. Open **`2D Lighting & Normal Map`**, select **Godot / OpenGL (+Y)** or **DirectX (-Y)**, choose a **Bevel Profile** (`Spherical Dome`, `Pillowed`, `Chamfer`, `Crisp Step`), and dial **Bevel Radius**, **Bevel Weight**, and **Surface Detail Weight**.
2. Move your cursor to aim the real-time WebGL2 **Blinn-Phong point light** (`Click to pin`, `Alt+Wheel` for Z height) and inspect **`Normal Map`**, **`Bevel Height`**, or **`Split Lit | Normal`**, then export aligned albedo + `_n.png`.

![Screen 4B — WebGL2 2D Lighting and Normal Map Generator](docs/demo/07-normal-map-lighting.png)

#### Rig Single-Sprite Idle, Sway & Recoil Loops via MLS Puppet Warp (Screen 4C)

1. Open **`Puppet Warp Animator`** and click to place **`Anchor`** (feet/root), **`Driver`** (torso/center), and **`Tip`** (head/weapon/cloak lag) pins (right-click cycles role).
2. Pick a **Loop Preset** (`Idle Breathe`, `Wind Sway`, `Float Bob`, `Slime Squash`, `Hit Recoil`), tune **Rigid / Similarity**, **Frames**, **Amplitude**, and **FPS** (plus optional **Re-Lock Pixel Polish**), and click **`Export Strip ZIP`** or leave rigged for **Atlas Packer**.

![Screen 4C — MLS Puppet-Warp 2D Micro-Animator](docs/demo/08-puppet-warp-animator.png)

#### Keyframe 2D OpenPose Cycles with Onion-Skinning & 2-Bone IK (Screen 4O)

1. Open **`Pose Rig`** on a `character` sprite and pick **`Run Cycle (6f)`**, **`Melee Slash (5f)`**, **`Jump Arc (4f)`**, or **`Idle Ready (4f)`**.
2. Enable **`2-Bone IK (Wrists / Ankles)`** and **Prev/Next** red/cyan onion-skinning, drag joints directly on canvas, choose **Offline Mock**, **Gemini**, **Antigravity Bridge**, or **ComfyUI ControlNet OpenPose**, and click **`Generate Sprite Cycle (AI)`**.
3. Re-roll outliers with per-frame **`↻`** and click **`Commit Clip to Active M25 Entity`** to populate your entity's `AnimationLibrary`.

#### Slice 2×2 / 1×4 Orthographic Turnaround Sheets into Linked Views (Screen 4H)

1. In **Sprite Studio**, set Sheet Mode to **`2x2`** or **`1x4`** and click **Generate**, then open **Post-Process** (`Turnaround Slicer`) where 4-connected BFS detects views off-thread.
2. Inspect **`Onion-Skin Stack`** and **`Turntable`** playback, optionally enable **Mirror East → West**, and click **`Commit 4 Linked Views`** under a shared `directionGroupId`.

![Screen 4H — Orthographic Turnaround Auto-Slicer and Onion-Skin Alignment](docs/demo/17-turnaround-sheet-slicer.png)

---

### Worlds, Terrain, UI Kits, Fonts & Shaders

#### Paint & Export Blob-47 / Wang-16 Auto-Tile Terrain Sets (Screen 4I)

1. Set **`Class` → `Tile / Terrain`** and open **`Auto-Tile`**, select **`Blob-47 (8×6)`** or **`Wang-16 (4×4)`**, pick an **Edge Treatment Style** + optional **Underlay Terrain Sprite**, and tune **SDF Transition Geometry**.
2. Paint-test live on the **`12×8` Paint Map**, click **`Save to Project`**, and export the packed sheet, Godot 4 `TileSet` `.tres`, and Tiled `.tsx`.

![Screen 4I — Blob-47 & Wang-16 Auto-Tile Terrain Generator](docs/demo/19-autotile-terrain-generator.png)

#### Heal Seamless Tiles & Build 9-Slice UI Panels (Screen 4D)

1. **`Seamless Tile (50% Wrap)`:** Toroidally wrap (`+⌊W/2⌋, +⌊H/2⌋`), mask the center cross seam, run seam inpaint, unwrap, and export wrapping PNG + toroidal `_n.png`.
2. **`9-Slice UI Panel`:** Click **`Auto-Detect Margins`** or drag cyan/magenta guides, audition buttons/sidebars/dialogs inside the **Live Stress-Test Matrix** (with bound Audio Foundry clicks), and export `_stylebox.tres` + Phaser/Pixi JSON.

![Screen 4D — Visual 9-Slice UI Panel Workshop](docs/demo/09-seamless-tile-and-9slice.png)

#### Build Matched Godot 4 `Theme` `.tres` UI Kits (`UI Kit` Tab)

1. Set **Asset Class** to **`UI Panel`** and open **`UI Kit`**.
2. Generate all 7 states (`normal`, `hover`, `pressed`, `disabled`, `panel_bg`, `bar_track`, `bar_fill`) procedurally (`$0`) or from a GenAI `#FF00FF` `4×2` sheet, pair an M24 Bitmap Font, click-test live button states + HP progress bars, and sync `<slug>_theme.tres` directly to `res://`.

#### Export Palette-Locked Bitmap Fonts & Damage Numerals (Screen 4M)

1. Open **`Bitmap Font`**, pick **`5×7 Pixel`** or uploaded **`.TTF / System`** glyphs, choose **`Damage (23)`** / **`HUD Upper`** / **`ASCII (95)`**, and dial **Integer Scale**, **OKLab Sel-Out**, **Shadow**, and palette-snapped vertical gradients.
2. Test animated **`Spawn Crit Pop`** readouts over game biomes and export Godot `.fnt` + Phaser/Pixi `.xml`.

![Screen 4M — Bitmap Font & Damage Numeral Workshop](docs/demo/23-bitmap-font-workshop.png)

#### Compose Seamless Parallax Backgrounds & Depth Tinting (Screen 4L)

1. Open **`Parallax BG`**, pick a **Biome Preset** (`Masovian Dusk Forest`, `Cyberpunk Rooftops`, `Volcanic Cavern`, `Pixel Meadow`) with **`3` or `4 Bands`**, and click **`Generate Matched Stack`** (with **`Master Ref`** lock).
2. Tune per-band **`Scroll Ratio`**, **`Depth Haze`**, **`Seam Blend Width`**, and **`1× Sprite Contrast`**, then export wrap-seamless PNGs + Godot `Parallax2D` `.tscn` / Phaser / Pixi manifests.

![Screen 4L — Parallax Background Compositor & Atmospheric Depth Tinter](docs/demo/22-parallax-background-workshop.png)

#### Bake Procedural 2D VFX Flipbooks & Particle Sheets (Screen 4K)

1. Set **`Class` → `VFX`**, open **`VFX Baker`**, pick an archetype (**`Sparks`**, **`Dust Puff`**, **`Smoke`**, **`Hit Ring`**, or **`Noise Dissolve`**), layout (`4×4`, `8×2`, `4×2`), and palette colors, and preview **`Live Flipbook`** vs **`Full Sheet`**.
2. Export `_vfx_sheet.png`, Godot `CanvasItemMaterial` `.tres` + `GPUParticles2D` `.tscn`, and PixiJS JSON.

![Screen 4K — Procedural 2D VFX Flipbook & Particle Sheet Baker](docs/demo/21-vfx-flipbook-baker.png)

#### Author Live Godot 4 `.gdshader` & `ShaderMaterial` `.tres` FX (Screen 4N)

1. Open **`Shader Studio`**, pick a curated preset (**`Hit Flash`**, **`Wind Sway`**, **`Metallic Sheen`**, **`Pixel Outline`**, **`Water Ripple`**) or generate a custom shader via Gemini BYOK / Antigravity Bridge / `$0.00` Mock.
2. Scrub auto-parsed uniforms (`hint_range`, `source_color`) at 60 FPS in WebGL2, inspect Godot 4 diagnostics, and save to attach `material = ExtResource(...)` automatically inside M25 entity prefabs.

![Screen 4N — Godot 4 Shader Studio Live Metallic Sheen & GLSL Source](docs/demo/26-godot-shader-studio.png)
![Screen 4N — Pixel Outline Shader & Serialized ShaderMaterial .tres Export](docs/demo/26b-shader-material-tres.png)

#### Create 8-Bit Indexed Palette-Swap & Multi-Faction GPU LUTs (Screen 4E) & Prototype `TileMapLayer` Rooms (Screen 4P)

1. **Palette-Swap & LUT (Screen 4E):** Quantize to an exact `R=G=B=index` map, click faction presets (`+Faction Red`, `+Toxic Slime`, `+Frozen`, `+Shadow Cursed`, `+Golden Rare`), scrub **OKLCH Ramps**, and export `_idx.png` + `_lut.png` + `.gdshader` + Pixi v8 Filter.
2. **Room Builder (Screen 4P):** Generate or paint `12–64 × 8–32` `TileMapLayer` (`tile_map_data`) rooms paired with your M20 TileSet, M23 Parallax backdrop, M25 Entities, and M67 multi-layer `extras`, then sync `levels/<slug>.tscn` directly to Godot.

![Screen 4E — Indexed Palette-Swap & Stacked LUT Workshop](docs/demo/10-palette-lut-workshop.png)

---

### Audio, Physics, Atlases & QA

#### Synthesize Procedural Foley & Google AI Game Audio (Screen 6)

1. Open **`Audio Foundry`**, pick a preset (`SFX`, `UI`, `VOICE`, `MUSIC`, `AMBIENCE`), generate via **`Local Procedural Synth ($0.00)`** or single-key Google AI (**Gemini Sprite-to-SFX**, **Lyria 3/3.5**, **Gemini 3.8 TTS**), and audition raw vs **`A/B: Processed DSP`**.
2. Enable silence trim, target **LUFS normalization**, loop crossfade, and **`1×` / `4×` / `6×` Anti-Repetition Variations**, then save WAV16s to the project for Sandbox, 9-Slice, and Entity Hub binding.

![Screen 6 — Google-First Client-Side Audio Foundry](docs/demo/14-audio-foundry-synth.png)

#### Turn Microphone Hums or WAV Sketches into Game Audio (Screen 6 · Mic Sketch)

1. Switch to **`Mic Sketch`**, hold **`R`** to record up to `10s` of hummed melodies/mouth foley (or drop a `.wav`), and inspect the **Vocal Pitch & Foley Ribbon** (`f0(t)`, RMS, BPM, detected key).
2. Click **`Laser / Pew ($0)`**, **`Engine Rev ($0)`**, **`Heavy Impact ($0)`**, **`Chiptune Hum ($0)`**, or Gemini/Lyria audio transformation routes, toggle **`A/B: Transformed Sound`**, and export WAV16 + `.audio.recipe.json`.

![Screen 6 · Mic Sketch — Hum-to-Sound Audio Sketching](docs/demo/15-hum-to-sound-mic-sketch.png)

#### Auto-Trace 2D Collision Hulls & Author Hitboxes/Hurtboxes (Screen 4G) & Mesh-Tracked Sockets (Screen 4J)

1. **Collider & Hitbox (Screen 4G):** Trace silhouettes with **`8-Vertex Box2D Safe`**, `RDP`, `AABB`, or `Capsule`, add **`+ Hurtbox`** / **`+ Hitbox`**, bind active attack frames (`F0..F5`), and export `_collider.tres` + `_matter.json`.
2. **Attachment Sockets (Screen 4J):** Place `hand_r`, `muzzle`, `exhaust`, or custom sockets bound via barycentric weights onto M9 MLS meshes so sockets track position & rotation across animation frames into Godot `Marker2D` / JSON manifests.

![Screen 4G — 2D Collision Hull, Hitbox & Hurtbox Editor](docs/demo/12-collider-hitbox-editor.png)
![Screen 4J — Named Attachment Sockets & Godot 4 Marker2D Exporter](docs/demo/20-attachment-sockets-editor.png)

#### Pack Multi-Engine Texture & Animation Atlases (Screen 5)

Select project sprites and Puppet-Warp loops in **`Atlas Packer`**, choose **Godot 4 `SpriteFrames`**, **Phaser 3**, and **PixiJS v8**, tune PoT/padding/extrude + lockstep `_n.png` normals, and export deduplicated `atlas_0.png` + engine manifests (`atlas_physics.json` included).

![Screen 5 — MaxRects Atlas Packer & Multi-Engine Exporter](docs/demo/13-maxrects-atlas-packer.png)

#### Audition `1×` Game Scale Biomes (Screen 4F), Project Audit Batch Runner & Vision QA (Screen 7)

1. **Game Sandbox (Screen 4F):** Inspect sprites at true `1×`–`4×` integer scale over scrolling procedural biomes with live Rec.709 **Perimeter Contrast**, `Value Check` / `Silhouette` lenses, `WASD` movement, hitstop (`H`), hit-flash, and bound SFX.
2. **Audit Matrix & Vision QA (Screen 7):** Check the `0–100` Readiness Score across sprites and audio, click **`Fix All Stale & Failing`** for `$0.00` atomic Dexie batch fixes with rollback, or run **`Run Visual QA Pass (AI)`** on `REF`-pinned paginated contact sheets to spot key-light/outline/silhouette issues and jump straight to fixes.

![Screen 4F — 1x Game Scale Sandbox & Biome Contrast Telemetry](docs/demo/11-game-scale-sandbox.png)
![Screen 7 — Project-Wide Asset Audit Matrix & Batch Recipe Runner](docs/demo/16-audit-matrix-and-batch-runner.png)

---

### Prefabs, Vault, Sharing & Studio UX

#### Assemble Godot 4 `.tscn` Prefabs, Prompt-to-Entity Director & Mini-Playtest Stage (`Entities`)

```mermaid
flowchart LR
  P["1. Single Entity Prompt<br/>(M26 Director)"] --> B["Sprite + Hull + Sockets<br/>SFX + Typed .gd Script"]
  B --> S["2. Author Shader FX<br/>(M27 Screen 4N WebGL2)"]
  S --> M[".gdshader + _mat.tres<br/>Saved to Sprite Node"]
  M --> G["3. Sync to Godot Pill<br/>(M25 SHA-256 Diff)"]
  G --> R["Godot 4 res:// Hot-Reload<br/>.tscn + .gd + _mat.tres + .png.import"]
```

1. **Entities (`New Entity` or `+ Prompt-to-Entity (AI)`):** Group sprites, normal maps, colliders/hitboxes, sockets, SFX, shaders, and typed Godot `4.3+` `.gd` controllers under one Entity Card, preview `.tscn`/`.gd`, and sync SHA-256 diffs via **`Bind Godot res://`** (`Sync ZIP` fallback outside Chromium).
2. **In-Browser Mini-Playtest Stage (`▶ Playtest`):** Feel-test `WASD`/jump/melee attack at 60 Hz (`H` debug overlay, hitstop, knockback, damage numerals, WAV SFX), tune physics/combat sliders, and click **`Apply Stats to Entity .gd`** before syncing.

![Screen 8 — Entity Hub & Live Godot 4 res:// Sync](docs/demo/24-entity-hub-godot-sync.png)
![Prompt-to-Entity Director Blueprint Review](docs/demo/25-prompt-to-entity-director.png)
![Entity Hub — Typed Godot 4.3+ GDScript Preview](docs/demo/25b-director-gdscript-preview.png)
![Entity Hub In-Browser Mini-Playtest Stage](docs/demo/30-mini-playtest-stage.png)

#### Vertical Slice Quick Wizard (`+ Vertical Slice`)

Click **`+ Vertical Slice`** from any screen to generate an Art Bible anchor, cast, auto-tiles, parallax, BMFont, `Theme` `.tres`, room, and `main.tscn` via an abort-safe resumable DAG with `#share=` export.

![Single-Prompt Vertical Slice Autopilot DAG](docs/demo/27-vertical-slice-autopilot.png)

#### Global Asset Vault, `#share=v1.` Links, Pack Feeds & WebRTC P2P (`Vault`)

```mermaid
flowchart LR
  R["Shader / VFX / Font / SFX Recipe"] -->|"zlib L9 + Base64URL (<= 8 KiB)"| H["#share=v1.... URL Fragment"]
  H -->|"Opened on GitHub Pages"| M["Shared Recipe Detected Modal<br/>Live WebGL2 / Canvas Re-Bake"]
  F["Static catalog.json + .nibgrid-pack.zip"] -->|"CORS Fetch + SHA-256 Verify"| P["Pack Feeds Tab<br/>1-Click Vault & Project Import"]
  Z["Portable .nibgrid.zip Snapshot"] -->|"16 KiB Chunks over WebRTC DataChannel"| Q["Peer Browser<br/>SHA-256 Verified Import"]
```

- **Global Asset Vault (`#/vault`):** Promote/import deduplicated sprites, shaders, fonts, VFX, SFX, and Art Bibles across projects and export/import SHA-256-verified `.nibgrid.zip` project snapshots (credentials stripped).
- **`#share=v1.` & Static Pack Feeds:** Share re-bakeable recipe URL fragments or import static `.nibgrid-pack.zip` catalogs (`packs/starter-catalog.json`).
- **WebRTC P2P Transfer (`Share via P2P`):** Stream multi-megabyte `.nibgrid.zip` snapshots browser-to-browser with `NIB-O1:` / `NIB-A1:` QR/SDP signaling and SHA-256 chunk verification.

#### Antigravity Loopback Bridge (`127.0.0.1:4188`) & Fast Studio UX

- **Antigravity Bridge:** Run `uv run .agents/skills/nibgrid/scripts/nibgrid_bridge.py` (`--mock` for offline testing), paste the `nbg_...` session token into **Provider Vault**, and enable stateful `interaction_id` chaining + Art Bible critique in the hosted PWA.
- **Studio UX:** Switch asset classes (`Character`, `Prop`, `Tile / Terrain`, `UI Panel`, `VFX`) to streamline inspector tabs (`+ Tools`), scrub numeric bars with `ScrubInput`, compare with `BeforeAfterWipe` (`\`), keep `1×` PiP Biome Contrast visible (`P`), press **`Cmd/Ctrl+K`** for global fuzzy command navigation, or drop `.png`/`.webp`/`.wav` files onto any edge.

![Studio UX — Neutral Chrome, Before/After Wipe, 1× PiP Biome & Command Palette](docs/demo/18-studio-ux-command-palette.png)

---

## Part 3: Engine Drop-In Integration Examples

### Godot 4 (`4.3+`)

Nibgrid exports Godot-native `.tres` resources (`AtlasTexture` / `SpriteFrames`, `StyleBoxTexture`, `ConvexPolygonShape2D` / `CapsuleShape2D`) and `canvas_item` `.gdshader` files with nearest filtering baked in:

1. **Animated SpriteFrames & Physics Shape:** Drop `atlas_0.png`, `atlas_0_n.png`, `atlas_frames.tres`, and `<slug>_collider.tres` into `res://assets/`, assign `atlas_frames.tres` to `AnimatedSprite2D.sprite_frames`, and `<slug>_collider.tres` to `CollisionShape2D.shape`.
2. **Normal-Mapped Sprite via `CanvasTexture`:** Assign diffuse `_png` + `_n.png` into `CanvasTexture` and set `texture_filter = TEXTURE_FILTER_NEAREST`.
3. **Runtime Palette-Swap Shader (`<slug>_lut.gdshader`):**
   ```gdscript
   @onready var mat := $Sprite2D.material as ShaderMaterial

   func set_faction(variant_idx: int) -> void:
       mat.set_shader_parameter("variant_index", variant_idx)

   func trigger_hit_flash() -> void:
       mat.set_shader_parameter("flash_amount", 1.0)
       create_tween().tween_property(mat, "shader_parameter/flash_amount", 0.0, 0.11)
   ```
4. **9-Slice UI Panel (`<slug>_stylebox.tres`):** Assign directly to `PanelContainer` or `Button` → `Theme Overrides` → `Styles`.
5. **Blob-47 / Wang-16 Terrain, Sockets, VFX & Parallax:** Drop `<slug>_tileset.tres` into `TileMapLayer.tile_set`, paste `Marker2D` socket blocks under your sprite, instance `<slug>_vfx_godot.tscn` (`GPUParticles2D`), or instance `<slug>_parallax.tscn` (`Parallax2D`).
6. **Bitmap Fonts (`<slug>.fnt` + `<slug>.png`):** Drop into `res://fonts/` (`Antialiasing = None`, `Texture Filter = Nearest`) and assign to `Label` / `RichTextLabel`.
7. **Live `res://` Entity Prefabs:** Bind your Godot root with **`Bind Godot res://`** and click **`Sync to Godot`** to write `.tscn`, `_frames.tres`, `_anims.tres` (`AnimationLibrary`), `_canvas.tres`, WAVs, and lossless `.png.import` sidecars for instant hot-reload.
8. **AI `canvas_item` Shaders (`<slug>.gdshader` + `<slug>_mat.tres`):** Automatically attached onto `AnimatedSprite2D.material` inside `<slug>.tscn` during sync.
9. **Complete `Theme` `.tres` UI Kits:** Assign `<slug>_theme.tres` to your root `Control` / `CanvasLayer` → **`Theme`**.
10. **Playable Multi-Layer Levels (`levels/<slug>.tscn`):** Editable `TileMapLayer` (`tile_map_data`), M23 `Parallax2D`, `PlayerSpawn`, clamped `Camera2D`, instanced M25 Entities, `DialogueNpc`, `stat_resource` bindings, and optional M67 `OneWayPlatforms` / `MovingPlatforms` / `Mechanisms` / `LightingZones`.
11. **Turnkey Single-Prompt Game (`main.tscn`):** Press **`F5`** in Godot `4.3+` to boot `TitleScreen`, `HudRoot` (`HpBar`, `MinimapPanel`, `DialogueBox`, `ControlsPromptLabel`), `InventoryPanel`, `QuestLogPanel`, `PauseMenu` / `OptionsMenu` (sliders, fullscreen, persistent `InputMap` remapping), `EventBus`, `WorldTransitionManager`, `DialogueRunner`, `SaveManager` v2, `InventoryQuestManager`, `MusicManager`, and `CutsceneRunner`.
12. **Autonomous Headless CI Verification & Release Export (`run_bot.gd` + `export_presets.cfg`):** Run `godot4 --headless --path . --script res://addons/nibgrid_autotest/run_bot.gd` locally (or inspect CI's `godot-headless-smoke` job) to verify scripts/rooms/systems and generate `playtest_report.json` alongside multi-platform `export_presets.cfg`.

### Phaser 3 (`3.60+`) + Matter.js

```ts
// 1. Preload packed Multiatlas, combined Matter PhysicsEditor JSON & Attachment Sockets
this.load.multiatlas('hero_atlas', 'assets/atlas.json', 'assets');
this.load.json('hero_physics', 'assets/atlas_physics.json');
this.load.json('hero_sockets', 'assets/cat-warrior_sockets.json');
this.load.tilemapTiledJSON('level_tileset', 'assets/moss-turf.tsx');

// 2. Spawn physics-backed sprite and sync a muzzle attachment per animation frame
const shapes = this.cache.json.get('hero_physics');
const sockets = this.cache.json.get('hero_sockets').sockets;
const hero = this.matter.add.sprite(240, 180, 'hero_atlas', 'cat_warrior_0', {
  shape: shapes.cat_warrior,
});
const frame0Muzzle = sockets.muzzle.frames[0];
const muzzleWorldX = hero.x + frame0Muzzle.x;
const muzzleWorldY = hero.y + frame0Muzzle.y;

// 3. Spawn horizontal-wrapping TileSprite bands from <slug>_parallax.json
const parallax = await (await fetch('assets/dusk-vista_parallax.json')).json();
const bgSprites = parallax.layers.map(
  (layer: {
    filename: string;
    width: number;
    height: number;
    yOffsetPx: number;
    phaser: { scrollFactorX: number };
  }) =>
    this.add
      .tileSprite(0, layer.yOffsetPx, this.scale.width, layer.height, layer.filename)
      .setOrigin(0, 0)
      .setScrollFactor(layer.phaser.scrollFactorX, 0),
);

// 4. Load AngelCode XML bitmap font for floating damage numerals
this.load.bitmapFont('crit_nums', 'assets/nibgrid-damage.png', 'assets/nibgrid-damage.xml');
this.add.bitmapText(hero.x, hero.y - 24, 'crit_nums', 'CRIT 128!').setOrigin(0.5);
```

### PixiJS v8

```ts
import { Assets, AnimatedSprite, BitmapText, NineSliceSprite, Texture, Rectangle } from 'pixi.js';
import { createPaletteSwapFilter } from './cat_warrior_lut_pixi';

// 1. Load packed PixiJS v8 JSON Hash atlas + animations
const sheet = await Assets.load('assets/atlas_pixi.json');
const runner = new AnimatedSprite(sheet.animations.idle_breathe);
runner.animationSpeed = 8 / 60;
runner.play();

// 2. Apply exported GPU Palette-Swap LUT filter
const lutTex = await Assets.load('assets/cat_warrior_lut.png');
runner.filters = [createPaletteSwapFilter(lutTex, 1)];

// 3. Track named attachment socket (`<slug>_sockets.json`) and trigger VFX flipbook (`_vfx_pixi.json`)
const socketSpec = await (await fetch('assets/cat-warrior_sockets.json')).json();
const vfxSpec = await (await fetch('assets/spark-burst_vfx_pixi.json')).json();
const vfxBase = await Assets.load(vfxSpec.texture);
const vfxFrames = vfxSpec.frames.map(
  (f: { x: number; y: number; w: number; h: number }) =>
    new Texture({ source: vfxBase.source, frame: new Rectangle(f.x, f.y, f.w, f.h) }),
);
const burst = new AnimatedSprite(vfxFrames);
burst.blendMode = vfxSpec.blendMode;
burst.animationSpeed = vfxSpec.fps / 60;
const handFrame = socketSpec.sockets.hand_r.frames[runner.currentFrame];
burst.position.set(runner.x + handFrame.x, runner.y + handFrame.y);
burst.rotation = handFrame.rotationRad;
burst.loop = false;
burst.play();

// 4. Responsive 9-Slice UI frame from <slug>_nineslice_pixi.json margins
const sliceMeta = await (await fetch('assets/panel_nineslice_pixi.json')).json();
const panel = new NineSliceSprite({
  texture: await Assets.load('assets/panel.png'),
  leftWidth: sliceMeta.leftWidth,
  topHeight: sliceMeta.topHeight,
  rightWidth: sliceMeta.rightWidth,
  bottomHeight: sliceMeta.bottomHeight,
  width: 320,
  height: 120,
});

// 5. Render pixel-crisp AngelCode bitmap font (`<slug>.fnt` or `.xml`)
await Assets.load('assets/nibgrid-damage.fnt');
const pop = new BitmapText({
  text: 'CRIT 128!',
  style: { fontFamily: 'nibgrid_damage' },
});
```

---

## Architecture Overview

- **Zero-Server Client Persistence, OPFS & Lossless Backup (`Dexie v14` + `Zod`):** Stores projects, Art Bibles, content-addressed `blobs` with orphan-free GC (`findOrphanBlobIds`), `spriteNodes`, `heroSheets` (turnaround packs + silhouette masks + embeddings), `entities`, `rooms`, `worldGraphs`, `gameDataRegistries`, `narrativeBundles`, `gameDesignSpecs`, `sliceJobs`, `agentCheckpoints`, `vaultMeta`, `vaultItems`, and persisted File System Access handles (`syncTargets`) locally. Includes Chromium OPFS incremental workspace export (`opfsWorkspace.ts` writing only changed files while preserving `scaffold-once` files), automatic `navigator.storage.persist()` + near-capacity quota warning banners (`storageHealth.ts`), lossless `.nibgrid.zip` snapshots (`projectSnapshot.ts`) + 1-click Local Folder & GitHub Contents API backup/restore (`projectBackup.ts`), `#share=v1.` URL recipes, static pack feeds, and WebRTC DataChannel transfers.
- **`ModelRouter` Package, Enforced Task Routing, VS Code Extension & Desktop Host (`HostAdapter`):** Defines and enforces the 10-task routing schema (`packages/model-router/`, `src/providers/taskRouter.ts`, `src/providers/costLedger.ts`) with offline mock fallback notices, per-task cost/latency ledger + project budget caps, and static CI guard (`scripts/verify-routing.ts`), alongside Custom Editors, Activity Bar views, 13 Studio tools, a 14-tool MCP server (`packages/vscode-extension/`), and a VSCodium-style desktop build (`desktop/`) enforced by `npm run verify:parity`.
- **Worker-Isolated 2D Pixel, Mesh & WebGL2 Engine (`src/processing/`, `src/workers/`):** Runs cutout, De-Mixel snapping, OKLab Sel-Out, Felzenszwalb–Huttenlocher EDT normal baking, MLS Puppet Warp, 2-bone IK OpenPose slicing, SDF Blob-47/Wang-16 composition, VFX FBM synthesis, parallax seam-wrapping, bitmap font packing, Marching Squares colliders, MaxRects atlasing, surgical `Mirror-X` / masked inpainting, and `canvas_item` `.gdshader` → GLSL ES 3.00 transpilation completely client-side.
- **Audio & Hum-to-Sound Pipeline (`src/audio/`, `src/domain/audioGameplay.ts`):** Combines a 3-layer procedural synthesizer, inline `AudioWorklet` mic pitch/contour extraction, and single-key Google AI routing (Gemini Sprite-to-SFX, Lyria 3/3.5, Gemini 3.8 TTS) with Worker silence trim, LUFS loudness normalization, loop crossfade, `1×`/`4×`/`6×` variations, **EventBus SFX signal bindings** (`jump`, `hit`, `pickup`, `death`, `boss_phase`, `ui_confirm`, `ability`, or explicit `unused`), and direct **Hum-to-Sound** deep links from every SFX item in the M76 Asset Needs checklist.
- **Guided Game Wizard, Style Health Dashboard, Persistent Readiness Score & Creator/Pro Disclosure (`src/domain/gameReadiness.ts`, `src/processing/styleHealth.ts`, `src/ui/wizard/GuidedGameWizard.tsx`, `src/ui/audit/StyleHealthDashboard.tsx`, `src/ui/export/GameReadinessCard.tsx`, `src/ui/inspector/workspaceTabs.ts`):** First-run 6-step **Guided Game Wizard** (`pitch -> style -> hero -> world -> playtest -> ship`) takes a fresh user from empty IndexedDB to a downloaded playable GameKit ZIP in `<= 15` clicks. Persists a 4-pillar **Game Readiness Score** (`Asset Coverage`, `Playtest Bot`, `Style Health`, `res:// Integrity`, reaching `100%` strictly when every gate passes with `0` placeholders and `0` broken `res://` refs) on the Project record, scores every project sprite deterministically across palette compliance, outline variance, tangent-normal light direction, and `1×` pixel grid alignment inside **Audit Matrix** with 1-click batch auto-fixes (`Palette Snap`, `De-Mixel`, `Re-Light`), ships 5 versioned (`1.0.0`) genre/style preset packs (`16-Bit Metroidvania`, `Cozy Pastel Farm`, `1-Bit Dungeon`, `Neon Cyber Shmup`, `HD Storybook Platformer`) in **Pack Feeds** with `#share=v1.` deep links, and enforces **Creator Mode** hiding **18** specialist workshops in `PostProcessInspector` while exposing contextual **Fix-It** deep links to each one.
- **Closed-Loop Godot `4.3+` Compiler, Composable Components & Multi-Biome Campaigns (`src/export/`, `src/sync/`, `src/domain/biomeExpansion.ts`, `src/processing/richPixelArt.ts`):** Assembles `project.godot`, `main.tscn`, `export_presets.cfg` (including a single-threaded no-COEP **Web** preset with `gl_compatibility` rendering), decoupled `EventBus.gd`, 12 composable component nodes + `BreakableCrateComponent.gd` + `WeatherAmbienceController.gd` + `data/loot_table.json` + `data/biomes.json` across 3-biome (`rain`, `spores`, `embers`) 6-room campaigns paired with `$0.00` multi-ramp palette-locked procedural art (`richPixelArt.ts`), modular abilities + routed `mechanics-coder` 3-attempt GDScript compile-repair synthesis (`directorMechanicsPipeline.ts` / `mechanicsCoderAdapter.ts` with deterministic Godot 4 fallback + `tests/abilities/test_*.tscn` self-tests), `BossController.gd`, `SceneMechanism.gd`, `InventoryQuestManager.gd`, `SfxManager.gd`, adaptive `MusicManager.gd` (`explore -> combat -> boss`), `CutsceneRunner.gd`, multi-slot `SaveManager.gd` v2, real `audio/sfx_*.wav` + `audio/music_*.wav` export, seeded `rogueliteRoomGenerator.ts` dungeons, and `SceneBlueprintV2` rooms across **7** unified genres verified by `validateGodotSceneGraph()` (`0 broken res:// refs`), `deriveAssetManifest()` + `runAssetManifestBatchFill()`, shared `FeelProfile` presets (`Tight`, `Floaty`, `Heavy`, `Mario`), `auditRoomReachability()`, token-paired Live Godot Link WebSocket bridge (`addons/nibgrid_link`), `scaffold-once` sync, `.nibgrid_sync_delta.json` back-sync, and in-studio **"Play here"** Web preview iframe (`WebPlayPreviewPanel.tsx`).
- **Input-Driven Headless Playtest, 1-Click 4-Platform Release & itch.io (`src/export/releasePipeline.ts`, `src/providers/githubReleaseTransport.ts`):** Bundles `addons/nibgrid_autotest/run_bot.gd` alongside per-room `bot_plans.json` to execute all 12 component self-tests plus any synthesized `tests/abilities/*.tscn` custom ability self-tests (`customAbilitySelfTests`), verify jump-apex parity (`jumpApexDeltaPx <= 2.0 px`), check player `AnimatedSprite2D` 7-clip coverage, drive live `EventBus` gameplay SFX (`jump`, `hit`, `pickup`, `death`, `boss_phase`) + adaptive `MusicManager` transitions (`explore -> combat -> boss`), and simulate scripted `Input.action_press` sequences + 8-way top-down steering / AI fallback at 60 Hz across all project rooms (`rooms_completed === rooms_total`), `audio_events`, `music_transitions`, failure PNG capture, and per-cell `heatmap`/`stuckCoords` inside real Godot `4.3` headless (`playtest_report.json` + 7-template `godot-template-matrix` + `--with-grappling-hook` CI check), exports and boots single-threaded HTML5/WASM builds in Playwright without COEP/COOP (`godot-web-export-smoke`), renders a Room Builder heatmap overlay with 1-click bridge/gap auto-fix + triage directives in **Ship to Godot**, rasterizes palette-locked Steam/itch.io capsule PNGs (`storefrontKitExporter.ts`), and dispatches `export-game.yml` with a Vault-stored GitHub PAT (or triggers local desktop Godot release via `HostAdapter`) to build all **4** target platforms (`Web`, `Windows Desktop`, `macOS`, `Linux/X11`) + `CHANGELOG.md` + `playtest_report.json` + itch.io `butler push --dry-run`/live channel upload (`godot-release-pipeline-smoke`).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for module-by-module design notes and [JOURNAL.md](JOURNAL.md) for the complete milestone log (Milestones 0–91).

---

## Known Limitations

- **Image/Text Capabilities Vary by OpenAI-Compatible Backend:** `OpenAiCompatibleProvider` supports `/v1/chat/completions` (text, JSON mode, vision, tool calls), `/v1/images/generations`, and `/v1/images/edits`, plus Vault presets for **Ollama**, **LM Studio**, **llama.cpp**, **OpenRouter**, **Groq**, and **OpenAI**. Local LLM servers without image endpoints can run Composer/text tasks, while sprite generation uses **Offline Mock**, **Gemini BYOK**, **Local ComfyUI**, **OpenAI Images**, or **Antigravity Bridge**.
- **Custom Ability Compile Check Requires Desktop/Live Link or CI:** When running strictly in a sandboxed browser without Live Godot Link connected (`ws://127.0.0.1:41789`), the 3-attempt mechanics compile-repair loop relies on static Godot 4.3+ GDScript syntax/autoload validation + deterministic fallback; full Godot engine bytecode compilation of custom abilities happens when Live Godot Link is paired or via headless Godot CLI / CI.
- **Playtest Bot Scope (Traversal & Bridge Repair):** `addons/nibgrid_autotest/run_bot.gd` executes scripted `Input.action_press` plans + goal-seeking AI fallback across `side-platformer` rooms and reliably catches unbeatable chasms (`stuckCoords` + failure screenshots + Room Builder 1-click bridge insertion), while multi-actor boss-combat strategy and puzzle switches remain basic goal/attack probes.
- **Folder Sync vs. Live Godot Link:** Direct disk folder sync and `.nibgrid_sync_delta.json` back-sync rely on the File System Access API (`window.showDirectoryPicker`) in Chromium browsers (Chrome, Edge, Brave), the extension, and desktop workbench, with `.zip` download fallback. Token-authenticated **Live Godot Link** (`ws://127.0.0.1:41789` via `addons/nibgrid_link`) works across Chromium, desktop, and extension without File System Access permissions once a Godot project containing `addons/nibgrid_link` is open.
- **Local Browser Persistence & Manual P2P Signalling:** Project assets and encrypted/plaintext keys live in browser IndexedDB + Chromium OPFS (protected via `navigator.storage.persist()` where granted and monitored for near-capacity quota warnings, with Local Folder & GitHub repo `.nibgrid.zip` backup/restore), while WebRTC P2P transfers require manual copy/paste `NIB-O1:` signalling with no TURN relay.

---

## Development, Verification & CI

```bash
npm run format:check
npm run typecheck
npm run lint
npm run verify:parity
npm run export:demo-godot -- /tmp/crimson-whisker-godot
npm run build:ext
npm run test:unit
npm run smoke:desktop
npm run test:e2e
python3 -m unittest tests/unit/test_nibgrid_bridge.py -v
npm run build
VITE_BASE_PATH=/nibgrid/ npm run build
```

| Workflow | Purpose |
| :--- | :--- |
| `.github/workflows/ci.yml` | Runs `verify` (lint with `max-lines: 1000`, typecheck, format check, parity gate, `122` unit test files / `429` unit tests, Python bridge tests, `103` Chromium Playwright E2E tests, GitHub Pages build) AND Godot `4.3-stable` headless smoke, 7-template matrix, web export, and 4-platform release pipeline checks. |
| `.github/workflows/capstone.yml` | Runs `capstone-e2e` (`tests/e2e/capstone-acceptance-e2e.spec.ts`: `$0.00` local Ollama + ComfyUI Frog Knight vs Crab King flow through Live Link `< 1s`, Feel `< 2s`, Web Preview `< 10s`, Storefront Kit, and `100%` Readiness) plus `capstone-godot-headless` (`Godot 4.3` `--import`, `--check-only`, `run_bot.gd`, 4-platform presets, and `butler push --dry-run`). |
| `.github/workflows/nightly-live-contracts.yml` | Runs daily live/stub provider contract verification (`scripts/run-live-provider-contracts.ts`) for `GeminiProvider` (`x-goog-api-key`, 0 `?key=`) and `ComfyUiProvider` (`/system_stats`) with `redactSecrets()`. |
| `.github/workflows/ci-parity.yml` | Verifies SemVer lockstep, telemetry disabled flags, desktop dry-run staging, `.vsix` verification, and PWA + E2E parity gates. |
| `.github/workflows/deploy.yml` | Builds and deploys the static PWA (`VITE_BASE_PATH=/nibgrid/`) to GitHub Pages. |
| `.github/workflows/export-game.yml` | Manual release workflow exporting the turnkey Godot `4.3+` game, running headless bot verification, and uploading packaged game + `playtest_report.json` build artifacts. |

---

## Browser Compatibility & Runtime Notes

- **Local Folder Sync (File System Access API):** Direct `Sync to Godot` (`window.showDirectoryPicker`) works natively in Chromium browsers (Chrome, Edge, Brave). Firefox and Safari automatically fall back to client-side `.zip` bundle downloads (`Download ZIP`).
- **Local AI Background Cutout (`@huggingface/transformers`):** Executes asynchronously inside a Dedicated Web Worker (`src/workers/postprocess.worker.ts`), preferring WebGPU with automatic single-threaded WASM fallback. No `Cross-Origin-Embedder-Policy: require-corp` header is emitted so browser-direct BYOK and local ComfyUI requests remain unblocked.
- **Zero-Server Credential Isolation & Vault Encryption:** API keys stored in **Provider Vault** remain exclusively inside browser-local IndexedDB (with optional WebCrypto `AES-256-GCM` + `PBKDF2-SHA256` passphrase encryption), are transmitted to Gemini solely via `x-goog-api-key` headers (never in URL query parameters), are guarded by a strict `Content-Security-Policy` `<meta>` tag in `index.html`, are automatically redacted from error banners and logs, and are never serialized into `asset.recipe.json` or `.nibgrid.zip` exports.
