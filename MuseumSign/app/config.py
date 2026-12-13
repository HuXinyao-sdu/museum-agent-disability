from __future__ import annotations

import os
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_KNOWLEDGE = PROJECT_ROOT / "data" / "knowledge.json"
DEFAULT_LEXICON = PROJECT_ROOT / "data" / "lexicon.json"
DEFAULT_RULES = PROJECT_ROOT / "data" / "compound_rules.json"
DEFAULT_SIGN_ASSETS = PROJECT_ROOT / "assets"
DEFAULT_AVATAR = PROJECT_ROOT / "assets" / "avatar" / "docent.glb"


class ServiceError(Exception):
    def __init__(self, code: str, message: str, status: int = 422, **details: Any):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.details = details


def _knowledge_path() -> Path:
    configured = os.environ.get("MUSEUM_KNOWLEDGE_PATH", "").strip()
    if not configured:
        return DEFAULT_KNOWLEDGE
    path = Path(configured).expanduser()
    return path if path.is_absolute() else PROJECT_ROOT / path
