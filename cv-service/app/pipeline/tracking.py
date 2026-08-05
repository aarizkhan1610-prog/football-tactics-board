"""Stage 4 — multi-object tracking (ByteTrack) to assign stable IDs.

Wraps supervision.ByteTrack. Falls back to a no-op passthrough (fresh id per
detection) if supervision isn't installed, so the pipeline shape stays intact.
"""
from __future__ import annotations

from dataclasses import dataclass
from .detection import Detection

_tracker = None


@dataclass
class Track:
    id: int
    bbox: tuple[float, float, float, float]
    cls: str


def _load():
    global _tracker
    if _tracker is None:
        import supervision as sv  # type: ignore

        # minimum_consecutive_frames=2 suppresses one-frame spurious detections
        # (a major source of id churn / dot pop-in on broadcast footage);
        # lost_track_buffer keeps a track alive across brief occlusions so it
        # keeps its id instead of being reissued a new one.
        try:
            _tracker = sv.ByteTrack(lost_track_buffer=45, minimum_consecutive_frames=2)
        except TypeError:  # older supervision without these kwargs
            _tracker = sv.ByteTrack()
    return _tracker


def reset() -> None:
    global _tracker
    _tracker = None


def update(detections: list[Detection]) -> list[Track]:
    try:
        import numpy as np
        import supervision as sv  # type: ignore
    except ImportError:
        # No tracker available — assign sequential ids so downstream still runs.
        return [Track(id=i, bbox=d.bbox, cls=d.cls) for i, d in enumerate(detections)]

    tracker = _load()
    if not detections:
        return []
    # Preserve each box's real class through the tracker: encode class names as
    # integer ids going in, decode them coming out (ByteTrack keeps class_id).
    classes = sorted({d.cls for d in detections})
    cls_to_id = {c: i for i, c in enumerate(classes)}
    xyxy = np.array([[d.bbox[0], d.bbox[1], d.bbox[0] + d.bbox[2], d.bbox[1] + d.bbox[3]] for d in detections])
    conf = np.array([d.score for d in detections])
    class_id = np.array([cls_to_id[d.cls] for d in detections], dtype=int)
    sv_dets = sv.Detections(xyxy=xyxy, confidence=conf, class_id=class_id)
    tracked = tracker.update_with_detections(sv_dets)
    out: list[Track] = []
    for i in range(len(tracked)):
        x1, y1, x2, y2 = tracked.xyxy[i]
        tid = int(tracked.tracker_id[i]) if tracked.tracker_id is not None else i
        cls = classes[int(tracked.class_id[i])] if tracked.class_id is not None else classes[0]
        out.append(Track(id=tid, bbox=(x1, y1, x2 - x1, y2 - y1), cls=cls))
    return out
