"""Clean and normalize raw NPZ pose clips."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app.pose.processing import clean_pose
from app.pose.quality import quality_report
from app.pose.schema import load_pose, save_pose


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="清洗、平滑并归一化MediaPipe Pose词条")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--input", type=Path)
    source.add_argument("--all", action="store_true")
    parser.add_argument("--input-dir", type=Path, default=PROJECT_ROOT / "assets" / "raw")
    parser.add_argument("--output-dir", type=Path, default=PROJECT_ROOT / "assets" / "poses")
    parser.add_argument("--max-gap", type=int, default=5)
    parser.add_argument("--smoothing-window", type=int, default=5)
    parser.add_argument("--overwrite", action="store_true")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    sources = [args.input] if args.input else sorted(args.input_dir.glob("*.npz"))
    if not sources:
        print("没有找到原始Pose文件。", file=sys.stderr)
        return 1
    failures = 0
    for source in sources:
        target = args.output_dir / source.name
        if target.exists() and not args.overwrite:
            print(f"跳过已有清洗Pose：{target.name}")
            continue
        try:
            cleaned = clean_pose(load_pose(source), args.max_gap, args.smoothing_window)
            report = quality_report(cleaned)
            cleaned.metadata["quality"] = report
            save_pose(target, cleaned)
            print(f"已清洗：{target}，质量状态：{report['status']}")
        except (OSError, ValueError) as error:
            failures += 1
            print(f"失败 {source.name}：{error}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
