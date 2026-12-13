# -*- coding: utf-8 -*-
"""剧本语音预渲染：把一整场（或某个人物的常用句）提前合成并落盘缓存。

原理：后端 /api/tts 会把音频按「音色+参数+文本」哈希存到
data/tts-cache/<key>.mp3，命中缓存就不再请求 MiniMax、不消耗额度。
所以只要先把常用台词跑一遍，之后无论刷新页面、换机器、重复演示，都是本地文件。

用法：
  # 预热某个人物的固定语句（每人 3 句名言）
  python tools/prerender_tts.py --corpus

  # 预热一整场戏（直接调 /api/theater 生成剧本再逐句合成）
  python tools/prerender_tts.py --theater 苏轼 辛弃疾 理想与现实

  # 预热一个已保存的剧本文件（每行形如「苏轼：……」）
  python tools/prerender_tts.py --script D:\\Doubao工作\\剧本\\苏轼_辛弃疾.txt

注意：voice 表与 src/voiceProfiles.ts 保持同步；改了音色要两边一起改。
"""
import argparse
import json
import time
import os
import sys
import time
import urllib.error
import urllib.request

API = "http://127.0.0.1:8300"
SECRETS = os.path.join("agent", "museum-agent", "data", "secrets.json")

# 与 src/voiceProfiles.ts 对应的现役音色（voice_id, speed, pitch, model）
VOICES = {
    "秦始皇": ("qinshihuang01a", 1.12, 0, "speech-02-hd"),
    "乾隆": ("qianlong02b", 1.05, 0, "speech-02-hd"),
    "李白": ("libai02b", 1.12, 0, "speech-02-hd"),
    "苏轼": ("sushi01a", 1.05, 0, "speech-02-hd"),
    "辛弃疾": ("xinqiji01a", 1.05, 0, "speech-02-hd"),
    "屈原": ("quyuan01a", 0.96, 0, "speech-02-hd"),
    "玄奘": ("xuanzang03c", 0.96, 2, "speech-02-hd"),
    "张骞": ("zhangqian02b", 1.05, 0, "speech-02-hd"),
    "霍去病": ("huoqubing02b", 1.12, 1, "speech-02-hd"),
    "秦琼": ("qinqiong01a", 1.05, 0, "speech-02-hd"),
    "武则天": ("wuzetian02b", 0.98, -3, "speech-02-hd"),
    "妇好": ("fuhao02b", 1.02, 0, "speech-02-hd"),
    "李清照": ("liqingzhao01a", 1.05, 0, "speech-02-hd"),
}

CORPUS = {
    "秦始皇": ["朕统六国，天下归一。", "书同文，车同轨，行同伦。", "朕为始皇帝，后世以计数。"],
    "乾隆": ["朕观古器，如对古人。", "十全武功，四海升平。", "古瓷之华，惟景德镇为最。"],
    "李白": ["君不见黄河之水天上来。", "天生我材必有用，千金散尽还复来。", "人生得意须尽欢。"],
    "苏轼": ["大江东去，浪淘尽，千古风流人物。", "但愿人长久，千里共婵娟。", "一蓑烟雨任平生。"],
    "辛弃疾": ["醉里挑灯看剑，梦回吹角连营。", "想当年，金戈铁马，气吞万里如虎。", "众里寻他千百度。"],
    "屈原": ["路漫漫其修远兮，吾将上下而求索。", "亦余心之所善兮，虽九死其犹未悔。", "举世皆浊我独清。"],
    "玄奘": ["宁可西行而死，岂能东归而生。", "如人饮水，冷暖自知。", "法不孤起，仗境方生。"],
    "张骞": ["凿空西域，以通有无。", "持节不失，虽九死而无悔。", "千里之行，始于足下。"],
    "霍去病": ["匈奴未灭，何以家为。", "封狼居胥，饮马瀚海。", "直取祁连，如探囊取物。"],
    "秦琼": ["义字当头，生死不论。", "临阵破敌，唯恃一身肝胆。", "为人处世，当以信义为先。"],
    "武则天": ["天下英雄，入吾彀中矣。", "是非功过，留与后人评说。", "朕开殿试，纳天下英才。"],
    "妇好": ["国之大事，在祀与戎。", "妾好虽为女身，亦执钺从征。", "商之彝鼎，皆我邦礼乐之重。"],
    "李清照": ["知否，知否？应是绿肥红瘦。", "寻寻觅觅，冷冷清清，凄凄惨惨戚戚。", "生当作人杰，死亦为鬼雄。"],
}


def speak(text, voice_key, retries=2, pause=1.6):
    if voice_key not in VOICES:
        return None
    vid, speed, pitch, model = VOICES[voice_key]
    body = {
        "provider": "minimax", "text": text, "voice_id": vid,
        "speed": speed, "pitch": pitch, "emotion": "neutral", "model": model,
    }
    last = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(
            API + "/api/tts", data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                audio = resp.read()
                hit = resp.headers.get("X-TTS-Cache")
            return {"ok": True, "bytes": len(audio), "hit": hit == "hit"}
        except urllib.error.HTTPError as e:
            last = e.read().decode("utf-8", "ignore")[:200]
        except Exception as e:  # noqa: BLE001
            last = str(e)[:200]
        # 限流(RPM)与余额类错误都退避重试；额度真不足时会被上层统计为失败
        time.sleep(pause * (attempt + 1) * 1.5)
    return {"ok": False, "error": last}


def fetch_theater(a, b, topic, style="classic"):
    body = {"character_a": a, "character_b": b, "topic": topic, "style": style}
    req = urllib.request.Request(
        API + "/api/theater", data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.loads(resp.read().decode("utf-8")).get("script", "")


def render_lines(lines):
    stat = {"miss": 0, "hit": 0, "fail": 0, "skip": 0}
    for raw in lines:
        line = raw.strip()
        if not line or "：" not in line:
            continue
        name, text = line.split("：", 1)
        name, text = name.strip(), text.strip()
        if name.startswith("旁白"):
            stat["skip"] += 1          # 旁白走本机语音，不合成
            continue
        name = name.split("（")[0].split("(")[0].strip()
        r = speak(text, name)
        if r is None:
            stat["skip"] += 1
            print(f"  跳过（无音色）：{name}")
        elif not r["ok"]:
            stat["fail"] += 1
            print(f"  失败：{name}｜{text[:18]}｜{r['error']}")
        elif r["hit"]:
            stat["hit"] += 1
            print(f"  命中缓存：{name}｜{text[:18]}")
        else:
            stat["miss"] += 1
            print(f"  新合成：{name}｜{text[:18]}（{r['bytes'] / 1024:.0f}KB）")
    print(f"\n结果：新合成 {stat['miss']}，命中缓存 {stat['hit']}，失败 {stat['fail']}，跳过 {stat['skip']}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", action="store_true", help="预热 13 位人物的固定名言")
    ap.add_argument("--theater", nargs=3, metavar=("A", "B", "TOPIC"), help="生成并预热一整场戏")
    ap.add_argument("--script", help="预热一个剧本文本文件")
    ap.add_argument("--style", default="classic", help="classic / kids")
    args = ap.parse_args()

    if args.corpus:
        lines = [f"{k}：{t}" for k, v in CORPUS.items() for t in v]
        print(f"预热固定语料：{len(lines)} 句")
        render_lines(lines)
    elif args.theater:
        a, b, topic = args.theater
        script = fetch_theater(a, b, topic, args.style)
        print(f"【{a} × {b}】{topic}\n{script}\n")
        render_lines(script.splitlines())
    elif args.script:
        with open(args.script, "r", encoding="utf-8") as f:
            render_lines(f.read().splitlines())
    else:
        ap.print_help()


if __name__ == "__main__":
    sys.exit(main())

