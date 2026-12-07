"""
Joint-angle maths shared by the API (exercises.py) and the camera tools (pose_angle_test.py,
session_runner.py). No OpenCV / YOLO here, so the API starts without the pose model packages.
"""

import math

KP_CONF = 0.50  # same keypoint confidence threshold as AthleteGuard
EDGE_MARGIN = 8  # keypoints within this many px of the frame edge are ignored


def joint_angle(a, b, c):
    """Interior angle at point b (in degrees) formed by a-b-c."""
    ang = math.degrees(
        math.atan2(c[1] - b[1], c[0] - b[0]) - math.atan2(a[1] - b[1], a[0] - b[0])
    )
    ang = abs(ang)
    if ang > 180:
        ang = 360 - ang
    return ang


def is_visible(xy, conf, i, frame_w, frame_h):
    """Keypoint is usable only if confident AND clearly inside the frame."""
    if conf[i] < KP_CONF:
        return False
    x, y = xy[i]
    return (
        EDGE_MARGIN <= x <= frame_w - EDGE_MARGIN
        and EDGE_MARGIN <= y <= frame_h - EDGE_MARGIN
    )
