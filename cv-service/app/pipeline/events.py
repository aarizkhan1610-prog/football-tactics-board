"""Stage 8 — event detection from pitch-calibrated play location.

Team-agnostic, orientation-free heuristics over where the visible play sits on
the pitch. The mean pitch-x of the on-pitch players tracks the camera/ball
location (broadcast footage follows play), so it is a robust proxy for where on
the pitch the action is — without needing per-frame team labels or reliable ball
tracking. Kept deliberately simple and explainable.

Team-specific events (pressing per team, defensive-line height, block
compactness) are a later step that needs a per-frame team classifier.
"""
from __future__ import annotations

from .schema import Event

# --- Tunables ---
FINAL_THIRD = 0.25            # normalized pitch-x boundary of each final third
PHASE_MIN_DURATION_S = 1.5    # play must sit in a third this long to count
PHASE_MIN_GAP_S = 8.0         # min seconds between phase events on the same side
TRANSITION_SHIFT = 0.33       # change in mean pitch-x ...
TRANSITION_WINDOW_S = 3.0     # ... within this rolling window = a transition
TRANSITION_MIN_GAP_S = 6.0
MIN_PLAYERS = 3               # skip frames with too few detections to be reliable


def detect_events(frames: list[tuple[float, float, int]]) -> list[Event]:
    """frames: time-ordered (t_seconds, mean_pitch_x, n_players) for calibrated
    frames only. Returns explainable, deduplicated events."""
    pts = [(t, x) for (t, x, n) in frames if n >= MIN_PLAYERS]
    events: list[Event] = []
    if len(pts) < 2:
        return events

    # --- Final-third phases: sustained spells of play in an end third. One
    # event per spell (edge-triggered on entering, emitted when it ends). ---
    for side, in_third, xy in (
        ("left", lambda x: x <= FINAL_THIRD, (FINAL_THIRD / 2, 0.5)),
        ("right", lambda x: x >= 1 - FINAL_THIRD, (1 - FINAL_THIRD / 2, 0.5)),
    ):
        start: float | None = None
        last_emit = -1e9
        for t, x in pts:
            if in_third(x):
                if start is None:
                    start = t
            elif start is not None:
                if t - start >= PHASE_MIN_DURATION_S and start - last_emit >= PHASE_MIN_GAP_S:
                    events.append(Event(t=start, type=f"Final-third play ({side})", pitch_xy=xy))
                    last_emit = start
                start = None
        if start is not None and pts[-1][0] - start >= PHASE_MIN_DURATION_S and start - last_emit >= PHASE_MIN_GAP_S:
            events.append(Event(t=start, type=f"Final-third play ({side})", pitch_xy=xy))

    # --- End-to-end transitions: a large swing in play location over a short
    # window (a counter-attack or switch of play). ---
    last_t = -1e9
    window_start = 0
    for i in range(len(pts)):
        t, x = pts[i]
        while pts[window_start][0] < t - TRANSITION_WINDOW_S:
            window_start += 1
        _, x0 = pts[window_start]
        if abs(x - x0) >= TRANSITION_SHIFT and t - last_t >= TRANSITION_MIN_GAP_S:
            direction = "left->right" if x > x0 else "right->left"
            events.append(Event(t=round(t, 2), type=f"Transition ({direction})", pitch_xy=(x, 0.5)))
            last_t = t

    events.sort(key=lambda e: e.t)
    return events
