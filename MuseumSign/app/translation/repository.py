from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable


def normalize_term(value: str) -> str:
    value = value.strip().lower()
    return re.sub(r"[\s《》〈〉“”\"'，。！？、；：·（）()\[\]]+", "", value)


@dataclass(frozen=True)
class ResolvedGloss:
    requested_term: str
    gloss: str
    action_id: str
    slug: str
    pose_path: Path | None
    video_path: Path | None


class GlossRepository:
    def __init__(self, lexicon_path: str | Path, rules_path: str | Path, assets_root: str | Path):
        self.lexicon_path = Path(lexicon_path)
        self.rules_path = Path(rules_path)
        self.assets_root = Path(assets_root)
        self.lexicon_document = json.loads(self.lexicon_path.read_text(encoding="utf-8"))
        self.rules_document = json.loads(self.rules_path.read_text(encoding="utf-8"))
        self.entries = self.lexicon_document["entries"]
        self.rules = self.rules_document["rules"]
        self._term_to_entry: dict[str, dict] = {}
        self._term_to_rule: dict[str, dict] = {}
        self._validate_and_index()

    def _validate_and_index(self) -> None:
        ids: set[str] = set()
        glosses: set[str] = set()
        for entry in self.entries:
            action_id = entry["action_id"]
            gloss = entry["gloss"]
            if action_id in ids:
                raise ValueError(f"动作ID重复：{action_id}")
            if gloss in glosses:
                raise ValueError(f"标准Gloss重复：{gloss}")
            ids.add(action_id)
            glosses.add(gloss)
            for term in [gloss, *entry.get("aliases", [])]:
                key = normalize_term(term)
                existing = self._term_to_entry.get(key)
                if existing and existing["action_id"] != action_id:
                    raise ValueError(f"别名冲突：{term}")
                self._term_to_entry[key] = entry
        for rule in self.rules:
            for part in rule["parts"]:
                if normalize_term(part) not in self._term_to_entry:
                    raise ValueError(f"拆分规则{rule['rule_id']}引用了不存在的Gloss：{part}")
            for term in [rule["term"], *rule.get("aliases", [])]:
                key = normalize_term(term)
                existing = self._term_to_rule.get(key)
                if existing and existing["rule_id"] != rule["rule_id"]:
                    raise ValueError(f"组合词别名冲突：{term}")
                self._term_to_rule[key] = rule

    def canonical_glosses(self) -> list[str]:
        return [entry["gloss"] for entry in self.entries]

    def expand_terms(self, terms: Iterable[str], available_action_ids: set[str] | None = None) -> list[str]:
        expanded: list[str] = []
        for term in terms:
            key = normalize_term(term)
            rule = self._term_to_rule.get(key)
            entry = self._term_to_entry.get(key)
            should_expand = bool(rule and rule.get("policy") == "always")
            if rule and rule.get("policy") == "if_missing":
                should_expand = entry is None or (
                    available_action_ids is not None and entry["action_id"] not in available_action_ids
                )
            if should_expand:
                expanded.extend(rule["parts"])
            elif entry:
                expanded.append(entry["gloss"])
            else:
                expanded.append(term.strip())
        return expanded

    def resolve_entry(self, term: str) -> dict | None:
        return self._term_to_entry.get(normalize_term(term))

    def _latest_asset(self, directory: Path, action_id: str, slug: str, suffix: str) -> Path | None:
        matches = sorted(directory.glob(f"{action_id}_{slug}_v*{suffix}"))
        return matches[-1] if matches else None

    def resolve(self, terms: Iterable[str]) -> tuple[list[ResolvedGloss], list[str]]:
        resolved: list[ResolvedGloss] = []
        missing: list[str] = []
        for term in terms:
            entry = self.resolve_entry(term)
            if not entry:
                missing.append(term)
                continue
            action_id = entry["action_id"]
            slug = entry["slug"]
            pose_path = self._latest_asset(self.assets_root / "poses", action_id, slug, ".npz")
            video_path = self._latest_asset(self.assets_root / "signs", action_id, slug, ".mp4")
            resolved.append(
                ResolvedGloss(
                    requested_term=term,
                    gloss=entry["gloss"],
                    action_id=action_id,
                    slug=slug,
                    pose_path=pose_path,
                    video_path=video_path,
                )
            )
        return resolved, missing
