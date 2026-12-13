from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from app.config import ServiceError, _knowledge_path


def load_knowledge(path: Path | None = None) -> list[dict[str, Any]]:
    document = json.loads((path or _knowledge_path()).read_text(encoding="utf-8"))
    entries = document.get("entries")
    if not isinstance(entries, list) or not entries:
        raise ValueError("博物馆知识库缺少展品资料")
    enabled = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        verified = entry.get("human_verified") is True
        demonstration = (
            entry.get("answer_enabled") is True and entry.get("source_status") == "user_provided_unverified"
        )
        if not (verified or demonstration):
            continue
        if not all(
            isinstance(entry.get(key), str) and entry[key].strip()
            for key in ("id", "title", "summary", "source_url")
        ):
            continue
        enabled.append(entry)
    if not enabled:
        raise ValueError("知识库没有可用于问答且来源完整的展品")
    return enabled


def _compact(value: str) -> str:
    return re.sub(r"[\s《》〈〉“”'\"，。！？、；：·（）()]+", "", value).lower()


def retrieve_entries(question: str, entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    query = _compact(question)
    scored: list[tuple[int, dict[str, Any]]] = []
    for entry in entries:
        score = 0
        for name in [entry["title"], *entry.get("aliases", [])]:
            candidate = _compact(name)
            if candidate and candidate in query:
                score = max(score, 100 + len(candidate))
            elif len(candidate) >= 4:
                score = max(score, sum(2 for i in range(len(candidate) - 1) if candidate[i : i + 2] in query))
        for key in ("dating", "period", "material", "category", "findspot"):
            candidate = _compact(entry.get(key, ""))
            if len(candidate) >= 3 and candidate in query:
                score += 5
        if score > 0:
            scored.append((score, entry))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    if not scored:
        raise ServiceError(
            "exhibit_not_found",
            "未能从现有展品资料中确定要咨询的对象，请在问题中写出名称。",
            available_exhibits=[entry["title"] for entry in entries],
        )
    if len(scored) > 1 and scored[0][0] == scored[1][0] and scored[0][0] < 100:
        raise ServiceError(
            "exhibit_ambiguous",
            "问题可能指向多件展品，请补充展品名称。",
            possible_exhibits=[entry["title"] for _, entry in scored[:4]],
        )
    exact = [entry for score, entry in scored if score >= 100]
    if exact:
        return exact[:3]
    return [entry for _, entry in scored[:3]]


def _source_public(entry: dict[str, Any]) -> dict[str, str]:
    return {
        "id": entry["id"],
        "title": entry["title"],
        "name": entry.get("source_name", ""),
        "url": entry["source_url"],
        "source_status": entry.get("source_status", "verified"),
    }
