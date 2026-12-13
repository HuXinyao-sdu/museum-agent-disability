from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np

from app.avatar.retarget import build_avatar_rotation_tracks
from app.avatar.skeleton import accurig_docent_bones, correct_pose_aspect
from app.pose.schema import PoseSequence

_GLTF_MAGIC = b"glTF"
_JSON_CHUNK = b"JSON"
_BIN_CHUNK = b"BIN\x00"


def read_glb(path: str | Path) -> tuple[dict, bytes]:
    raw = Path(path).read_bytes()
    if len(raw) < 28:
        raise ValueError("VRM文件过短")
    magic, version, total = struct.unpack_from("<4sII", raw)
    if magic != _GLTF_MAGIC or version != 2 or total != len(raw):
        raise ValueError("文件不是完整的glTF 2.0/VRM二进制文件")
    offset = 12
    chunks: dict[bytes, bytes] = {}
    while offset < total:
        if offset + 8 > total:
            raise ValueError("VRM区块头不完整")
        size, kind = struct.unpack_from("<I4s", raw, offset)
        offset += 8
        if offset + size > total or kind in chunks:
            raise ValueError("VRM区块损坏或重复")
        chunks[kind] = raw[offset : offset + size]
        offset += size
    if _JSON_CHUNK not in chunks or _BIN_CHUNK not in chunks:
        raise ValueError("VRM缺少JSON或BIN区块")
    document = json.loads(chunks[_JSON_CHUNK].decode("utf-8"))
    buffers = document.get("buffers", [])
    meshopt_fallback = (
        len(buffers) == 2
        and buffers[1].get("extensions", {}).get("EXT_meshopt_compression", {}).get("fallback") is True
    )
    if len(buffers) != 1 and not meshopt_fallback:
        raise ValueError("目前仅支持单一内嵌buffer或Meshopt回退buffer的GLB")
    return document, chunks[_BIN_CHUNK]


def _pad4(data: bytes, fill: bytes = b"\x00") -> bytes:
    return data + fill * ((-len(data)) % 4)


def write_glb(document: dict, binary: bytes, output_path: str | Path) -> None:
    document["buffers"][0]["byteLength"] = len(binary)
    json_chunk = _pad4(json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), b" ")
    bin_chunk = _pad4(binary)
    total = 12 + 8 + len(json_chunk) + 8 + len(bin_chunk)
    target = Path(output_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("wb") as stream:
        stream.write(struct.pack("<4sII", _GLTF_MAGIC, 2, total))
        stream.write(struct.pack("<I4s", len(json_chunk), _JSON_CHUNK))
        stream.write(json_chunk)
        stream.write(struct.pack("<I4s", len(bin_chunk), _BIN_CHUNK))
        stream.write(bin_chunk)


def write_animated_glb(
    document: dict,
    binary: bytes,
    bones: dict[str, int],
    pose: PoseSequence,
    output_path: str | Path,
    *,
    subtitle: str = "",
) -> dict:
    tracks = build_avatar_rotation_tracks(document, pose, bones=bones)
    if document.get("animations"):
        raise ValueError("输入模型已有动画；请使用未带动画的原始模型")
    binary = bytearray(binary[: document["buffers"][0]["byteLength"]])
    buffer_views = document.setdefault("bufferViews", [])
    accessors = document.setdefault("accessors", [])

    def accessor(values: np.ndarray, kind: str, *, include_bounds: bool = False) -> int:
        values = np.ascontiguousarray(values, dtype="<f4")
        binary.extend(b"\x00" * ((-len(binary)) % 4))
        view_index = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": values.nbytes})
        binary.extend(values.tobytes())
        entry = {"bufferView": view_index, "componentType": 5126, "count": len(values), "type": kind}
        if include_bounds:
            entry["min"] = [float(np.min(values))]
            entry["max"] = [float(np.max(values))]
        result = len(accessors)
        accessors.append(entry)
        return result

    times = np.arange(pose.frames, dtype=np.float32) / np.float32(pose.fps)
    time_accessor = accessor(times, "SCALAR", include_bounds=True)
    animation = {
        "name": "MuseumSignPose",
        "samplers": [],
        "channels": [],
        "extras": {"subtitle": subtitle, "source_glosses": pose.metadata.get("sources", [])},
    }
    for name, rotations in tracks.items():
        output_accessor = accessor(rotations, "VEC4")
        sampler_index = len(animation["samplers"])
        animation["samplers"].append(
            {"input": time_accessor, "output": output_accessor, "interpolation": "LINEAR"}
        )
        animation["channels"].append(
            {"sampler": sampler_index, "target": {"node": bones[name], "path": "rotation"}}
        )
    document["animations"] = [animation]
    write_glb(document, bytes(binary), output_path)
    target = Path(output_path)
    return {
        "output": str(target.resolve()),
        "frames": pose.frames,
        "fps": pose.fps,
        "duration_seconds": pose.duration_seconds,
        "animated_bones": len(tracks),
        "subtitle": subtitle,
    }


def write_animated_docent_glb(
    avatar_path: str | Path,
    pose: PoseSequence,
    output_path: str | Path,
    *,
    subtitle: str = "",
    source_width: int | None = None,
    source_height: int | None = None,
) -> dict:
    """Create a standalone animated GLB without changing the source avatar."""
    corrected = correct_pose_aspect(pose, source_width=source_width, source_height=source_height)
    document, binary = read_glb(avatar_path)
    bones = accurig_docent_bones(document)
    rig = "accurig"
    extras = document.setdefault("asset", {}).setdefault("extras", {})
    extras["avatar_rig"] = rig
    width, height = corrected.metadata["source_aspect"]
    extras["pose_y_aspect_correction"] = {"source_width": width, "source_height": height}
    result = write_animated_glb(document, binary, bones, corrected, output_path, subtitle=subtitle)
    return {**result, "avatar_rig": rig}
