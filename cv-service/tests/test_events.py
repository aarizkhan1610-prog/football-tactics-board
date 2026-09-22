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


def test_a_short_passage_still_says_something():
    """The reason this rule is ranked rather than thresholded: eleven seconds of
    play in one channel used to produce nothing at all."""
    pts = [(i * 0.25, 0.50 + 0.007 * i) for i in range(45)]  # drifts 0.50 -> 0.81
    found = events.detect_events(_series(pts))

    assert found
    assert len({e.type for e in found}) == len(found), "a short clip must not repeat itself"


def test_event_rate_follows_the_length_of_the_passage():
    # Ten minutes of play swinging end to end every 20s: no shortage of
    # candidates, so the budget is what decides.
    pts = [(float(t), 0.5 + 0.3 * (1 if (t // 10) % 2 else -1)) for t in range(600)]
    found = events.detect_events(_series(pts))

    assert len(found) == round(600 / events.TARGET_SECONDS_PER_EVENT)


def test_one_stray_sample_does_not_split_a_spell():
    pts = [(float(t), 0.5) for t in range(6)] + [(6.0, 0.7)] + [(float(t), 0.5) for t in range(7, 13)]
    found = events.detect_events(_series(pts))

    assert [e.type for e in found].count("Play held in midfield") == 1


def test_a_swing_is_named_for_its_size():
    big = events.detect_events(_series([(0.0, 0.1), (1.0, 0.45), (2.0, 0.8)]))
    small = events.detect_events(_series([(0.0, 0.50), (1.0, 0.56), (2.0, 0.62)]))

    assert any(e.type.startswith("Transition") for e in big)
    assert any(e.type.startswith("Play shifted") for e in small)
    assert not any(e.type.startswith("Transition") for e in small)
