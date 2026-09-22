"""Pydantic models for the analysis result — mirrors docs/CV_ARCHITECTURE.md §7."""
from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


class TeamInfo(BaseModel):
    color: str
    label: str


class Teams(BaseModel):
    A: TeamInfo
    B: TeamInfo


class Event(BaseModel):
    t: float = Field(..., description="Video time in seconds")
    # Human-readable event label, e.g. "Final-third play (left)" or
    # "Transition (left->right)". Free text so detectors can be descriptive; the
    # frontend renders it directly and colours it as an auto-detected event.
    type: str
    team: Optional[Literal["A", "B"]] = None
    pitch_xy: Optional[tuple[float, float]] = Field(
        default=None, description="Normalized pitch coords 0..1 (present once calibrated)"
    )


# Screen-space heatmap grid (row-major, HEATMAP_ROWS x HEATMAP_COLS) — matches
# the frontend's HEATMAP_COLS/ROWS so it can render directly with the existing
# Heatmap component. This is where play was concentrated on screen; it needs no
# pitch calibration (Phase 1).
HEATMAP_COLS = 8
HEATMAP_ROWS = 5


class Summary(BaseModel):
    # Team A/B share of detected on-pitch players (screen-space presence, not
    # ball possession — that needs the ball + calibration). Kept in the
    # possession_pct field so the result contract stays stable; the frontend
    # labels it honestly as on-screen presence.
    possession_pct: dict[str, float] = Field(default_factory=lambda: {"A": 0.0, "B": 0.0})
    # Flat, row-major HEATMAP_ROWS*HEATMAP_COLS grids (same shape as `heatmap`)
    # so the frontend Heatmap component renders them directly.
    heatmap_a: list[float] = Field(default_factory=list)
    heatmap_b: list[float] = Field(default_factory=list)
    events: list[Event] = Field(default_factory=list)

    # Phase-1 screen-space aggregates (no pitch calibration required).
    frames_analyzed: int = 0
    avg_players: float = 0.0
    detection_counts: dict[str, int] = Field(default_factory=dict)
    heatmap: list[float] = Field(default_factory=list)  # flat, HEATMAP_ROWS*HEATMAP_COLS
    activity: list[list[float]] = Field(default_factory=list)  # [[t_seconds, player_count], …]

    # Phase-2 pitch-calibrated aggregates (present only when pitch.pt yielded a
    # homography). pitch_heatmap is in real pitch space (length x width), so it
    # is geometrically meaningful unlike the screen-space `heatmap`.
    pitch_calibrated: bool = False
    # Fraction of sampled frames kept as live play: a valid homography plus
    # enough players on screen. Replays, close-ups and crowd shots fail one or
    # both, and every other figure here is computed over the frames that passed.
    calibrated_frac: float = 0.0
    pitch_heatmap: list[float] = Field(default_factory=list)  # flat, HEATMAP_ROWS*HEATMAP_COLS


class AnalysisResult(BaseModel):
    video_id: str
    fps: float
    duration_seconds: Optional[float] = None
    models_ready: bool
    teams: Teams
    summary: Summary
    tracks_path: Optional[str] = Field(
        default=None, description="Path to the per-frame tracks file, if written"
    )


def empty_result(video_id: str, fps: float, models_ready: bool) -> AnalysisResult:
    """A valid, empty result — lets the full stack be wired end-to-end before
    weights exist. Once models are present the runner fills this in for real."""
    return AnalysisResult(
        video_id=video_id,
        fps=fps,
        models_ready=models_ready,
        teams=Teams(
            A=TeamInfo(color="#3b82f6", label="Team A"),
            B=TeamInfo(color="#ef4444", label="Team B"),
        ),
        summary=Summary(),
    )
