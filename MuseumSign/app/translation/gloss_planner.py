from __future__ import annotations

import re
from typing import Any

from app.knowledge.llm_client import LLMClient
from app.knowledge.prompts import (
    COMPOUND_SEGMENT_SYSTEM_PROMPT,
    SEMANTIC_SEGMENT_SYSTEM_PROMPT,
    SIGN_ORDER_SYSTEM_PROMPT,
)
from app.translation.compound import validate_compound_expansion
from app.translation.repository import GlossRepository
from app.translation.segmenter import _without_spacing, validate_source_segmentation

PUNCTUATION = set("，。！？、；：,.!?;:《》〈〉“”‘’（）()\n\r\t ")
# Keep these words in the Chinese subtitle, but allow the final Gloss plan to
# omit grammatical particles and pronouns when the 350-term sign library does
# not contain a dedicated sign. Content Glosses are still matched first.
OPTIONAL_FUNCTION_WORDS = {
    "的",
    "了",
    "可",
    "以",
    "与",
    "及",
    "和",
    "并",
    "在",
    "中",
    "是",
    "有",
    "也",
    "还",
    "能",
    "会",
    "被",
    "这",
    "它",
    "后",
    "其",
    "个",
    "只",
    "上",
    "很",
    "都",
    "过",
    "着",
}


def deterministic_glosses(
    answer_text: str, repository: GlossRepository
) -> tuple[list[str], list[str], list[str]]:
    """Conservative fallback: preserve unknown spans instead of inventing signs."""
    candidates: dict[str, str] = {}
    for entry in repository.entries:
        for term in [entry["gloss"], *entry.get("aliases", [])]:
            if term:
                candidates[term] = term
    for rule in repository.rules:
        for term in [rule["term"], *rule.get("aliases", [])]:
            if term:
                candidates[term] = term
    candidates["用于"] = "用途"
    ordered = sorted(candidates, key=len, reverse=True)
    glosses: list[str] = []
    missing: list[str] = []
    omitted: list[str] = []
    index = 0
    while index < len(answer_text):
        # Without a decimal-point sign, rendering 21.6 as "二一六" changes
        # the quantity. Keep the whole number in the uncovered-term list.
        decimal = re.match(r"\d+\.\d+", answer_text[index:])
        if decimal:
            missing.append(decimal.group())
            index += len(decimal.group())
            continue
        char = answer_text[index]
        if char in PUNCTUATION:
            index += 1
            continue
        matched = next((term for term in ordered if answer_text.startswith(term, index)), None)
        if matched:
            glosses.extend(repository.expand_terms([candidates[matched]]))
            index += len(matched)
            continue
        if char in OPTIONAL_FUNCTION_WORDS:
            omitted.append(char)
            index += 1
            continue
        start = index
        index += 1
        while (
            index < len(answer_text)
            and answer_text[index] not in PUNCTUATION
            and answer_text[index] not in OPTIONAL_FUNCTION_WORDS
        ):
            if any(answer_text.startswith(term, index) for term in ordered):
                break
            index += 1
        missing.append(answer_text[start:index])
    return glosses, missing, omitted


def llm_plan_glosses(
    answer_text: str, repository: GlossRepository, client: LLMClient
) -> tuple[list[str], list[str]]:
    # The local demo must remain responsive when a compact model struggles
    # with the strict four-stage JSON plan. A timed-out stage uses the
    # conservative lexicon planner in ask(), without losing the Chinese answer.
    p2 = client.complete_json(
        SEMANTIC_SEGMENT_SYSTEM_PROMPT, {"answer_text": answer_text}, timeout_seconds=25
    )
    source_text, segments, _ = validate_source_segmentation(p2, expected_source_text=answer_text)
    available = set(repository.canonical_glosses())
    p3 = client.complete_json(
        COMPOUND_SEGMENT_SYSTEM_PROMPT,
        {
            "source_text": source_text,
            "source_segments": segments,
            "available_glosses": sorted(available),
            "compound_rules": repository.rules,
        },
        timeout_seconds=25,
    )
    expanded, p3_missing = validate_compound_expansion(p3, segments, available)
    p4 = client.complete_json(
        SIGN_ORDER_SYSTEM_PROMPT,
        {
            "source_text": source_text,
            "source_segments": segments,
            "expanded_segments": expanded,
            "available_glosses": sorted(available),
            "p3_missing_terms": p3_missing,
        },
        timeout_seconds=25,
    )
    glosses, omitted, _, p4_missing = validate_sign_order_result(p4, source_text, segments, available)
    if len(glosses) > 40:
        raise ValueError("大模型生成的手语词条过多")
    return glosses, list(dict.fromkeys([*p3_missing, *p4_missing]))


def validate_sign_order_result(
    value: dict[str, Any],
    source_text: str,
    source_segments: list[dict[str, Any]],
    available_glosses: set[str],
) -> tuple[list[str], list[dict[str, Any]], list[str], list[str]]:
    subtitle_text = value.get("subtitle_text")
    final_glosses = value.get("final_glosses")
    omitted = value.get("omitted_segments", [])
    reorder_notes = value.get("reorder_notes", [])
    missing = value.get("missing_terms", [])
    if not isinstance(subtitle_text, str) or _without_spacing(subtitle_text) != _without_spacing(source_text):
        raise ValueError("P4的subtitle_text必须完整保留P1原句")
    if not isinstance(final_glosses, list) or not all(isinstance(term, str) for term in final_glosses):
        raise ValueError("final_glosses必须是字符串数组")
    invalid = [term for term in final_glosses if term not in available_glosses]
    if invalid:
        raise ValueError(f"P4输出了动作库中不存在的Gloss：{invalid}")
    if not isinstance(omitted, list) or not isinstance(reorder_notes, list) or not isinstance(missing, list):
        raise ValueError("omitted_segments、reorder_notes和missing_terms必须是数组")
    segment_by_index = {item["index"]: item for item in source_segments}
    cleaned_omitted: list[dict[str, Any]] = []
    seen: set[int] = set()
    for item in omitted:
        if not isinstance(item, dict):
            raise ValueError("omitted_segments中的每一项都必须是对象")
        index = item.get("source_index")
        text = item.get("text")
        reason = item.get("reason")
        source = segment_by_index.get(index)
        if source is None or source["text"] != text:
            raise ValueError("omitted_segments引用了不存在或不匹配的原文片段")
        if source["sign_policy"] == "required":
            raise ValueError(f"不得省略required片段：{text}")
        if index in seen or not isinstance(reason, str) or not reason.strip():
            raise ValueError("省略记录必须唯一并包含具体原因")
        seen.add(index)
        cleaned_omitted.append({"source_index": index, "text": text, "reason": reason.strip()})
    return (
        final_glosses,
        cleaned_omitted,
        [str(note) for note in reorder_notes],
        [str(term) for term in missing],
    )
