# -*- coding: utf-8 -*-
"""
MiniMax 音色设计（voice_design）小工具

用途：用一段声音描述 prompt 生成一个可用 voice_id，并落一份试听 mp3。
产出：voice_id + 试听音频；把 voice_id 填进 src/voiceProfiles.ts 即可在剧场里使用。

用法：
  python tools/design_voice.py --prompt "……" --text "……" --out D:\\Doubao工作\\音色试听\\qsh_new.mp3
  python tools/design_voice.py --prompt "……" --text "……" --voice-id qinshihuang2026a
注意：自定义 voice_id 至少 8 位、以字母开头、必须同时含字母和数字，且不能与已有重复。
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SECRETS = os.path.join(BASE, "agent", "museum-agent", "data", "secrets.json")
ENDPOINTS = [
    "https://api.minimax.cn/v1/voice_design",
    "https://api.minimaxi.com/v1/voice_design",
    "https://api.minimax.chat/v1/voice_design",
]


def api_key():
    key = (os.environ.get("MINIMAX_API_KEY") or "").strip()
    if key:
        return key
    with open(SECRETS, "r", encoding="utf-8") as f:
        return (json.load(f).get("minimax_api_key") or "").strip()


def design(prompt, preview_text, voice_id=None, timeout=120):
    body = {"prompt": prompt, "preview_text": preview_text}
    if voice_id:
        body["voice_id"] = voice_id
    payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
    last = ""
    for url in ENDPOINTS:
        req = urllib.request.Request(
            url,
            data=payload,
            headers={"Authorization": f"Bearer {api_key()}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", errors="ignore")[:300]
            last = f"{url} HTTP {e.code} {detail}"
            continue
        except Exception as e:  # noqa: BLE001
            last = f"{url} {e}"
            continue

        br = data.get("base_resp") or {}
        if br.get("status_code") not in (0, None):
            last = f"{url} status={br.get('status_code')} msg={br.get('status_msg')}"
            continue
        # 兼容 data 包裹与顶层返回两种形态
        payload_obj = data.get("data") if isinstance(data.get("data"), dict) else data
        vid = payload_obj.get("voice_id")
        audio_hex = (payload_obj.get("trial_audio") or "").strip()
        if not audio_hex:
            last = f"{url} 未返回 trial_audio"
            continue
        return vid, bytes.fromhex(audio_hex), url
    raise RuntimeError(f"voice_design 全部失败：{last}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prompt", required=True)
    ap.add_argument("--text", required=True)
    ap.add_argument("--voice-id", default=None)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    vid, audio, url = design(args.prompt, args.text, args.voice_id)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "wb") as f:
        f.write(audio)
    print(f"endpoint={url}")
    print(f"voice_id={vid}")
    print(f"audio={args.out} ({len(audio)/1024:.1f} KB)")


if __name__ == "__main__":
    sys.exit(main())
