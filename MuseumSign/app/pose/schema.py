from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

POSE_LANDMARKS = 33
LEFT_HAND_LANDMARKS = 21
RIGHT_HAND_LANDMARKS = 21
FACE_LANDMARKS = 468
TOTAL_LANDMARKS = POSE_LANDMARKS + LEFT_HAND_LANDMARKS + RIGHT_HAND_LANDMARKS + FACE_LANDMARKS

POSE_SLICE = slice(0, 33)
LEFT_HAND_SLICE = slice(33, 54)
RIGHT_HAND_SLICE = slice(54, 75)
FACE_SLICE = slice(75, 543)


@dataclass
class PoseSequence:
    landmarks: np.ndarray
    confidence: np.ndarray
    timestamps: np.ndarray
    fps: float
    metadata: dict[str, Any] = field(default_factory=dict)

    def validate(self) -> None:
        if self.landmarks.ndim != 3 or self.landmarks.shape[1:] != (TOTAL_LANDMARKS, 3):
            raise ValueError(f"landmarks必须为[T,{TOTAL_LANDMARKS},3]，实际为{self.landmarks.shape}")
        if self.confidence.shape != self.landmarks.shape[:2]:
            raise ValueError("confidence必须为[T,543]")
        if self.timestamps.shape != (self.landmarks.shape[0],):
            raise ValueError("timestamps长度必须与帧数一致")
        if self.landmarks.shape[0] == 0:
            raise ValueError("Pose不得为空")
        if not np.isfinite(self.fps) or self.fps <= 0:
            raise ValueError("fps必须为正数")
        if np.any(np.diff(self.timestamps) < 0):
            raise ValueError("timestamps必须单调递增")

    @property
    def frames(self) -> int:
        return int(self.landmarks.shape[0])

    @property
    def duration_seconds(self) -> float:
        return self.frames / self.fps


def save_pose(path: str | Path, pose: PoseSequence) -> Path:
    pose.validate()
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    metadata_json = json.dumps(pose.metadata, ensure_ascii=False, separators=(",", ":"))
    np.savez_compressed(
        target,
        landmarks=np.asarray(pose.landmarks, dtype=np.float32),
        confidence=np.asarray(pose.confidence, dtype=np.float32),
        timestamps=np.asarray(pose.timestamps, dtype=np.float64),
        fps=np.asarray(float(pose.fps), dtype=np.float32),
        metadata_json=np.asarray(metadata_json),
    )
    return target


def load_pose(path: str | Path) -> PoseSequence:
    source = Path(path)
    with np.load(source, allow_pickle=False) as data:
        raw_metadata = data["metadata_json"].item() if "metadata_json" in data else "{}"
        pose = PoseSequence(
            landmarks=np.asarray(data["landmarks"], dtype=np.float32),
            confidence=np.asarray(data["confidence"], dtype=np.float32),
            timestamps=np.asarray(data["timestamps"], dtype=np.float64),
            fps=float(np.asarray(data["fps"]).item()),
            metadata=json.loads(str(raw_metadata)),
        )
    pose.validate()
    return pose
