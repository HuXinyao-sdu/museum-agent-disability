"""Generate a compact CSV/JSON quality report for pose assets."""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app.pose.quality import quality_report
from app.pose.schema import load_pose


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="检查Pose词条的身体、双手和面部关键点完整率")
    parser.add_argument("--input-dir", type=Path, default=PROJECT_ROOT / "assets" / "poses")
    parser.add_argument("--output", type=Path, default=PROJECT_ROOT / "assets" / "poses" / "pose_quality.csv")
    parser.add_argument("--json", type=Path, default=PROJECT_ROOT / "assets" / "poses" / "pose_quality.json")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    rows: list[dict] = []
    for source in sorted(args.input_dir.glob("*.npz")):
        try:
            report = quality_report(load_pose(source))
            rows.append({"file": source.name, **report})
        except (OSError, ValueError) as error:
            rows.append({"file": source.name, "status": "失败", "error": str(error)})
    if not rows:
        print("没有找到清洗后的Pose文件。", file=sys.stderr)
        return 1
    args.output.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = sorted({key for row in rows for key in row}, key=lambda key: (key != "file", key))
    with args.output.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    args.json.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"已生成质量报告：{args.output}")
    return 1 if any(row.get("status") == "失败" for row in rows) else 0


if __name__ == "__main__":
    raise SystemExit(main())
