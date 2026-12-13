"""Render a canonical pose NPZ as a simple skeleton preview MP4."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import numpy as np

from app.pose.schema import load_pose

BODY_CONNECTIONS = [
    (11, 12),
    (11, 13),
    (13, 15),
    (12, 14),
    (14, 16),
    (11, 23),
    (12, 24),
    (23, 24),
]
HAND_CONNECTIONS = [
    (0, 1),
    (1, 2),
    (2, 3),
    (3, 4),
    (0, 5),
    (5, 6),
    (6, 7),
    (7, 8),
    (5, 9),
    (9, 10),
    (10, 11),
    (11, 12),
    (9, 13),
    (13, 14),
    (14, 15),
    (15, 16),
    (13, 17),
    (17, 18),
    (18, 19),
    (19, 20),
    (0, 17),
]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="把Pose关键点渲染成骨架预览视频")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--width", type=int, default=960)
    parser.add_argument("--height", type=int, default=720)
    return parser.parse_args()


def _xy(point: np.ndarray, width: int, height: int, normalized: bool) -> tuple[int, int]:
    if normalized:
        scale = min(width, height) * 0.18
        return int(width / 2 + point[0] * scale), int(height * 0.45 + point[1] * scale)
    return int(point[0] * width), int(point[1] * height)


def _draw_connections(frame, points, connections, offset, color, cv2, normalized):
    height, width = frame.shape[:2]
    for start, end in connections:
        a = points[offset + start]
        b = points[offset + end]
        if np.isfinite(a).all() and np.isfinite(b).all():
            cv2.line(frame, _xy(a, width, height, normalized), _xy(b, width, height, normalized), color, 3)


def main() -> int:
    try:
        import cv2
    except ImportError as error:
        print(f"缺少OpenCV：{error}", file=sys.stderr)
        return 2
    args = parse_args()
    pose = load_pose(args.input)
    target = args.output or args.input.with_name(f"{args.input.stem}_preview.mp4")
    target.parent.mkdir(parents=True, exist_ok=True)
    writer = cv2.VideoWriter(
        str(target), cv2.VideoWriter_fourcc(*"mp4v"), pose.fps, (args.width, args.height)
    )
    if not writer.isOpened():
        print("无法创建预览视频。", file=sys.stderr)
        return 1
    normalized = pose.metadata.get("normalization") == "shoulder_center_and_width"
    for points in pose.landmarks:
        frame = np.full((args.height, args.width, 3), 245, dtype=np.uint8)
        _draw_connections(frame, points, BODY_CONNECTIONS, 0, (40, 80, 180), cv2, normalized)
        _draw_connections(frame, points, HAND_CONNECTIONS, 33, (40, 160, 70), cv2, normalized)
        _draw_connections(frame, points, HAND_CONNECTIONS, 54, (180, 80, 40), cv2, normalized)
        writer.write(frame)
    writer.release()
    print(f"已生成骨架预览：{target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
