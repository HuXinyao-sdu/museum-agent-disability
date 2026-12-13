from __future__ import annotations

import numpy as np
from scipy.spatial.transform import Rotation

from app.avatar.hand_constraints import (
    _align_quaternion_sign,
    _approach_rotation,
    _basis,
    _camera_to_avatar,
    _finger_measurements,
    _hand_landmark_basis,
    _rotation_distance,
    _thumb_measurements,
    _unit,
    _wrapped_angle,
)
from app.avatar.skeleton import (
    _FINGER_JOINTS,
    _FINGERS,
    _rest_matrices,
    required_sign_bones,
)
from app.pose.schema import PoseSequence


def quaternion_from_two_vectors(source: np.ndarray, target: np.ndarray) -> np.ndarray:
    source = np.asarray(source, dtype=np.float64)
    target = np.asarray(target, dtype=np.float64)
    source_norm = np.linalg.norm(source)
    target_norm = np.linalg.norm(target)
    if source_norm < 1e-8 or target_norm < 1e-8:
        return np.asarray([1.0, 0.0, 0.0, 0.0], dtype=np.float64)
    a = source / source_norm
    b = target / target_norm
    dot = float(np.clip(np.dot(a, b), -1.0, 1.0))
    if dot < -0.999999:
        axis = np.cross(a, np.asarray([1.0, 0.0, 0.0]))
        if np.linalg.norm(axis) < 1e-6:
            axis = np.cross(a, np.asarray([0.0, 1.0, 0.0]))
        axis /= np.linalg.norm(axis)
        return np.asarray([0.0, *axis], dtype=np.float64)
    cross = np.cross(a, b)
    quat = np.asarray([1.0 + dot, cross[0], cross[1], cross[2]], dtype=np.float64)
    quat /= np.linalg.norm(quat)
    return quat


def _landmark_direction(pose: PoseSequence, frame: int, first: int, last: int) -> np.ndarray | None:
    if min(pose.confidence[frame, first], pose.confidence[frame, last]) <= 0:
        return None
    return _unit(_camera_to_avatar(pose.landmarks[frame, last] - pose.landmarks[frame, first]))


def _rotation_to_direction(rest: np.ndarray, target: np.ndarray) -> Rotation:
    q = quaternion_from_two_vectors(rest, target)  # wxyz
    return Rotation.from_quat([q[1], q[2], q[3], q[0]])


def build_avatar_rotation_tracks(
    document: dict, pose: PoseSequence, *, bones: dict[str, int]
) -> dict[str, np.ndarray]:
    """Return animated local node rotations in glTF xyzw order."""
    pose.validate()
    if pose.metadata.get("normalization") != "shoulder_center_and_width":
        raise ValueError("必须使用经过肩宽归一化的clean/stitched Pose")
    if pose.metadata.get("coordinate_system") != "image_x_right_y_down_relative_z":
        raise ValueError("Pose坐标系未知，不能安全映射到数字人")
    if pose.metadata.get("saved_video_mirrored") is True:
        raise ValueError("镜像视频需要单独校准左右手")
    missing = [name for name in required_sign_bones() if name not in bones]
    if missing:
        raise ValueError(f"模型缺少手语骨骼：{missing}")
    parents, world = _rest_matrices(document)
    positions = [matrix[:3, 3] for matrix in world]
    rest_world = {}
    for name in required_sign_bones():
        matrix = world[bones[name]][:3, :3]
        u, _, vt = np.linalg.svd(matrix)
        rest_world[name] = Rotation.from_matrix(u @ vt)

    hand_rest_basis: dict[str, np.ndarray] = {}
    wrist_rest_relative: dict[str, Rotation] = {}
    wrist_relative: dict[str, Rotation] = {}
    wrist_axes: dict[str, np.ndarray] = {}
    forearm_relative: dict[str, Rotation] = {}
    forearm_jump_run = {"left": 0, "right": 0}
    finger_rest_local: dict[str, Rotation] = {}
    finger_bend_axis: dict[str, np.ndarray] = {}
    finger_splay_axis: dict[str, np.ndarray] = {}
    finger_rest_splay: dict[str, float] = {}
    thumb_rest_angles: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    finger_angles: dict[str, float] = {}
    finger_spread: dict[str, float] = {}
    for side in ("left", "right"):
        hand = f"{side}Hand"
        forearm = f"{side}LowerArm"
        palm = _basis(
            positions[bones[f"{side}MiddleProximal"]] - positions[bones[hand]],
            positions[bones[f"{side}LittleProximal"]] - positions[bones[f"{side}IndexProximal"]],
        )
        if palm is None:
            raise ValueError(f"{side} hand rest pose cannot define a palm plane")
        hand_rest_basis[side] = palm
        wrist_axes[side] = np.column_stack([rest_world[hand].inv().apply(palm[:, axis]) for axis in range(3)])
        forearm_relative[side] = rest_world[f"{side}UpperArm"].inv() * rest_world[forearm]
        wrist_rest_relative[side] = rest_world[forearm].inv() * rest_world[hand]
        wrist_relative[side] = wrist_rest_relative[side]
        thumb_names = [f"{side}Thumb{joint}" for joint in _FINGER_JOINTS["Thumb"]]
        thumb_vectors = [
            _unit(positions[bones[thumb_names[index + 1]]] - positions[bones[thumb_names[index]]])
            for index in range(2)
        ]
        if any(vector is None for vector in thumb_vectors):
            raise ValueError(f"{side} thumb rest pose has no phalanx direction")
        thumb_local = np.asarray(thumb_vectors) @ palm
        thumb_azimuth = np.arctan2(thumb_local[:, 1], thumb_local[:, 0])
        thumb_elevation = np.arctan2(thumb_local[:, 2], np.linalg.norm(thumb_local[:, :2], axis=1))
        # The last thumb bone has no child joint. Its rest tip continues the
        # preceding phalanx, so its additional rest bend is zero.
        thumb_rest_angles[side] = (
            np.r_[thumb_azimuth, thumb_azimuth[-1]],
            np.r_[thumb_elevation, thumb_elevation[-1]],
        )
        for finger, joints in _FINGER_JOINTS.items():
            base_name = f"{side}{finger}{joints[0]}"
            root_direction = _unit(positions[bones[base_name]] - positions[bones[hand]])
            if root_direction is None:
                raise ValueError(f"{base_name} rest pose has no finger direction")
            finger_rest_splay[base_name] = float(
                np.arctan2(np.dot(root_direction, palm[:, 1]), np.dot(root_direction, palm[:, 0]))
            )
            for index, joint in enumerate(joints):
                name = f"{side}{finger}{joint}"
                parent_index = parents[bones[name]]
                if parent_index is None:
                    raise ValueError(f"{name} has no parent bone")
                parent_name = next((key for key, value in bones.items() if value == parent_index), None)
                if parent_name is None:
                    raise ValueError(f"{name} is not parented to an animated hand or finger bone")
                finger_rest_local[name] = rest_world[parent_name].inv() * rest_world[name]
                child_index = bones[f"{side}{finger}{joints[index + 1]}"] if index < 2 else bones[name]
                start_index = bones[name] if index < 2 else bones[f"{side}{finger}{joints[1]}"]
                direction = _unit(positions[child_index] - positions[start_index])
                if direction is None:
                    raise ValueError(f"{name} rest pose has no segment direction")
                # Flexion moves each phalanx into the palm. Rotate around the
                # corresponding axis in this bone's local rest coordinates.
                bend_world = _unit(np.cross(direction, -palm[:, 2]))
                if bend_world is None:
                    raise ValueError(f"{name} rest pose has no flexion axis")
                finger_bend_axis[name] = rest_world[name].inv().apply(bend_world)
                finger_splay_axis[name] = rest_world[name].inv().apply(palm[:, 2])
                finger_angles[name] = 0.0
                finger_spread[name] = 0.0

    tracks = {name: np.empty((pose.frames, 4), dtype=np.float32) for name in required_sign_bones()}
    previous = dict(rest_world)
    for frame in range(pose.frames):
        desired = dict(previous)
        for side, shoulder, elbow, wrist, base in (
            ("left", 11, 13, 15, 33),
            ("right", 12, 14, 16, 54),
        ):
            upper = f"{side}UpperArm"
            upper_target = _landmark_direction(pose, frame, shoulder, elbow)
            if upper_target is not None:
                rest_vector = _unit(positions[bones[f"{side}LowerArm"]] - positions[bones[upper]])
                desired[upper] = _rotation_to_direction(rest_vector, upper_target) * rest_world[upper]

            forearm = f"{side}LowerArm"
            lower_target = _landmark_direction(pose, frame, elbow, wrist)
            if lower_target is not None:
                rest_vector = _unit(positions[bones[f"{side}Hand"]] - positions[bones[forearm]])
                candidate_world = _rotation_to_direction(rest_vector, lower_target) * rest_world[forearm]
                candidate_relative = desired[upper].inv() * candidate_world
                jump = _rotation_distance(forearm_relative[side], candidate_relative)
                forearm_jump_run[side] = forearm_jump_run[side] + 1 if jump > np.deg2rad(75) else 0
                if forearm_jump_run[side] == 0 or forearm_jump_run[side] >= 3:
                    # Keep elbow motion continuous even when the shortest-arc
                    # solution changes axis near opposite forearm directions.
                    forearm_relative[side] = _approach_rotation(
                        forearm_relative[side],
                        candidate_relative,
                        np.deg2rad(30 * 30 / pose.fps),
                        response=0.8,
                    )
            desired[forearm] = desired[upper] * forearm_relative[side]

            hand = f"{side}Hand"
            target_basis = _hand_landmark_basis(pose, frame, base)
            if target_basis is not None:
                rest_basis = hand_rest_basis[side]
                candidate = Rotation.from_matrix(target_basis @ rest_basis.T) * rest_world[hand]
                candidate_relative = desired[forearm].inv() * candidate
                # A reversed palm normal can persist for many frames. Bound
                # the wrist in its rest frame before temporal smoothing.
                rest_delta = wrist_rest_relative[side].inv() * candidate_relative
                components = wrist_axes[side].T @ rest_delta.as_rotvec()
                components = np.clip(
                    components,
                    -np.deg2rad([65, 55, 30]),
                    np.deg2rad([65, 55, 30]),
                )
                bounded = wrist_rest_relative[side] * Rotation.from_rotvec(wrist_axes[side] @ components)
                # Do not chase an abrupt, implausible landmark inversion.
                if _rotation_distance(wrist_relative[side], bounded) <= np.deg2rad(75):
                    wrist_relative[side] = _approach_rotation(
                        wrist_relative[side],
                        bounded,
                        np.deg2rad(26 * 30 / pose.fps),
                    )
            desired[hand] = desired[forearm] * wrist_relative[side]

            for finger, landmark_indices in _FINGERS.items():
                joints = _FINGER_JOINTS[finger]
                base_name = f"{side}{finger}{joints[0]}"
                thumb_measured = (
                    _thumb_measurements(pose, frame, base, target_basis)
                    if finger == "Thumb" and target_basis is not None
                    else None
                )
                measured = (
                    _finger_measurements(
                        pose,
                        frame,
                        base,
                        landmark_indices,
                        target_basis,
                        finger,
                        finger_rest_splay[base_name],
                    )
                    if finger != "Thumb" and target_basis is not None
                    else None
                )
                for joint_index, joint in enumerate(joints):
                    name = f"{side}{finger}{joint}"
                    if finger == "Thumb" and thumb_measured is not None:
                        source_azimuth, source_elevation = thumb_measured
                        rest_azimuth, rest_elevation = thumb_rest_angles[side]
                        if joint_index == 0:
                            in_plane = _wrapped_angle(source_azimuth[0] - rest_azimuth[0])
                            out_of_plane = source_elevation[0] - rest_elevation[0]
                            plane_limits = (-45, 45)
                            depth_limit = 35
                        else:
                            in_plane = _wrapped_angle(
                                source_azimuth[joint_index]
                                - source_azimuth[joint_index - 1]
                                - (rest_azimuth[joint_index] - rest_azimuth[joint_index - 1])
                            )
                            out_of_plane = (
                                source_elevation[joint_index]
                                - source_elevation[joint_index - 1]
                                - (rest_elevation[joint_index] - rest_elevation[joint_index - 1])
                            )
                            plane_limits = (-20, 70)
                            depth_limit = 25
                        target_plane = np.clip(in_plane, *np.deg2rad(plane_limits))
                        target_depth = np.clip(
                            -out_of_plane, -np.deg2rad(depth_limit), np.deg2rad(depth_limit)
                        )
                        plane_step = np.deg2rad(10 * 30 / pose.fps)
                        depth_step = np.deg2rad(12 * 30 / pose.fps)
                        finger_spread[name] += (
                            np.clip(target_plane - finger_spread[name], -plane_step, plane_step) * 0.75
                        )
                        finger_angles[name] += (
                            np.clip(target_depth - finger_angles[name], -depth_step, depth_step) * 0.75
                        )
                    elif measured is not None:
                        bend, splay = measured
                        maximum = ((80, 95, 80) if finger == "Thumb" else (90, 115, 85))[joint_index]
                        # Index-to-little runs in opposite directions on the
                        # two hands. The measured bend must keep its sign;
                        # forcing both hands to bend by a positive angle made
                        # right-hand fingers fold backwards into the dorsal side.
                        flexion_sign = 1 if side == "left" else -1
                        flexion = bend[joint_index] * flexion_sign
                        target_bend = flexion_sign * np.clip(
                            flexion - np.deg2rad(6),
                            -np.deg2rad(18 if finger == "Thumb" else 8),
                            np.deg2rad(maximum),
                        )
                        step = np.deg2rad(18 * 30 / pose.fps)
                        finger_angles[name] += np.clip(target_bend - finger_angles[name], -step, step) * 0.75
                        if joint_index == 0:
                            splay_limit = 45 if finger == "Thumb" else 25
                            target_splay = np.clip(splay, -np.deg2rad(splay_limit), np.deg2rad(splay_limit))
                            spread_step = np.deg2rad(10 * 30 / pose.fps)
                            finger_spread[name] += (
                                np.clip(target_splay - finger_spread[name], -spread_step, spread_step) * 0.75
                            )
                    parent_index = parents[bones[name]]
                    parent_name = next(key for key, value in bones.items() if value == parent_index)
                    splay_rotation = Rotation.from_rotvec(finger_splay_axis[name] * finger_spread[name])
                    bend_rotation = Rotation.from_rotvec(finger_bend_axis[name] * finger_angles[name])
                    desired[name] = (
                        desired[parent_name] * finger_rest_local[name] * splay_rotation * bend_rotation
                    )

        for name, output in tracks.items():
            node_index = bones[name]
            parent_index = parents[node_index]
            parent_name = next(
                (key for key, value in bones.items() if value == parent_index and key in desired), None
            )
            if parent_index is None:
                parent_rotation = Rotation.identity()
            elif parent_name is not None:
                parent_rotation = desired[parent_name]
            else:
                matrix = world[parent_index][:3, :3]
                u, _, vt = np.linalg.svd(matrix)
                parent_rotation = Rotation.from_matrix(u @ vt)
            local = (parent_rotation.inv() * desired[name]).as_quat()
            if frame:
                local = _align_quaternion_sign(local, output[frame - 1])
            output[frame] = local
        previous = desired
    return tracks
