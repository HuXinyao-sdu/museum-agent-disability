"""End-to-end video tests use the same MP4 files as the web UI."""

import pytest

from app.config import PROJECT_ROOT
from app.recognition.templates import load_patterns
from app.service import MuseumWebService


@pytest.mark.parametrize("pattern", load_patterns(), ids=lambda p: p.exhibit_id)
def test_video(pattern):
    path = PROJECT_ROOT / "examples/videos" / (pattern.exhibit_id + ".mp4")
    result = MuseumWebService(llm=None).recognize_video_sequence(path.read_bytes(), filename=path.name)
    assert result["status"] == "recognized"
    assert result["question"] == pattern.question
    assert result["exhibit_id"] == pattern.exhibit_id
    assert result["glosses"] == list(pattern.glosses)
