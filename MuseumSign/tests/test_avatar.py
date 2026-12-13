"""The bundled docent must be usable by the actual Pose-to-GLB output path."""

from pathlib import Path

from app.avatar.animation import (
    accurig_docent_bones,
    read_glb,
    write_animated_docent_glb,
)
from app.avatar.skeleton import required_sign_bones
from app.pose.schema import load_pose
from app.service import DEFAULT_AVATAR, MuseumWebService

ROOT = Path(__file__).resolve().parents[1]


def test_accurig_avatar_generates_36_tracks(tmp_path: Path) -> None:
    service = MuseumWebService(llm=None)
    assert service.avatar_path == DEFAULT_AVATAR
    document, _ = read_glb(DEFAULT_AVATAR)
    assert set(accurig_docent_bones(document)) == set(required_sign_bones())
    attributes = document["meshes"][0]["primitives"][0]["attributes"]
    assert "JOINTS_0" in attributes and "JOINTS_1" not in attributes

    pose = load_pose(ROOT / "assets/poses/MUS001_sign001_v01.npz")
    target = tmp_path / "sign.glb"
    report = write_animated_docent_glb(DEFAULT_AVATAR, pose, target, subtitle="测试")
    animated, _ = read_glb(target)
    assert report["animated_bones"] == 36
    assert animated["asset"]["extras"]["avatar_rig"] == "accurig"
    assert len(animated["animations"][0]["channels"]) == 36
