# -*- coding: utf-8 -*-
"""把《踏燕而行》重剪成短视频节奏的成片：新旁白 + 配乐 + 音效 + 大字幕。

- 旁白用 edge-tts（微软神经网络音色，免费、不消耗豆包额度）
- 配乐与音效由脚本合成（无版权问题，也不花钱）
- 剪辑按短视频习惯：开场先给最强的画面、镜头内推近、切点压在重音上、硬切为主
- 输出 1920x1080 / 24fps / H.264 faststart，响度 -16 LUFS

用法：python tools/build_matafeiyan_short.py
"""
import asyncio
import json
import math
import os
import random
import subprocess
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont

REPO = r"D:\AAA\3th\人工智能应用实践\new\3d-museum"
THEATER = os.path.join(REPO, "public", "theater")
FILMS_JSON = os.path.join(THEATER, "films.json")
FFMPEG = os.path.join(REPO, "node_modules", "ffmpeg-static", "ffmpeg.exe")
WORK = r"D:\Doubao工作\theater_build\matafeiyan_short"
SRC = os.path.join(THEATER, "films", "matafeiyan")

FILM_ID = "matafeiyan"
W, H, FPS = 1920, 1080, 24
FONT_BD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_RG = r"C:\Windows\Fonts\msyh.ttc"

VOICE = "zh-CN-YunjianNeural"      # 男声，沉稳有厚度，适合汉代军旅
VOICE_RATE = "-6%"
VOICE_PITCH = "-3Hz"

LINES = [
    "河西走廊，黄昏。汉家的烽燧还在风里站着。",
    "一匹铜马三足腾空，右后蹄踏住一只回首的飞燕。",
    "两千年前，有人真的这样跑过。",
    "马蹄踏过的不是燕子，是一个时代的速度。",
    "如今它停在展柜里，仍在奔跑。",
]

SHOT_FILES = [f"s{i}.mp4" for i in range(1, 6)]


def run(cmd):
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if p.returncode != 0:
        raise RuntimeError("命令失败：\n" + " ".join(cmd) + "\n" + p.stdout.decode("utf-8", "ignore")[-3000:])


def probe_dur(path):
    p = subprocess.run([FFMPEG, "-hide_banner", "-i", path],
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    for line in p.stdout.decode("utf-8", "ignore").splitlines():
        if "Duration:" in line:
            h, m, s = line.split("Duration:")[1].split(",")[0].strip().split(":")
            return int(h) * 3600 + int(m) * 60 + float(s)
    return 0.0


def ensure_gradient_card(path, title, sub, brand):
    """片尾卡：不用之前的黑底大字，做成短视频常见的收尾署名"""
    img = Image.new("RGB", (W, H), (10, 10, 12))
    d = ImageDraw.Draw(img)
    for i in range(120, 0, -1):
        t = i / 120
        r = 900 * t
        v = int(22 - 12 * t)
        d.ellipse([W / 2 - r, H * 0.5 - r * 0.55, W / 2 + r, H * 0.5 + r * 0.55], fill=(v, v, v + 3))
    f_title = ImageFont.truetype(FONT_BD, 78)
    f_sub = ImageFont.truetype(FONT_RG, 30)
    f_brand = ImageFont.truetype(FONT_RG, 22)
    tw = d.textlength(title, font=f_title)
    d.text(((W - tw) / 2, H * 0.34), title, font=f_title, fill=(242, 231, 210))
    d.line([(W / 2 - 36, H * 0.34 + 108), (W / 2 + 36, H * 0.34 + 108)], fill=(198, 160, 96), width=2)
    sw = d.textlength(sub, font=f_sub)
    d.text(((W - sw) / 2, H * 0.34 + 136), sub, font=f_sub, fill=(198, 188, 170))
    bw = d.textlength(brand, font=f_brand)
    d.text(((W - bw) / 2, H - 96), brand, font=f_brand, fill=(122, 114, 102))
    img.save(path)


async def synth_voice(texts, outdir):
    import edge_tts
    os.makedirs(outdir, exist_ok=True)
    paths = []
    for i, text in enumerate(texts, 1):
        out = os.path.join(outdir, f"vo{i}.mp3")
        if not os.path.exists(out) or os.path.getsize(out) < 2000:
            c = edge_tts.Communicate(text, VOICE, rate=VOICE_RATE, pitch=VOICE_PITCH)
            await c.save(out)
            print(f"  合成 vo{i}: {os.path.getsize(out)//1024}KB")
        paths.append(out)
    return paths


def to_wav(mp3, wav):
    run([FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-i", mp3,
         "-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", wav])


def wav_duration(path):
    with wave.open(path, "rb") as f:
        return f.getnframes() / float(f.getframerate())


def write_wav(path, data, rate=48000):
    """data: float32 [-1,1] 的 (n,2) 或 (n,)"""
    if data.ndim == 1:
        data = np.stack([data, data], axis=1)
    pcm = np.clip(data, -1, 1)
    pcm = (pcm * 32767).astype("<i2")
    with wave.open(path, "wb") as f:
        f.setnchannels(2)
        f.setsampwidth(2)
        f.setframerate(rate)
        f.writeframes(pcm.tobytes())


def make_bgm(total, path, rate=48000):
    """D 小调持续低音 + 低通风声 + 三次涌动，做成纪录片的底噪，不抢旁白"""
    n = int(total * rate)
    t = np.arange(n) / rate
    rng = np.random.default_rng(7)

    def tone(freq, amp):
        detune = 1.0018
        return amp * (np.sin(2 * np.pi * freq * t) + 0.7 * np.sin(2 * np.pi * freq * detune * t + 0.6))

    bed = tone(36.71, 0.32) + tone(73.42, 0.20) + tone(110.0, 0.10) + tone(146.83, 0.05)
    # 轻微的拍频让低音不呆板
    bed *= 1.0 + 0.06 * np.sin(2 * np.pi * 0.07 * t)

    # 低通风声：白噪做两次一阶低通
    noise = rng.normal(0, 1, n)
    for _ in range(2):
        noise = np.convolve(noise, np.ones(48) / 48, mode="same")
    bed = bed + 0.16 * noise * (0.7 + 0.3 * np.sin(2 * np.pi * 0.045 * t + 1.2))

    # 三次涌动：段落换气点推一点音量
    swell = np.zeros(n)
    for center, width in ((total * 0.22, 4.0), (total * 0.52, 3.4), (total * 0.82, 4.2)):
        swell += np.exp(-0.5 * ((t - center) / width) ** 2)
    bed *= 1.0 + 0.22 * np.clip(swell, 0, 1.4)

    # 首尾淡入淡出
    fade_in = np.clip(t / 1.2, 0, 1)
    fade_out = np.clip((total - t) / 1.6, 0, 1)
    bed *= fade_in * fade_out
    rms = np.sqrt(np.mean(bed ** 2))
    bed *= (0.055 / (rms + 1e-9))
    write_wav(path, bed.astype(np.float32), rate)


def make_sfx(total, cuts, big_hits, riser, path, rate=48000):
    n = int(total * rate)
    t = np.arange(n) / rate
    buf = np.zeros(n)
    rng = np.random.default_rng(11)

    def add(sig, at):
        i = max(0, int(at * rate))
        if i >= n:
            return
        m = min(len(sig), n - i)
        buf[i:i + m] += sig[:m]

    # 切点上的气声（像袖口掠过幕布）
    for c in cuts:
        dur = 0.42
        m = int(dur * rate)
        tt = np.arange(m) / rate
        nz = rng.normal(0, 1, m)
        nz = np.convolve(nz, np.ones(24) / 24, mode="same")
        env = np.exp(-tt * 9) * np.clip(tt / 0.05, 0, 1)
        add(0.10 * nz * env, c - 0.06)

    # 重音：低频闷击
    for c in big_hits:
        dur = 0.9
        m = int(dur * rate)
        tt = np.arange(m) / rate
        env = np.exp(-tt * 4.6) * np.clip(tt / 0.012, 0, 1)
        sig = 0.55 * np.sin(2 * np.pi * (58 - 18 * tt) * tt) * env
        add(sig, c)

    # 推入段落的上升气流
    dur = 1.5
    m = int(dur * rate)
    tt = np.arange(m) / rate
    nz = rng.normal(0, 1, m)
    nz = np.convolve(nz, np.ones(8) / 8, mode="same")
    env = (tt / dur) ** 2.2
    add(0.16 * nz * env, riser - dur)

    peak = np.max(np.abs(buf)) or 1.0
    buf *= 0.5 / peak
    write_wav(path, buf.astype(np.float32), rate)


def render_cut(src, ss, frames, out, z0=1.0, z1=1.06, cx=0.5, cy=0.5, speed=1.0, crop_r=0.0,
               drift=1.0, phase=0.0):
    """截一段并做镜内推近：cx/cy 是推近的落点（0~1，画面比例）。

    两个要点：
    1. zoompan 内部按整数像素取整，直接在 1080p 上推近会每帧跳 1~4px，成片看起来发抖。
       这里先把素材放大 4 倍（lanczos）再 zoompan，最后由 s=1920x1080 缩回来，步进变成亚像素。
    2. 纯推拉像三脚架死机位，叠一层很慢的正弦漂移（x/y 频率不同、幅度约 2~3px），
       读起来像有人在呼吸着端机器。
    """
    dur = frames / FPS
    pre = ""
    if crop_r > 0:
        pre = f"crop=trunc(iw*{1 - crop_r:.3f}/2)*2:ih:0:0,"
    ss_scale = 4
    pre += f"scale=iw*{ss_scale}:ih*{ss_scale}:flags=lanczos,"
    z = f"{z0}+({z1 - z0})*on/{max(1, frames - 1)}"
    # on 是帧号，换算成秒；漂移按 4 倍画幅算，缩回 1080p 后约 2~3px
    tt = f"(on/{FPS})"
    ax = 0.0012 * drift
    ay = 0.0010 * drift
    x = (f"clip(iw*{cx:.3f}-(iw/zoom)/2+iw*{ax:.5f}*sin(2*PI*{tt}/3.6+{phase:.3f}),0,iw-iw/zoom)")
    y = (f"clip(ih*{cy:.3f}-(ih/zoom)/2+ih*{ay:.5f}*sin(2*PI*{tt}/2.7+{phase + 1.7:.3f}),0,ih-ih/zoom)")
    vf = f"{pre}zoompan=z='{z}':x='{x}':y='{y}':d=1:s={W}x{H}:fps={FPS},setsar=1"
    if abs(speed - 1.0) > 1e-3:
        vf = f"setpts={speed:.4f}*PTS," + vf
    cmd = [FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
           "-ss", f"{ss:.3f}", "-t", f"{dur * speed + 0.40:.3f}", "-i", src,
           "-vf", vf, "-frames:v", str(frames), "-an",
           "-c:v", "libx264", "-preset", "medium", "-crf", "16",
           "-pix_fmt", "yuv420p", "-r", str(FPS), out]
    run(cmd)


def concat(parts, out):
    lst = out + ".txt"
    with open(lst, "w", encoding="utf-8") as f:
        for p in parts:
            f.write(f"file '{p.replace(chr(92), '/')}'\n")
    run([FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0",
         "-i", lst, "-c", "copy", out])


def esc(path):
    return path.replace("\\", "/").replace(":", "\\:")


def build():
    os.makedirs(WORK, exist_ok=True)
    doc = json.load(open(FILMS_JSON, encoding="utf-8"))
    film = next(f for f in doc["films"] if f["id"] == FILM_ID)
    old_full = film.get("full", {})

    print("1/6 合成旁白")
    vo_mp3 = asyncio.run(synth_voice(LINES, os.path.join(WORK, "vo")))
    vo_wav = []
    for i, mp3 in enumerate(vo_mp3, 1):
        w = os.path.join(WORK, "vo", f"vo{i}.wav")
        to_wav(mp3, w)
        vo_wav.append(w)
    durs = [wav_duration(w) for w in vo_wav]
    print("   旁白时长：" + "、".join(f"{d:.2f}s" for d in durs))

    # ---------- 时间线 ----------
    hook = 1.60                      # 冷开场：先给马蹄扬尘，抓人
    seg = [max(2.7, d + 0.60) for d in durs]
    end_card = 2.60
    starts, acc = [], hook
    for s in seg:
        starts.append(acc)
        acc += s
    total = acc + end_card
    print(f"   成片时长 {total:.2f}s")

    # ---------- 画面 ----------
    print("2/6 切镜")
    # 每段的分镜：(素材, 入点, 权重, 起推, 止推, 落点x, 落点y, 变速, 右裁)
    cam = {
        "hook": [("s4.mp4", 5.60, 1.0, 1.26, 1.46, 0.52, 0.74, 1.00, 0.00)],
        0: [("s1.mp4", 0.40, 0.46, 1.02, 1.10, 0.50, 0.56, 1.00, 0.00),
            ("s1.mp4", 3.90, 0.54, 1.16, 1.23, 0.62, 0.60, 1.00, 0.00)],
        1: [("s2.mp4", 3.30, 0.48, 1.40, 1.54, 0.53, 0.84, 1.00, 0.00),
            # 这一段改成缓拉，和上一镜的推近形成呼吸，不是一路推到底
            ("s2.mp4", 4.60, 0.52, 1.10, 1.02, 0.50, 0.46, 1.00, 0.00)],
        # 中段留一镜缓拉，节奏上有一次“退一步看清全物”
        2: [("s3.mp4", 1.20, 1.00, 1.14, 1.03, 0.50, 0.50, 1.00, 0.00)],
        3: [("s4.mp4", 0.90, 0.44, 1.00, 1.06, 0.50, 0.55, 1.00, 0.00),
            ("s4.mp4", 4.30, 0.56, 1.22, 1.38, 0.54, 0.72, 1.06, 0.00)],
        4: [("s5.mp4", 0.15, 0.46, 1.02, 1.07, 0.46, 0.50, 1.00, 0.12),
            ("s5.mp4", 5.20, 0.54, 1.72, 1.92, 0.55, 0.42, 1.00, 0.00)],
    }
    parts, k = [], 0
    order = [("hook", hook)] + [(i, seg[i]) for i in range(len(seg))]
    for key, dur in order:
        n_total = max(2, int(round(dur * FPS)))
        spec = cam[key]
        wsum = sum(s[2] for s in spec)
        used = 0
        for j, (name, ss, w, z0, z1, cx, cy, sp, cr) in enumerate(spec):
            n = n_total - used if j == len(spec) - 1 else max(2, int(round(n_total * w / wsum)))
            used += n
            p = os.path.join(WORK, f"k{k:02d}.mp4")
            # 景别宽的手持感强一点，贴脸推近时收一点，免得像地震
            tight = max(z0, z1)
            drift = 1.25 if tight < 1.15 else 0.75
            render_cut(os.path.join(SRC, name), ss, n, p, z0, z1, cx, cy, sp, cr,
                       drift=drift, phase=k * 0.73)
            parts.append(p)
            k += 1

    print("3/6 片尾与拼接")
    end_png = os.path.join(WORK, "end.png")
    ensure_gradient_card(end_png, "踏燕而行", "铜奔马 · 东汉 · 甘肃武威雷台出土", "智识千面 · 有声无界")
    end_mp4 = os.path.join(WORK, "c9.mp4")
    run([FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-loop", "1", "-i", end_png,
         "-t", str(end_card), "-vf", f"scale={W}:{H},setsar=1,fps={FPS}",
         "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", end_mp4])
    parts.append(end_mp4)

    merged = os.path.join(WORK, "merged.mp4")
    concat(parts, merged)
    got = probe_dur(merged)
    if abs(got - total) > 0.30:
        raise RuntimeError(f"画面拼接时长 {got:.2f}s 与时间线 {total:.2f}s 不符，检查入点是否超出素材长度")

    # ---------- 字幕与调色 ----------
    print("4/6 调色与字幕")
    cues = []
    filters = [
        "eq=contrast=1.05:brightness=0.008:saturation=1.05",
        "colorbalance=rs=.015:bs=-.012",
        "vignette=PI/5.2",
        "noise=alls=5:allf=t+u",
    ]
    # 系列角标，做成短视频的栏目感
    filters.append(
        "drawtext=fontfile='{font}':text='插播 · 历史传讯':fontcolor=0xE8D9B6@0.78:fontsize=26:"
        "x=64:y=54:shadowx=0:shadowy=2:shadowcolor=0x000000@0.5".format(font=esc(FONT_RG))
    )
    for i, (text, st) in enumerate(zip(LINES, starts)):
        cap = os.path.join(WORK, f"cap{i}.txt")
        with open(cap, "w", encoding="utf-8") as f:
            f.write(text)
        a = st + 0.30
        b = st + seg[i] - 0.25
        filters.append(
            "drawtext=fontfile='{font}':textfile='{tf}':fontcolor=0xF7EFE0:fontsize=46:"
            "borderw=3:bordercolor=0x000000@0.55:shadowx=0:shadowy=3:shadowcolor=0x000000@0.6:"
            "x=(w-text_w)/2:y=h-158:enable='between(t,{a:.2f},{b:.2f})'".format(
                font=esc(FONT_BD), tf=esc(cap), a=a, b=b)
        )
        cues.append({"t": round(a, 2), "text": text})
    # 只压片尾；开场直接从第一帧画面进入，短频不许黑场
    filters.append(f"fade=t=out:st={total - 0.6:.2f}:d=0.6")
    graded = os.path.join(WORK, "graded.mp4")
    run([FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-i", merged,
         "-vf", ",".join(filters), "-an",
         "-c:v", "libx264", "-preset", "slow", "-crf", "19",
         "-pix_fmt", "yuv420p", "-r", str(FPS), graded])

    # ---------- 声音 ----------
    print("5/6 配乐、音效与混音")
    # 旁白轨：按时间线摆位
    vo_track = np.zeros(int((total + 0.5) * 48000), dtype=np.float32)
    for w, st in zip(vo_wav, starts):
        with wave.open(w, "rb") as f:
            raw = f.readframes(f.getnframes())
        data = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
        i = int((st + 0.18) * 48000)
        m = min(len(data), len(vo_track) - i)
        vo_track[i:i + m] += data[:m] * 1.0
    vo_path = os.path.join(WORK, "vo_track.wav")
    write_wav(vo_path, vo_track)

    cuts = [0.0] + [st for st in starts] + [total - end_card]
    big = [hook, starts[3], min(total - 0.4, starts[4] + seg[4])]
    bgm_path = os.path.join(WORK, "bgm.wav")
    sfx_path = os.path.join(WORK, "sfx.wav")
    make_bgm(total + 0.6, bgm_path)
    make_sfx(total + 0.6, cuts, big, starts[3], sfx_path)

    out = os.path.join(SRC, "full.mp4")
    backup = os.path.join(SRC, "full_legacy.mp4")
    if os.path.exists(out) and not os.path.exists(backup):
        os.replace(out, backup)

    af = (
        "[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
        "highpass=f=70,acompressor=threshold=0.06:ratio=3:attack=8:release=180,volume=1.6,"
        "asplit=2[vo][vokey];"
        "[2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[bg];"
        "[bg][vokey]sidechaincompress=threshold=0.02:ratio=7:attack=18:release=420[bgd];"
        "[3:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=0.55[fx];"
        "[vo][bgd][fx]amix=inputs=3:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,"
        "alimiter=limit=0.97[a]"
    )
    run([FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
         "-i", graded, "-i", vo_path, "-i", bgm_path, "-i", sfx_path,
         "-filter_complex", af, "-map", "0:v", "-map", "[a]",
         "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
         "-movflags", "+faststart", "-shortest", out])

    print("6/6 更新 films.json")
    film["full"] = {
        "file": f"films/{FILM_ID}/full.mp4",
        "duration": round(total, 2),
        "burnedCaptions": True,
        "hasAudio": True,
        "legacyAudio": old_full.get("hasAudio", False),
        "cues": cues,
        "note": "短视频节奏重剪：开场钩子、镜头内推近、切点压重音、合成的配乐与音效、-16 LUFS 响度",
    }
    json.dump(doc, open(FILMS_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    size = os.path.getsize(out) / 1024 / 1024
    print(f"完成：{out}  {total:.1f}s  {size:.1f}MB")


if __name__ == "__main__":
    build()
