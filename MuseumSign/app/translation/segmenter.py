from __future__ import annotations

import json
import re
from typing import Any

SEGMENT_TYPES = {"content", "function", "modal", "predicate", "punctuation"}
SIGN_POLICIES = {"required", "optional", "usually_omit", "never_sign"}


def parse_json_object(value: str) -> dict[str, Any]:
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError as error:
        raise ValueError(f"大模型没有返回合法JSON：{error}") from error
    if not isinstance(parsed, dict):
        raise ValueError("大模型返回值必须是JSON对象")
    return parsed


def _without_spacing(value: str) -> str:
    return re.sub(r"\s+", "", value)


def validate_source_segmentation(
    value: dict[str, Any], expected_source_text: str | None = None
) -> tuple[str, list[dict[str, Any]], list[str]]:
    source_text = value.get("source_text")
    segments = value.get("source_segments")
    candidates = value.get("compound_candidates", [])
    if not isinstance(source_text, str) or not source_text.strip():
        raise ValueError("source_text必须是非空字符串")
    if expected_source_text is not None and _without_spacing(source_text) != _without_spacing(
        expected_source_text
    ):
        raise ValueError("P2的source_text与P1的answer_text不一致")
    if not isinstance(segments, list) or not segments:
        raise ValueError("source_segments必须是非空数组")
    if not isinstance(candidates, list) or not all(isinstance(item, str) and item for item in candidates):
        raise ValueError("compound_candidates必须是非空字符串数组或空数组")

    cleaned: list[dict[str, Any]] = []
    for expected_index, item in enumerate(segments):
        if not isinstance(item, dict):
            raise ValueError("source_segments中的每一项都必须是对象")
        index = item.get("index")
        text = item.get("text")
        segment_type = item.get("type")
        sign_policy = item.get("sign_policy")
        if index != expected_index:
            raise ValueError("source_segments.index必须从0开始连续递增")
        if not isinstance(text, str) or not text:
            raise ValueError(f"第{expected_index}个片段text不能为空")
        if segment_type not in SEGMENT_TYPES:
            raise ValueError(f"第{expected_index}个片段type无效：{segment_type}")
        if sign_policy not in SIGN_POLICIES:
            raise ValueError(f"第{expected_index}个片段sign_policy无效：{sign_policy}")
        if segment_type == "punctuation" and sign_policy != "never_sign":
            raise ValueError("标点片段必须标记为never_sign")
        cleaned.append({"index": index, "text": text, "type": segment_type, "sign_policy": sign_policy})
    if _without_spacing("".join(item["text"] for item in cleaned)) != _without_spacing(source_text):
        raise ValueError("P2删除、增加或重排了原文；source_segments拼接结果必须等于source_text")
    return source_text, cleaned, [item.strip() for item in candidates]
