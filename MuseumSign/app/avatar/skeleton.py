from __future__ import annotations

from dataclasses import replace

import numpy as np
from scipy.spatial.transform import Rotation

from app.pose.schema import PoseSequence

_FINGERS = {
    "Thumb": (1, 2, 3, 4),
    "Index": (5, 6, 7, 8),
    "Middle": (9, 10, 11, 12),
    "Ring": (13, 14, 15, 16),
    "Little": (17, 18, 19, 20),
}
_FINGER_JOINTS = {
    finger: ("Metacarpal", "Proximal", "Distal")
    if finger == "Thumb"
    else ("Proximal", "Intermediate", "Distal")
    for finger in _FINGERS
}


def required_sign_bones() -> list[str]:
    names = []
    for side in ("left", "right"):
        names.extend(f"{side}{part}" for part in ("UpperArm", "LowerArm", "Hand"))
        names.extend(
            f"{side}{finger}{joint}" for finger, joints in _FINGER_JOINTS.items() for joint in joints
        )
    return names


def _rest_matrices(document: dict) -> tuple[list[int | None], list[np.ndarray]]:
    nodes = document["nodes"]
    parents: list[int | None] = [None] * len(nodes)
    for parent, node in enumerate(nodes):
        for child in node.get("children", []):
            if parents[child] is not None:
                raise ValueError("模型节点存在多个父级")
            parents[child] = parent
    world: list[np.ndarray | None] = [None] * len(nodes)

    def resolve(index: int) -> np.ndarray:
        cached = world[index]
        if cached is not None:
            return cached
        node = nodes[index]
        if "matrix" in node:
            local = np.asarray(node["matrix"], dtype=np.float64).reshape((4, 4), order="F")
        else:
            local = np.eye(4)
            rotation = Rotation.from_quat(node.get("rotation", [0, 0, 0, 1])).as_matrix()
            scale = np.asarray(node.get("scale", [1, 1, 1]), dtype=np.float64)
            local[:3, :3] = rotation @ np.diag(scale)
            local[:3, 3] = node.get("translation", [0, 0, 0])
        parent = parents[index]
        result = local if parent is None else resolve(parent) @ local
        world[index] = result
        return result

    return parents, [resolve(index) for index in range(len(nodes))]


_RIG_FINGERS = {
    "Thumb": "Thumb",
    "Index": "Index",
    "Middle": "Mid",
    "Ring": "Ring",
    "Little": "Pinky",
}


def accurig_docent_bones(document: dict) -> dict[str, int]:
    """Map AccuRig CC_Base joints onto the 36 sign-driven arm and finger bones."""
    by_name = {node.get("name"): index for index, node in enumerate(document["nodes"])}
    bones: dict[str, int] = {}
    for side, prefix in (("left", "L"), ("right", "R")):
        for role, part in (("UpperArm", "Upperarm"), ("LowerArm", "Forearm"), ("Hand", "Hand")):
            name = f"CC_Base_{prefix}_{part}"
            if name in by_name:
                bones[f"{side}{role}"] = by_name[name]
        for finger, part in _RIG_FINGERS.items():
            joints = (
                ("Metacarpal", "Proximal", "Distal")
                if finger == "Thumb"
                else ("Proximal", "Intermediate", "Distal")
            )
            for number, joint in enumerate(joints, 1):
                name = f"CC_Base_{prefix}_{part}{number}"
                if name in by_name:
                    bones[f"{side}{finger}{joint}"] = by_name[name]
    missing = [name for name in required_sign_bones() if name not in bones]
    if missing:
        raise ValueError(f"AccuRig 模型缺少手语骨骼：{missing}")
    skinned = {joint for skin in document.get("skins", []) for joint in skin["joints"]}
    unskinned = [name for name, index in bones.items() if index not in skinned]
    if unskinned:
        raise ValueError(f"手语骨骼未绑定模型网格：{unskinned}")
    return bones


def correct_pose_aspect(
    pose: PoseSequence,
    *,
    source_width: int | None = None,
    source_height: int | None = None,
) -> PoseSequence:
    """Restore image aspect ratio before mapping a clean Pose to a 3D rig."""
    width = source_width or pose.metadata.get("width")
    height = source_height or pose.metadata.get("height")
    if (
        not isinstance(width, (int, float))
        or not isinstance(height, (int, float))
        or width <= 0
        or height <= 0
    ):
        raise ValueError("Pose 缺少原视频宽高；请传入 source_width 与 source_height")
    if pose.metadata.get("aspect_corrected"):
        raise ValueError("Pose 已做过纵横比校正，不能重复校正")
    # MediaPipe's image X/Y are fractions of width/height, respectively.
    # Clean Pose divides both by shoulder width in X units.  Restore the
    # common pixel scale before converting limb directions to 3D rotations.
    landmarks = np.array(pose.landmarks, copy=True)
    landmarks[:, :, 1] *= np.float32(height / width)
    return replace(
        pose,
        landmarks=landmarks,
        metadata={**pose.metadata, "aspect_corrected": True, "source_aspect": [width, height]},
    )
