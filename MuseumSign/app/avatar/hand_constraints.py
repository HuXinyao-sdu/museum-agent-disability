from __future__ import annotations

import numpy as np
from scipy.spatial.transform import Rotation

from app.pose.schema import PoseSequence


def _unit(vector: np.ndarray) -> np.ndarray | None:
    if not np.isfinite(vector).all():
        return None
    length = float(np.linalg.norm(vector))
    return vector / length if length > 1e-6 else None


def _basis(forward: np.ndarray, across: np.ndarray) -> np.ndarray | None:
    first = _unit(forward)
    if first is None:
        return None
    second = _unit(across - np.dot(across, first) * first)
    if second is None:
        return None
    return np.column_stack((first, second, np.cross(first, second)))


def _camera_to_avatar(vector: np.ndarray) -> np.ndarray:
    # Saved recordings are not mirrored. VRM 1.0 faces +Z; image Y is down.
    return np.asarray([vector[0], -vector[1], -vector[2]], dtype=np.float64)


def _align_quaternion_sign(current: np.ndarray, previous: np.ndarray) -> np.ndarray:
    return -current if np.dot(current, previous) < 0 else current


def _rotation_distance(left: Rotation, right: Rotation) -> float:
    return float((left.inv() * right).magnitude())


def _approach_rotation(
    previous: Rotation, target: Rotation, max_step: float, response: float = 0.7
) -> Rotation:
    """Follow the shortest rotation arc without allowing a one-frame spin."""
    delta = (previous.inv() * target).as_rotvec()
    angle = float(np.linalg.norm(delta))
    if angle < 1e-8:
        return previous
    fraction = min(1.0, max_step / angle) * response
    return previous * Rotation.from_rotvec(delta * fraction)


def _hand_landmark_basis(pose: PoseSequence, frame: int, base: int) -> np.ndarray | None:
    indices = [base + index for index in (0, 5, 9, 17)]
    if any(
        pose.confidence[frame, index] <= 0 or not np.isfinite(pose.landmarks[frame, index]).all()
        for index in indices
    ):
        return None
    points = pose.landmarks[frame]
    forward = _camera_to_avatar(points[base + 9] - points[base])
    across = _camera_to_avatar(points[base + 17] - points[base + 5])
    # Holistic reports hand confidence as 1 whenever a hand is detected. Reject
    # collapsed palm geometry as well; otherwise its normal can flip 180 degrees.
    if np.linalg.norm(forward) < 0.06 or np.linalg.norm(across) < 0.06:
        return None
    if np.linalg.norm(np.cross(forward, across)) < 0.2 * np.linalg.norm(forward) * np.linalg.norm(across):
        return None
    return _basis(forward, across)


def _finger_measurements(
    pose: PoseSequence,
    frame: int,
    base: int,
    indices: tuple[int, ...],
    palm_basis: np.ndarray,
    finger: str,
    rest_splay: float,
) -> tuple[list[float], float] | None:
    points = [base + index for index in (0, *indices)]
    if any(
        pose.confidence[frame, index] <= 0 or not np.isfinite(pose.landmarks[frame, index]).all()
        for index in points
    ):
        return None
    source = pose.landmarks[frame]
    segments = [
        _unit(_camera_to_avatar(source[points[i + 1]] - source[points[i]])) for i in range(len(points) - 1)
    ]
    if any(segment is None for segment in segments):
        return None
    across = palm_basis[:, 1]
    bends = []
    for parent, child in zip(segments[:-1], segments[1:]):
        if finger != "Thumb":
            parent = _unit(parent - np.dot(parent, across) * across)
            child = _unit(child - np.dot(child, across) * across)
        if parent is None or child is None:
            return None
        bends.append(
            float(
                np.arctan2(np.dot(np.cross(parent, child), across), np.clip(np.dot(parent, child), -1.0, 1.0))
            )
        )
    first = segments[1]
    source_splay = float(np.arctan2(np.dot(first, palm_basis[:, 1]), np.dot(first, palm_basis[:, 0])))
    splay = (source_splay - rest_splay + np.pi) % (2 * np.pi) - np.pi
    return bends, splay


def _thumb_measurements(
    pose: PoseSequence,
    frame: int,
    base: int,
    palm_basis: np.ndarray,
) -> tuple[np.ndarray, np.ndarray] | None:
    """Thumb phalanges need palm-plane flexion as well as opposition."""
    indices = [base + index for index in (1, 2, 3, 4)]
    if any(
        pose.confidence[frame, index] <= 0 or not np.isfinite(pose.landmarks[frame, index]).all()
        for index in indices
    ):
        return None
    points = pose.landmarks[frame, indices]
    segments = [_unit(_camera_to_avatar(points[index + 1] - points[index])) for index in range(3)]
    if any(segment is None for segment in segments):
        return None
    local = np.asarray(segments) @ palm_basis
    azimuth = np.arctan2(local[:, 1], local[:, 0])
    elevation = np.arctan2(local[:, 2], np.linalg.norm(local[:, :2], axis=1))
    return azimuth, elevation


def _wrapped_angle(angle: float) -> float:
    return float((angle + np.pi) % (2 * np.pi) - np.pi)
