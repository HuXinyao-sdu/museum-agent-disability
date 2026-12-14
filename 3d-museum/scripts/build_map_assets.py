# -*- coding: utf-8 -*-
"""把公开 geojson（DataV 中国省界 / world.geo.json 国界）压成页面能直接用的 SVG 路径表。

echarts 自带的地图 json 是私有编码（"@@" 开头的压缩串），不能直接投影，
所以这里改用明文经纬度的 geojson：
  中国：https://geo.datav.aliyun.com/areas_v3/bound/100000_full.json
  世界：https://raw.githubusercontent.com/johan/world.geo.json/master/countries.geo.json

产物：
  public/venue/china-map.json   [{ "n": "陕西省", "d": "M..." }]      viewBox 0 0 1000 760
  public/venue/world-map.json   [{ "n": "China", "d": "M..." }]      viewBox 0 0 1000 500

用法：python scripts/build_map_assets.py
（geojson 需先下到 %TEMP%\\geo，两步命令写在 README 里）
"""
import json
import os
import subprocess

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO, "public", "venue")
SRC_DIR = os.path.join(os.environ.get("TEMP", "."), "geo")

# 中国图：经度 73~136，纬度 17~54；纬度方向乘 1.18 让版式不至于被压扁
CN_LON = (73.0, 136.0)
CN_LAT = (17.0, 54.0)
CN_W, CN_H = 1000, 760
CN_LAT_K = 1.18

# 世界图：等距圆柱投影，裁掉南极
W_W, W_H = 1000, 500
W_LAT = (-58.0, 84.0)


def cn_project(lon, lat):
    x = (lon - CN_LON[0]) / (CN_LON[1] - CN_LON[0]) * CN_W
    k = (CN_W / (CN_LON[1] - CN_LON[0])) * CN_LAT_K
    y = (CN_LAT[1] - lat) * k
    return x, y


def world_project(lon, lat):
    x = (lon + 180.0) / 360.0 * W_W
    y = (W_LAT[1] - lat) / (W_LAT[1] - W_LAT[0]) * W_H
    return x, y


def ring_path(ring, project, nd=1):
    pts = [project(lon, lat) for lon, lat in ring]
    if len(pts) < 4:
        return ""
    d = f"M{pts[0][0]:.{nd}f} {pts[0][1]:.{nd}f}"
    for x, y in pts[1:]:
        d += f"L{x:.{nd}f} {y:.{nd}f}"
    return d + "Z"


def feature_path(geom, project):
    polys = []
    t = geom.get("type")
    if t == "Polygon":
        polys = [geom["coordinates"]]
    elif t == "MultiPolygon":
        polys = geom["coordinates"]
    parts = []
    for poly in polys:
        for ring in poly:
            p = ring_path(ring, project)
            if p:
                parts.append(p)
    return "".join(parts)


def build(src_name, out_name, project, min_area=6.0, nd=1):
    src = os.path.join(SRC_DIR, src_name)
    doc = json.load(open(src, encoding="utf-8"))
    out = []
    for f in doc["features"]:
        geom = f.get("geometry")
        if not geom:
            continue
        name = (f.get("properties") or {}).get("name") or ""
        d = feature_path(geom, project)
        if not d:
            continue
        # 粗略按路径点数与包围盒筛掉小到看不见的岛（保留主体，页面更干净）
        xs, ys = [], []
        for seg in d.replace("M", "L").split("L")[1:]:
            try:
                x, y = seg.replace("Z", "").split(" ")
                xs.append(float(x))
                ys.append(float(y))
            except ValueError:
                continue
        if not xs:
            continue
        area = (max(xs) - min(xs)) * (max(ys) - min(ys))
        if area < min_area and name not in ("澳门", "香港"):
            continue
        out.append({"n": name, "d": d})
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, out_name)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{out_name}: {len(out)} 个要素，{os.path.getsize(path) // 1024} KB")


if __name__ == "__main__":
    build("china_datav.json", "china-map.json", cn_project, min_area=8.0)
    build("world_geo.json", "world-map.json", world_project, min_area=14.0)
    print("完成，落盘目录：", OUT_DIR)
