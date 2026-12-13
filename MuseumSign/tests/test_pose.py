import numpy as np

from app.config import PROJECT_ROOT
from app.pose.schema import load_pose
from app.pose.stitcher import stitch_poses


def test_blend_keeps_time_monotonic():
    a, b = [load_pose(p) for p in sorted((PROJECT_ROOT / "assets/poses").glob("*.npz"))[:2]]
    result = stitch_poses([a, b], target_fps=30, blend_frames=5)
    result.validate()
    assert result.frames == a.frames + b.frames - 5
    assert np.allclose(np.diff(result.timestamps), 1 / 30)
