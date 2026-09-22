"""Orchestrates the full pipeline for one video and produces an AnalysisResult.

Designed to degrade honestly: if model weights are absent it still runs end to
end and returns a valid, empty result (models_ready=False) so the whole stack —
Node API, DB, frontend rendering — can be integrated before any weights exist.
With weights present, each stage does real work.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Callable

from ..config import settings
from . import detection, tracking, pitch, ball as ball_det, teams as team_cls, events as event_rules
from .schema import AnalysisResult, empty_result, HEATMAP_COLS, HEATMAP_ROWS

log = logging.getLogger("cv.runner")

# Classes that count as "outfield + keeper presence" for positional aggregates.
ON_PITCH_CLASSES = {"player", "goalkeeper"}
# Second half of the shot gate. The pitch model sometimes solves a confident
# homography on a replay or crowd shot (measured on broadcast footage: close-ups
# yield 5-7 landmarks, wide shots 4-9 — the landmark count alone does not
# separate them), but the player count does: close-ups show 1-2 on-pitch players
# where a wide tactical shot shows 12-20.
MIN_PLAY_PLAYERS = 6
MAX_ACTIVITY_POINTS = 400  # cap the time series so the JSON stays small
# Cap the player crops fed to SigLIP+KMeans. Clustering once over a uniform
# sample is enough to separate two kits, and SigLIP on CPU is the slow stage.
MAX_TEAM_CROPS = 400
# Re-estimate the pitch homography every N sampled frames and reuse it for the
# frames in between — the camera moves slowly relative to sampling, and pose
# inference is the expensive part. A failed re-estimate drops the homography
# rather than keeping the old one: broadcast footage cuts to replays and
# close-ups, and a homography from before the cut projects those frames into
# plausible-looking but meaningless pitch coordinates. Set to 1 for per-frame
# calibration.
PITCH_RECALC_EVERY = 3
# Per-frame track persistence (the keystone data layer). Cap records for memory
# on long videos; write the tracks file downsampled to keep it small — a radar
# animation is smooth at a few fps.
MAX_TRACK_RECORDS = 4000
TRACKS_FILE_FPS = 2.0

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


def _sampled_frame_estimate(video_path: str, fps: float) -> int:
    """How many frames `_iter_frames` will yield, for progress reporting.

    Falls back to a nominal 10k when the container doesn't report a frame count,
    which keeps progress monotonic (if pessimistic) rather than dividing by zero.
    """
    import cv2  # type: ignore

    cap = cv2.VideoCapture(video_path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    cap.release()
    step = max(1, int(round(src_fps / fps)))
    return total // step if total > 0 else 10000


def _crop_rgb(frame, bbox, size=(64, 128)):
    """Crop a detection box from a BGR frame → a small contiguous RGB array.

    Returns None for boxes too small to be useful. Downscaled so long videos
    don't hold full-res crops in memory before clustering.
    """
    import cv2  # type: ignore
    import numpy as np

    h, w = frame.shape[:2]
    x, y, bw, bh = bbox
    x1, y1 = max(0, int(x)), max(0, int(y))
    x2, y2 = min(w, int(x + bw)), min(h, int(y + bh))
    if x2 - x1 < 4 or y2 - y1 < 4:
        return None
    crop = cv2.resize(frame[y1:y2, x1:x2], size)
    return np.ascontiguousarray(crop[:, :, ::-1])  # BGR → RGB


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

    # One pass: sample frames → keep the tactical ones → detect → track →
    # accumulate. Broadcast footage is a mix of wide tactical play, replays,
    # close-ups and crowd shots; only the wide shots say anything about the
    # match, so every aggregate below is over those frames alone (see the shot
    # gate in the loop).
    frames_seen = 0
    expected_frames = _sampled_frame_estimate(video_path, fps)
    total_players = 0
    detection_counts: dict[str, int] = {}
    heatmap = [0.0] * (HEATMAP_COLS * HEATMAP_ROWS)
    activity: list[list[float]] = []
    team_crops: list = []               # RGB player crops for team clustering
    team_cells: list[int] = []          # heatmap cell index, parallel to crops
    pitch_heatmap = [0.0] * (HEATMAP_COLS * HEATMAP_ROWS)
    play_frames = 0
    last_H = None                       # homography in force, or None while uncalibrated
    pitch_summary: list[tuple[float, float, int]] = []  # (t, mean_pitch_x, n) per calibrated frame
    track_crops: list = []                              # one crop per (player, calibrated frame)
    track_meta: list[tuple[float, int, float, float]] = []  # (t, track_id, pitch_x, pitch_y)
    ball_meta: list[tuple[float, float, float]] = []    # (t, ball_pitch_x, ball_pitch_y)

    for frame_idx, (t, frame) in enumerate(_iter_frames(video_path, fps)):
        frames_seen = frame_idx + 1
        if on_progress and frames_seen % 25 == 0:
            on_progress(min(0.95, frames_seen / expected_frames))

        # Shot gate, part one. Field landmarks are only visible on a wide shot,
        # so "did the pitch model solve a homography" mostly answers "is this
        # football rather than a replay, close-up or crowd shot". Everything
        # downstream assumes it is: an ungated close-up pours its single giant
        # player crop into the team split and its camera cut into the activity
        # series.
        if frame_idx % PITCH_RECALC_EVERY == 0:
            last_H = pitch.estimate_homography(frame)
        if last_H is None:
            continue

        h, w = frame.shape[:2]
        dets = detection.detect(frame)
        on_pitch = [d for d in dets if d.cls in ON_PITCH_CLASSES]

        # Part two: too few players for this to be live play, whatever the pitch
        # model thought it saw.
        if len(on_pitch) < MIN_PLAY_PLAYERS:
            continue
        play_frames += 1

        # Aggregates come from raw detections (reliable per-box classes); the
        # tracker gives stable IDs used for the per-frame tracks file below.
        tracks = tracking.update(dets)

        players_this_frame = len(on_pitch)
        feet_px: list[tuple[float, float]] = []  # on-pitch players' feet, this frame
        for d in dets:
            detection_counts[d.cls] = detection_counts.get(d.cls, 0) + 1
            if d.cls not in ON_PITCH_CLASSES:
                continue
            cx = (d.bbox[0] + d.bbox[2] / 2) / max(1, w)
            cy = (d.bbox[1] + d.bbox[3] / 2) / max(1, h)
            col = min(HEATMAP_COLS - 1, max(0, int(cx * HEATMAP_COLS)))
            row = min(HEATMAP_ROWS - 1, max(0, int(cy * HEATMAP_ROWS)))
            cell = row * HEATMAP_COLS + col
            heatmap[cell] += 1
            # Feet (bottom-centre of the box) touch the pitch — the right point
            # to project through the homography.
            feet_px.append((d.bbox[0] + d.bbox[2] / 2, d.bbox[1] + d.bbox[3]))

            # Collect a crop for later team clustering. Keep memory bounded on
            # long videos: once we hold twice the target, decimate to a uniform
            # half — still an unbiased sample of the whole match.
            crop = _crop_rgb(frame, d.bbox)
            if crop is not None:
                team_crops.append(crop)
                team_cells.append(cell)
                if len(team_crops) > 2 * MAX_TEAM_CROPS:
                    team_crops = team_crops[::2]
                    team_cells = team_cells[::2]

        total_players += players_this_frame
        activity.append([round(t, 2), players_this_frame])

        # Project players' feet into real pitch space for a geometrically
        # meaningful heatmap and for where play sat on the pitch.
        sum_px = 0.0
        n_on_pitch = 0
        for fx, fy in feet_px:
            px, py = pitch.project(last_H, fx, fy)
            if 0.0 <= px <= 1.0 and 0.0 <= py <= 1.0:
                pcol = min(HEATMAP_COLS - 1, int(px * HEATMAP_COLS))
                prow = min(HEATMAP_ROWS - 1, int(py * HEATMAP_ROWS))
                pitch_heatmap[prow * HEATMAP_COLS + pcol] += 1
                sum_px += px
                n_on_pitch += 1
        if n_on_pitch > 0:
            pitch_summary.append((t, sum_px / n_on_pitch, n_on_pitch))

        # Per-frame tracks: stable-id players projected to pitch coords. Team
        # labels are assigned in one pass after the loop.
        for tr in tracks:
            if tr.cls not in ON_PITCH_CLASSES:
                continue
            tpx, tpy = pitch.project(last_H, tr.bbox[0] + tr.bbox[2] / 2, tr.bbox[1] + tr.bbox[3])
            if not (0.0 <= tpx <= 1.0 and 0.0 <= tpy <= 1.0):
                continue
            tcrop = _crop_rgb(frame, tr.bbox)
            if tcrop is None:
                continue
            track_crops.append(tcrop)
            track_meta.append((round(t, 2), int(tr.id), round(tpx, 4), round(tpy, 4)))
            if len(track_crops) > 2 * MAX_TRACK_RECORDS:
                track_crops = track_crops[::2]
                track_meta = track_meta[::2]

        # Ball: use the dedicated model when present, else the player model's
        # ball class (weaker, but free). Project its centre to pitch coords.
        ball_px = None
        if ball_det.available():
            ball_px = ball_det.detect_ball(frame)
        else:
            ball_dets = [d for d in dets if d.cls == "ball"]
            if ball_dets:
                ball_px = max(ball_dets, key=lambda d: d.score).bbox
        if ball_px is not None:
            bpx, bpy = pitch.project(last_H, ball_px[0] + ball_px[2] / 2, ball_px[1] + ball_px[3] / 2)
            if 0.0 <= bpx <= 1.0 and 0.0 <= bpy <= 1.0:
                ball_meta.append((round(t, 2), round(bpx, 4), round(bpy, 4)))

    # Downsample the activity series if it's long, so the stored JSON stays small.
    if len(activity) > MAX_ACTIVITY_POINTS:
        step = len(activity) // MAX_ACTIVITY_POINTS + 1
        activity = activity[::step]

    result.summary.frames_analyzed = frames_seen
    # Averaged over frames of play only — mixing in replays and close-ups would
    # describe the edit rather than the match.
    result.summary.avg_players = round(total_players / play_frames, 1) if play_frames else 0.0
    result.summary.detection_counts = detection_counts
    result.summary.heatmap = heatmap
    result.summary.activity = activity
    result.summary.pitch_calibrated = play_frames > 0
    result.summary.calibrated_frac = round(play_frames / frames_seen, 3) if frames_seen else 0.0
    result.summary.pitch_heatmap = pitch_heatmap
    # Pitch-calibrated, team-agnostic events over where play sat on the pitch.
    result.summary.events = event_rules.detect_events(pitch_summary)

    # --- Team classification (SigLIP embeddings → UMAP → KMeans over the run) ---
    # Splits the collected crops into two kits, then derives per-team screen
    # heatmaps, presence share, and real jersey colors. Resilient: any failure
    # (missing optional dep, degenerate sample) leaves the split empty rather
    # than failing the whole analysis.
    if team_crops:
        if on_progress:
            on_progress(0.96)  # frames are done; the embedding pass is the tail
        try:
            import numpy as np

            if len(team_crops) > MAX_TEAM_CROPS:
                idx = np.linspace(0, len(team_crops) - 1, MAX_TEAM_CROPS).astype(int)
                crops = [team_crops[i] for i in idx]
                cells = [team_cells[i] for i in idx]
            else:
                crops, cells = team_crops, team_cells

            labels = team_cls.cluster_two_teams(team_cls.embed_crops(crops))

            heat_a = [0.0] * (HEATMAP_COLS * HEATMAP_ROWS)
            heat_b = [0.0] * (HEATMAP_COLS * HEATMAP_ROWS)
            crops_a: list = []
            crops_b: list = []
            for lbl, cell, crop in zip(labels, cells, crops):
                if lbl == 0:
                    heat_a[cell] += 1
                    crops_a.append(crop)
                else:
                    heat_b[cell] += 1
                    crops_b.append(crop)

            na, nb = len(crops_a), len(crops_b)
            total = na + nb
            if total:
                result.summary.possession_pct = {
                    "A": round(100 * na / total, 1),
                    "B": round(100 * nb / total, 1),
                }
            result.summary.heatmap_a = heat_a
            result.summary.heatmap_b = heat_b
            result.teams.A.color = team_cls.dominant_hex(crops_a)
            result.teams.B.color = team_cls.dominant_hex(crops_b)
            log.info("Team split over %d crops: A=%d, B=%d", total, na, nb)
        except Exception:  # noqa: BLE001 — degrade honestly, keep the rest of the result
            log.exception("Team classification failed; leaving team split empty")

    # --- Per-frame tracks file (keystone for radar / formations / physical
    # metrics). Fit the team classifier on a sample, label every tracked player,
    # align labels to Team A/B by jersey colour so the radar agrees with the
    # panel, and write a compact, downsampled per-frame file. ---
    if track_crops:
        if on_progress:
            on_progress(0.98)
        try:
            import numpy as np

            sample = track_crops
            if len(track_crops) > MAX_TEAM_CROPS:
                idx = np.linspace(0, len(track_crops) - 1, MAX_TEAM_CROPS).astype(int)
                sample = [track_crops[i] for i in idx]
            clf = team_cls.TeamClassifier().fit(sample)
            labels = clf.predict(track_crops)

            # Map cluster 0/1 -> "A"/"B" by matching cluster colour to the team
            # colours already on the result.
            crops0 = [c for c, lbl in zip(track_crops, labels) if lbl == 0]
            hex0 = team_cls.dominant_hex(crops0) if crops0 else "#888888"
            zero_is_a = team_cls.hex_distance(hex0, result.teams.A.color) <= team_cls.hex_distance(
                hex0, result.teams.B.color
            )
            team_of = {0: "A" if zero_is_a else "B", 1: "B" if zero_is_a else "A"}

            # Group by exact source-frame time (one record per track id per
            # frame), then SELECT spaced frames to approximate TRACKS_FILE_FPS —
            # not merge, which would pile several instants of players together.
            by_t: dict[float, list] = {}
            for (t, tid, px, py), lbl in zip(track_meta, labels):
                by_t.setdefault(t, []).append({"id": tid, "team": team_of[lbl], "x": px, "y": py})
            ball_by_t = {bt: (bx, by) for (bt, bx, by) in ball_meta}
            step = 1.0 / TRACKS_FILE_FPS
            frames_list = []
            last_t = -1e9
            for t in sorted(by_t):
                if t - last_t >= step - 1e-9:
                    frame = {"t": t, "players": by_t[t]}
                    if t in ball_by_t:
                        frame["ball"] = {"x": ball_by_t[t][0], "y": ball_by_t[t][1]}
                    frames_list.append(frame)
                    last_t = t
            tracks_doc = {
                "fps": TRACKS_FILE_FPS,
                "pitch": {"length": pitch.PITCH_LENGTH_CM, "width": pitch.PITCH_WIDTH_CM},
                "frames": frames_list,
            }
            out_path = Path(video_path).with_suffix(".tracks.json")
            out_path.write_text(json.dumps(tracks_doc))
            result.tracks_path = out_path.name
            log.info(
                "Wrote tracks file %s — %d frames, %d records",
                out_path.name, len(tracks_doc["frames"]), len(track_meta),
            )
        except Exception:  # noqa: BLE001 — non-fatal; the rest of the result stands
            log.exception("Track persistence failed; leaving tracks_path unset")

    if on_progress:
        on_progress(1.0)
    log.info(
        "Sampled %d frames for %s — %d were play (%.0f%%), avg %.1f players/frame, "
        "counts=%s, events=%d",
        frames_seen, video_id, play_frames, 100 * result.summary.calibrated_frac,
        result.summary.avg_players, detection_counts, len(result.summary.events),
    )
    return result
