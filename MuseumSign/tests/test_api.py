import json

from app.config import PROJECT_ROOT
from app.service import MuseumWebService


def test_demo_answers(tmp_path):
    service = MuseumWebService(llm=None, output_dir=tmp_path)
    questions = json.loads((PROJECT_ROOT / "examples/questions.json").read_text("utf-8"))
    assert questions == service.demo_questions()["questions"]
    for item in questions:
        result = service.ask(**item)
        assert result["status"] == "ready"
        assert result["answer_text"] and result["animated_bones"] == 36
        assert result["glosses"] == [x["gloss"] for x in result["gloss_timeline"]]
        assert (tmp_path / result["animation_url"].split("/")[-1]).read_bytes()[:4] == b"glTF"
