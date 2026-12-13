from __future__ import annotations

from dataclasses import dataclass, replace
from pathlib import Path
from threading import Lock
from typing import Any

import numpy as np

from app.pose.processing import clean_pose
from app.pose.schema import PoseSequence, load_pose
from app.translation.repository import GlossRepository

# Pose (33) + both hands (21 + 21).  Face landmarks are intentionally left out
# of the first matcher: they are useful later for non-manual features, but the
# hands and upper body carry most of the vocabulary signal and keep requests
# small enough for interactive camera use.
MATCH_LANDMARKS = 75
MATCH_POINTS = np.asarray(
    [0, 11, 12, 13, 14, 15, 16, 23, 24, *range(33, 54), *range(54, 75)],
    dtype=np.int32,
)
TARGET_FRAMES = 48
MIN_FRAMES = 10
MAX_FRAMES = 180


class SignRecognitionError(Exception):
    """A user-correctable camera recognition request error."""

    def __init__(self, code: str, message: str, status: int = 422, **details: Any):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.details = details


@dataclass(frozen=True)
class _Template:
    gloss: str
    action_id: str
    path: Path
    values: np.ndarray
    valid: np.ndarray


def _as_float_array(value: Any, *, name: str) -> np.ndarray:
    try:
        array = np.asarray(value, dtype=np.float32)
    except (TypeError, ValueError) as error:
        raise SignRecognitionError("invalid_landmarks", f"{name}不是有效的数字数组。", 400) from error
    if not np.isfinite(array).all():
        # NaN is used internally for missing MediaPipe points, but JSON has no
        # portable NaN representation.  Treat non-finite request values as
        # missing rather than allowing them to poison the distance calculation.
        array = np.nan_to_num(array, nan=0.0, posinf=0.0, neginf=0.0)
    return array


def _normalise_live(values: np.ndarray, confidence: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Match the clean dataset's shoulder-centred coordinate system."""

    values = values.copy()
    valid = np.isfinite(values).all(axis=2) & (confidence > 0)
    left = values[:, 11]
    right = values[:, 12]
    shoulder_valid = valid[:, 11] & valid[:, 12]
    centers = np.full((values.shape[0], 3), np.nan, dtype=np.float32)
    scales = np.full(values.shape[0], np.nan, dtype=np.float32)
    centers[shoulder_valid] = (left[shoulder_valid] + right[shoulder_valid]) / 2.0
    scales[shoulder_valid] = np.linalg.norm(left[shoulder_valid, :2] - right[shoulder_valid, :2], axis=1)
    good = shoulder_valid & np.isfinite(scales) & (scales > 1e-5)
    if not np.any(good):
        raise SignRecognitionError("landmarks_missing", "没有检测到完整的双肩关键点，请正面对准摄像头。", 422)
    fallback_center = np.nanmedian(centers[good], axis=0)
    fallback_scale = float(np.nanmedian(scales[good]))
    centers[~good] = fallback_center
    scales[~good] = fallback_scale
    values = (values - centers[:, None, :]) / scales[:, None, None]
    values[~valid] = np.nan
    return values.astype(np.float32), valid


def _fill_missing(values: np.ndarray, valid: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Interpolate short gaps so a single dropped hand frame is harmless."""

    filled = values.copy()
    usable = valid.copy()
    frame_count, point_count, coord_count = filled.shape
    frame_axis = np.arange(frame_count)
    for point in range(point_count):
        point_ok = usable[:, point] & np.isfinite(filled[:, point]).all(axis=1)
        good_indices = np.flatnonzero(point_ok)
        if good_indices.size == 0:
            filled[:, point] = 0.0
            usable[:, point] = False
            continue
        for coord in range(coord_count):
            filled[:, point, coord] = np.interp(frame_axis, good_indices, filled[good_indices, point, coord])
        # Extrapolated edge values are safe for matching, but keep the original
        # validity mask so confidence weighting can ignore those edges.
    return filled, usable


def _resample(
    values: np.ndarray, valid: np.ndarray, target_frames: int = TARGET_FRAMES
) -> tuple[np.ndarray, np.ndarray]:
    if values.shape[0] == target_frames:
        return values, valid
    source_axis = np.linspace(0.0, 1.0, values.shape[0])
    target_axis = np.linspace(0.0, 1.0, target_frames)
    result = np.empty((target_frames, values.shape[1], values.shape[2]), dtype=np.float32)
    result_valid = np.zeros((target_frames, values.shape[1]), dtype=bool)
    for point in range(values.shape[1]):
        point_valid = valid[:, point] & np.isfinite(values[:, point]).all(axis=1)
        indices = np.flatnonzero(point_valid)
        if indices.size == 0:
            result[:, point] = 0.0
            continue
        for coord in range(values.shape[2]):
            result[:, point, coord] = np.interp(
                target_axis, source_axis[indices], values[indices, point, coord]
            )
        # A resampled frame is considered valid when its nearest source frame
        # has a valid landmark. This avoids weighting long missing runs.
        nearest = np.clip(
            np.rint(np.interp(target_axis, source_axis, np.arange(values.shape[0]))).astype(int),
            0,
            values.shape[0] - 1,
        )
        result_valid[:, point] = point_valid[nearest]
    return result, result_valid


def _compact_features(values: np.ndarray, valid: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    selected = values[:, MATCH_POINTS, :]
    selected_valid = valid[:, MATCH_POINTS]
    return selected.reshape(selected.shape[0], -1), np.repeat(selected_valid, 3, axis=1)


def _mirror_live(values: np.ndarray, confidence: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Create the selfie-camera alternative before shoulder normalisation.

    Some browsers expose the front-camera stream in the same mirrored
    orientation that is shown in the preview.  The Holistic model can then
    swap image-side hands even though the recorded templates were extracted
    from an unmirrored MP4.  Evaluating both orientations is safer than making
    the user guess which preview convention their browser uses.
    """

    mirrored = values.copy()
    mirrored_confidence = confidence.copy()
    mirrored[:, :, 0] = 1.0 - mirrored[:, :, 0]
    # Swap the left/right landmarks that are part of the 75-point matcher.
    for left, right in ((11, 12), (13, 14), (15, 16), (23, 24)):
        mirrored[:, [left, right]] = mirrored[:, [right, left]]
        mirrored_confidence[:, [left, right]] = mirrored_confidence[:, [right, left]]
    mirrored[:, 33:54], mirrored[:, 54:75] = (mirrored[:, 54:75].copy(), mirrored[:, 33:54].copy())
    mirrored_confidence[:, 33:54], mirrored_confidence[:, 54:75] = (
        mirrored_confidence[:, 54:75].copy(),
        mirrored_confidence[:, 33:54].copy(),
    )
    return mirrored, mirrored_confidence


def _mirror_x_only(values: np.ndarray, confidence: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Alternative for browsers that mirror pixels but preserve handedness."""

    mirrored = values.copy()
    mirrored[:, :, 0] = 1.0 - mirrored[:, :, 0]
    return mirrored, confidence.copy()


def _distance(query: tuple[np.ndarray, np.ndarray], template: tuple[np.ndarray, np.ndarray]) -> float:
    query_values, query_valid = query
    template_values, template_valid = template
    mask = query_valid & template_valid
    if not np.any(mask):
        return float("inf")
    delta = query_values - template_values
    position = float(np.sqrt(np.mean(np.square(delta[mask]))))
    if query_values.shape[0] < 2:
        return position
    velocity_mask = mask[1:] & mask[:-1]
    if not np.any(velocity_mask):
        return position
    velocity = (query_values[1:] - query_values[:-1]) - (template_values[1:] - template_values[:-1])
    motion = float(np.sqrt(np.mean(np.square(velocity[velocity_mask]))))
    return 0.75 * position + 0.25 * motion


class SignRecognizer:
    """Lazy-loaded 350-class template recognizer."""

    def __init__(self, repository: GlossRepository):
        self.repository = repository
        self._templates: tuple[_Template, ...] | None = None
        self._load_lock = Lock()

    @property
    def template_count(self) -> int:
        return len(self._load_templates())

    def _load_templates(self) -> tuple[_Template, ...]:
        if self._templates is not None:
            return self._templates
        with self._load_lock:
            if self._templates is not None:
                return self._templates
            resolved, _ = self.repository.resolve(self.repository.canonical_glosses())
            templates: list[_Template] = []
            for item in resolved:
                if not item.pose_path or not item.pose_path.is_file():
                    continue
                try:
                    pose = load_pose(item.pose_path)
                    values = pose.landmarks[:, :MATCH_LANDMARKS, :]
                    confidence = pose.confidence[:, :MATCH_LANDMARKS]
                    valid = np.isfinite(values).all(axis=2) & (confidence > 0)
                    values, valid = _fill_missing(values, valid)
                    values, valid = _resample(values, valid)
                    feature_values, feature_valid = _compact_features(values, valid)
                    templates.append(
                        _Template(item.gloss, item.action_id, item.pose_path, feature_values, feature_valid)
                    )
                except (OSError, ValueError, KeyError):
                    # A single malformed asset should not make all camera input
                    # unavailable; the inventory endpoint still reports it.
                    continue
            if not templates:
                raise SignRecognitionError(
                    "templates_unavailable", "没有可用于摄像头识别的 clean Pose。", 503
                )
            self._templates = tuple(templates)
            return self._templates

    def recognize(self, body: dict[str, Any]) -> dict[str, Any]:
        raw_frames = body.get("frames")
        if not isinstance(raw_frames, list):
            raise SignRecognitionError("invalid_landmarks", "请求必须包含 frames 数组。", 400)
        frames = _as_float_array(raw_frames, name="frames")
        if frames.ndim != 3 or frames.shape[1] < MATCH_LANDMARKS or frames.shape[2] != 3:
            raise SignRecognitionError(
                "invalid_landmarks", f"frames 应为[T,>=75,3]，实际为 {list(frames.shape)}。", 400
            )
        if not MIN_FRAMES <= frames.shape[0] <= MAX_FRAMES:
            raise SignRecognitionError(
                "invalid_frame_count", f"动作片段需要 {MIN_FRAMES}～{MAX_FRAMES} 帧。", 400
            )
        raw_confidence = body.get("confidence")
        if raw_confidence is None:
            confidence = np.ones(frames.shape[:2], dtype=np.float32)
        else:
            confidence = _as_float_array(raw_confidence, name="confidence")
            if (
                confidence.ndim != 2
                or confidence.shape[0] != frames.shape[0]
                or confidence.shape[1] < MATCH_LANDMARKS
            ):
                raise SignRecognitionError(
                    "invalid_confidence", "confidence 必须与 frames 的前两维对应。", 400
                )
        frames = frames[:, :MATCH_LANDMARKS, :]
        confidence = confidence[:, :MATCH_LANDMARKS]

        def make_query(raw_values: np.ndarray, raw_confidence: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
            normalised, valid = _normalise_live(raw_values, raw_confidence)
            normalised, valid = _fill_missing(normalised, valid)
            normalised, valid = _resample(normalised, valid)
            return _compact_features(normalised, valid)

        queries = [("normal", make_query(frames, confidence))]
        x_only_frames, x_only_confidence = _mirror_x_only(frames, confidence)
        try:
            queries.append(("mirrored_x", make_query(x_only_frames, x_only_confidence)))
        except SignRecognitionError:
            pass
        mirrored_frames, mirrored_confidence = _mirror_live(frames, confidence)
        try:
            queries.append(("mirrored", make_query(mirrored_frames, mirrored_confidence)))
        except SignRecognitionError:
            # A malformed mirror candidate should not hide a valid normal
            # candidate; this can happen when one shoulder is missing.
            pass

        return self._rank_queries(queries, int(frames.shape[0]))

    def recognize_pose(self, pose: PoseSequence) -> dict[str, Any]:
        """Match a Python MediaPipe upload using the template cleaning steps."""
        pose.validate()
        if pose.frames < MIN_FRAMES:
            raise SignRecognitionError("invalid_frame_count", "视频动作太短，请至少录制约半秒。", 400)

        def make_query(values: np.ndarray, confidence: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
            variant = replace(pose, landmarks=values, confidence=confidence)
            try:
                cleaned = clean_pose(variant)
            except ValueError as error:
                raise SignRecognitionError(
                    "landmarks_missing", "没有检测到完整的双肩关键点，请正面对准摄像头。", 422
                ) from error
            selected = cleaned.landmarks[:, :MATCH_LANDMARKS, :]
            valid = np.isfinite(selected).all(axis=2) & (cleaned.confidence[:, :MATCH_LANDMARKS] > 0)
            selected, valid = _fill_missing(selected, valid)
            selected, valid = _resample(selected, valid)
            return _compact_features(selected, valid)

        queries = [("normal", make_query(pose.landmarks, pose.confidence))]
        for orientation, transform in (("mirrored_x", _mirror_x_only), ("mirrored", _mirror_live)):
            values, confidence = transform(pose.landmarks, pose.confidence)
            try:
                queries.append((orientation, make_query(values, confidence)))
            except SignRecognitionError:
                pass
        return self._rank_queries(queries, pose.frames)

    def _rank_queries(
        self,
        queries: list[tuple[str, tuple[np.ndarray, np.ndarray]]],
        frame_count: int,
    ) -> dict[str, Any]:
        """Rank one or more camera orientations against all available templates."""

        candidates: list[dict[str, Any]] = []
        for template in self._load_templates():
            best_orientation, best_distance = min(
                (
                    (orientation, _distance(query, (template.values, template.valid)))
                    for orientation, query in queries
                ),
                key=lambda item: item[1],
            )
            candidates.append(
                {
                    "gloss": template.gloss,
                    "action_id": template.action_id,
                    "distance": best_distance,
                    "orientation": best_orientation,
                }
            )
        candidates.sort(key=lambda item: item["distance"])
        best = candidates[0]
        second_distance = candidates[1]["distance"] if len(candidates) > 1 else best["distance"]
        finite_distances = [item["distance"] for item in candidates if np.isfinite(item["distance"])]
        typical = float(np.median(finite_distances)) if finite_distances else 1.0
        scale = max(0.06, typical * 0.45)
        similarity = float(np.exp(-best["distance"] / scale))
        margin = max(0.0, float(second_distance - best["distance"]))
        separation = float(np.clip(margin / max(second_distance, 1e-6), 0.0, 1.0))
        confidence_score = float(np.clip(0.8 * similarity + 0.2 * separation, 0.0, 1.0))
        accepted = confidence_score >= 0.32 and separation >= 0.005
        return {
            "status": "recognized" if accepted else "uncertain",
            "gloss": best["gloss"],
            "action_id": best["action_id"],
            "orientation": best["orientation"],
            "confidence": round(confidence_score, 4),
            "score_kind": "uncalibrated_template_match",
            "distance": round(float(best["distance"]), 6),
            "margin": round(margin, 6),
            "frames": int(frame_count),
            "top_k": [
                {
                    "gloss": item["gloss"],
                    "action_id": item["action_id"],
                    "distance": round(float(item["distance"]), 6),
                }
                for item in candidates[:5]
            ],
            "matcher": "template_resampling_v1",
        }
