# Oryven Showcase Trailer Pipeline (`tools/showcase/`)

Reproducible capture, compositing, captioning, and audio mastering pipeline for the official Oryven product showcase trailer (`1920×1080`, `60 fps`, `58.0s`).

## Prerequisites

- Running local or staging Oryven demo stack on `develop` (`infrastructure/demo/docker-compose.demo.yml`, e.g. `http://127.0.0.1:8091`) with fake seed data only.
- Node.js (with `@playwright/test` installed in workspace `apps/web/node_modules`).
- Python 3.11+ with `Pillow` and `numpy`.
- `ffmpeg` and `ffprobe` on `PATH`.

## Re-rendering After UI Changes

```powershell
# Windows (PowerShell) — full recapture + render
powershell -ExecutionPolicy Bypass -File .\tools\showcase\run.ps1 -Url "http://127.0.0.1:8091"

# Re-render video/audio/captions without re-recording browser scenes:
powershell -ExecutionPolicy Bypass -File .\tools\showcase\run.ps1 -SkipCapture

# Selective recapture of a single scene (e.g. mobile iPhone segment) + fast mobile patch:
node tools/showcase/capture.cjs --url http://127.0.0.1:8091 --only 07_mobile
python -u tools/showcase/render.py --patch-mobile
```

```bash
# macOS / Linux
bash tools/showcase/run.sh http://127.0.0.1:8091
```

## Outputs

Published repository deliverables live in `docs/assets/showcase/`:

- `docs/assets/showcase/oryven-showcase-trailer.mp4` — Master H.264/AAC MP4 (`1920×1080`, `60 fps`, `yuv420p`, `58.000s`, `-14.20 LUFS`, true peak `-1.19 dBTP`).
- `docs/assets/showcase/oryven-showcase-poster.png` — Standalone `1920×1080` poster frame (identical to the End Card: Oryven logo, `Self-host now`, and `Docker-ready. Your data stays yours.`, with no captions).
- `docs/assets/showcase/oryven-showcase-trailer.srt` — Word/phrase-synced English subtitles (9 cues).

Local render outputs are written to `tools/showcase/output/` _(gitignored)_, including `ffprobe.json` and `qa_frames/` (frames extracted every `0.5s` plus numbered contact sheets for visual QA). After re-rendering and verifying QA frames, copy the updated MP4, poster PNG, and `.srt` to `docs/assets/showcase/`.

## Voice Engine, Typography & Music Licences

- **Voiceover**: Generated via **ElevenLabs** (`model_id: eleven_v4`), voice **Christian — Warm Charismatic Commercial** (`voice_id: VcxG3gS9LOeusVhjV6fs`), with native per-word timestamps saved in `tools/showcase/assets/voiceover_words.json`. The closing line (`tools/showcase/assets/voiceover_closing.mp3` + `voiceover_closing_words.json`) uses phonetic spelling `"Oh-rye-ven"` (`/ˈɔːɹaɪvən/`) for accurate brand pronunciation while captions always display `Oryven`.
- **Music**: **"Cloud Dancer"** by **Kevin MacLeod** ([incompetech.com](https://incompetech.com/music/royalty-free/mp3-royaltyfree/Cloud%20Dancer.mp3)), licensed under **Creative Commons: By Attribution 4.0 License (CC BY 4.0)** — <https://creativecommons.org/licenses/by/4.0/>. Mixed under the voiceover with FFmpeg `sidechaincompress` ducking and mastered with two-pass EBU R128 `loudnorm` (`I=-14.0 LUFS`, `TP=-1.2 dBTP`).
- **Typography**: **DM Sans** (SIL Open Font License 1.1), matching Oryven's self-hosted web font (`apps/web/public/fonts/OFL.txt`).

## Privacy & Plugin Compliance

- Runs strictly against isolated ephemeral demo sessions (`POST /api/v1/demo/session`, `persona: "alex"`, `role: "USER"`).
- No real user accounts, emails, domains, API keys, credentials, `demo-seed` labels, or private notes appear in any frame.
- Only the four official public Oryven plugins are shown: **Wrapped**, **ICS Calendar**, **Discord**, and **Watch Providers**.
