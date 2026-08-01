"""Stages 6-7 — pitch keypoint detection + homography.

Detects field landmarks with a YOLOv8-pose model, then solves a homography that
maps broadcast pixel coordinates to normalized pitch coordinates (0..1). This is
what turns "screen-space only" tracking into real, calibrated pitch positions.

The keypoint layout matches roboflow/sports `SoccerPitchConfiguration` (32
vertices on a 12000x7000 cm pitch) — the exact schema of the pretrained
`football-field-detection-f07vi` pose model that training/train.py targets. The
model emits these 32 keypoints in this order every frame; the ones it detects
confidently become pixel->pitch correspondences for the homography solve.
"""
from __future__ import annotations

from ..config import settings

# Pitch dimensions (roboflow SoccerPitchConfiguration), centimeters.
PITCH_LENGTH_CM = 12000  # goal-to-goal (x)
PITCH_WIDTH_CM = 7000    # touchline-to-touchline (y)

# The 32 landmark vertices in pitch space (cm), index-aligned to the pose
# model's keypoint output order. Do not reorder — index i here must be the
# model's keypoint i.
PITCH_VERTICES_CM: list[tuple[int, int]] = [
    (0, 0),          # 0  left goal line, top touchline (corner)
    (0, 1450),       # 1  left goal line, penalty-box edge
    (0, 2584),       # 2  left goal line, goal-box edge
    (0, 4416),       # 3  left goal line, goal-box edge
    (0, 5550),       # 4  left goal line, penalty-box edge
    (0, 7000),       # 5  left goal line, bottom touchline (corner)
    (550, 2584),     # 6  left goal-box corner
    (550, 4416),     # 7  left goal-box corner
    (1100, 3500),    # 8  left penalty spot
    (2015, 1450),    # 9  left penalty-box corner
    (2015, 2584),    # 10 left penalty/goal-box intersection
    (2015, 4416),    # 11 left penalty/goal-box intersection
    (2015, 5550),    # 12 left penalty-box corner
    (6000, 0),       # 13 halfway line, top touchline
    (6000, 2585),    # 14 centre-circle edge (top)
    (6000, 4415),    # 15 centre-circle edge (bottom)
    (6000, 7000),    # 16 halfway line, bottom touchline
    (9985, 1450),    # 17 right penalty-box corner
    (9985, 2584),    # 18 right penalty/goal-box intersection
    (9985, 4416),    # 19 right penalty/goal-box intersection
    (9985, 5550),    # 20 right penalty-box corner
    (10900, 3500),   # 21 right penalty spot
    (11450, 2584),   # 22 right goal-box corner
    (11450, 4416),   # 23 right goal-box corner
    (12000, 0),      # 24 right goal line, top touchline (corner)
    (12000, 1450),   # 25 right goal line, penalty-box edge
    (12000, 2584),   # 26 right goal line, goal-box edge
    (12000, 4416),   # 27 right goal line, goal-box edge
    (12000, 5550),   # 28 right goal line, penalty-box edge
    (12000, 7000),   # 29 right goal line, bottom touchline (corner)
    (5085, 3500),    # 30 centre-circle edge (left)
    (6915, 3500),    # 31 centre-circle edge (right)
]

# Normalized (0..1) pitch coordinates, index-aligned to the model keypoints.
PITCH_VERTICES: list[tuple[float, float]] = [
    (x / PITCH_LENGTH_CM, y / PITCH_WIDTH_CM) for (x, y) in PITCH_VERTICES_CM
]

# Minimum keypoint confidence to trust a landmark for the homography solve.
PITCH_KP_MIN_CONF = float(getattr(settings, "pitch_kp_min_conf", 0.5))

_model = None


def _load():
    global _model
    if _model is None:
        from ultralytics import YOLO  # type: ignore

        _model = YOLO(str(settings.pitch_weights))
    return _model


def solve_homography(src, dst):
    """Solve a pixel->pitch homography from >=4 correspondences.

    src: Nx2 pixel points. dst: Nx2 normalized pitch points. Returns a 3x3
    homography or None if too few points or the solve fails. Pure (no model) so
    the geometry can be unit-tested without weights.
    """
    import numpy as np
    import cv2  # type: ignore

    if len(src) < 4:
        return None
    H, _ = cv2.findHomography(
        np.asarray(src, dtype=np.float64),
        np.asarray(dst, dtype=np.float64),
        cv2.RANSAC,
        ransacReprojThreshold=0.01,  # dst is normalized 0..1, so keep this tight
    )
    return H


def keypoints_to_correspondences(xy, conf, frame_w: int, frame_h: int):
    """Turn one instance's (xy, conf) keypoint arrays into (src, dst) lists.

    Keeps only keypoints that are confident and land inside the frame, pairing
    each with its known normalized pitch coordinate by index.
    """
    src, dst = [], []
    n = min(len(xy), len(PITCH_VERTICES))
    for i in range(n):
        px, py = float(xy[i][0]), float(xy[i][1])
        c = float(conf[i]) if conf is not None and i < len(conf) else 1.0
        if c < PITCH_KP_MIN_CONF:
            continue
        if px <= 0 or py <= 0 or px >= frame_w or py >= frame_h:
            continue
        src.append([px, py])
        dst.append(list(PITCH_VERTICES[i]))
    return src, dst


def estimate_homography(frame):
    """Return a 3x3 homography (pixel -> normalized pitch), or None if the pitch
    model is unavailable or too few keypoints were confidently detected."""
    if not settings.pitch_weights.exists():
        return None

    model = _load()
    h, w = frame.shape[:2]
    results = model.predict(frame, device=settings.device, verbose=False)
    for r in results:
        kpts = getattr(r, "keypoints", None)
        if kpts is None or kpts.xy is None or len(kpts.xy) == 0:
            continue
        # Pitch is a single instance; take the first (highest-confidence) one.
        xy = kpts.xy[0].tolist()
        conf = kpts.conf[0].tolist() if getattr(kpts, "conf", None) is not None else None
        src, dst = keypoints_to_correspondences(xy, conf, w, h)
        H = solve_homography(src, dst)
        if H is not None:
            return H
    return None


def project(H, x: float, y: float) -> tuple[float, float]:
    """Apply homography H to a pixel point, returning normalized pitch coords."""
    import numpy as np

    v = H @ np.array([x, y, 1.0])
    return float(v[0] / v[2]), float(v[1] / v[2])
