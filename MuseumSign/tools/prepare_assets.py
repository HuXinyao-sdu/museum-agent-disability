"""Check project assets and install the bundled Holistic model into this venv."""

import hashlib
import importlib.util
import shutil
from pathlib import Path

from app.config import PROJECT_ROOT
from app.pose.schema import load_pose
from app.recognition.templates import load_patterns
from app.service import MuseumWebService

HEAVY_SHA = "59e42d71bcd44cbdbaBC419f0ff76686595fd265419566bd4009ef703ea8e1fe".lower()


def main():
    service = MuseumWebService(llm=None)
    repo = service.repository
    clips, missing = repo.resolve(repo.canonical_glosses())
    if missing or not service.avatar_path.is_file():
        raise RuntimeError("Missing avatar or lexicon entries")
    for item in clips:
        if not item.pose_path:
            raise FileNotFoundError(item.action_id)
        load_pose(item.pose_path).validate()
    for pattern in load_patterns():
        if repo.resolve(pattern.glosses)[1]:
            raise ValueError(pattern.question)
    src = PROJECT_ROOT / "assets/models/pose_landmark_heavy.tflite"
    if hashlib.sha256(src.read_bytes()).hexdigest() != HEAVY_SHA:
        raise ValueError("Invalid MediaPipe heavy model")
    module = importlib.util.find_spec("mediapipe")
    dst = Path(module.origin).parent / "modules/pose_landmark" / src.name
    if not dst.exists() or hashlib.sha256(dst.read_bytes()).hexdigest() != HEAVY_SHA:
        shutil.copyfile(src, dst)
    print(
        f"Ready: {len(service.entries)} exhibits, {len(clips)} poses, {len(load_patterns())} video templates"
    )


if __name__ == "__main__":
    main()
