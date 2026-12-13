from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.pose.processing import clean_pose
from app.pose.schema import PoseSequence, load_pose
from app.recognition.sign_recognition import (
    SignRecognitionError,
    _compact_features,
    _fill_missing,
)
from app.translation.repository import GlossRepository


@dataclass(frozen=True)
class DemoPattern:
    question: str
    exhibit_id: str
    glosses: tuple[str, ...]


def _features(pose: PoseSequence, sample_step: int) -> tuple[np.ndarray, np.ndarray]:
    values = pose.landmarks[::sample_step, :75, :]
    confidence = pose.confidence[::sample_step, :75]
    valid = np.isfinite(values).all(axis=2) & (confidence > 0)
    filled, valid = _fill_missing(values, valid)
    return _compact_features(filled, valid)


def _align(
    query: tuple[np.ndarray, np.ndarray],
    reference: tuple[np.ndarray, np.ndarray],
    boundaries: list[int],
) -> tuple[float, list[int]]:
    q_values, q_valid = query
    r_values, r_valid = reference
    n, m = len(q_values), len(r_values)
    if not n or not m:
        return float("inf"), []
    costs = np.full((n + 1, m + 1), np.inf, dtype=np.float32)
    moves = np.zeros((n + 1, m + 1), dtype=np.uint8)
    costs[0, 0] = 0.0
    for i in range(1, n + 1):
        mask = q_valid[i - 1][None, :] & r_valid
        count = mask.sum(axis=1)
        delta = q_values[i - 1][None, :] - r_values
        distances = np.sqrt(np.sum(np.where(mask, delta * delta, 0), axis=1) / np.maximum(count, 1))
        distances[count < 36] = 2.0
        for j in range(1, m + 1):
            # Penalize extreme duration warping; otherwise a single static pose
            # can consume a whole word and create a plausible but false match.
            diagonal = costs[i - 1, j - 1]
            horizontal = costs[i, j - 1] + 0.035
            vertical = costs[i - 1, j] + 0.035
            move = int(np.argmin((diagonal, horizontal, vertical)))
            costs[i, j] = distances[j - 1] + (diagonal, horizontal, vertical)[move]
            moves[i, j] = move
    i, j = n, m
    path: list[tuple[int, int]] = []
    while i > 0 and j > 0:
        path.append((i - 1, j - 1))
        move = moves[i, j]
        if move == 0:
            i -= 1
            j -= 1
        elif move == 1:
            j -= 1
        else:
            i -= 1
    path.reverse()
    mapped = []
    for boundary in boundaries:
        positions = [qi for qi, rj in path if rj >= boundary]
        mapped.append(positions[0] if positions else n - 1)
    return float(costs[n, m] / max(len(path), 1)), mapped


def recognize_demo_sequence(
    pose: PoseSequence,
    repository: GlossRepository,
    patterns: tuple[DemoPattern, ...],
) -> dict:
    pose.validate()
    if pose.frames < 18:
        raise SignRecognitionError("invalid_frame_count", "整句视频太短，请录制完整问题。", 400)
    if pose.duration_seconds > 45:
        raise SignRecognitionError("video_too_long", "整句视频请控制在 45 秒以内。", 400)
    try:
        clean = clean_pose(pose)
    except ValueError as error:
        raise SignRecognitionError("landmarks_missing", "视频缺少完整的双肩关键点。", 422) from error
    step = max(1, round(pose.fps / 10))
    query = _features(clean, step)
    results = []
    for pattern in patterns:
        resolved, missing = repository.resolve(pattern.glosses)
        if (
            missing
            or len(resolved) != len(pattern.glosses)
            or any(item.pose_path is None for item in resolved)
        ):
            continue
        parts = [_features(load_pose(item.pose_path), step) for item in resolved]
        boundaries = np.cumsum([len(part[0]) for part in parts])[:-1].tolist()
        reference = (np.concatenate([part[0] for part in parts]), np.concatenate([part[1] for part in parts]))
        score, cuts = _align(query, reference, boundaries)
        results.append((score, pattern, cuts))
    if not results:
        raise SignRecognitionError("templates_unavailable", "整句展示词条的 Pose 模板不完整。", 503)
    results.sort(key=lambda item: item[0])
    best_score, best_pattern, cuts = results[0]
    runner_up = results[1][0] if len(results) > 1 else float("inf")
    # A strict demo threshold avoids reporting a wrong museum question for an
    # unrelated recording. This is a distance, not calibrated probability.
    accepted = best_score < 0.26 and (runner_up - best_score > 0.07 or best_score < 0.07)
    bounds = [0, *cuts, len(query[0])]
    segments = [
        {
            "gloss": gloss,
            "start_seconds": round(bounds[i] * step / pose.fps, 2),
            "end_seconds": round(min(bounds[i + 1] * step / pose.fps, pose.duration_seconds), 2),
        }
        for i, gloss in enumerate(best_pattern.glosses)
    ]
    return {
        "status": "recognized" if accepted else "uncertain",
        "question": best_pattern.question if accepted else None,
        "exhibit_id": best_pattern.exhibit_id if accepted else None,
        "glosses": list(best_pattern.glosses) if accepted else [],
        "segments": segments if accepted else [],
        "distance": round(best_score, 4),
        "runner_up_distance": round(runner_up, 4),
        "mode": "demo_question_template_sequence_v2",
        "frames": pose.frames,
    }
