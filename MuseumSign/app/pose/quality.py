from __future__ import annotations

import numpy as np

from app.pose.schema import (
    FACE_SLICE,
    LEFT_HAND_SLICE,
    POSE_SLICE,
    RIGHT_HAND_SLICE,
    PoseSequence,
)


def _slice_completeness(pose: PoseSequence, part: slice) -> float:
    values = pose.landmarks[:, part]
    confidence = pose.confidence[:, part]
    valid = np.isfinite(values).all(axis=2) & (confidence > 0)
    return float(valid.mean()) if valid.size else 0.0


def longest_missing_run(pose: PoseSequence, part: slice) -> int:
    values = pose.landmarks[:, part]
    confidence = pose.confidence[:, part]
    frame_valid = (np.isfinite(values).all(axis=2) & (confidence > 0)).mean(axis=1) >= 0.5
    best = current = 0
    for is_valid in frame_valid:
        if is_valid:
            current = 0
        else:
            current += 1
            best = max(best, current)
    return int(best)


def quality_report(pose: PoseSequence) -> dict[str, float | int | str]:
    report: dict[str, float | int | str] = {
        "frames": pose.frames,
        "duration_seconds": round(pose.duration_seconds, 3),
        "pose_completeness": round(_slice_completeness(pose, POSE_SLICE), 4),
        "left_hand_completeness": round(_slice_completeness(pose, LEFT_HAND_SLICE), 4),
        "right_hand_completeness": round(_slice_completeness(pose, RIGHT_HAND_SLICE), 4),
        "face_completeness": round(_slice_completeness(pose, FACE_SLICE), 4),
        "longest_left_hand_gap": longest_missing_run(pose, LEFT_HAND_SLICE),
        "longest_right_hand_gap": longest_missing_run(pose, RIGHT_HAND_SLICE),
    }
    hand_min = min(float(report["left_hand_completeness"]), float(report["right_hand_completeness"]))
    pose_ok = float(report["pose_completeness"]) >= 0.90
    if pose.frames < max(10, int(pose.fps)) or hand_min < 0.65 or not pose_ok:
        report["status"] = "失败"
    elif (
        hand_min < 0.85
        or int(report["longest_left_hand_gap"]) > 5
        or int(report["longest_right_hand_gap"]) > 5
    ):
        report["status"] = "警告"
    else:
        report["status"] = "通过"
    return report
