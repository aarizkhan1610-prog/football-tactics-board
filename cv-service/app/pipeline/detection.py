"""Stage 2 — player / goalkeeper / referee detection (YOLOv8, fine-tuned).

Replaces the browser's generic COCO-SSD. Model is loaded lazily so the API can
start without torch installed; if weights are missing, detection returns [].
"""
from __future__ import annotations

from dataclasses import dataclass
from ..config import settings

_model = None


@dataclass
class Detection:
    cls: str  # "player" | "goalkeeper" | "referee"
    score: float
    bbox: tuple[float, float, float, float]  # x, y, w, h in frame pixels


def _load():
    global _model
    if _model is None:
        # Imported here so `pip install -r requirements.txt` (no ultralytics)
        # still lets the service boot; only real inference needs requirements-cv.txt.
        from ultralytics import YOLO  # type: ignore

        _model = YOLO(str(settings.players_weights))
    return _model


def detect(frame) -> list[Detection]:
    """frame: HxWx3 BGR ndarray. Returns player/ref detections for one frame."""
    if not settings.players_weights.exists():
        return []
    model = _load()
    results = model.predict(frame, conf=settings.min_confidence, device=settings.device, verbose=False)
    out: list[Detection] = []
    for r in results:
        names = r.names
        for box in r.boxes:
            x1, y1, x2, y2 = box.xyxy[0].tolist()
            out.append(
                Detection(
                    cls=names[int(box.cls)],
                    score=float(box.conf),
                    bbox=(x1, y1, x2 - x1, y2 - y1),
                )
            )
    return out
