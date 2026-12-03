# Olympia TTS E2E Test Suite (`tests/e2e/olympia-tts`)

Opaque-box, requirement-driven End-to-End verification suite for the Olympia TTS production upgrade:
- **R1**: Faster default reading speeds (server `/api/olympia/tts` + client question/narration tempos) strictly faster than `c983038` baseline.
- **R2**: Male (`ngoc_huy`) / Female (`khanh_vy`) voice separation on VPS (distinct headers, distinct payloads, cache isolation, measured YIN F0 separation `>= 45 Hz`, zero synthesis disk writes).
- **R3**: Per-MC voice cloning (`/api/olympia/tts/voices` upload/list/stream/delete, Host/Admin auth, `TtsManagerModal` UI controls, and automatic fallback to default male/female voices on error or deletion).
- **R4**: Production deployment & live target verification (`TTS_E2E_BASE_URL` / `--url`).

## Directory Structure

- `run-all.mjs` — CLI runner, target URL / local server lifecycle, `--dry-run` contract checker, and JSON report writer
- `lib/audio-probe.mjs` — Pure-JS MP3/WAV container validator, pipe-based `ffprobe`/`ffmpeg` PCM decoder (zero temp files), and Node YIN CMNDF fundamental frequency (F0) estimator
- `lib/baseline-c983038.json` — Recorded `c983038` durations, sizes, and F0 baselines (`VI-Q`, `VI-N`, `EN-Q`, `EN-N`, `VI-DEF`)
- `lib/harness.mjs` — HTTP, admin/hostKey auth, `/api/olympia/tts/voices` helpers, Socket.IO `/olympia` client, and `puppeteer-core` browser launcher
- `lib/tts-probes.mjs` — Browser `window` probe capturing `/api/olympia/tts` requests/headers, `speechSynthesis`, WebAudio/HTMLAudio, and `olympia:tts-speaker` events
- `tier1-features.mjs` & `tier1-upgrade.mjs` — Tier 1 feature verification (`>= 5` cases per feature; 83 total)
- `tier2-boundaries.mjs` & `tier2-upgrade.mjs` — Tier 2 boundary, validation, auth, fallback & concurrency cases (`>= 5` cases per feature; 60 total)
- `tier3-combinations.mjs` & `tier3-upgrade.mjs` — Tier 3 pairwise combinations & Puppeteer Host/Display UI flows (14 total)
- `tier4-e2e-match.mjs` & `tier4-upgrade.mjs` — Tier 4 full-match & live-target scenarios (11 total)

## Quick Start

### 1. Dry-Run / Static Contract Check (No Server Required)

Syntax-checks all `.mjs` files (`node --check`), verifies all Tier 1–4 catalogs cover `F1–F26` and `R1–R9`, confirms `AGENTS.md` is unmodified, and checks workspace readiness:

```bash
node tests/e2e/olympia-tts/run-all.mjs --dry-run
```

### 2. Against a Running Local Server (`http://127.0.0.1:3000`)

PowerShell:
```powershell
$env:TTS_E2E_BASE_URL = "http://127.0.0.1:3000"
node tests/e2e/olympia-tts/run-all.mjs --tier=1,2,3,4 --baseline-compare
```

Bash / Linux / macOS:
```bash
TTS_E2E_BASE_URL=http://127.0.0.1:3000 node tests/e2e/olympia-tts/run-all.mjs --tier=1,2,3,4 --baseline-compare
```

To spawn the built local `server.js` automatically on port `3105` (omitting `TTS_E2E_BASE_URL` and `--url`):
```bash
node tests/e2e/olympia-tts/run-all.mjs --mode=prod --port=3105 --baseline-compare
```

### 3. Against Live VPS (`https://quizorra.ddns.net`) — Headless / API-Only Mode

Runs all HTTP, Socket.IO, audio container/duration/`ffprobe`/`ffmpeg`/YIN F0, auth, and clone fallback checks without requiring local Chromium (browser-only UI cases are marked `SKIP`):

PowerShell:
```powershell
$env:TTS_E2E_BASE_URL = "https://quizorra.ddns.net"
node tests/e2e/olympia-tts/run-all.mjs --api-only --baseline-compare
```

Bash / Linux / macOS:
```bash
TTS_E2E_BASE_URL=https://quizorra.ddns.net node tests/e2e/olympia-tts/run-all.mjs --api-only --baseline-compare
```

You can also pass `--url=https://quizorra.ddns.net` directly instead of `TTS_E2E_BASE_URL`.

## CLI Options

| Flag / Env Var | Default | Description |
|---|---|---|
| `TTS_E2E_BASE_URL` / `--url=<url>` | *(spawn local server)* | Target server base URL (trailing slash stripped) |
| `--tier=1,2,3,4` | `1,2,3,4` | Comma-separated tiers to run (`1`..`4` or `all`) |
| `--api-only` / `--skip-browser` | `false` | Skip Chromium launch and run HTTP + Socket.IO + audio/F0 tests only |
| `--baseline-compare` | `false` | Print speedup table comparing live durations against `c983038` |
| `--dry-run` / `--static-only` | `false` | Run syntax + catalog coverage + `AGENTS.md` checks without a server |
| `--mode=prod\|dev` | `prod` | Local server mode when `--url` is omitted |
| `--port=<port>` | `3105` | Port for locally spawned server when `--url` is omitted |
| `--headless=true\|false` | `true` | Browser headless mode when running UI tests |
| `--report-out=<path>` | *(none)* | Write structured JSON test report to `<path>` |
| `--allow-offline-edge-tts` | `false` | Allow HTTP 503 `{ fallback: "webspeech" }` in legacy offline checks |
