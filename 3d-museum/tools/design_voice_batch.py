# -*- coding: utf-8 -*-
"""批量跑 MiniMax voice_design：读 JSON 规格，逐条生成音色并落试听 mp3。

规格文件格式：[{"key":"huoqubing","voice_id":"huoqubing01a","prompt":"...","text":"...","out":"D:\\\\...\\\\a.mp3"}, ...]
输出：每行一条 JSON 结果 {"key","voice_id","audio","endpoint"} 或 {"key","error"}
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from design_voice import design  # noqa: E402


def main():
    spec_path = sys.argv[1]
    with open(spec_path, "r", encoding="utf-8") as f:
        specs = json.load(f)
    only = set(sys.argv[2:]) if len(sys.argv) > 2 else None
    for s in specs:
        if only and s["key"] not in only:
            continue
        out = s["out"]
        os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
        t0 = time.time()
        try:
            vid, audio, url = design(s["prompt"], s["text"], s.get("voice_id"))
            with open(out, "wb") as f:
                f.write(audio)
            print(json.dumps({
                "key": s["key"], "voice_id": vid, "audio": out,
                "endpoint": url, "kb": round(len(audio) / 1024, 1),
                "sec": round(time.time() - t0, 1),
            }, ensure_ascii=False), flush=True)
        except Exception as e:  # noqa: BLE001
            print(json.dumps({"key": s["key"], "error": str(e)[:400]}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
