"""Event-rule tests — pure heuristics over pitch-calibrated play location."""
from app.pipeline import events


def _series(points, n_players=11):
    """(t, mean_pitch_x) pairs → the (t, x, n) shape detect_events expects."""
    return [(t, x, n_players) for (t, x) in points]


def test_sustained_play_in_the_right_third_is_one_event():
    # Ten seconds camped in the right final third, then play moves back out.
    pts = [(t / 2, 0.9) for t in range(20)] + [(10.0, 0.5)]
    found = events.detect_events(_series(pts))

    right = [e for e in found if e.type == "Final-third play (right)"]
    assert len(right) == 1
    assert right[0].t == 0.0


def test_brief_touch_in_the_final_third_is_not_a_phase():
    # Under PHASE_MIN_DURATION_S in the third — a clearance, not a spell. (The
    # swing in and back out is a transition, which is a separate rule.)
    pts = [(0.0, 0.5), (0.5, 0.9), (1.0, 0.5)]
    found = events.detect_events(_series(pts))

    assert [e for e in found if e.type.startswith("Final-third")] == []


def test_end_to_end_swing_is_a_transition():
    pts = [(0.0, 0.15), (1.0, 0.4), (2.0, 0.75)]
    found = events.detect_events(_series(pts))

    transitions = [e for e in found if e.type.startswith("Transition")]
    assert len(transitions) == 1
    assert transitions[0].type == "Transition (left->right)"


def test_frames_with_too_few_players_are_ignored():
    pts = [(t / 2, 0.9) for t in range(20)] + [(10.0, 0.5)]
    assert events.detect_events(_series(pts, n_players=1)) == []


def test_empty_input():
    assert events.detect_events([]) == []
