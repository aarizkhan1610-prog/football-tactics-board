# Football Tactics Board

A video analysis board for football coaches. Load match footage, run it through
an offline computer-vision pipeline, and review the result alongside the video:
a top-down radar of tracked players, pitch-calibrated heatmaps, auto-detected
tactical events, and physical metrics — plus freehand drawing over the frame,
tagged key moments on a timeline, and highlight-reel export.

## Running it

Three processes. Each reads its config from the environment; the defaults below
are what they use with nothing set.

**Frontend** (Vite, port 5173):

```bash
npm install && npm run dev
```

`VITE_API_BASE_URL` points at the API (default `http://localhost:4000`).
`VITE_API_FOOTBALL_KEY` enables live squad data from API-Football; without it the
app falls back to bundled sample squads. Put both in `.env.local`.

**API** (Express + SQLite, port 4000) — owns the video library, the uploaded
files, and the analysis jobs:

```bash
cd server && npm install && npm run dev
```

`PORT`, `CV_SERVICE_URL` (default `http://localhost:8000`), `FFMPEG_PATH`.
Highlight export shells out to `ffmpeg`, so it needs one on `PATH`.

**CV service** (FastAPI, port 8000) — analyzes footage on request:

```bash
cd cv-service
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --port 8000
```

That much boots the job API and returns valid empty results. Real inference also
needs `pip install -r requirements-cv.txt` and model weights in
`cv-service/models/` (`players.pt`, `pitch.pt`, optionally `ball.pt`) — see
[cv-service/README.md](cv-service/README.md) for where those come from.
`CV_DEVICE` (`cpu`, `cuda`, `mps`) and `CV_SAMPLE_FPS` are the main knobs.

## Tests

```bash
npm test                                    # insight and metric derivations
cd cv-service && .venv/bin/python -m pytest  # pitch geometry, event rules
```

Both suites cover the pure stages only, so neither needs model weights.

## How analysis works

Analysis is a processing step, not a live overlay: the browser runs no
inference. A coach uploads footage, the API hands the file path to the CV
service, and the frontend renders the pre-computed result. Broadcast footage
mixes live play with replays, close-ups and crowd shots, so the pipeline keeps
only frames where it can both read the field lines and see enough players —
every figure in the UI is over those frames alone.

The pipeline, the result contract, and the training workflow are documented in
[docs/CV_ARCHITECTURE.md](docs/CV_ARCHITECTURE.md).
