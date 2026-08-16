#!/usr/bin/env python3
"""Fine-tune a YOLOv8 model for the football CV pipeline and install the weights.

One script trains all three models the pipeline needs — the only differences are
the dataset, the base model, and the task (detection vs pose). Examples:

  # Player / goalkeeper / referee detector -> models/players.pt
  python train.py --preset players --roboflow-api-key $RF_KEY

  # Ball-only detector -> models/ball.pt
  python train.py --preset ball --roboflow-api-key $RF_KEY

  # Pitch keypoint (pose) model -> models/pitch.pt
  python train.py --preset pitch --roboflow-api-key $RF_KEY

  # Use your own already-downloaded dataset instead of Roboflow:
  python train.py --preset players --data /path/to/data.yaml

Weights are copied into ../models/<name>.pt, which the CV service picks up
automatically (models_ready flips to true — no code change needed).
"""
from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODELS_DIR = HERE.parent / "models"

# Each preset points at a public Roboflow dataset and the right base model/task.
# workspace/project/version are the Roboflow Universe coordinates; update the
# version numbers to the latest on the dataset page if they've moved on.
PRESETS = {
    "players": {
        "output": "players.pt",
        "base": "yolov8m.pt",
        "task": "detect",
        "roboflow": ("roboflow-jvuqo", "football-players-detection-3zvbc", 1),
        "imgsz": 1280,
    },
    "ball": {
        "output": "ball.pt",
        "base": "yolov8m.pt",
        "task": "detect",
        "roboflow": ("roboflow-jvuqo", "football-ball-detection-rejhg", 1),
        "imgsz": 1280,
        "note": "Small, fast object — train at high imgsz; a dedicated ball dataset beats the ball class of a general model.",
    },
    "pitch": {
        "output": "pitch.pt",
        "base": "yolov8m-pose.pt",
        "task": "pose",
        "roboflow": ("roboflow-jvuqo", "football-field-detection-f07vi", 15),
        "imgsz": 1280,
    },
}


def pick_device() -> str:
    try:
        import torch

        if torch.cuda.is_available():
            return "0"
        if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            return "mps"
    except ImportError:
        pass
    return "cpu"


def resolve_dataset(preset: dict, data: str | None, api_key: str | None) -> str:
    """Return a path to a data.yaml — either a provided one or a Roboflow download."""
    if data:
        return data
    if not api_key:
        sys.exit(
            "No --data given and no Roboflow API key. Pass --roboflow-api-key "
            "(free key at roboflow.com) or point --data at a local data.yaml."
        )
    from roboflow import Roboflow  # imported lazily so --data users needn't install it

    ws, project, version = preset["roboflow"]
    fmt = "yolov8" if preset["task"] == "detect" else "yolov8"
    print(f"Downloading Roboflow dataset {ws}/{project} v{version} …")
    rf = Roboflow(api_key=api_key)
    dataset = rf.workspace(ws).project(project).version(version).download(fmt)
    return str(Path(dataset.location) / "data.yaml")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--preset", choices=PRESETS.keys(), required=True)
    ap.add_argument("--data", help="Path to an existing YOLO data.yaml (skips Roboflow download)")
    ap.add_argument("--roboflow-api-key", default=None, help="Roboflow API key (or set RF_KEY env)")
    ap.add_argument("--epochs", type=int, default=50)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--imgsz", type=int, default=None, help="Override preset image size")
    ap.add_argument("--device", default=None, help="cuda index e.g. 0 | mps | cpu (auto-detected)")
    ap.add_argument("--base", default=None, help="Override base weights, e.g. yolov8s.pt for speed")
    args = ap.parse_args()

    import os

    preset = PRESETS[args.preset]
    api_key = args.roboflow_api_key or os.getenv("RF_KEY")
    device = args.device or pick_device()
    base = args.base or preset["base"]
    imgsz = args.imgsz or preset["imgsz"]

    if "note" in preset:
        print(f"NOTE ({args.preset}): {preset['note']}\n")
    if device == "cpu":
        print("WARNING: no GPU detected — training on CPU will be very slow. Use Colab or a GPU host.\n")

    data_yaml = resolve_dataset(preset, args.data, api_key)

    from ultralytics import YOLO

    print(f"Fine-tuning {base} on {data_yaml} ({args.epochs} epochs, imgsz={imgsz}, device={device}) …")
    model = YOLO(base)
    results = model.train(
        data=data_yaml,
        epochs=args.epochs,
        imgsz=imgsz,
        batch=args.batch,
        device=device,
        project=str(HERE / "runs"),
        name=args.preset,
        exist_ok=True,
    )

    # Locate the best checkpoint and install it into models/.
    best = Path(results.save_dir) / "weights" / "best.pt"
    if not best.exists():
        sys.exit(f"Training finished but best.pt not found at {best}")
    MODELS_DIR.mkdir(exist_ok=True)
    dest = MODELS_DIR / preset["output"]
    shutil.copy(best, dest)
    print(f"\n✓ Installed weights: {dest}")
    print("  The CV service will use these on its next start (models_ready = true).")


if __name__ == "__main__":
    main()
