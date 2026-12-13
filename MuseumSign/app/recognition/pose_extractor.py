from __future__ import annotations

from pathlib import Path

import numpy as np

from app.pose.schema import PoseSequence, save_pose


def _landmark_block(landmark_list, count: int, use_visibility: bool = False) -> tuple[np.ndarray, np.ndarray]:
    points = np.full((count, 3), np.nan, dtype=np.float32)
    confidence = np.zeros(count, dtype=np.float32)
    if landmark_list is None:
        return points, confidence
    for index, landmark in enumerate(landmark_list.landmark[:count]):
        points[index] = [landmark.x, landmark.y, landmark.z]
        confidence[index] = float(getattr(landmark, "visibility", 1.0) if use_visibility else 1.0)
    return points, confidence


def extract_video(video_path: Path, output_path: Path, model_complexity: int) -> Path:
    try:
        import cv2
        import mediapipe as mp
    except ImportError as error:
        raise RuntimeError("缺少Pose依赖，请运行：python -m pip install -r requirements.txt") from error

    if not hasattr(mp, "solutions") or not hasattr(mp.solutions, "holistic"):
        raise RuntimeError("当前MediaPipe版本不包含solutions.holistic，请安装支持Holistic的MediaPipe版本")
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        raise RuntimeError(f"无法打开视频：{video_path}")
    fps = float(capture.get(cv2.CAP_PROP_FPS))
    if not np.isfinite(fps) or fps <= 0:
        fps = 30.0
    width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    landmark_frames: list[np.ndarray] = []
    confidence_frames: list[np.ndarray] = []

    with mp.solutions.holistic.Holistic(
        static_image_mode=False,
        model_complexity=model_complexity,
        smooth_landmarks=False,
        refine_face_landmarks=False,
        min_detection_confidence=0.5,
        min_tracking_confidence=0.5,
    ) as holistic:
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            result = holistic.process(rgb)
            pose_points, pose_conf = _landmark_block(result.pose_landmarks, 33, use_visibility=True)
            left_points, left_conf = _landmark_block(result.left_hand_landmarks, 21)
            right_points, right_conf = _landmark_block(result.right_hand_landmarks, 21)
            face_points, face_conf = _landmark_block(result.face_landmarks, 468)
            landmark_frames.append(
                np.concatenate([pose_points, left_points, right_points, face_points], axis=0)
            )
            confidence_frames.append(np.concatenate([pose_conf, left_conf, right_conf, face_conf], axis=0))
    capture.release()
    if not landmark_frames:
        raise RuntimeError(f"视频没有可读取帧：{video_path}")
    landmarks = np.asarray(landmark_frames, dtype=np.float32)
    confidence = np.asarray(confidence_frames, dtype=np.float32)
    timestamps = np.arange(landmarks.shape[0], dtype=np.float64) / fps
    stem_parts = video_path.stem.split("_", 2)
    action_id = stem_parts[0] if stem_parts else "UNKNOWN"
    pose = PoseSequence(
        landmarks=landmarks,
        confidence=confidence,
        timestamps=timestamps,
        fps=fps,
        metadata={
            "schema": "mediapipe_holistic_543",
            "stage": "raw",
            "source_video": video_path.name,
            "action_id": action_id,
            "width": width,
            "height": height,
            "saved_video_mirrored": False,
        },
    )
    return save_pose(output_path, pose)
