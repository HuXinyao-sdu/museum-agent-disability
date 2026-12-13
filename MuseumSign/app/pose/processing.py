from __future__ import annotations

from dataclasses import replace

import numpy as np

from app.pose.schema import PoseSequence


def interpolate_short_gaps(pose: PoseSequence, max_gap: int = 5) -> PoseSequence:
    values = pose.landmarks.copy()
    confidence = pose.confidence.copy()
    frame_count, point_count, coord_count = values.shape
    for point in range(point_count):
        point_valid = np.isfinite(values[:, point]).all(axis=1) & (confidence[:, point] > 0)
        index = 0
        while index < frame_count:
            if point_valid[index]:
                index += 1
                continue
            start = index
            while index < frame_count and not point_valid[index]:
                index += 1
            end = index
            gap = end - start
            if start == 0 or end == frame_count or gap > max_gap:
                continue
            left = start - 1
            right = end
            for frame in range(start, end):
                alpha = (frame - left) / (right - left)
                for coord in range(coord_count):
                    values[frame, point, coord] = (1.0 - alpha) * values[left, point, coord] + alpha * values[
                        right, point, coord
                    ]
                confidence[frame, point] = min(confidence[left, point], confidence[right, point]) * 0.75
    metadata = dict(pose.metadata)
    metadata["interpolated_max_gap_frames"] = int(max_gap)
    return replace(pose, landmarks=values, confidence=confidence, metadata=metadata)


def smooth_pose(pose: PoseSequence, window: int = 5) -> PoseSequence:
    if window < 1 or window % 2 == 0:
        raise ValueError("window必须为正奇数")
    if window == 1:
        return pose
    values = pose.landmarks
    valid = np.isfinite(values).all(axis=2) & (pose.confidence > 0)
    weighted_sum = np.zeros_like(values, dtype=np.float64)
    weight_sum = np.zeros(values.shape[:2], dtype=np.float64)
    radius = window // 2
    padded_values = np.pad(values, ((radius, radius), (0, 0), (0, 0)), constant_values=np.nan)
    padded_conf = np.pad(pose.confidence, ((radius, radius), (0, 0)), constant_values=0)
    weights = np.asarray([radius + 1 - abs(i - radius) for i in range(window)], dtype=np.float64)
    for offset, kernel_weight in enumerate(weights):
        current = padded_values[offset : offset + pose.frames]
        current_conf = padded_conf[offset : offset + pose.frames]
        current_valid = np.isfinite(current).all(axis=2) & (current_conf > 0)
        combined_weight = current_conf * current_valid * kernel_weight
        weighted_sum += np.nan_to_num(current, nan=0.0) * combined_weight[..., None]
        weight_sum += combined_weight
    smoothed = np.divide(
        weighted_sum,
        weight_sum[..., None],
        out=np.full_like(weighted_sum, np.nan),
        where=weight_sum[..., None] > 0,
    ).astype(np.float32)
    smoothed[~valid] = np.nan
    metadata = dict(pose.metadata)
    metadata["smoothing"] = {"method": "confidence_weighted_triangular", "window": int(window)}
    return replace(pose, landmarks=smoothed, metadata=metadata)


def normalize_shoulders(pose: PoseSequence) -> PoseSequence:
    values = pose.landmarks.copy()
    left = values[:, 11]
    right = values[:, 12]
    valid = np.isfinite(left).all(axis=1) & np.isfinite(right).all(axis=1)
    centers = np.full((pose.frames, 3), np.nan, dtype=np.float32)
    scales = np.full(pose.frames, np.nan, dtype=np.float32)
    centers[valid] = (left[valid] + right[valid]) / 2.0
    scales[valid] = np.linalg.norm(left[valid, :2] - right[valid, :2], axis=1)
    good_scale = valid & np.isfinite(scales) & (scales > 1e-5)
    if not np.any(good_scale):
        raise ValueError("无法归一化：所有帧都缺少有效肩部关键点")
    fallback_center = np.nanmedian(centers[good_scale], axis=0)
    fallback_scale = float(np.nanmedian(scales[good_scale]))
    centers[~good_scale] = fallback_center
    scales[~good_scale] = fallback_scale
    values = (values - centers[:, None, :]) / scales[:, None, None]
    metadata = dict(pose.metadata)
    metadata.update(
        {
            "normalization": "shoulder_center_and_width",
            "coordinate_system": "image_x_right_y_down_relative_z",
            "median_shoulder_width_before_normalization": fallback_scale,
        }
    )
    return replace(pose, landmarks=values.astype(np.float32), metadata=metadata)


def clean_pose(pose: PoseSequence, max_gap: int = 5, smoothing_window: int = 5) -> PoseSequence:
    cleaned = interpolate_short_gaps(pose, max_gap=max_gap)
    cleaned = smooth_pose(cleaned, window=smoothing_window)
    cleaned = normalize_shoulders(cleaned)
    metadata = dict(cleaned.metadata)
    metadata["stage"] = "clean"
    return replace(cleaned, metadata=metadata)
