# Football CV Service

Offline computer-vision worker that analyzes uploaded match footage and returns
tracking + tactical insights. This replaces the in-browser TensorFlow.js tracker
(which was capped by a generic COCO-SSD model and live-inference lag).

Full design: [`../docs/CV_ARCHITECTURE.md`](../docs/CV_ARCHITECTURE.md).

## What's here

A **runnable FastAPI skeleton** with the full pipeline structured as stage
modules. It boots and serves the job API with only the lightweight deps, and
**degrades honestly**: without model weights it returns valid, empty results
(`models_ready: false`) so the whole stack (Node API → DB → frontend) can be
wired end-to-end before any GPU work. Drop in weights + install the CV deps and
each stage does real inference.

```
app/
  main.py              FastAPI app — /health, /jobs, /jobs/{id}, /jobs/{id}/result
  jobs.py              in-memory job store + background runner
  config.py            env-driven settings (fps, device, weight paths)
  pipeline/
    runner.py          orchestrates all stages → AnalysisResult
    detection.py       YOLOv8 player/ref detection
    tracking.py        ByteTrack multi-object tracking
    teams.py           SigLIP → UMAP → KMeans team classification
    pitch.py           pitch keypoints + homography (real pitch coords)
    events.py          rules-based event detection
    schema.py          pydantic result models (the frontend contract)
models/                trained weights go here (gitignored)
```

## Run the skeleton (no GPU, no ML deps)

```bash
cd cv-service
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --port 8000 --reload
```

Smoke test:

```bash
curl localhost:8000/health
# {"ok":true,"models_ready":false,"device":"cpu","sample_fps":5.0}

curl -X POST localhost:8000/jobs \
  -H 'content-type: application/json' \
  -d '{"video_id":"demo","video_path":"/path/to/match.mp4"}'
# {"job_id":"…","status":"queued"}   → poll GET /jobs/{id}, then /jobs/{id}/result
```

## Enable real inference

1. Install the ML stack (GPU machine recommended):
   ```bash
   pip install -r requirements-cv.txt
   ```
2. Obtain/train weights into `models/` (`players.pt`, `ball.pt`, `pitch.pt`).
   See [CV_ARCHITECTURE.md §4](../docs/CV_ARCHITECTURE.md) — all datasets are
   public (Roboflow, SoccerNet, DFL Bundesliga); ~1 GPU-day to fine-tune.
3. Point the service at a GPU: `CV_DEVICE=cuda` (or `mps` on Apple Silicon).

## Configuration (env vars)

| Var | Default | Meaning |
|-----|---------|---------|
| `CV_SAMPLE_FPS` | `5` | frames/sec sampled for analysis |
| `CV_DEVICE` | `cpu` | `cuda` \| `mps` \| `cpu` |
| `CV_MIN_CONFIDENCE` | `0.4` | detection score threshold |
| `CV_PLAYERS_WEIGHTS` | `players.pt` | filename in `models/` |
| `CV_BALL_WEIGHTS` | `ball.pt` | filename in `models/` |
| `CV_PITCH_WEIGHTS` | `pitch.pt` | filename in `models/` |

## How the Node backend drives this

The Node API (`../server`) is the only caller: on `POST /api/videos/:id/analyze`
it calls this service's `POST /jobs`, polls `/jobs/{id}`, and stores the final
`/jobs/{id}/result` into the `analysis_results` table. The frontend never calls
this service directly. See CV_ARCHITECTURE.md §5–6 for the Node-side schema and
endpoints (specified; not yet wired).
