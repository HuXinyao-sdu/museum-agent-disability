from __future__ import annotations

from typing import Any

EXPANSION_RESOLUTIONS = {"direct", "compound", "defer_to_grammar", "punctuation"}


def validate_compound_expansion(
    value: dict[str, Any], source_segments: list[dict[str, Any]], available_glosses: set[str]
) -> tuple[list[dict[str, Any]], list[str]]:
    expanded = value.get("expanded_segments")
    missing = value.get("missing_terms", [])
    if not isinstance(expanded, list) or not isinstance(missing, list):
        raise ValueError("expanded_segments和missing_terms必须是数组")
    if len(expanded) != len(source_segments):
        raise ValueError("P3必须为每个P2片段生成一条expanded_segments记录")
    cleaned: list[dict[str, Any]] = []
    for expected, item in zip(source_segments, expanded):
        if not isinstance(item, dict):
            raise ValueError("expanded_segments中的每一项都必须是对象")
        index = item.get("source_index")
        source_text = item.get("source_text")
        glosses = item.get("glosses")
        resolution = item.get("resolution")
        if index != expected["index"] or source_text != expected["text"]:
            raise ValueError("P3改变了P2片段的索引或原文")
        if not isinstance(glosses, list) or not all(isinstance(term, str) for term in glosses):
            raise ValueError(f"片段{index}的glosses必须是字符串数组")
        invalid = [term for term in glosses if term not in available_glosses]
        if invalid:
            raise ValueError(f"模型输出了动作库中不存在的Gloss：{invalid}")
        if resolution not in EXPANSION_RESOLUTIONS:
            raise ValueError(f"片段{index}的resolution无效：{resolution}")
        if expected["type"] == "punctuation" and (glosses or resolution != "punctuation"):
            raise ValueError("标点在P3中必须使用空glosses和punctuation标记")
        cleaned.append(
            {"source_index": index, "source_text": source_text, "glosses": glosses, "resolution": resolution}
        )
    return cleaned, [str(term) for term in missing]
