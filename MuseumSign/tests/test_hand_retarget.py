"""Behavioral checks for wrist continuity and usable finger poses."""

from dataclasses import replace
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

from app.avatar.animation import accurig_docent_bones, read_glb
from app.avatar.retarget import (
    _basis,
    _rest_matrices,
    _unit,
    build_avatar_rotation_tracks,
)
from app.pose.schema import load_pose
from app.service import DEFAULT_AVATAR

ROOT = Path(__file__).resolve().parents[1]


def _max_step(rotations: np.ndarray) -> float:
    sequence = Rotation.from_quat(rotations)
    return float(np.degrees((sequence[:-1].inv() * sequence[1:]).magnitude()).max())


def test_one_frame_palm_flip_does_not_spin_the_wrist() -> None:
    document, _ = read_glb(DEFAULT_AVATAR)
    bones = accurig_docent_bones(document)
    pose = load_pose(ROOT / "assets/poses/MUS279_sign279_v01.npz")
    landmarks = pose.landmarks.copy()
    frame = 70
    # Deliberately reverse the index/little knuckle direction in one frame,
    # simulating a transient hand landmark inversion.
    landmarks[frame, [38, 50]] = landmarks[frame, [50, 38]]
    damaged = replace(pose, landmarks=landmarks)
    tracks = build_avatar_rotation_tracks(document, damaged, bones=bones)
    assert _max_step(tracks["leftHand"]) < 30
    assert _max_step(tracks["rightHand"]) < 30


def test_finger_hinges_stay_within_usable_range_while_signing() -> None:
    document, _ = read_glb(DEFAULT_AVATAR)
    bones = accurig_docent_bones(document)
    pose = load_pose(ROOT / "assets/poses/MUS279_sign279_v01.npz")
    tracks = build_avatar_rotation_tracks(document, pose, bones=bones)
    moved = 0
    for name, rotations in tracks.items():
        if not any(part in name for part in ("Thumb", "Index", "Middle", "Ring", "Little")):
            continue
        assert _max_step(rotations) < 25, name
        rest = Rotation.from_quat(document["nodes"][bones[name]].get("rotation", [0, 0, 0, 1]))
        deviation = np.degrees((rest.inv() * Rotation.from_quat(rotations)).magnitude())
        assert float(deviation.max()) < 135, name
        moved += bool(float(deviation.max()) > 12)
    assert moved >= 4


def test_forearm_antipodal_case_keeps_the_wrist_continuous() -> None:
    document, _ = read_glb(DEFAULT_AVATAR)
    bones = accurig_docent_bones(document)
    # This recorded term previously caused right-forearm flips in a sentence.
    pose = load_pose(ROOT / "assets/poses/MUS036_sign036_v01.npz")
    tracks = build_avatar_rotation_tracks(document, pose, bones=bones)
    assert _max_step(tracks["rightLowerArm"]) < 30
    assert _max_step(tracks["rightHand"]) < 30


def test_both_hands_curl_toward_the_palm_and_wrist_stays_bounded() -> None:
    document, _ = read_glb(DEFAULT_AVATAR)
    bones = accurig_docent_bones(document)
    pose = load_pose(ROOT / "assets/poses/MUS279_sign279_v01.npz")
    tracks = build_avatar_rotation_tracks(document, pose, bones=bones)
    _, world = _rest_matrices(document)
    positions = [matrix[:3, 3] for matrix in world]

    for side, sign in (("left", 1), ("right", -1)):
        hand = f"{side}Hand"
        hand_node = bones[hand]
        palm = _basis(
            positions[bones[f"{side}MiddleProximal"]] - positions[hand_node],
            positions[bones[f"{side}LittleProximal"]] - positions[bones[f"{side}IndexProximal"]],
        )
        assert palm is not None
        hand_rest = Rotation.from_matrix(world[hand_node][:3, :3])
        axes = np.column_stack([hand_rest.inv().apply(palm[:, i]) for i in range(3)])
        rest_hand_local = Rotation.from_quat(document["nodes"][hand_node].get("rotation", [0, 0, 0, 1]))
        hand_delta = (rest_hand_local.inv() * Rotation.from_quat(tracks[hand])).as_rotvec()
        components = np.degrees(hand_delta @ axes)
        assert np.all(np.max(np.abs(components), axis=0) <= [66, 56, 31]), side

        name = f"{side}MiddleIntermediate"
        node = bones[name]
        direction = _unit(positions[bones[f"{side}MiddleDistal"]] - positions[node])
        assert direction is not None
        bend_world = _unit(np.cross(direction, -palm[:, 2]))
        assert bend_world is not None
        bend_local = Rotation.from_matrix(world[node][:3, :3]).inv().apply(bend_world)
        rest_local = Rotation.from_quat(document["nodes"][node].get("rotation", [0, 0, 0, 1]))
        bend = np.degrees((rest_local.inv() * Rotation.from_quat(tracks[name][30])).as_rotvec() @ bend_local)
        assert 20 < sign * bend < 118, (side, bend)


def test_thumb_flexes_across_the_palm_without_snapping() -> None:
    document, _ = read_glb(DEFAULT_AVATAR)
    bones = accurig_docent_bones(document)
    pose = load_pose(ROOT / "assets/poses/MUS279_sign279_v01.npz")
    tracks = build_avatar_rotation_tracks(document, pose, bones=bones)
    _, world = _rest_matrices(document)
    positions = [matrix[:3, 3] for matrix in world]

    for side in ("left", "right"):
        hand_node = bones[f"{side}Hand"]
        palm = _basis(
            positions[bones[f"{side}MiddleProximal"]] - positions[hand_node],
            positions[bones[f"{side}LittleProximal"]] - positions[bones[f"{side}IndexProximal"]],
        )
        assert palm is not None
        for part in ("Proximal", "Distal"):
            name = f"{side}Thumb{part}"
            node = bones[name]
            rest = Rotation.from_quat(document["nodes"][node].get("rotation", [0, 0, 0, 1]))
            palm_axis = Rotation.from_matrix(world[node][:3, :3]).inv().apply(palm[:, 2])
            delta = (rest.inv() * Rotation.from_quat(tracks[name][30])).as_rotvec()
            palm_bend = float(np.degrees(delta @ palm_axis))
            assert 15 < palm_bend < 70, (name, palm_bend)
            assert _max_step(tracks[name]) < 15, name
