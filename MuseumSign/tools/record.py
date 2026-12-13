"""Manifest-driven Chinese Sign Language source-video recorder.

The preview may be mirrored, but saved video is unmirrored and contains no guide
graphics. Each accepted take receives a new version instead of overwriting data.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

ACTION_ID_RE = re.compile(r"(?:MUS|CSL)\d{3,}$")
SAFE_SLUG_RE = re.compile(r"[a-z0-9][a-z0-9_]*$")


@dataclass(frozen=True)
class SignEntry:
    action_id: str
    gloss: str
    slug: str
    category: str
    entry_type: str
    aliases: tuple[str, ...]
    recording_required: bool
    recording_hint: str

    @property
    def file_stem(self) -> str:
        return f"{self.action_id}_{self.slug}"


def load_manifest(path: Path, include_optional: bool = False) -> list[SignEntry]:
    with path.open("r", encoding="utf-8") as file:
        payload = json.load(file)
    raw_entries = payload.get("entries")
    if not isinstance(raw_entries, list) or not raw_entries:
        raise ValueError(f"词表中缺少 entries：{path}")

    entries: list[SignEntry] = []
    for row_number, item in enumerate(raw_entries, start=1):
        try:
            entry = SignEntry(
                action_id=str(item["action_id"]).strip(),
                gloss=str(item["gloss"]).strip(),
                slug=str(item["slug"]).strip(),
                category=str(item.get("category", "未分类")).strip(),
                entry_type=str(item.get("entry_type", "atomic")).strip(),
                aliases=tuple(str(value).strip() for value in item.get("aliases", []) if str(value).strip()),
                recording_required=bool(item.get("recording_required", True)),
                recording_hint=str(item.get("recording_hint", "动作前后回到自然待机")).strip(),
            )
        except (KeyError, TypeError) as error:
            raise ValueError(f"词表第 {row_number} 条字段不完整：{error}") from error
        if include_optional or entry.recording_required:
            entries.append(entry)

    ids = [entry.action_id for entry in entries]
    glosses = [entry.gloss for entry in entries]
    slugs = [entry.slug for entry in entries]
    if len(ids) != len(set(ids)):
        raise ValueError("词表存在重复 action_id")
    if len(glosses) != len(set(glosses)):
        raise ValueError("词表存在重复标准 Gloss")
    if len(slugs) != len(set(slugs)):
        raise ValueError("词表存在重复 slug")
    for entry in entries:
        if not ACTION_ID_RE.fullmatch(entry.action_id):
            raise ValueError(f"action_id 格式错误：{entry.action_id}")
        if not SAFE_SLUG_RE.fullmatch(entry.slug):
            raise ValueError(f"slug 只能使用小写 ASCII、数字和下划线：{entry.slug}")
    return entries


def parse_args() -> argparse.Namespace:
    project_root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description="博物馆中国手语动作源视频录制工具")
    parser.add_argument("--manifest", type=Path, default=project_root / "data" / "lexicon.json")
    parser.add_argument("--camera", type=int, default=0, help="摄像头序号，默认 0")
    parser.add_argument("--output-dir", type=Path, default=project_root / "assets" / "signs")
    parser.add_argument("--limit", type=int, help="本轮最多显示多少个词条")
    parser.add_argument("--start-index", type=int, default=1, help="从当前筛选结果的第几个词条开始")
    parser.add_argument("--start-id", help="从指定动作 ID 开始，例如 MUS001；优先于 --start-index")
    parser.add_argument(
        "--include-optional", action="store_true", help="包含 recording_required=false 的词条"
    )
    parser.add_argument("--width", type=int, default=1920)
    parser.add_argument("--height", type=int, default=1080)
    parser.add_argument("--fps", type=float, default=30.0)
    parser.add_argument("--countdown", type=int, default=3)
    parser.add_argument("--auto-extract-pose", action="store_true", help="每次保存后立即提取原始 Pose")
    parser.add_argument("--list", action="store_true", help="只打印词条，不打开摄像头")
    return parser.parse_args()


def next_take_path(output_dir: Path, entry: SignEntry) -> Path:
    versions: list[int] = []
    pattern = re.compile(rf"{re.escape(entry.file_stem)}_v(\d+)\.mp4$", re.IGNORECASE)
    for candidate in output_dir.glob(f"{entry.file_stem}_v*.mp4"):
        match = pattern.fullmatch(candidate.name)
        if match:
            versions.append(int(match.group(1)))
    return output_dir / f"{entry.file_stem}_v{max(versions, default=0) + 1:02d}.mp4"


def latest_take(output_dir: Path, entry: SignEntry) -> Path | None:
    candidates = sorted(output_dir.glob(f"{entry.file_stem}_v*.mp4"))
    return candidates[-1] if candidates else None


def letterbox_frame(frame, width: int, height: int, cv2, np):
    source_height, source_width = frame.shape[:2]
    scale = min(width / source_width, height / source_height)
    resized_width = max(1, round(source_width * scale))
    resized_height = max(1, round(source_height * scale))
    resized = cv2.resize(frame, (resized_width, resized_height), interpolation=cv2.INTER_AREA)
    canvas = np.zeros((height, width, 3), dtype=np.uint8)
    x = (width - resized_width) // 2
    y = (height - resized_height) // 2
    canvas[y : y + resized_height, x : x + resized_width] = resized
    return canvas


class RecorderApp:
    def __init__(self, args, entries, cv2, np, image_class, image_tk_class, ffmpeg_exe, tk, messagebox):
        self.args = args
        self.entries = entries
        self.cv2 = cv2
        self.np = np
        self.image_class = image_class
        self.image_tk_class = image_tk_class
        self.ffmpeg_exe = ffmpeg_exe
        self.tk = tk
        self.messagebox = messagebox
        self.project_root = Path(__file__).resolve().parents[1]

        self.output_dir = args.output_dir.resolve()
        self.temp_dir = self.output_dir / ".recording"
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.temp_dir.mkdir(parents=True, exist_ok=True)
        self.index = self._initial_index()
        self.recording = False
        self.finalizing = False
        self.counting_down = False
        self.writer = None
        self.temp_path: Path | None = None
        self.pending_target: Path | None = None
        self.frame_count = 0

        backend = cv2.CAP_DSHOW if os.name == "nt" else cv2.CAP_ANY
        self.capture = cv2.VideoCapture(args.camera, backend)
        if not self.capture.isOpened():
            raise RuntimeError(f"无法打开摄像头 {args.camera}，可尝试 --camera 1")
        self.capture.set(cv2.CAP_PROP_FRAME_WIDTH, args.width)
        self.capture.set(cv2.CAP_PROP_FRAME_HEIGHT, args.height)
        self.capture.set(cv2.CAP_PROP_FPS, args.fps)

        self.root = tk.Tk()
        self.root.title("博物馆中国手语动作录制器")
        self.root.configure(bg="#152238")
        self.root.protocol("WM_DELETE_WINDOW", self.close)
        self.root.bind("<space>", lambda _event: self.toggle_recording())
        self.root.bind("<Left>", lambda _event: self.previous())
        self.root.bind("<Right>", lambda _event: self.next())
        self.root.bind("<Escape>", lambda _event: self.close())

        self.progress_var = tk.StringVar()
        self.gloss_var = tk.StringVar()
        self.meta_var = tk.StringVar()
        self.hint_var = tk.StringVar()
        self.filename_var = tk.StringVar()
        self.status_var = tk.StringVar()
        self.timer_var = tk.StringVar()
        self.mirror_var = tk.BooleanVar(value=True)

        tk.Label(
            self.root,
            textvariable=self.progress_var,
            font=("Microsoft YaHei UI", 14),
            fg="#B8C7DE",
            bg="#152238",
        ).pack(pady=(12, 2))
        tk.Label(
            self.root,
            textvariable=self.gloss_var,
            font=("Microsoft YaHei UI", 34, "bold"),
            fg="white",
            bg="#152238",
            wraplength=1050,
        ).pack(pady=2)
        tk.Label(
            self.root, textvariable=self.meta_var, font=("Microsoft YaHei UI", 12), fg="#8FD3FF", bg="#152238"
        ).pack()
        tk.Label(
            self.root,
            textvariable=self.hint_var,
            font=("Microsoft YaHei UI", 12),
            fg="#FFD27F",
            bg="#152238",
            wraplength=1100,
        ).pack(pady=(4, 1))
        tk.Label(
            self.root, textvariable=self.filename_var, font=("Consolas", 11), fg="#C5D8F4", bg="#152238"
        ).pack(pady=(0, 6))

        self.video_label = tk.Label(self.root, bg="black")
        self.video_label.pack(padx=18, pady=4)
        status_row = tk.Frame(self.root, bg="#152238")
        status_row.pack(fill="x", padx=18, pady=6)
        tk.Label(
            status_row,
            textvariable=self.status_var,
            anchor="w",
            font=("Microsoft YaHei UI", 11),
            fg="#E7EDF7",
            bg="#152238",
        ).pack(side="left", fill="x", expand=True)
        tk.Label(
            status_row,
            textvariable=self.timer_var,
            anchor="e",
            font=("Consolas", 15, "bold"),
            fg="#FF6B6B",
            bg="#152238",
        ).pack(side="right")

        controls = tk.Frame(self.root, bg="#152238")
        controls.pack(pady=(2, 12))
        self.previous_button = tk.Button(controls, text="上一个  ←", width=12, command=self.previous)
        self.previous_button.grid(row=0, column=0, padx=5)
        self.record_button = tk.Button(
            controls,
            text="开始录制  Space",
            width=18,
            command=self.toggle_recording,
            bg="#2E8B57",
            fg="white",
        )
        self.record_button.grid(row=0, column=1, padx=5)
        self.next_button = tk.Button(controls, text="跳过/下一个  →", width=16, command=self.next)
        self.next_button.grid(row=0, column=2, padx=5)
        tk.Checkbutton(
            controls,
            text="镜像预览（文件不镜像）",
            variable=self.mirror_var,
            bg="#152238",
            fg="white",
            selectcolor="#152238",
            activebackground="#152238",
        ).grid(row=0, column=3, padx=10)

        self._move_to_first_missing()
        self._refresh_entry_labels()

    @property
    def entry(self) -> SignEntry:
        return self.entries[self.index]

    def _initial_index(self) -> int:
        if self.args.start_id:
            for index, entry in enumerate(self.entries):
                if entry.action_id == self.args.start_id:
                    return index
            raise ValueError(f"未在词表中找到 --start-id {self.args.start_id}")
        if not 1 <= self.args.start_index <= len(self.entries):
            raise ValueError(f"--start-index 必须在 1 和 {len(self.entries)} 之间")
        return self.args.start_index - 1

    def _move_to_first_missing(self) -> None:
        for index in range(self.index, len(self.entries)):
            if latest_take(self.output_dir, self.entries[index]) is None:
                self.index = index
                return

    def _refresh_entry_labels(self) -> None:
        current = latest_take(self.output_dir, self.entry)
        aliases = "、".join(self.entry.aliases) if self.entry.aliases else "无"
        self.progress_var.set(f"{self.index + 1} / {len(self.entries)}    {self.entry.action_id}")
        self.gloss_var.set(self.entry.gloss)
        self.meta_var.set(
            f"类别：{self.entry.category}    类型：{self.entry.entry_type}    同义词：{aliases}"
        )
        self.hint_var.set(f"录制提示：{self.entry.recording_hint}；动作前后各保持 0.5–1 秒自然待机")
        self.filename_var.set(f"下一个文件：{next_take_path(self.output_dir, self.entry).name}")
        if current:
            self.status_var.set(f"已有素材：{current.name}。再次录制会新增版本，不覆盖旧文件。")
        elif not self.recording and not self.counting_down:
            self.status_var.set("准备就绪。上半身、双手、面部都在框内后按空格。")

    def run(self) -> None:
        self._update_preview()
        self.root.mainloop()

    def _draw_guide(self, preview):
        height, width = preview.shape[:2]
        color = (90, 210, 255)
        self.cv2.rectangle(
            preview,
            (int(width * 0.12), int(height * 0.08)),
            (int(width * 0.88), int(height * 0.94)),
            color,
            2,
        )
        self.cv2.line(
            preview, (width // 2, int(height * 0.08)), (width // 2, int(height * 0.94)), (90, 130, 180), 1
        )
        self.cv2.ellipse(
            preview,
            (width // 2, int(height * 0.23)),
            (int(width * 0.08), int(height * 0.13)),
            0,
            0,
            360,
            color,
            2,
        )
        return preview

    def _update_preview(self) -> None:
        ok, frame = self.capture.read()
        if ok:
            normalized = letterbox_frame(frame, self.args.width, self.args.height, self.cv2, self.np)
            if self.recording and self.writer is not None:
                self.writer.write(normalized)
                self.frame_count += 1
                self.timer_var.set(f"REC  {self.frame_count / self.args.fps:05.1f}s")
            preview = self.cv2.flip(normalized, 1) if self.mirror_var.get() else normalized.copy()
            preview = self._draw_guide(preview)
            preview = self.cv2.cvtColor(preview, self.cv2.COLOR_BGR2RGB)
            image = self.image_class.fromarray(preview)
            image.thumbnail((960, 540))
            photo = self.image_tk_class.PhotoImage(image)
            self.video_label.configure(image=photo)
            self.video_label.image = photo
        else:
            self.status_var.set("读取摄像头失败，请检查是否被其他软件占用。")
        self.root.after(max(1, round(1000 / self.args.fps)), self._update_preview)

    def toggle_recording(self) -> None:
        if self.finalizing or self.counting_down:
            return
        self.stop_recording() if self.recording else self.start_countdown()

    def start_countdown(self) -> None:
        self.pending_target = next_take_path(self.output_dir, self.entry)
        self.counting_down = True
        self._set_navigation_enabled(False)
        self.record_button.configure(state="disabled")
        self._countdown_tick(self.args.countdown)

    def _countdown_tick(self, value: int) -> None:
        if value > 0:
            self.status_var.set(f"{value} 秒后开始。请保持自然待机姿势。")
            self.timer_var.set(str(value))
            self.root.after(1000, lambda: self._countdown_tick(value - 1))
            return
        self.counting_down = False
        self._begin_recording()

    def _begin_recording(self) -> None:
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
        self.temp_path = self.temp_dir / f"{self.entry.action_id}_{stamp}.avi"
        self.writer = self.cv2.VideoWriter(
            str(self.temp_path),
            self.cv2.VideoWriter_fourcc(*"MJPG"),
            self.args.fps,
            (self.args.width, self.args.height),
        )
        if not self.writer.isOpened():
            self.writer.release()
            self.writer = None
            self._restore_controls()
            self.messagebox.showerror("录制失败", "无法创建临时视频，请检查目录权限。")
            return
        self.frame_count = 0
        self.recording = True
        self.record_button.configure(text="结束并保存  Space", state="normal", bg="#C0392B")
        self.status_var.set("正在录制：先保持自然姿势约 0.5 秒，再完成动作。")
        self.timer_var.set("REC  000.0s")

    def stop_recording(self) -> None:
        if not self.recording or self.finalizing:
            return
        if self.frame_count < self.args.fps:
            self.messagebox.showwarning("录制过短", "当前不足 1 秒，请完整做完动作后再结束。")
            return
        self.finalizing = True
        self.record_button.configure(state="disabled")
        self.status_var.set("请保持结束姿势 0.5 秒……")
        self.root.after(500, self._finalize_recording)

    def _finalize_recording(self) -> None:
        self.recording = False
        if self.writer is not None:
            self.writer.release()
        self.writer = None
        self.timer_var.set("")
        target = self.pending_target or next_take_path(self.output_dir, self.entry)
        partial = target.with_suffix(".partial.mp4")
        command = [
            self.ffmpeg_exe,
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(self.temp_path),
            "-an",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-r",
            str(self.args.fps),
            "-movflags",
            "+faststart",
            str(partial),
        ]
        result = subprocess.run(command, capture_output=True, text=True, check=False)
        if result.returncode != 0:
            self.finalizing = False
            self._restore_controls()
            self.messagebox.showerror(
                "视频转换失败", f"临时文件已保留：\n{self.temp_path}\n\n{result.stderr[-800:]}"
            )
            return
        os.replace(partial, target)
        if self.temp_path and self.temp_path.exists():
            self.temp_path.unlink()
        self._append_log(target, self.frame_count / self.args.fps)
        self.finalizing = False
        self._restore_controls()
        self.status_var.set(f"已保存：{target.name}")
        if self.args.auto_extract_pose:
            self._extract_pose(target)
        self.root.after(800, self._advance_after_save)

    def _restore_controls(self) -> None:
        self._set_navigation_enabled(True)
        self.record_button.configure(text="开始录制  Space", state="normal", bg="#2E8B57")

    def _append_log(self, target: Path, duration: float) -> None:
        path = self.output_dir / "recording_log_v2.csv"
        write_header = not path.exists()
        with path.open("a", newline="", encoding="utf-8-sig") as file:
            writer = csv.writer(file)
            if write_header:
                writer.writerow(
                    [
                        "action_id",
                        "gloss",
                        "category",
                        "entry_type",
                        "filename",
                        "version",
                        "recorded_at",
                        "duration_seconds",
                        "fps",
                        "width",
                        "height",
                        "pose_status",
                    ]
                )
            version = re.search(r"_v(\d+)\.mp4$", target.name)
            writer.writerow(
                [
                    self.entry.action_id,
                    self.entry.gloss,
                    self.entry.category,
                    self.entry.entry_type,
                    target.name,
                    version.group(1) if version else "",
                    datetime.now().isoformat(timespec="seconds"),
                    f"{duration:.2f}",
                    f"{self.args.fps:g}",
                    self.args.width,
                    self.args.height,
                    "pending" if not self.args.auto_extract_pose else "requested",
                ]
            )

    def _extract_pose(self, target: Path) -> None:
        command = [
            sys.executable,
            str(self.project_root / "tools" / "extract_pose.py"),
            "--input",
            str(target),
        ]
        result = subprocess.run(command, cwd=self.project_root, capture_output=True, text=True, check=False)
        if result.returncode == 0:
            self.status_var.set(f"视频与原始 Pose 已保存：{target.name}")
        else:
            self.messagebox.showwarning(
                "Pose 提取未完成", "视频已安全保存。请安装 pose 依赖后批量提取。\n\n" + result.stderr[-800:]
            )

    def _advance_after_save(self) -> None:
        self.pending_target = None
        if self.index < len(self.entries) - 1:
            self.index += 1
            self._refresh_entry_labels()
        else:
            self.status_var.set(f"本轮 {len(self.entries)} 个词条已到末尾。")

    def _set_navigation_enabled(self, enabled: bool) -> None:
        state = "normal" if enabled else "disabled"
        self.previous_button.configure(state=state)
        self.next_button.configure(state=state)

    def previous(self) -> None:
        if not (self.recording or self.counting_down or self.finalizing):
            self.index = max(0, self.index - 1)
            self._refresh_entry_labels()

    def next(self) -> None:
        if not (self.recording or self.counting_down or self.finalizing):
            self.index = min(len(self.entries) - 1, self.index + 1)
            self._refresh_entry_labels()

    def close(self) -> None:
        if (self.recording or self.counting_down or self.finalizing) and not self.messagebox.askyesno(
            "退出确认", "当前录制尚未保存，确定退出吗？"
        ):
            return
        if self.writer is not None:
            self.writer.release()
        self.capture.release()
        self.root.destroy()


def select_entries(args: argparse.Namespace) -> list[SignEntry]:
    entries = load_manifest(args.manifest.resolve(), args.include_optional)
    if args.limit is not None:
        if args.limit < 1:
            raise ValueError("--limit 必须大于 0")
        entries = entries[: args.limit]
    if not entries:
        raise ValueError("当前筛选条件没有可录制词条")
    return entries


def main() -> int:
    args = parse_args()
    try:
        entries = select_entries(args)
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(f"词表加载失败：{error}", file=sys.stderr)
        return 2
    if args.list:
        for index, entry in enumerate(entries, start=1):
            aliases = "、".join(entry.aliases) or "-"
            print(
                f"{index:03d}\t{entry.action_id}\t{entry.gloss}\t{entry.category}\t{entry.entry_type}\t{aliases}"
            )
        return 0

    try:
        import tkinter as tk
        from tkinter import messagebox

        import cv2
        import numpy as np
        from imageio_ffmpeg import get_ffmpeg_exe
        from PIL import Image, ImageTk
    except ImportError as error:
        print(
            "缺少录制依赖。请在项目目录运行：\n  python -m pip install -r requirements.txt\n\n"
            f"原始错误：{error}",
            file=sys.stderr,
        )
        return 2
    try:
        RecorderApp(args, entries, cv2, np, Image, ImageTk, get_ffmpeg_exe(), tk, messagebox).run()
    except (RuntimeError, ValueError) as error:
        print(f"启动失败：{error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
