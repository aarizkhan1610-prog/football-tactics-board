"""Geometry tests for the pitch stage — no model weights required."""
import numpy as np
import pytest

from app.pipeline import pitch


def _to_pixels(px: float, py: float) -> list[float]:
    """A stand-in camera: normalized pitch coords → pixels in a 1280x720 frame."""
    return [1000 * px + 100, 600 * py + 50]


def test_solve_homography_recovers_pitch_coordinates():
    src = [_to_pixels(x, y) for (x, y) in pitch.PITCH_VERTICES]
    H = pitch.solve_homography(src, [list(v) for v in pitch.PITCH_VERTICES])
    assert H is not None
    for (x, y), (sx, sy) in zip(pitch.PITCH_VERTICES, src):
        assert pitch.project(H, sx, sy) == pytest.approx((x, y), abs=1e-6)


def test_solve_homography_needs_four_points():
    verts = pitch.PITCH_VERTICES[:3]
    src = [_to_pixels(x, y) for (x, y) in verts]
    assert pitch.solve_homography(src, [list(v) for v in verts]) is None


def test_correspondences_drop_unconfident_and_offscreen_keypoints():
    xy = [[100.0, 100.0], [200.0, 200.0], [300.0, 300.0], [-5.0, 400.0]]
    conf = [0.9, 0.1, 0.8, 0.9]  # second is unconfident, fourth is off-frame
    src, dst = pitch.keypoints_to_correspondences(xy, conf, frame_w=1280, frame_h=720)

    assert src == [[100.0, 100.0], [300.0, 300.0]]
    # Each kept keypoint pairs with the pitch vertex at its own index.
    assert dst == [list(pitch.PITCH_VERTICES[0]), list(pitch.PITCH_VERTICES[2])]


def test_correspondences_pair_by_index():
    """Index i of the model's output must map to pitch vertex i, not to the i-th
    kept point — a reordering here silently warps every projected position."""
    xy = [[0.0, 0.0]] * len(pitch.PITCH_VERTICES)
    xy[5] = [640.0, 360.0]
    conf = [0.0] * len(pitch.PITCH_VERTICES)
    conf[5] = 0.99
    src, dst = pitch.keypoints_to_correspondences(xy, conf, frame_w=1280, frame_h=720)

    assert src == [[640.0, 360.0]]
    assert dst == [list(pitch.PITCH_VERTICES[5])]


def test_project_applies_perspective_divide():
    H = np.array([[2.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 4.0]])
    assert pitch.project(H, 10.0, 20.0) == pytest.approx((5.0, 10.0))
