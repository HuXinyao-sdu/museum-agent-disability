# 把一件文物的五个镜头合成一支带片头、转场和收尾的整合短片
# 用法：python build_film.py matafeiyan
import json
import os
import subprocess
import sys
from PIL import Image, ImageDraw, ImageFont

REPO = r"D:\AAA\3th\人工智能应用实践\new\3d-museum"
THEATER = os.path.join(REPO, "public", "theater")
FILMS_JSON = os.path.join(THEATER, "films.json")
FFMPEG = os.path.join(REPO, "node_modules", "ffmpeg-static", "ffmpeg.exe")
WORK = r"D:\Doubao工作\theater_build"

W, H, FPS = 1280, 720, 24
XFADE = 0.6          # 镜头之间的交叉时长
TITLE_SEC = 3.0
END_SEC = 3.4

FONT_BD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_RG = r"C:\Windows\Fonts\msyh.ttc"


def make_card(path, title, lines, golden_line=True):
    img = Image.new("RGB", (W, H), (10, 11, 14))
    d = ImageDraw.Draw(img)
    # 上下压暗的中性底，中间一圈极淡的暖光
    for i in range(90, 0, -1):
        t = i / 90
        r = 620 * t
        v = int(26 - 16 * t)
        d.ellipse([W / 2 - r, H * 0.5 - r * 0.62, W / 2 + r, H * 0.5 + r * 0.62], fill=(v, v, v + 3))
    title_font = ImageFont.truetype(FONT_BD, 66)
    sub_font = ImageFont.truetype(FONT_RG, 26)
    small_font = ImageFont.truetype(FONT_RG, 19)

    tw = d.textlength(title, font=title_font)
    ty = H * 0.36
    d.text(((W - tw) / 2, ty), title, font=title_font, fill=(244, 231, 207))
    if golden_line:
        line_w = 62
        d.line([(W / 2 - line_w, ty + 96), (W / 2 + line_w, ty + 96)], fill=(196, 158, 96), width=2)
    y = ty + 124
    for line in lines:
        lw = d.textlength(line, font=sub_font)
        d.text(((W - lw) / 2, y), line, font=sub_font, fill=(206, 194, 176))
        y += 42
    brand = "智识千面 · 有声无界"
    bw = d.textlength(brand, font=small_font)
    d.text(((W - bw) / 2, H - 74), brand, font=small_font, fill=(120, 113, 102))
    img.save(path, quality=95)


def still_clip(png, out_mp4, seconds):
    cmd = [
        FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
        "-loop", "1", "-i", png, "-t", str(seconds), "-r", str(FPS),
        "-vf", f"scale={W}:{H},format=yuv420p",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", out_mp4,
    ]
    subprocess.run(cmd, check=True)


def build(film_id):
    doc = json.load(open(FILMS_JSON, encoding="utf-8"))
    film = next((f for f in doc["films"] if f["id"] == film_id), None)
    if not film:
        raise SystemExit(f"no film {film_id}")

    outdir = os.path.join(WORK, film_id)
    os.makedirs(outdir, exist_ok=True)

    title_png = os.path.join(outdir, "title.png")
    end_png = os.path.join(outdir, "end.png")
    make_card(title_png, film["title"], [film["artifactName"], film["era"]])
    make_card(
        end_png,
        "全文完",
        [f"{film['artifactName']} · 现藏数字展厅", "山东大学 · 人工智能应用实践"],
        golden_line=True,
    )
    title_mp4 = os.path.join(outdir, "title.mp4")
    end_mp4 = os.path.join(outdir, "end.mp4")
    still_clip(title_png, title_mp4, TITLE_SEC)
    still_clip(end_png, end_mp4, END_SEC)

    # 输入顺序：片头 + 五镜 + 片尾
    inputs = [title_mp4] + [os.path.join(THEATER, s["file"].replace("/", os.sep)) for s in film["shots"]] + [end_mp4]
    durs = [TITLE_SEC] + [float(s["sec"]) for s in film["shots"]] + [END_SEC]

    for i, inp in enumerate(inputs):
        if not os.path.exists(inp):
            raise SystemExit(f"missing input: {inp}")

    # 逐段算 xfade 的 offset：offset_k = 累计时长 - 转场时长
    filters = []
    prev = "[0:v]"
    acc = durs[0]
    for k in range(1, len(inputs)):
        offset = acc - XFADE
        tag = f"[x{k}]"
        filters.append(
            f"{prev}[{k}:v]xfade=transition=fade:duration={XFADE}:offset={offset:.3f}{tag}"
        )
        prev = tag
        acc = acc + durs[k] - XFADE
    total = acc

    # 烧入旁白字幕（用 textfile 传入，避免中文标点转义问题）
    cap_filters = []
    t = TITLE_SEC - XFADE  # 第一镜出现的时间
    cues = []
    for i, shot in enumerate(film["shots"]):
        start = t + 0.35
        end = t + durs[i + 1] - 0.55
        cap_path = os.path.join(outdir, f"cap{i + 1}.txt")
        with open(cap_path, "w", encoding="utf-8") as fh:
            fh.write(shot["caption"])
        textfile = cap_path.replace("\\", "/").replace(":", "\\:")
        cap_filters.append(
            "drawtext=fontfile='{font}':textfile='{tf}':fontcolor=0xF7EFE0:fontsize=31:"
            "borderw=2:bordercolor=0x000000@0.55:shadowx=0:shadowy=3:shadowcolor=0x000000@0.6:"
            "x=(w-text_w)/2:y=h-128:enable='between(t,{a:.2f},{b:.2f})'".format(
                font=FONT_RG.replace("\\", "/").replace(":", "\\:"), tf=textfile, a=start, b=end
            )
        )
        cues.append({"t": round(start, 2), "text": shot["caption"]})
        t = t + durs[i + 1] - XFADE

    chain = ";".join(filters)
    post = (
        f"{prev}fade=t=in:st=0:d=0.9,fade=t=out:st={total - 1.0:.2f}:d=1.0,"
        + ",".join(cap_filters)
        + "[v]"
    )
    script = os.path.join(outdir, "filter.txt")
    with open(script, "w", encoding="utf-8") as fh:
        fh.write(chain + ";" + post)

    out = os.path.join(THEATER, "films", film_id, "full.mp4")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    cmd = [FFMPEG, "-y", "-hide_banner", "-loglevel", "error"]
    for inp in inputs:
        cmd += ["-i", inp]
    cmd += [
        "-filter_complex_script", script,
        "-map", "[v]", "-r", str(FPS),
        "-c:v", "libx264", "-preset", "medium", "-crf", "20",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", out,
    ]
    subprocess.run(cmd, check=True)

    film["full"] = {
        "file": f"films/{film_id}/full.mp4",
        "duration": round(total, 2),
        "burnedCaptions": True,
        "cues": cues,
    }
    json.dump(doc, open(FILMS_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    size = os.path.getsize(out) / 1024 / 1024
    print(f"built {out}  {total:.1f}s  {size:.2f}MB")


if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else "matafeiyan")
