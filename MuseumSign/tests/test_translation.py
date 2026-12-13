import pytest

from app.service import MuseumWebService
from app.translation.gloss_planner import deterministic_glosses
from app.translation.segmenter import validate_source_segmentation


def test_compound_and_number():
    repo = MuseumWebService(llm=None).repository
    assert repo.expand_terms(["青铜象尊"]) == ["青铜器", "大象", "尊"]
    assert "21.6" in deterministic_glosses("21.6", repo)[1]


def test_semantic_stage_preserves_function_words():
    with pytest.raises(ValueError):
        validate_source_segmentation(
            {
                "source_text": "是青铜器",
                "source_segments": [
                    {"index": 0, "text": "青铜器", "type": "content", "sign_policy": "required"}
                ],
            }
        )
