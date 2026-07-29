"""Orchestrates the full pipeline for one video and produces an AnalysisResult.

Designed to degrade honestly: if model weights are absent it still runs end to
end and returns a valid, empty result (models_ready=False) so the whole stack —
Node API, DB, frontend rendering — can be integrated before any weights exist.
With weights present, each stage does real work.
"""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Callable

from ..config import settings
from . import detection, tracking, pitch, events as event_rules
from .schema import AnalysisResult, empty_result, HEATMAP_COLS, HEATMAP_ROWS

log = logging.getLogger("cv.runner")

# Classes that count as "outfield + keeper presence" for positional aggregates.
ON_PITCH_CLASSES = {"player", "goalkeeper"}
MAX_ACTIVITY_POINTS = 400  # cap the time series so the JSON stays small

ProgressCb = Callable[[float], None]


def _iter_frames(video_path: str, fps: float):
    """Yield (t_seconds, frame) sampled at `fps`. Requires opencv."""
    import cv2  # type: ignore

    cap = cv2.VideoCapture(video_path)
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    step = max(1, int(round(src_fps / fps)))
    idx = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if idx % step == 0:
            yield idx / src_fps, frame
        idx += 1
    cap.release()


def run(video_id: str, video_path: str, on_progress: ProgressCb | None = None) -> AnalysisResult:
    fps = settings.sample_fps
    ready = settings.models_ready()

    if not ready:
        log.warning(
            "Model weights not found at %s — returning empty result. "
            "See docs/CV_ARCHITECTURE.md §4 to obtain/train weights.",
            settings.players_weights,
        )
        if on_progress:
            on_progress(1.0)
        return empty_result(video_id, fps, models_ready=False)

    if not Path(video_path).exists():
        raise FileNotFoundError(video_path)

    tracking.reset()
    result = empty_result(video_id, fps, models_ready=True)

    # Phase-1 pass: sample frames → detect → track → accumulate screen-space
    # aggregates (heatmap of where play is concentrated, players-on-screen over
    # time, per-class counts). Tactical events additionally require pitch
    # calibration (pitch.pt) and are gated on it below.
    frame_count = 0
    total_players = 0
    detection_counts: dict[str, int] = {}
    heatmap = [0.0] * (HEATMAP_COLS * HEATMAP_ROWS)
    activity: list[list[float]] = []

    for t, frame in _iter_frames(video_path, fps):
        h, w = frame.shape[:2]
        dets = detection.detect(frame)
        # Tracking is kept for future event work (stable IDs) but the Phase-1
        # aggregates come straight from the raw detections, which carry reliable
        # per-box classes — the tracker collapses class identity.
        tracks = tracking.update(dets)

        players_this_frame = 0
        for d in dets:
            detection_counts[d.cls] = detection_counts.get(d.cls, 0) + 1
            if d.cls not in ON_PITCH_CLASSES:
                continue
            players_this_frame += 1
            cx = (d.bbox[0] + d.bbox[2] / 2) / max(1, w)
            cy = (d.bbox[1] + d.bbox[3] / 2) / max(1, h)
            col = min(HEATMAP_COLS - 1, max(0, int(cx * HEATMAP_COLS)))
            row = min(HEATMAP_ROWS - 1, max(0, int(cy * HEATMAP_ROWS)))
            heatmap[row * HEATMAP_COLS + col] += 1

        total_players += players_this_frame
        activity.append([round(t, 2), players_this_frame])

        # Tactical events need calibrated pitch coordinates — only run when a
        # pitch model produced a homography for this frame.
        H = pitch.estimate_homography(frame)
        if H is not None:
            team_positions: dict[str, list[tuple[float, float]]] = {"A": []}
            for tr in tracks:
                cx = tr.bbox[0] + tr.bbox[2] / 2
                cy = tr.bbox[1] + tr.bbox[3] / 2
                team_positions["A"].append(pitch.project(H, cx, cy))
            result.summary.events.extend(event_rules.detect_high_press(t, team_positions))

        frame_count += 1
        if on_progress and frame_count % 25 == 0:
            on_progress(min(0.95, frame_count / 10000))

    # Downsample the activity series if it's long, so the stored JSON stays small.
    if len(activity) > MAX_ACTIVITY_POINTS:
        step = len(activity) // MAX_ACTIVITY_POINTS + 1
        activity = activity[::step]

    result.summary.frames_analyzed = frame_count
    result.summary.avg_players = round(total_players / frame_count, 1) if frame_count else 0.0
    result.summary.detection_counts = detection_counts
    result.summary.heatmap = heatmap
    result.summary.activity = activity

    if on_progress:
        on_progress(1.0)
    log.info(
        "Analyzed %d frames for %s — avg %.1f players/frame, counts=%s",
        frame_count, video_id, result.summary.avg_players, detection_counts,
    )
    return result
