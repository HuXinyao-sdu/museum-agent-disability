from __future__ import annotations

from typing import Iterable

import numpy as np

from app.pose.schema import PoseSequence


def trim_idle_edges(pose: PoseSequence) -> PoseSequence:
    """Remove long idle head/tail holds while preserving a gesture's motion.

    The recordings include a neutral stance before and after each sign. Use
    arm/hand motion only when it is strong enough to locate the active span;
    nearly static signs receive a small, conservative fixed trim instead.
    """
    frames = pose.frames
    min_keep = min(frames, max(round(1.2 * pose.fps), round(0.4 * frames)))
    if frames <= min_keep + 4:
        return pose

    arm_points = pose.landmarks[:, [11, 12, 13, 14, 15, 16, 33, 54], :2]
    speed = np.nanmedian(np.linalg.norm(np.diff(arm_points, axis=0), axis=2), axis=1)
    speed = np.nan_to_num(speed, nan=0.0, posinf=0.0, neginf=0.0)
    peak = float(np.percentile(speed, 90))
    if peak >= 0.03:
        active = np.flatnonzero(speed > max(0.012, peak * 0.18))
    else:
        active = np.asarray([], dtype=np.int64)

    if active.size:
        pad = max(5, round(0.18 * pose.fps))
        start = max(0, int(active[0]) - pad)
        end = min(frames, int(active[-1]) + 2 + pad)
    else:
        # Static handshapes can carry meaning even without wrist motion.
        start = min(round(0.2 * pose.fps), frames // 6)
        end = frames - min(round(0.5 * pose.fps), frames // 5)

    if end - start < min_keep:
        deficit = min_keep - (end - start)
        start = max(0, start - (deficit + 1) // 2)
        end = min(frames, end + deficit // 2)
    if end - start < min_keep:
        start = max(0, end - min_keep)
    if start == 0 and end == frames:
        return pose
    metadata = dict(pose.metadata)
    metadata["idle_trim"] = {"head_frames": start, "tail_frames": frames - end}
    timestamps = pose.timestamps[start:end] - pose.timestamps[start]
    return PoseSequence(
        landmarks=pose.landmarks[start:end].copy(),
        confidence=pose.confidence[start:end].copy(),
        timestamps=timestamps,
        fps=pose.fps,
        metadata=metadata,
    )


def resample_pose(pose: PoseSequence, target_fps: float) -> PoseSequence:
    if abs(pose.fps - target_fps) < 1e-6:
        return pose
    duration = pose.timestamps[-1] if pose.frames > 1 else pose.duration_seconds
    frame_count = max(2, int(round(duration * target_fps)) + 1)
    new_timestamps = np.linspace(0.0, duration, frame_count, dtype=np.float64)
    landmarks = np.full((frame_count, *pose.landmarks.shape[1:]), np.nan, dtype=np.float32)
    confidence = np.zeros((frame_count, pose.confidence.shape[1]), dtype=np.float32)
    for point in range(pose.landmarks.shape[1]):
        valid = np.isfinite(pose.landmarks[:, point]).all(axis=1) & (pose.confidence[:, point] > 0)
        if valid.sum() < 2:
            continue
        for coord in range(3):
            landmarks[:, point, coord] = np.interp(
                new_timestamps, pose.timestamps[valid], pose.landmarks[valid, point, coord]
            )
        confidence[:, point] = np.interp(new_timestamps, pose.timestamps, pose.confidence[:, point])
    metadata = dict(pose.metadata)
    metadata["resampled_from_fps"] = pose.fps
    return PoseSequence(landmarks, confidence, new_timestamps, target_fps, metadata)


def _blend_values(left: np.ndarray, right: np.ndarray, alpha: float) -> np.ndarray:
    left_valid = np.isfinite(left).all(axis=1)
    right_valid = np.isfinite(right).all(axis=1)
    output = np.full_like(left, np.nan)
    both = left_valid & right_valid
    output[both] = (1.0 - alpha) * left[both] + alpha * right[both]
    output[left_valid & ~right_valid] = left[left_valid & ~right_valid]
    output[right_valid & ~left_valid] = right[right_valid & ~left_valid]
    return output


def stitch_poses(
    poses: Iterable[PoseSequence], target_fps: float = 30.0, blend_frames: int = 5
) -> PoseSequence:
    clips = [resample_pose(pose, target_fps) for pose in poses]
    if not clips:
        raise ValueError("至少需要一个Pose片段")
    for key in ("normalization", "coordinate_system"):
        if len({clip.metadata.get(key) for clip in clips}) > 1:
            raise ValueError(f"Pose片段的{key}不一致，不能直接拼接")
    landmarks = clips[0].landmarks.copy()
    confidence = clips[0].confidence.copy()
    sources = [clips[0].metadata.get("gloss") or clips[0].metadata.get("action_id") or "unknown"]
    for clip in clips[1:]:
        overlap = min(blend_frames, landmarks.shape[0] // 4, clip.frames // 4)
        if overlap < 1:
            landmarks = np.concatenate([landmarks, clip.landmarks], axis=0)
            confidence = np.concatenate([confidence, clip.confidence], axis=0)
        else:
            blended_landmarks = []
            blended_confidence = []
            for index in range(overlap):
                x = (index + 1) / (overlap + 1)
                alpha = x * x * (3.0 - 2.0 * x)
                blended_landmarks.append(
                    _blend_values(landmarks[-overlap + index], clip.landmarks[index], alpha)
                )
                blended_confidence.append(
                    (1.0 - alpha) * confidence[-overlap + index] + alpha * clip.confidence[index]
                )
            landmarks = np.concatenate(
                [landmarks[:-overlap], np.asarray(blended_landmarks), clip.landmarks[overlap:]], axis=0
            )
            confidence = np.concatenate(
                [confidence[:-overlap], np.asarray(blended_confidence), clip.confidence[overlap:]], axis=0
            )
        sources.append(clip.metadata.get("gloss") or clip.metadata.get("action_id") or "unknown")
    timestamps = np.arange(landmarks.shape[0], dtype=np.float64) / target_fps
    metadata = {"stage": "stitched", "sources": sources, "blend_frames": int(blend_frames)}
    for key in ("normalization", "coordinate_system"):
        value = clips[0].metadata.get(key)
        if value is not None:
            metadata[key] = value
    return PoseSequence(
        landmarks=landmarks.astype(np.float32),
        confidence=confidence.astype(np.float32),
        timestamps=timestamps,
        fps=target_fps,
        metadata=metadata,
    )
