from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import tempfile
import threading
from dataclasses import replace
from pathlib import Path
from typing import Any
from urllib.parse import quote

import numpy as np

from app.avatar.animation import write_animated_docent_glb
from app.config import (
    DEFAULT_AVATAR,
    DEFAULT_LEXICON,
    DEFAULT_RULES,
    DEFAULT_SIGN_ASSETS,
    PROJECT_ROOT,
    ServiceError,
    _knowledge_path,
)
from app.knowledge.llm_client import LLMClient
from app.knowledge.qa_engine import _sentence_count, fallback_answer, llm_answer
from app.knowledge.retriever import _source_public, load_knowledge, retrieve_entries
from app.pose.schema import PoseSequence, load_pose
from app.pose.stitcher import resample_pose, stitch_poses, trim_idle_edges
from app.recognition.pose_extractor import extract_video
from app.recognition.sequence_recognition import recognize_demo_sequence
from app.recognition.sign_recognition import SignRecognitionError, SignRecognizer
from app.recognition.templates import load_patterns
from app.translation.gloss_planner import deterministic_glosses, llm_plan_glosses
from app.translation.repository import GlossRepository


class MuseumWebService:
    def __init__(
        self,
        *,
        knowledge_path: Path | None = None,
        avatar_path: Path | None = None,
        output_dir: Path | None = None,
        llm: LLMClient | None | bool = False,
        lexicon_path: Path = DEFAULT_LEXICON,
        rules_path: Path = DEFAULT_RULES,
        sign_assets_root: Path = DEFAULT_SIGN_ASSETS,
    ):
        self.knowledge_path = knowledge_path or _knowledge_path()
        self.entries = load_knowledge(self.knowledge_path)
        self._demo_items = self._load_demo_items()
        self.repository = GlossRepository(lexicon_path, rules_path, sign_assets_root)
        self.avatar_path = avatar_path if avatar_path is not None else DEFAULT_AVATAR
        self.output_dir = output_dir or PROJECT_ROOT / "outputs/generated"
        self.llm = LLMClient.from_environment() if llm is False else llm
        self._render_lock = threading.Lock()
        self._sign_recognizer: SignRecognizer | None = None
        self._sign_recognizer_lock = threading.Lock()

    def recognize_sign(self, body: dict[str, Any]) -> dict[str, Any]:
        """Recognize one segmented camera gesture against the active Pose set."""
        return self._recognizer().recognize(body)

    def _recognizer(self) -> SignRecognizer:
        if self._sign_recognizer is None:
            with self._sign_recognizer_lock:
                if self._sign_recognizer is None:
                    self._sign_recognizer = SignRecognizer(self.repository)
        return self._sign_recognizer

    def recognize_video_sequence(
        self, video_bytes: bytes, *, filename: str = "question.webm"
    ) -> dict[str, Any]:
        """Recognize one complete question clip against the demo phrases."""
        return self.recognize_video(video_bytes, filename=filename, sequence=True)

    def recognize_video(
        self, video_bytes: bytes, *, filename: str = "camera.webm", sequence: bool = False
    ) -> dict[str, Any]:
        """Extract one uploaded camera clip with the dataset's Python MediaPipe pipeline.

        The browser deliberately sends the original recording instead of running a
        second, different MediaPipe implementation in JavaScript.  This keeps the
        live input schema identical to the 350 recorded clips (Holistic 543 points)
        and leaves the existing closed-set matcher as the final classification step.
        One uploaded clip represents one sign/gloss; the UI controls the boundary.
        """
        if not isinstance(video_bytes, (bytes, bytearray)) or not video_bytes:
            raise SignRecognitionError("empty_video", "没有收到可识别的视频。", 400)
        safe_suffix = Path(str(filename)).suffix.lower()
        if safe_suffix not in {".webm", ".mp4", ".mov", ".mkv", ".avi", ".m4v"}:
            safe_suffix = ".webm"

        with tempfile.TemporaryDirectory(prefix="museum_sign_upload_") as temp_dir:
            temp_root = Path(temp_dir)
            source = temp_root / f"camera{safe_suffix}"
            extracted = temp_root / "camera_raw.npz"
            source.write_bytes(bytes(video_bytes))
            try:
                try:
                    extract_video(source, extracted, model_complexity=2)
                except RuntimeError as first_error:
                    # OpenCV builds without a WebM decoder are common on Windows.
                    # imageio-ffmpeg is already part of the pose extra, so use it
                    # only as a local conversion fallback and run the exact same
                    # extractor on the resulting MP4.
                    try:
                        from imageio_ffmpeg import get_ffmpeg_exe

                        converted = temp_root / "camera_converted.mp4"
                        subprocess.run(
                            [
                                get_ffmpeg_exe(),
                                "-y",
                                "-i",
                                str(source),
                                "-an",
                                "-c:v",
                                "libx264",
                                str(converted),
                            ],
                            check=True,
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.PIPE,
                            timeout=45,
                        )
                        extract_video(converted, extracted, model_complexity=2)
                    except Exception as conversion_error:
                        raise RuntimeError(str(first_error)) from conversion_error
                pose = load_pose(extracted)
            except (OSError, ValueError, RuntimeError) as error:
                raise SignRecognitionError(
                    "video_extract_failed",
                    "视频无法读取或提取手部关键点，请重新录制后重试。",
                    422,
                    detail=str(error)[:240],
                ) from error

            source_frames = pose.frames
            if sequence:
                patterns = load_patterns()
                result = recognize_demo_sequence(pose, self.repository, tuple(patterns))
            else:
                result = self._recognizer().recognize_pose(pose)
            result["extraction"] = {
                "backend": "python_mediapipe_holistic",
                "schema": "mediapipe_holistic_543",
                "source_frames": int(source_frames),
                "frames_used": result["frames"],
                "fps": round(float(pose.fps), 3),
            }
            return result

    def _asset_inventory(self) -> dict[str, int]:
        """Return the current video/Pose coverage for the active 350-term dataset."""
        signs_dir = self.repository.assets_root / "signs"
        raw_dir = self.repository.assets_root / "raw"
        clean_dir = self.repository.assets_root / "poses"
        resolved, _ = self.repository.resolve(self.repository.canonical_glosses())
        return {
            "lexicon_entries": len(self.repository.entries),
            "videos": len(list(signs_dir.glob("*.mp4"))),
            "raw_pose": len(list(raw_dir.glob("*.npz"))),
            "clean_pose": len(list(clean_dir.glob("*.npz"))),
            "video_ready": sum(1 for item in resolved if item.video_path and item.video_path.is_file()),
            "pose_ready": sum(1 for item in resolved if item.pose_path and item.pose_path.is_file()),
        }

    def _load_demo_items(self) -> list[dict[str, Any]]:
        document = json.loads(self.knowledge_path.read_text(encoding="utf-8"))
        allowed_ids = {entry["id"] for entry in self.entries}
        questions: list[dict[str, Any]] = []
        for item in document.get("demo_questions", []):
            if not isinstance(item, dict):
                continue
            question = item.get("question")
            exhibit_id = item.get("exhibit_id")
            answer_text = item.get("answer_text")
            if (
                isinstance(question, str)
                and 2 <= len(question.strip()) <= 300
                and isinstance(exhibit_id, str)
                and exhibit_id in allowed_ids
                and isinstance(answer_text, str)
                and _sentence_count(answer_text) == 2
            ):
                questions.append(
                    {
                        "question": question.strip(),
                        "exhibit_id": exhibit_id,
                        "answer_text": answer_text.strip(),
                        "glosses": item.get("glosses", []),
                    }
                )
            if len(questions) == 5:
                break
        return questions

    def demo_questions(self) -> dict[str, list[dict[str, str]]]:
        """Expose only the curated questions belonging to the active knowledge file."""
        questions = [
            {"question": item["question"], "exhibit_id": item["exhibit_id"]} for item in self._demo_items
        ]
        return {"questions": questions}

    def health(self) -> dict[str, Any]:
        asset_counts = self._asset_inventory()
        return {
            "status": "ok",
            "knowledge_entries": len(self.entries),
            "knowledge_file": self.knowledge_path.name,
            "lexicon_file": self.repository.lexicon_path.name,
            "sign_dataset": self.repository.assets_root.name,
            "asset_counts": asset_counts,
            "dataset_ready": asset_counts["pose_ready"] == asset_counts["lexicon_entries"],
            "llm_configured": self.llm is not None,
            "llm_provider": self.llm.provider if self.llm else None,
            "llm_model": self.llm.model if self.llm else None,
            "avatar_ready": self.avatar_path.is_file(),
            "avatar_file": self.avatar_path.name,
            "camera_recognition": {
                "available": asset_counts["pose_ready"] > 0,
                "mode": "video_upload_python_mediapipe_v1",
                "template_count": asset_counts["pose_ready"],
            },
        }

    def glosses(self) -> dict[str, Any]:
        resolved, _ = self.repository.resolve(self.repository.canonical_glosses())
        return {
            "entries": [
                {
                    "gloss": item.gloss,
                    "action_id": item.action_id,
                    "pose_available": bool(item.pose_path and item.pose_path.is_file()),
                    "video_available": bool(item.video_path and item.video_path.is_file()),
                }
                for item in resolved
            ]
        }

    def ask(self, question: str, input_mode: str = "text", exhibit_id: str | None = None) -> dict[str, Any]:
        if not isinstance(question, str) or not 2 <= len(question.strip()) <= 300:
            raise ServiceError("invalid_question", "问题需为2到300个字符的文字。", 400)
        if input_mode not in {"text", "recognized_sign", "sign_text"}:
            raise ServiceError(
                "invalid_input_mode", "目前支持文字问题，未来识别出的手语文字也可使用同一接口。", 400
            )
        question = question.strip()
        if exhibit_id is not None:
            if not isinstance(exhibit_id, str) or not re.fullmatch(r"EX\d{3}", exhibit_id):
                raise ServiceError("invalid_exhibit_id", "展品编号格式不正确。", 400)
            context = [entry for entry in self.entries if entry["id"] == exhibit_id]
            if not context:
                raise ServiceError("exhibit_not_found", "知识库中没有这个展品编号。")
            if any(entry["title"] in question for entry in self.entries if entry["id"] != exhibit_id):
                raise ServiceError("exhibit_conflict", "问题中的展品与页面指定的展品不一致。", 400)
        else:
            context = retrieve_entries(question, self.entries)
        notice = ""
        demo = next(
            (
                item
                for item in self._demo_items
                if item["question"] == question and item["exhibit_id"] == context[0]["id"]
            ),
            None,
        )
        if demo:
            answer_text = demo["answer_text"]
            planned = demo["glosses"]
            if (
                isinstance(planned, list)
                and planned
                and all(isinstance(term, str) and term.strip() for term in planned)
            ):
                expanded = self.repository.expand_terms(planned)
                _, unknown = self.repository.resolve(expanded)
                if not unknown and len(expanded) <= 40:
                    glosses, missing = expanded, []
                    sign_planning_mode = "curated_demo"
                else:
                    glosses, missing, _ = deterministic_glosses(answer_text, self.repository)
                    sign_planning_mode = "lexicon_fallback"
                    notice = "展示问题的预设词条与当前词表不一致，已按词表重新编排。"
            else:
                glosses, missing, _ = deterministic_glosses(answer_text, self.repository)
                sign_planning_mode = "lexicon_fallback"
                notice = "展示问题的预设词条缺失，已按词表重新编排。"
            sources = [_source_public(context[0])]
            mode = "curated_demo"
        elif self.llm:
            try:
                answer_text, source_ids = llm_answer(question, context, self.repository, self.llm)
                mode = "llm"
                sources = [_source_public(entry) for entry in context if entry["id"] in source_ids]
                try:
                    glosses, missing = llm_plan_glosses(answer_text, self.repository, self.llm)
                    sign_planning_mode = "llm"
                except (RuntimeError, ValueError, KeyError, TypeError) as error:
                    glosses, missing, _ = deterministic_glosses(answer_text, self.repository)
                    sign_planning_mode = "lexicon_fallback"
                    notice = f"手语编排未通过大模型校验，已改用词表规则（{type(error).__name__}）。"
            except ServiceError:
                raise
            except (RuntimeError, ValueError, KeyError, TypeError) as error:
                notice = f"大模型处理未完成，已改用展品资料直接回答（{type(error).__name__}）。"
                answer_text = fallback_answer(question, context[0])
                glosses, missing, _ = deterministic_glosses(answer_text, self.repository)
                sources = [_source_public(context[0])]
                mode = "knowledge_fallback"
                sign_planning_mode = "lexicon_fallback"
        else:
            answer_text = fallback_answer(question, context[0])
            glosses, missing, _ = deterministic_glosses(answer_text, self.repository)
            sources = [_source_public(context[0])]
            mode = "knowledge_fallback"
            sign_planning_mode = "lexicon_fallback"
            notice = "未配置可用的大模型，当前回答直接取自展品资料。"
        if mode == "llm":
            # A model can answer correctly yet mention details absent from the
            # current sign library. Preserve a grounded two-sentence answer
            # even when a shorter fallback would match more available signs.
            grounded_text = fallback_answer(question, context[0])
            grounded_glosses, grounded_missing, _ = deterministic_glosses(grounded_text, self.repository)
            title_missing = context[0]["title"] not in answer_text
            fallback_preserves_length = _sentence_count(grounded_text) >= _sentence_count(answer_text)
            if grounded_glosses and (
                fallback_preserves_length
                and len(grounded_missing) < len(missing)
                or title_missing
                and fallback_preserves_length
                and len(grounded_missing) <= len(missing)
            ):
                answer_text, glosses, missing = grounded_text, grounded_glosses, grounded_missing
                sources = [_source_public(context[0])]
                mode = "knowledge_fallback"
                sign_planning_mode = "lexicon_fallback"
                notice = "模型回答包含当前动作库难以完整表达的内容，已采用展品资料中的简明回答。"
        if not answer_text:
            raise ServiceError("empty_answer", "未能从展品资料生成回答。")
        if any(source["source_status"] == "user_provided_unverified" for source in sources):
            caution = "本回答依据用户提供的解说素材；史实与馆藏归属待核实。"
            notice = f"{caution} {notice}".strip()
        animation = self._render(answer_text, glosses)
        missing = list(dict.fromkeys([*missing, *animation["missing_pose_terms"]]))
        status = "partial" if missing or not animation["animation_url"] else "ready"
        return {
            "status": status,
            "question": question,
            "input_mode": input_mode,
            "exhibit_id": context[0]["id"],
            "answer_text": answer_text,
            "glosses": glosses,
            "playable_glosses": animation["playable_glosses"],
            "missing_terms": missing,
            "gloss_timeline": animation["gloss_timeline"],
            "sources": sources,
            "mode": mode,
            "answer_mode": mode,
            "notice": notice,
            "sign_planning_mode": sign_planning_mode,
            "animation_url": animation["animation_url"],
            "viewer_url": animation["viewer_url"],
            "duration_seconds": animation["duration_seconds"],
            "animated_bones": animation["animated_bones"],
            "translation_review_required": True,
        }

    def _render(self, answer_text: str, glosses: list[str]) -> dict[str, Any]:
        resolved, unknown = self.repository.resolve(glosses)
        missing = list(unknown)
        playable: list[tuple[str, Path, PoseSequence]] = []
        for item in resolved:
            if not item.pose_path or not item.pose_path.is_file():
                missing.append(item.gloss)
                continue
            pose = load_pose(item.pose_path)
            if pose.metadata.get("quality", {}).get("status") == "失败":
                missing.append(item.gloss)
                continue
            playable.append((item.gloss, item.pose_path, pose))
        empty = {
            "animation_url": None,
            "viewer_url": None,
            "duration_seconds": 0,
            "animated_bones": 0,
            "gloss_timeline": [],
            "playable_glosses": [],
            "missing_pose_terms": missing,
        }
        if not playable:
            return empty
        if len(playable) > 40:
            raise ServiceError("too_many_glosses", "一次最多生成40个手语动作词条。", 400)
        if not self.avatar_path.is_file():
            raise ServiceError("avatar_missing", "数字人模型文件不存在。", 503)
        first_meta = playable[0][2].metadata
        ref_width, ref_height = first_meta.get("width"), first_meta.get("height")
        if (
            not isinstance(ref_width, (int, float))
            or not isinstance(ref_height, (int, float))
            or ref_width <= 0
            or ref_height <= 0
        ):
            raise ServiceError("pose_dimensions_missing", "词条Pose缺少原视频宽高，无法映射数字人。")
        ref_ratio = ref_height / ref_width
        corrected: list[PoseSequence] = []
        timeline: list[dict[str, Any]] = []
        total_frames = 0
        for gloss, _, pose in playable:
            width, height = pose.metadata.get("width"), pose.metadata.get("height")
            if (
                not isinstance(width, (int, float))
                or not isinstance(height, (int, float))
                or width <= 0
                or height <= 0
            ):
                raise ServiceError("pose_dimensions_missing", f"{gloss}的Pose缺少原视频宽高。")
            # Each clip may come from a different recording aspect ratio.
            # The animation writer applies one final reference ratio after stitching.
            landmarks = pose.landmarks.copy()
            landmarks[:, :, 1] *= np.float32((height / width) / ref_ratio)
            prepared = trim_idle_edges(replace(pose, landmarks=landmarks))
            corrected.append(prepared)
            resized = resample_pose(prepared, 30.0)
            overlap = min(5, total_frames // 4, resized.frames // 4) if total_frames else 0
            start_frame = total_frames - overlap
            total_frames = start_frame + resized.frames
            timeline.append(
                {
                    "gloss": gloss,
                    "start_seconds": round(start_frame / 30.0, 3),
                    "end_seconds": round(total_frames / 30.0, 3),
                }
            )
        stitched = stitch_poses(corrected, target_fps=30.0, blend_frames=5)
        stat = self.avatar_path.stat()
        fingerprint = {
            "answer_text": answer_text,
            "glosses": glosses,
            "stitch_profile": "trim_idle_edges_v2_dataset350",
            "retarget_profile": "bounded_wrist_thumb_opposition_v4",
            "avatar": [self.avatar_path.name, stat.st_size, stat.st_mtime_ns],
            "poses": [[path.name, path.stat().st_size, path.stat().st_mtime_ns] for _, path, _ in playable],
        }
        digest = hashlib.sha256(json.dumps(fingerprint, ensure_ascii=False).encode("utf-8")).hexdigest()[:24]
        self.output_dir.mkdir(parents=True, exist_ok=True)
        target = self.output_dir / f"{digest}.glb"
        with self._render_lock:
            if not target.is_file():
                temporary = self.output_dir / f"{digest}.part.glb"
                try:
                    report = write_animated_docent_glb(
                        self.avatar_path,
                        stitched,
                        temporary,
                        subtitle=answer_text,
                        source_width=int(ref_width),
                        source_height=int(ref_height),
                    )
                    os.replace(temporary, target)
                finally:
                    if temporary.exists():
                        temporary.unlink()
            else:
                report = {"duration_seconds": stitched.duration_seconds, "animated_bones": 36}
        animation_url = f"/outputs/generated/{target.name}"
        viewer_url = f"/viewer/?model={quote(animation_url, safe='')}&embed=1"
        return {
            "animation_url": animation_url,
            "viewer_url": viewer_url,
            "duration_seconds": report["duration_seconds"],
            "animated_bones": report["animated_bones"],
            "gloss_timeline": timeline,
            "playable_glosses": [gloss for gloss, _, _ in playable],
            "missing_pose_terms": missing,
        }
