"""Stage 3 — dedicated ball detection (YOLOv8 trained on the ball only).

The ball is tiny and fast, so a general player model catches it only
intermittently. A dedicated model at high resolution is far more reliable. The
model is loaded lazily; if ball.pt is missing, `available()` is False and callers
fall back to the ball class emitted by the player model.
"""
from __future__ import annotations

from ..config import settings

_model = None


def available() -> bool:
    return settings.ball_weights.exists()


def _load():
    global _model
    if _model is None:
        from ultralytics import YOLO  # type: ignore

        _model = YOLO(str(settings.ball_weights))
    return _model


def detect_ball(frame):
    """Highest-confidence ball bbox (x, y, w, h) in frame pixels, or None."""
    if not available():
        return None
    model = _load()
    results = model.predict(frame, conf=settings.min_confidence, device=settings.device, verbose=False)
    best = None
    best_conf = -1.0
    for r in results:
        for box in r.boxes:
            c = float(box.conf)
            if c > best_conf:
                x1, y1, x2, y2 = box.xyxy[0].tolist()
                best = (x1, y1, x2 - x1, y2 - y1)
                best_conf = c
    return best
