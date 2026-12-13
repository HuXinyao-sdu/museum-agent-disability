# -*- coding: utf-8 -*-
"""历史小剧场剧本抽检：调 /api/theater 生成若干组对话，检查禁用词与史实锚点。

用法：
  python tools/theater_dryrun.py            # 跑默认 5 组
  python tools/theater_dryrun.py 秦始皇 武则天 权力的孤独
"""
import json
import re
import sys
import urllib.request

API = "http://127.0.0.1:8300/api/theater"
BANNED = ["哈哈", "嘿嘿", "呵呵", "妹子", "姐们", "哥们", "老铁", "兄弟", "OK", "ok",
          "拜拜", "666", "太酷", "酷", "哇塞", "绝了", "加油", "打卡", "出圈", "漂亮", "小可爱"]

CASES = [
    ("秦始皇", "武则天", "权力的孤独", "classic"),
    ("苏轼", "李清照", "才情与命运", "classic"),
    ("霍去病", "张骞", "理想与现实", "classic"),
    ("乾隆", "李白", "讲解文物《青花瓷瓶》", "kids"),
    ("妇好", "秦始皇", "讲解文物《青铜鸮尊》", "kids"),
]

SELF_WORDS = ["朕", "孤", "贫僧", "吾", "妾", "本宫"]


def pronoun_mix(script):
    """粗略检查自称混用：同一人物说话里出现两种以上帝王/僧/古自称"""
    out = []
    speaker = None
    seen = {}
    for line in script.splitlines():
        line = line.strip()
        if not line or "：" not in line:
            continue
        name, text = line.split("：", 1)
        if name.startswith("旁白"):
            continue
        bucket = seen.setdefault(name, set())
        for w in SELF_WORDS:
            if w in text:
                bucket.add(w)
    for name, words in seen.items():
        if len(words) >= 2:
            out.append(f"{name}用了{''.join(sorted(words))}")
    return out


def call(a, b, topic, style="classic"):
    body = {"character_a": a, "character_b": b, "topic": topic, "style": style}
    req = urllib.request.Request(
        API, data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=90) as resp:
        return json.loads(resp.read().decode("utf-8"))


def check(script):
    hits = [w for w in BANNED if w in script]
    lines = [l.strip() for l in script.splitlines() if l.strip()]
    turns = [l for l in lines if not l.startswith("旁白")]
    longest = max((len(l.split("：", 1)[1]) if "：" in l else len(l)) for l in turns) if turns else 0
    return hits, len(turns), longest


def main():
    cases = CASES
    if len(sys.argv) >= 4:
        style = sys.argv[4] if len(sys.argv) > 4 else "classic"
        cases = [(sys.argv[1], sys.argv[2], sys.argv[3], style)]
    for a, b, topic, style in cases:
        print("=" * 70)
        print(f"【{a} × {b}】主题：{topic}　风格：{style}")
        try:
            res = call(a, b, topic, style)
        except Exception as e:  # noqa: BLE001
            print("调用失败：", e)
            continue
        script = res.get("script", "")
        hits, turns, longest = check(script)
        print(script)
        print("-" * 70)
        print(f"mode={res.get('mode')} 对白句数={turns} 最长句={longest}字 "
              f"禁用词={hits or '无'} 自称混用={pronoun_mix(script) or '无'}")


if __name__ == "__main__":
    main()
