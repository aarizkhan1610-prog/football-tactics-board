"""Stage 8 — event detection from pitch-calibrated play location.

Team-agnostic, orientation-free heuristics over where the visible play sits on
the pitch. The mean pitch-x of the on-pitch players tracks the camera/ball
location (broadcast footage follows play), so it is a robust proxy for where on
the pitch the action is — without needing per-frame team labels or reliable ball
tracking. Kept deliberately simple and explainable.

Candidates are ranked and budgeted against the length of the passage rather than
filtered by fixed magnitudes. Fixed thresholds tuned for a full match say
nothing at all about a 30-second clip — where the strongest few moments are
still worth naming, even if none of them is a textbook counter-attack.

Team-specific events (pressing per team, defensive-line height, block
compactness) are a later step that needs a per-frame team classifier.
"""
from __future__ import annotations

from .schema import Event

# --- Candidate floors: below these, a "spell" or a "shift" is sampling noise. ---
MIN_SPELL_S = 1.0             # play must sit in a zone this long to be a spell
MIN_SHIFT = 0.08              # smaller swings are camera drift and detection jitter
MIN_PLAYERS = 3               # skip frames with too few detections to be reliable
TRANSITION_WINDOW_S = 3.0     # a shift is measured across this rolling window
# A swing this large is an end-to-end transition; anything smaller is reported
# in plainer words, because calling it a transition would oversell it.
TRANSITION_SHIFT = 0.33
# A spell this long is as notable as a spell gets. Both scores saturate at 1.0
# so a spell and a shift can be compared as "how close to a textbook example".
FULL_SPELL_S = 10.0
# Two samples in a row in a new zone before the spell breaks, so one stray frame
# does not split a settled spell into two events with the same label.
ZONE_HYSTERESIS = 2

# --- Rate: one event per this many seconds of play, with a floor so a short
# passage still surfaces its strongest moments. ---
TARGET_SECONDS_PER_EVENT = 30.0
MIN_EVENTS = 3
MIN_GAP_FLOOR_S = 3.0
# The same sentence twice reads as a stuck detector, so a repeat of a label
# needs this multiple of the ordinary gap. Over a match "play held in midfield"
# recurring is fine; twice in ten seconds is not.
SAME_LABEL_GAP_MULTIPLE = 4

# Pitch thirds by normalized x, with the label used for a spell in each.
ZONES: tuple[tuple[float, float, str], ...] = (
    (0.0, 1 / 3, "Final-third play (left)"),
    (1 / 3, 2 / 3, "Play held in midfield"),
    (2 / 3, 1.0, "Final-third play (right)"),
)


def _zone_of(x: float) -> int:
    for i, (lo, hi, _) in enumerate(ZONES):
        if lo <= x < hi:
            return i
    return len(ZONES) - 1


def _zone_spells(pts: list[tuple[float, float]]) -> list[tuple[float, Event]]:
    """Spells of play settled in one third, scored by how long they lasted."""
    spans: list[tuple[int, float, float]] = []  # (zone, start_t, end_t)
    zone, start = _zone_of(pts[0][1]), pts[0][0]
    pending: tuple[int, float, int] | None = None

    for t, x in pts[1:]:
        z = _zone_of(x)
        if z == zone:
            pending = None
            continue
        if pending is not None and pending[0] == z:
            pending = (z, pending[1], pending[2] + 1)
        else:
            pending = (z, t, 1)
        if pending[2] >= ZONE_HYSTERESIS:
            spans.append((zone, start, pending[1]))
            zone, start = z, pending[1]
            pending = None
    spans.append((zone, start, pts[-1][0]))

    out = []
    for z, s, e in spans:
        if e - s < MIN_SPELL_S:
            continue
        lo, hi, label = ZONES[z]
        out.append((min(1.0, (e - s) / FULL_SPELL_S), Event(t=round(s, 2), type=label, pitch_xy=((lo + hi) / 2, 0.5))))
    return out


def _shifts(pts: list[tuple[float, float]]) -> list[tuple[float, Event]]:
    """Swings in play location across a rolling window, scored by size."""
    out = []
    window_start = 0
    for i in range(len(pts)):
        t, x = pts[i]
        while pts[window_start][0] < t - TRANSITION_WINDOW_S:
            window_start += 1
        x0 = pts[window_start][1]
        shift = abs(x - x0)
        if shift < MIN_SHIFT:
            continue
        direction = "left->right" if x > x0 else "right->left"
        kind = "Transition" if shift >= TRANSITION_SHIFT else "Play shifted"
        out.append(
            (min(1.0, shift / TRANSITION_SHIFT), Event(t=round(t, 2), type=f"{kind} ({direction})", pitch_xy=(x, 0.5)))
        )
    return out


def detect_events(frames: list[tuple[float, float, int]]) -> list[Event]:
    """frames: time-ordered (t_seconds, mean_pitch_x, n_players) for calibrated
    frames only. Returns explainable events, the strongest first but returned in
    video order, at a rate matched to how much play there was."""
    pts = [(t, x) for (t, x, n) in frames if n >= MIN_PLAYERS]
    if len(pts) < 2:
        return []

    span = pts[-1][0] - pts[0][0]
    budget = max(MIN_EVENTS, round(span / TARGET_SECONDS_PER_EVENT))
    min_gap = max(MIN_GAP_FLOOR_S, span / (2 * budget))

    chosen: list[Event] = []
    for _, event in sorted(_zone_spells(pts) + _shifts(pts), key=lambda c: -c[0]):
        if len(chosen) >= budget:
            break
        if any(abs(c.t - event.t) < min_gap for c in chosen):
            continue
        if any(
            c.type == event.type and abs(c.t - event.t) < min_gap * SAME_LABEL_GAP_MULTIPLE
            for c in chosen
        ):
            continue
        chosen.append(event)

    chosen.sort(key=lambda e: e.t)
    return chosen
