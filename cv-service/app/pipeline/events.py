"""Stage 8 — event detection via heuristics over tracks + positions.

Rules-based (no training). These operate on the per-frame track stream and,
once pitch calibration exists, on pitch coordinates. Kept deliberately simple
and explainable — a coach can trust "high press = many defenders in the
attacking third" more than an opaque score.
"""
from __future__ import annotations

from .schema import Event

# Tunables — a real implementation would expose these as config.
PRESS_THIRD = 2 / 3          # attacking third boundary in normalized pitch x
PRESS_MIN_DEFENDERS = 4      # players of the pressing team in the third


def detect_high_press(frame_time: float, team_positions: dict[str, list[tuple[float, float]]]) -> list[Event]:
    """Flag a high press when a team has many players deep in the opponent third."""
    events: list[Event] = []
    for team, positions in team_positions.items():
        deep = [p for p in positions if p[0] >= PRESS_THIRD]
        if len(deep) >= PRESS_MIN_DEFENDERS:
            events.append(Event(t=frame_time, type="high_press", team=team))  # type: ignore[arg-type]
    return events


# Additional detectors (turnovers from possession flips, shots from ball
# trajectory toward goal, set pieces from stoppage patterns) plug in here and
# append to the same event list. Left as clearly-marked extension points.
