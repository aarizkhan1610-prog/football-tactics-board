# Training the CV models

Fine-tune the three YOLOv8 models the pipeline uses and install them into
[`../models/`](../models/). Background + the full pipeline design:
[`../../docs/CV_ARCHITECTURE.md`](../../docs/CV_ARCHITECTURE.md).

| Model | File produced | What it does |
|-------|---------------|--------------|
| Players | `models/players.pt` | detects player / goalkeeper / referee |
| Ball | `models/ball.pt` | detects the ball (separate specialist model) |
| Pitch | `models/pitch.pt` | field keypoints → homography → radar |

You only need `players.pt` to light up detection, tracking, teams and heatmaps
(Phase 1). Ball + pitch are Phase 2/3.

## Two ways to run

### A) Colab (no local GPU) — recommended to start
Open [`train_players.ipynb`](train_players.ipynb) in
[Google Colab](https://colab.research.google.com/), set Runtime → GPU, paste a
free [Roboflow](https://roboflow.com) API key, and run all cells. It downloads
the dataset, fine-tunes, and lets you download `players.pt` to drop into
`cv-service/models/`.

### B) Local / rented GPU (CLI)
```bash
cd cv-service/training
pip install -r requirements-train.txt
export RF_KEY=your_roboflow_key

python train.py --preset players    # -> ../models/players.pt
python train.py --preset ball       # -> ../models/ball.pt
python train.py --preset pitch      # -> ../models/pitch.pt
```
`train.py` auto-detects your GPU (CUDA/MPS), downloads the Roboflow dataset,
fine-tunes, and copies the best checkpoint into `../models/`.

Useful flags: `--epochs 100`, `--batch 8` (if you hit VRAM limits),
`--base yolov8s.pt` (smaller/faster), `--data path/to/data.yaml` (use your own
already-downloaded dataset instead of Roboflow).

## After training
The CV service auto-detects the weights on its next start:
```bash
cd cv-service && source .venv/bin/activate && uvicorn app.main:app --port 8000
curl localhost:8000/health   # -> "models_ready": true
```
Then hit **Analyze** on a match in the app and it runs the real pipeline.

## Improving accuracy on your own footage
The public dataset is a solid start but generic. To sharpen it for your league:
1. Export a few hundred frames from your matches.
2. Auto-label them with your current `players.pt`, then hand-correct mistakes
   (Roboflow's annotator makes this fast — ~a few hours).
3. Merge into the dataset and re-run `train.py`. Repeat until it's clean.

This is the standard active-learning loop; each pass costs a few dollars of GPU
time and noticeably improves detection on your specific camera/kits.

## Notes on the presets
- **Ball** currently points at the same combined dataset — filter to the ball
  class or swap in a ball-specific dataset for best results (see the `note` the
  script prints).
- **Pitch** uses a pose (keypoint) base model and a field-detection dataset.
  Dataset version numbers in `train.py` may drift — check the dataset page on
  Roboflow Universe and bump the version if download fails.
