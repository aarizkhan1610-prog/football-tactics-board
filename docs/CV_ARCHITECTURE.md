# Computer-Vision Backend Architecture

Status: **implemented** through stage 8, running on `players.pt` and `pitch.pt`.
This document describes the offline CV pipeline that replaced the in-browser
TensorFlow.js tracker; the service lives in [`../cv-service/`](../cv-service/).
Model weights are a GPU workflow and are **not** in the repo — §4 explains how
to obtain or train them.

---

## 1. Why offline, not in-browser

The current tracker runs COCO-SSD in the browser on every played frame. Two
hard ceilings make that a dead end for real analysis:

1. **Model quality.** COCO-SSD is a generic 80-class detector. It was never
   trained on broadcast football and cannot reliably separate players from
   crowd/advertising, nor detect the ball. The proven football stack (YOLOv8
   fine-tuned on football data + SigLIP team embeddings + pitch homography)
   is a Python/GPU stack that does not run in TensorFlow.js.
2. **Latency.** Real tracking + team classification + homography per frame is
   far too heavy to run live in a browser tab without dropping frames.

The fix is the same pattern the professional tools use: **analysis is a
processing step, not a live overlay.** A coach uploads footage; a worker
processes it once on a GPU; the frontend then renders *pre-computed* results
(tracks, team labels, a top-down radar, auto-detected events) smoothly with
zero inference on the client.

---

## 2. System topology

```
┌──────────────┐   HTTP    ┌─────────────────┐   shared    ┌──────────────────┐
│   Frontend   │◄────────► │  Node API (:4000)│   volume    │  Python CV svc    │
│ (React/Vite) │  /api/... │  Express+SQLite  │◄──────────► │  (:8000, FastAPI) │
└──────────────┘           └─────────────────┘  storage/    └──────────────────┘
      ▲                            │  ▲                              │
      │  renders results           │  │ enqueue job / poll status    │ GPU inference
      └── radar, tracks, events ───┘  └── writes analysis JSON ───────┘
```

- **Frontend** never talks to the CV service directly. It uploads/reads videos
  and analysis through the existing Node API, so there's one origin and one
  auth surface.
- **Node API** owns the DB and the `storage/` folder (already does, see
  `server/index.js`). It gains a jobs table + a thin proxy that hands work to
  the Python service and stores results.
- **Python CV service** is a stateless worker. It reads a video file by path
  from the shared `storage/` volume, runs the pipeline, and returns a JSON
  result document. It holds the models in GPU memory between jobs.

Keeping the CV service separate means it can be scaled or GPU-scheduled
independently, and the Node/React side stays a plain web app.

---

## 3. The pipeline (per uploaded match)

Reference implementation: [`roboflow/sports`](https://github.com/roboflow/sports).
Each stage is a module in `cv-service/pipeline/`.

| # | Stage | Model / method | Output |
|---|-------|----------------|--------|
| 1 | **Frame sampling** | decode at N fps (e.g. 5 fps, not 25) | frames |
| 1b | **Shot gating** | keep frames with a homography **and** ≥6 players | live play only, no replays/close-ups |
| 2 | **Player/ref detection** | YOLOv8 fine-tuned on football | boxes: player, goalkeeper, referee |
| 3 | **Ball detection** | *separate* YOLOv8 trained only on the ball | ball box (small, fast object) |
| 4 | **Tracking** | ByteTrack over stage-2 boxes | stable `track_id` per player across frames |
| 5 | **Team classification** | SigLIP crop embeddings → UMAP → KMeans(2) | team label per track |
| 6 | **Pitch keypoints** | YOLOv8-pose on field landmarks | pitch line/corner keypoints |
| 7 | **Homography** | solve H from keypoints → pitch model | broadcast px → real pitch coords |
| 8 | **Event detection** | rules over tracks+ball+positions | turnovers, shots, pressing, etc. |
| 9 | **Aggregation** | reduce per-frame data | heatmaps, avg positions, summary |

Stages 6–7 are what produce **real pitch coordinates** and the top-down radar,
removing the "screen-space only, not calibrated" caveat the current tool carries.

---

## 4. Datasets & training effort

Nothing is trained from scratch — every model is a fine-tune of pretrained
weights. Public data covers all of it.

| Model | Dataset | Effort (published numbers) |
|-------|---------|----------------------------|
| Player/ref YOLOv8 | [Roboflow football-players-detection](https://universe.roboflow.com/roboflow-jvuqo/football-players-detection-3zvbc) (663 labeled imgs, 4 classes) + [SoccerNet-Tracking](https://arxiv.org/abs/2204.06918) | ~1,300–1,700 frames, ~20 epochs, ~1–3 h on one GPU |
| Ball YOLOv8 | same, ball class only (or SoccerNet ball) | similar, separate run |
| Pitch keypoints | Roboflow pitch-keypoint dataset (from `roboflow/sports`) | ~1–2 h on one GPU |
| Team classification | **no training** — SigLIP is used zero-shot; KMeans fits per match at inference | none |
| Event rules | **no training** — heuristics over tracks/positions | none |

Source footage for building/extending datasets: the
[DFL Bundesliga Data Shootout](https://www.kaggle.com/competitions/dfl-bundesliga-data-shootout)
(Bundesliga clips + full matches with event labels). Realistic total to get a
solid first pipeline: **~1 GPU-day** of fine-tuning plus integration, using
rented GPU (Colab/Lambda/RunPod). No proprietary data or licenses required.

---

## 5. Data model additions (Node/SQLite)

One table alongside the existing `videos` table (`server/db.js`):

```sql
CREATE TABLE analysis_jobs (
  id            TEXT PRIMARY KEY,
  video_id      TEXT NOT NULL,
  status        TEXT NOT NULL,       -- queued | running | done | error
  progress      REAL NOT NULL DEFAULT 0,   -- 0..1
  error         TEXT,
  summary_json  TEXT,                -- the whole result document, once done
  created_at    TEXT NOT NULL,
  finished_at   TEXT
);
```

The result document is small enough to live on the job row; a video's current
analysis is simply its most recent job. Per-frame tracks are not (thousands of
frames × ~22 boxes), so the CV service writes them to `<video>.tracks.json` in
the shared `storage/` folder and the result references it by name.

A job is driven by an in-process poll loop in the Node API, which dies with the
process — so on boot, `failStaleJobs()` marks any job still `queued`/`running`
as failed rather than leaving the frontend waiting on a job nobody is running.

---

## 6. Job lifecycle & API contract

New Node endpoints (proxying to the Python service):

```
POST   /api/videos/:id/analyze   → create job, enqueue, returns the job
GET    /api/videos/:id/analysis  → job status + (when done) the result document
GET    /api/videos/:id/tracks    → per-frame tracks (served from disk)
```

Python service endpoints (internal, called by Node):

```
POST   /jobs         { videoPath, fps }      → { jobId }
GET    /jobs/:id                              → { status, progress }
GET    /jobs/:id/result                       → full result JSON
```

Flow:
1. Frontend `POST /api/videos/:id/analyze`. Node inserts an `analysis_jobs`
   row (`queued`), calls the Python service `POST /jobs` with the file path.
2. Python worker runs the pipeline, updating `progress`. Node polls (or the
   worker calls back) and mirrors status into `analysis_jobs`.
3. On completion Node stores `summary_json` + writes the tracks file, marks the
   job `done`.
4. Frontend polls `GET /api/videos/:id/analysis`; when `done`, it renders.

The frontend shows a per-video state: *Not analyzed → Analyzing (progress) →
Analyzed*. This is a new column in the Match Library UI.

---

## 7. Result JSON (what the frontend renders)

```jsonc
{
  "videoId": "…",
  "fps": 5,
  "durationSeconds": 5400,
  "teams": {
    "A": { "color": "#c8102e", "label": "Team A" },
    "B": { "color": "#ffffff", "label": "Team B" }
  },
  "summary": {
    "possessionPct": { "A": 54, "B": 46 },
    "avgPositions": { "A": [[x,y], …], "B": [[x,y], …] },  // pitch coords 0..1
    "heatmapA": [[…]], "heatmapB": [[…]],                    // grid of densities
    "events": [
      { "t": 132.4, "type": "turnover", "team": "B", "pitchXY": [0.61, 0.28] },
      { "t": 210.0, "type": "shot",     "team": "A", "pitchXY": [0.90, 0.50] },
      { "t": 305.5, "type": "high_press","team": "A" }
    ]
  },
  "tracksPath": "storage/<video>.tracks.json"   // [{t, tracks:[{id,team,xy,pitchXY}]}]
}
```

The frontend maps this onto surfaces it already has:
- **`events[]` → the new EventTimeline** as markers (same component built in the
  UI redesign — auto-detected events sit alongside manually tagged moments).
- **`heatmap*` → the existing Heatmap component**, now in real pitch coords.
- **`avgPositions` / `tracksPath` → a top-down radar view** (a new surface next
  to the video).

---

## 8. Deployment / GPU notes

- **Dev:** run the Python service locally; CPU works for smoke tests but real
  throughput needs an NVIDIA GPU (CUDA). On Apple Silicon, `ultralytics` runs
  on MPS for detection but ByteTrack/SigLIP throughput is modest — fine for
  short clips, slow for full matches.
- **Prod:** containerize the CV service (CUDA base image), run it on a GPU
  host/instance; the Node API and frontend stay on cheap CPU hosting. The two
  share the `storage/` volume (or swap to S3-style object storage with the
  worker pulling by key).
- **Throughput:** at 5 fps sampling, a 90-minute match ≈ 27k frames. On a
  single modern GPU the full pipeline runs at faster-than-real-time, so a match
  processes in well under its runtime. Sampling fps is the main quality/speed
  knob.

---

## 9. Phased rollout

1. **P1 — detection + tracking + teams (no pitch).** ✅ Stages 1–5, 8(partial),
   9. Boxes, stable IDs, team labels, screen-space heatmaps, ball-free events.
2. **P2 — pitch calibration.** ✅ Stages 6–7 → real pitch coordinates, the radar
   view, geometrically meaningful heatmaps, and physical metrics.
3. **P3 — richer events.** Passes, pressing intensity, defensive line height,
   from calibrated tracks. Blocked on track quality more than on the rules: at
   5 fps ByteTrack's IoU association churns ids (tens of ids for one spell of
   play), so per-player series are fragmented. Tracking in pitch space, or
   sampling faster for the association step, is the prerequisite.

Each phase is independently shippable and renders through UI surfaces that
already exist (timeline, heatmap) or one new one (radar).
