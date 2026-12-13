from __future__ import annotations

import json

from app.config import PROJECT_ROOT
from app.recognition.sequence_recognition import DemoPattern


def load_patterns():
    data = json.loads((PROJECT_ROOT / "data/recognition_templates.json").read_text(encoding="utf-8"))
    return tuple(DemoPattern(row["question"], row["exhibit_id"], tuple(row["glosses"])) for row in data)
