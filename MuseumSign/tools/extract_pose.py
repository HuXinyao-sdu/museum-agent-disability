"""Extract MediaPipe Holistic landmarks from the independent sign dataset."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))


from app.recognition.pose_extractor import extract_video


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="从真人手语视频提取身体、双手和面部关键点")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--input", type=Path, help="单个MP4文件")
    source.add_argument("--all", action="store_true", help="处理新手势库 signs 下所有词条视频")
    parser.add_argument("--manifest", type=Path, default=PROJECT_ROOT / "data" / "lexicon.json")
    parser.add_argument("--video-dir", type=Path, default=PROJECT_ROOT / "assets" / "signs")
    parser.add_argument("--output-dir", type=Path, default=PROJECT_ROOT / "assets" / "raw")
    parser.add_argument("--action-id", help="批量处理时只处理指定动作ID")
    parser.add_argument("--overwrite", action="store_true")
    parser.add_argument("--model-complexity", type=int, choices=(0, 1, 2), default=2)
    return parser.parse_args()


def _latest_videos(args: argparse.Namespace) -> list[Path]:
    document = json.loads(args.manifest.read_text(encoding="utf-8"))
    videos: list[Path] = []
    for entry in document["entries"]:
        if not entry.get("recording_required", True):
            continue
        if args.action_id and entry["action_id"] != args.action_id:
            continue
        matches = sorted(args.video_dir.glob(f"{entry['action_id']}_{entry['slug']}_v*.mp4"))
        if matches:
            videos.append(matches[-1])
    return videos


def main() -> int:
    args = parse_args()
    videos = [args.input] if args.input else _latest_videos(args)
    if not videos:
        print("没有找到可处理的视频。", file=sys.stderr)
        return 1
    failures = 0
    for video in videos:
        output = args.output_dir / f"{video.stem}.npz"
        if output.exists() and not args.overwrite:
            print(f"跳过已有Pose：{output.name}")
            continue
        try:
            created = extract_video(video.resolve(), output.resolve(), args.model_complexity)
            print(f"已提取：{created}")
        except RuntimeError as error:
            failures += 1
            print(f"失败 {video.name}：{error}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
