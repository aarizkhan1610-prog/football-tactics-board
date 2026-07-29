"""Runtime configuration, overridable via environment variables."""
from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = BASE_DIR / "models"


class Settings:
    # Frame sampling rate for analysis (fps). Lower = faster, coarser.
    sample_fps: float = float(os.getenv("CV_SAMPLE_FPS", "5"))

    # Inference device: "cuda", "mps" (Apple Silicon), or "cpu".
    device: str = os.getenv("CV_DEVICE", "cpu")

    # Weight files (see models/.gitkeep). If any is missing the corresponding
    # stage degrades gracefully and the pipeline reports models_ready = False.
    players_weights: Path = MODELS_DIR / os.getenv("CV_PLAYERS_WEIGHTS", "players.pt")
    ball_weights: Path = MODELS_DIR / os.getenv("CV_BALL_WEIGHTS", "ball.pt")
    pitch_weights: Path = MODELS_DIR / os.getenv("CV_PITCH_WEIGHTS", "pitch.pt")

    # Detection confidence threshold.
    min_confidence: float = float(os.getenv("CV_MIN_CONFIDENCE", "0.4"))

    def models_ready(self) -> bool:
        return self.players_weights.exists()


settings = Settings()
