"""Stages 6-7 — pitch keypoint detection + homography.

Detects field landmarks with a YOLOv8-pose model, then solves a homography that
maps broadcast pixel coordinates to normalized pitch coordinates (0..1). This is
what turns "screen-space only" tracking into real, calibrated pitch positions.
"""
from __future__ import annotations

from ..config import settings

# Canonical pitch landmarks in normalized pitch space (0..1). A real
# implementation lists every keypoint the pitch model is trained to emit;
# these few illustrate the mapping target.
PITCH_MODEL_POINTS = {
    "center_mark": (0.5, 0.5),
    "top_left_corner": (0.0, 0.0),
    "top_right_corner": (1.0, 0.0),
    "bottom_left_corner": (0.0, 1.0),
    "bottom_right_corner": (1.0, 1.0),
}

_model = None


def _load():
    global _model
    if _model is None:
        from ultralytics import YOLO  # type: ignore

        _model = YOLO(str(settings.pitch_weights))
    return _model


def estimate_homography(frame):
    """Returns a 3x3 homography (pixel -> normalized pitch) or None if the pitch
    model is unavailable or too few keypoints were found this frame."""
    if not settings.pitch_weights.exists():
        return None

    import numpy as np
    import cv2  # type: ignore

    model = _load()
    results = model.predict(frame, device=settings.device, verbose=False)
    # Collect (pixel_xy, pitch_xy) correspondences for confidently detected points.
    src, dst = [], []
    for r in results:
        kpts = getattr(r, "keypoints", None)
        if kpts is None:
            continue
        # Map each detected keypoint index to its known pitch-model location.
        names = list(PITCH_MODEL_POINTS.values())
        xy = kpts.xy[0].tolist()
        for i, (px, py) in enumerate(xy):
            if i < len(names) and px > 0 and py > 0:
                src.append([px, py])
                dst.append(list(names[i]))

    if len(src) < 4:
        return None
    H, _ = cv2.findHomography(np.array(src), np.array(dst), cv2.RANSAC)
    return H


def project(H, x: float, y: float) -> tuple[float, float]:
    """Apply homography H to a pixel point, returning normalized pitch coords."""
    import numpy as np

    v = H @ np.array([x, y, 1.0])
    return float(v[0] / v[2]), float(v[1] / v[2])
