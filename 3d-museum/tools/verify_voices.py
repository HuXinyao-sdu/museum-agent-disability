# -*- coding: utf-8 -*-
"""用后端 /api/tts 逐个合成人物台词，落试听 mp3 并体检。

作用有两层：
  1. 验收：确认每个 voice_design 定制音色在 speech-02-hd 正式链路里可用；
  2. 保活：定制音色需被正式合成调用一次才能长期保留（否则 7 天后删除）。
"""
import json
import os
import sys
import time
import urllib.request

API = "http://127.0.0.1:8300/api/tts"
OUT = r"D:\Doubao工作\音色试听\design_v2\final"

VOICES = [
    ("qinshihuang", "qinshihuang01a", 1.12, 0, "speech-02-hd", "朕统六国，天下归一。书同文，车同轨，行同伦。"),
    ("qianlong", "qianlong02b", 1.05, 0, "speech-02-hd", "朕观古器，如对古人。十全武功，四海升平。"),
    ("libai", "libai02b", 1.12, 0, "speech-02-hd", "君不见黄河之水天上来，奔流到海不复回。"),
    ("sushi", "sushi01a", 1.05, 0, "speech-02-hd", "大江东去，浪淘尽，千古风流人物。"),
    ("xinqiji", "xinqiji01a", 1.05, 0, "speech-02-hd", "醉里挑灯看剑，梦回吹角连营。"),
    ("quyuan", "quyuan01a", 0.96, 0, "speech-02-hd", "路漫漫其修远兮，吾将上下而求索。"),
    ("xuanzang", "xuanzang03c", 0.96, 2, "speech-02-hd", "宁可西行而死，岂能东归而生。"),
    ("zhangqian", "zhangqian02b", 1.05, 0, "speech-02-hd", "凿空西域，以通有无。持节不失，虽九死而无悔。"),
    ("huoqubing", "huoqubing02b", 1.12, 1, "speech-02-hd", "匈奴未灭，何以家为！封狼居胥，饮马瀚海。"),
    ("qinqiong", "qinqiong01a", 1.05, 0, "speech-02-hd", "义字当头，生死不论。临阵破敌，唯恃一身肝胆。"),
    ("wuzetian", "wuzetian02b", 0.98, -3, "speech-02-hd", "天下英雄，入吾彀中矣。是非功过，留与后人评说。"),
    ("fuhao", "fuhao02b", 1.02, 0, "speech-02-hd", "国之大事，在祀与戎。妾好虽为女身，亦执钺从征。"),
    ("liqingzhao", "liqingzhao01a", 1.05, 0, "speech-02-hd", "知否，知否？应是绿肥红瘦。"),
]


def main():
    os.makedirs(OUT, exist_ok=True)
    only = set(sys.argv[1:]) if len(sys.argv) > 1 else None
    for key, vid, speed, pitch, model, text in VOICES:
        if only and key not in only:
            continue
        body = {
            "text": text, "voice_id": vid, "speed": speed, "pitch": pitch,
            "emotion": "neutral", "model": model, "provider": "minimax",
        }
        req = urllib.request.Request(
            API, data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json"}, method="POST",
        )
        t0 = time.time()
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                audio = resp.read()
            if len(audio) < 2000 or not audio.startswith(b"ID3") and audio[:2] != b"\xff\xfb":
                print(json.dumps({"key": key, "warn": "疑似非音频", "bytes": len(audio)}, ensure_ascii=False))
            path = os.path.join(OUT, f"{key}.mp3")
            with open(path, "wb") as f:
                f.write(audio)
            print(json.dumps({"key": key, "voice_id": vid, "audio": path,
                              "kb": round(len(audio) / 1024, 1),
                              "sec": round(time.time() - t0, 1)}, ensure_ascii=False), flush=True)
        except Exception as e:  # noqa: BLE001
            detail = ""
            if hasattr(e, "read"):
                detail = e.read().decode("utf-8", errors="ignore")[:300]
            print(json.dumps({"key": key, "error": f"{e} {detail}"}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
