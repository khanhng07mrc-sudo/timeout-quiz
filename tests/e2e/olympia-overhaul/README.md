# Olympia Mode Overhaul E2E & Visual Verification Suite (`tests/e2e/olympia-overhaul`)

Opaque-box, requirement-driven Node ESM (`v24.15.0`) + Puppeteer/Edge WebGL verification suite covering Requirements **R1–R4** and Features **F1–F15** from `PROJECT.md` & `TEST_INFRA.md`.

## Directory Structure

- `run-all.mjs` — Main CLI runner (`--tier`, `--url`, `--port`, `--mode`, `--api-only`, `--skip-browser`, `--strict-gemini`, `--screenshots-dir`, `--report-out`, `--dry-run`)
- `lib/harness.mjs` — Shared HTTP, Socket.IO `/olympia`, Edge WebGL, `BroadcastChannel` spy, rAF telemetry sampler, CDP PNG screenshot capture, inline PNG/SVG question bank builder, and pure schema/geometry/telemetry validators
- `lib/helpers.test.mjs` — Offline `node:test` unit suite testing pure validators, telemetry analyzers, question bank invariants, and Tier 1–4 catalog coverage
- `tier1-features.mjs` — Tier 1 Feature Coverage (`23` cases; `>= 5` per R1–R4)
- `tier2-boundaries.mjs` — Tier 2 Boundary & Corner Cases (`20` cases; `>= 5` per R1–R4)
- `tier3-combinations.mjs` — Tier 3 Cross-Feature Pairwise Combinations (`16` cases; `>= 15`)
- `tier4-e2e-match.mjs` — Tier 4 Real-World Application Scenarios & R4 Visual Proof Capture (`8` scenarios; `>= 7`)

## Quick Start

### 1. Offline Dry-Run & Unit Test Gate (No Build / No Server)

Syntax-checks every `.mjs` file (`node --check`), verifies Tier 1–4 catalog exports and `F1–F15` / `R1–R4` coverage thresholds, checks `git diff -- AGENTS.md` is clean, and executes `node --test tests/e2e/olympia-overhaul/lib/helpers.test.mjs`:

```bash
node tests/e2e/olympia-overhaul/run-all.mjs --dry-run
```

### 2. Full Live Run Against Built Production Server (`server.js`)

Build first (`npm run build`), then run Tiers 1–4 with automatic local server spawn on port `3110` and Edge WebGL visual proof capture:

```bash
node tests/e2e/olympia-overhaul/run-all.mjs --mode=prod --port=3110
```

### 3. Attach to an Already-Running Server

```bash
node tests/e2e/olympia-overhaul/run-all.mjs --url=http://127.0.0.1:3000 --tier=1,2,3,4
```

### 4. API & Socket-Only Mode (No Browser)

```bash
node tests/e2e/olympia-overhaul/run-all.mjs --url=http://127.0.0.1:3000 --api-only
```

## CLI Flags

| Flag | Default | Description |
|---|---|---|
| `--tier=1,2,3,4` | `1,2,3,4` | Comma-separated tiers (`1`–`4` or `all`) |
| `--url=<url>` | *(spawn local)* | Attach to an already-running server (`OLYMPIA_E2E_BASE_URL` env also supported) |
| `--port=<port>` | `3110` | Port used when spawning local `server.js` (`--mode=prod`) or `server.ts` (`--mode=dev`) |
| `--mode=prod\|dev` | `prod` | Spawn `node --max-old-space-size=384 server.js` or `npx tsx server.ts` |
| `--api-only` / `--skip-browser` | `false` | Skip launching Edge/Chrome and run HTTP + Socket.IO checks only |
| `--strict-gemini` | `false` | Fail if `GEMINI_API_KEY` is missing instead of accepting `{ fallback: true, reason: "no_api_key" }` |
| `--screenshots-dir=<dir>` | `scratch/e2e-olympia-overhaul` | Output directory for R4 visual proof PNGs & `manifest.json` |
| `--report-out=<path>` | `<screenshots-dir>/report.json` | Path to write the JSON execution report |
| `--headless=true\|false` | `true` | Run Edge/Chrome headless (`true`) or visible (`false`) |
| `--dry-run` | `false` | Offline syntax, catalog, `AGENTS.md` diff, and `helpers.test.mjs` verification |

## R4 Screenshot Checklist (`<screenshots-dir>/manifest.json`)

Tier 4 captures 11 `1920x1080` PNG screenshots via CDP `Page.captureScreenshot` (anchored off `timerStartedAt`) and validates PNG magic bytes, size `> 15KB`, and non-black luminance (`visual-parity.mjs:analyzeRegions`):

1. `phase1_0.5s.png` — Về Đích Phase 1 start (`0.5s`), front-right wide pan past laurel wreath (Reference Screenshots 1–5)
2. `phase1_2.0s.png` — Về Đích Phase 1 (`2.0s`), laurel wreath foreground sweep (Reference Screenshots 1–5)
3. `phase1_4.0s.png` — Về Đích Phase 1 (`4.0s`), mid-pan (Reference Screenshots 1–5)
4. `phase1_6.5s.png` — Về Đích Phase 1 (`6.5s`), end of wide pan right before `7.0s` cut (Reference Screenshots 1–5)
5. `phase2_7.5s.png` — Về Đích Phase 2 (`7.5s`), immediately after single cut to `CAM 17` contestant zoom-in (Reference Screenshots 6–7)
6. `phase2_11.0s.png` — Về Đích Phase 2 (`11.0s`), smooth `CAM 17` zoom-in with zero mid-countdown cuts (Reference Screenshots 6–7)
7. `phase2_14.0s.png` — Về Đích Phase 2 (`14.0s`), end of countdown zoom-in (Reference Screenshots 6–7)
8. `hope_star_v3.png` — `v3_arrow` Star of Hope positioned near outer right edge of lower-third box (improved over Reference Screenshot 8)
9. `hope_star_classic.png` — `o26_classic` Star of Hope positioned near outer right edge of Classic question box (improved over Reference Screenshot 8)
10. `playerpad_media_sandbox.png` — Enlarged inline image frame inside Sandbox `embedded={true}` PlayerPad
11. `playerpad_lightbox_sandbox.png` — Unclipped full-viewport Portal click-to-zoom lightbox in Sandbox

## Pass / Fail Semantics

- **Exit code `0`**: All selected tiers pass with `0` failed cases, `0` uncaught `pageerror`, `0` HTTP `>= 500` responses, valid non-black visual captures, and JSON report written cleanly.
- **Exit code `1`**: Any assertion failure, runtime error, HTTP `5xx`, invalid/blank PNG capture, or server startup/cleanup failure.
- **Skipped cases**: Browser-only cases report `SKIP` when `--api-only` / `--skip-browser` is passed.
