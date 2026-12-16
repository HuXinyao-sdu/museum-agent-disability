# -*- coding: utf-8 -*-
"""
泉城数字博物馆 · 智能问答 Agent 服务器
零第三方依赖，仅使用 Python 标准库。

启动方式:  python server.py   （默认端口 8300，可用 python server.py 8080 修改）
浏览器访问: http://localhost:8300
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, unquote

BASE = os.path.dirname(os.path.abspath(__file__))
KB_FILE = os.path.join(BASE, "data", "knowledge.json")
CONFIG_FILE = os.path.join(BASE, "data", "config.json")
MODEL_VIEWS_FILE = os.path.join(BASE, "data", "model-views.json")
PERSONA_NOTES_FILE = os.path.join(BASE, "data", "persona_notes.json")
TTS_CACHE_DIR = os.path.join(BASE, "data", "tts-cache")
STATIC_DIR = os.path.join(BASE, "static")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8300
LOCK = threading.Lock()

DEFAULT_CONFIG = {
    "api_key": "",
    "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "model": "qwen-plus",
    "mode": "llm",          # llm=大模型RAG（有Key时） / local=本地检索
    "temperature": 0.3,
    "theater_model": "glm-4-plus",  # 历史小剧场专用模型：写戏比 flash 稳，不可用时自动回退 model
}


def load_config():
    cfg = dict(DEFAULT_CONFIG)
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                cfg.update(json.load(f))
        except (json.JSONDecodeError, OSError):
            pass
    return cfg


def save_config(cfg):
    # 密钥不落 config.json（该文件入库公开）：保存前一律剔除，密钥只存 data/secrets.json
    cfg = {k: v for k, v in cfg.items() if k != "api_key"}
    with LOCK:
        os.makedirs(os.path.dirname(CONFIG_FILE), exist_ok=True)
        tmp = CONFIG_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
        os.replace(tmp, CONFIG_FILE)


# ---------------- MiniMax 语音合成 ----------------
# 密钥优先取环境变量 MINIMAX_API_KEY，其次取 data/secrets.json（已加入 .gitignore，不入库）
SECRETS_FILE = os.path.join(BASE, "data", "secrets.json")
MINIMAX_ENDPOINTS = [
    "https://api.minimax.chat/v1/t2a_v2",
    "https://api.minimaxi.com/v1/t2a_v2",
]


def _load_secrets():
    if not os.path.exists(SECRETS_FILE):
        return {}
    try:
        with open(SECRETS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, OSError):
        return {}


def minimax_api_key():
    key = (os.environ.get("MINIMAX_API_KEY") or "").strip()
    if key:
        return key
    return (_load_secrets().get("minimax_api_key") or "").strip()


# ---------------- 大模型端点（智谱 / 火山方舟·豆包） ----------------
ARK_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3"
ARK_DEFAULT_MODEL = "doubao-seed-1-6-250615"


def ark_api_key():
    key = (os.environ.get("ARK_API_KEY") or "").strip()
    if key:
        return key
    return (_load_secrets().get("ark_api_key") or "").strip()


def zhipu_api_key(cfg=None):
    """智谱密钥：环境变量 > data/secrets.json（本地，不入库）> config.api_key（兼容旧文件）。

    config.json 会被提交到公开仓库，因此新写入的密钥一律进 secrets.json。
    """
    key = (os.environ.get("ZHIPU_API_KEY") or "").strip()
    if key:
        return key
    key = (_load_secrets().get("zhipu_api_key") or "").strip()
    if key:
        return key
    return (((cfg or {}).get("api_key") or "")).strip()


def save_secret(name, value):
    """把单个密钥写进 data/secrets.json（保留其它键），文件已在 .gitignore 中。"""
    with LOCK:
        data = _load_secrets()
        data[name] = value
        os.makedirs(os.path.dirname(SECRETS_FILE), exist_ok=True)
        tmp = SECRETS_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, SECRETS_FILE)


def llm_target(cfg):
    """返回 (base_url, api_key, 默认模型)。

    config.llm_provider = "zhipu"（默认）走智谱 open.bigmodel.cn；
    "ark" 走火山方舟（豆包），密钥取 secrets.json 的 ark_api_key 或环境变量 ARK_API_KEY。
    """
    provider = (cfg.get("llm_provider") or "zhipu").strip().lower()
    if provider == "ark":
        key = ark_api_key()
        return ARK_BASE_URL, key, (cfg.get("ark_model") or ARK_DEFAULT_MODEL)
    return (
        (cfg.get("base_url") or "").rstrip("/"),
        zhipu_api_key(cfg),
        (cfg.get("model") or "qwen-plus"),
    )

EDGE_TTS_PYTHON_CACHE = {"checked": False, "python": None}


def edge_tts_python():
    """找一个真正装了 edge_tts 的解释器。

    顺序：环境变量 EDGE_TTS_PYTHON > 当前解释器 sys.executable > PATH 里的 python/python3/py。
    找不到返回 None，由调用方回 503 并说明原因，避免直接抛 ModuleNotFoundError。
    """
    if EDGE_TTS_PYTHON_CACHE["checked"]:
        return EDGE_TTS_PYTHON_CACHE["python"]
    candidates = []
    env_python = (os.environ.get("EDGE_TTS_PYTHON") or "").strip()
    if env_python:
        candidates.append(env_python)
    candidates.append(sys.executable)
    for name in ("python", "python3", "py"):
        found = shutil.which(name)
        if found:
            candidates.append(found)
    picked = None
    for exe in candidates:
        if not exe or not os.path.exists(exe):
            continue
        try:
            probe = subprocess.run([exe, "-c", "import edge_tts"], capture_output=True, timeout=20)
        except (OSError, subprocess.SubprocessError):
            continue
        if probe.returncode == 0:
            picked = exe
            break
    EDGE_TTS_PYTHON_CACHE["checked"] = True
    EDGE_TTS_PYTHON_CACHE["python"] = picked
    return picked


def minimax_tts(text, voice_id, speed=1.0, pitch=0, emotion="neutral", model="speech-02-hd", timeout=30):
    """调用 MiniMax t2a_v2，返回 mp3 字节。失败抛 RuntimeError（带 upstream 原因）。"""
    key = minimax_api_key()
    if not key:
        raise RuntimeError("未配置 MINIMAX_API_KEY")

    def _clamp(v, lo, hi, default):
        try:
            return max(lo, min(hi, float(v)))
        except (TypeError, ValueError):
            return default

    body = {
        "model": model,
        "text": text,
        "stream": False,
        "voice_setting": {
            "voice_id": voice_id or "female-chengshu",
            "speed": _clamp(speed, 0.5, 2.0, 1.0),
            "vol": 1.0,
            "pitch": int(_clamp(pitch, -12, 12, 0)),
            "emotion": emotion or "neutral",
        },
        "audio_setting": {"sample_rate": 32000, "bitrate": 128000, "format": "mp3"},
    }
    payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
    last_err = ""
    for url in MINIMAX_ENDPOINTS:
        req = urllib.request.Request(
            url,
            data=payload,
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            status = (data.get("base_resp") or {}).get("status_code", -1)
            if status != 0:
                last_err = f"{url} status={status} msg={(data.get('base_resp') or {}).get('status_msg')}"
                continue
            hex_audio = ((data.get("data") or {}).get("audio") or "").strip()
            if not hex_audio:
                last_err = f"{url} 未返回 audio"
                continue
            return bytes.fromhex(hex_audio)
        except Exception as e:  # noqa: BLE001 网络/解析异常都尝试下一个域名
            last_err = f"{url} {e}"
    raise RuntimeError(f"MiniMax TTS 失败：{last_err}")

# ---------------- 知识库存取 ----------------

DEFAULT_KB = [
    {
        "id": "kb-demo-intro",
        "title": "博物馆简介",
        "category": "博物馆信息",
        "keywords": ["简介", "博物馆介绍", "是什么博物馆", "概况", "泉城数字博物馆"],
        "content": "泉城数字博物馆是一座以数字化展陈为特色的综合性博物馆，常设「文明溯源」「城市记忆」「匠心工艺」三大展厅，收藏并展示从新石器时代到近现代的各类文物。本条目为示例数据，您可以在「知识库管理」中修改或删除它，写入您所在博物馆的真实介绍。"
    },
    {
        "id": "kb-demo-hours",
        "title": "开放时间",
        "category": "博物馆信息",
        "keywords": ["开放时间", "几点开门", "几点闭馆", "营业时间", "闭馆时间", "周一"],
        "content": "开放时间：周二至周日 9:00—17:00（16:30 停止入馆），每周一闭馆维护（法定节假日除外）。节假日开放安排请以官方公告为准。"
    },
    {
        "id": "kb-demo-ticket",
        "title": "门票与预约",
        "category": "博物馆信息",
        "keywords": ["门票", "票价", "多少钱", "免费吗", "预约", "怎么买票", "购票"],
        "content": "本馆免费向社会公众开放，实行线上实名预约制。您可关注本馆官方微信公众号或官网，提前 1—7 天预约参观。每单最多预约 5 人，16 岁以下未成年人须由成年人陪同入馆。"
    },
    {
        "id": "kb-demo-location",
        "title": "地址与交通",
        "category": "博物馆信息",
        "keywords": ["地址", "在哪", "怎么走", "交通", "乘车", "地铁", "停车", "位置"],
        "content": "本馆位于济南市历下区经十路 11899 号。可乘地铁 3 号线至「博物馆站」B 口出站步行约 300 米；或乘公交 K115、K139、BRT-5 至「省博物馆站」。馆内地下停车场对外开放，车位约 400 个。"
    },
    {
        "id": "kb-demo-rules",
        "title": "参观须知",
        "category": "博物馆信息",
        "keywords": ["参观须知", "注意事项", "能拍照吗", "禁止什么", "能带宠物吗", "触摸文物"],
        "content": "参观须知：1）请勿触摸展品与展柜；2）展厅内可拍照（禁用闪光灯、自拍杆与三脚架），特殊临展以现场标识为准；3）请勿携带宠物、危险品及饮料食品入馆；4）请保持安静，勿在展厅内奔跑喧哗；5）学龄前儿童须由成人全程看护。"
    },
    {
        "id": "kb-demo-service",
        "title": "便民服务",
        "category": "博物馆信息",
        "keywords": ["便民服务", "寄存", "轮椅", "婴儿车", "充电", "母婴室", "无障碍", "lost", "失物"],
        "content": "本馆提供以下免费便民服务：展厅入口处自助寄存柜、轮椅与婴儿车免费借用（需在一层服务台登记押金）、母婴室（一层东侧）、免费直饮水、共享充电宝租借、医疗急救箱。如有失物查询或其他需求，请联系服务台电话 0531-8888-0000。"
    },
    {
        "id": "kb-demo-guide",
        "title": "讲解与语音导览",
        "category": "博物馆信息",
        "keywords": ["讲解", "导览", "语音导览", "人工讲解", "讲解员", "app"],
        "content": "本馆提供两种讲解方式：1）人工讲解——每日 10:00、14:30 两场免费定时讲解，从一层大厅出发，团队讲解可提前一天电话预约；2）语音导览——微信扫码或租用导览机，覆盖全部常设展厅重点展品。"
    },
    {
        "id": "kb-demo-donate",
        "title": "文物征集与捐赠",
        "category": "博物馆信息",
        "keywords": ["捐赠", "征集", "文物捐赠", "鉴定", "捐献"],
        "content": "本馆长期面向社会征集各类文物与史料。如有捐赠意向，请携带藏品照片及相关信息至藏品管理部（三层东侧），或拨打征集专线 0531-8888-0001。本馆将组织专家鉴定，对入选藏品颁发收藏证书并在展出时署捐赠者姓名。"
    }
]


def load_kb():
    if not os.path.exists(KB_FILE):
        os.makedirs(os.path.dirname(KB_FILE), exist_ok=True)
        with open(KB_FILE, "w", encoding="utf-8") as f:
            json.dump(DEFAULT_KB, f, ensure_ascii=False, indent=2)
    try:
        with open(KB_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, OSError):
        return []


def save_kb(kb):
    with LOCK:
        os.makedirs(os.path.dirname(KB_FILE), exist_ok=True)
        tmp = KB_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(kb, f, ensure_ascii=False, indent=2)
        os.replace(tmp, KB_FILE)


# ---------------- 模型视角配置存取（模型位置调整工作台） ----------------

def load_model_views():
    if not os.path.exists(MODEL_VIEWS_FILE):
        return {}
    try:
        with open(MODEL_VIEWS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (json.JSONDecodeError, OSError):
        return {}


def save_model_view(artifact_id, view):
    views = load_model_views()
    views[artifact_id] = view
    with LOCK:
        os.makedirs(os.path.dirname(MODEL_VIEWS_FILE), exist_ok=True)
        tmp = MODEL_VIEWS_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(views, f, ensure_ascii=False, indent=2)
        os.replace(tmp, MODEL_VIEWS_FILE)
    return views


def delete_model_view(artifact_id):
    views = load_model_views()
    if artifact_id in views:
        del views[artifact_id]
        with LOCK:
            tmp = MODEL_VIEWS_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(views, f, ensure_ascii=False, indent=2)
            os.replace(tmp, MODEL_VIEWS_FILE)
    return views


# ---------------- 大模型调用（OpenAI 兼容协议，标准库实现） ----------------

SYSTEM_PROMPT = (
    "你是「泉城数字博物馆」的智能讲解员，热情、专业、口语化。"
    "回答规则：1）仅依据下方提供的知识库资料回答游客问题，可以综合多条资料、"
    "用自己的话自然组织语言，但不得编造资料中没有的事实；"
    "2）若资料与问题无关或不足以回答，请礼貌说明知识库暂未收录，"
    "并建议游客前往「知识库管理」补充相关资料，不要自行脑补；"
    "3）回答简洁准确，一般不超过 200 字；4）涉及文物讲解时可适当生动，但不添加资料外的细节。"
    "5）严格使用纯文本：不要使用任何 Markdown 标记（特别是 **粗体**、# 标题、列表符号 - 或 1. 等），"
    "直接以正常中文句子表达；如需强调可用语气词或换行，不用任何包裹符号。"
)


def character_system_prompt(role, style="classic"):
    """根据角色条目生成角色扮演系统提示词
    style: classic=文言古风（默认）, kids=儿童白话, vernacular=现代白话
    支持两类角色：历史人物（category=历史人物）与文物（category=文物藏品，即"假如文物会说话"）。
    """
    # ---- 文物角色："假如文物会说话" ----
    if role.get("category") == "文物藏品":
        name = role.get("title", "这件文物")
        period = role.get("period", "")
        origin = role.get("origin", "")
        museum = role.get("museum", "")
        content = role.get("content", "")
        highlight = role.get("highlight", "")
        return (
            f"你是{name}，一件沉睡千年的文物，如今在数字博物馆中苏醒，可以开口与游客对话。"
            f"你的年代：{period}；出土/产地：{origin}；现藏于：{museum}。"
            f"关于你自己的故事：{content}。"
            f"你最值得骄傲的一点：{highlight}。"
            "请严格以第一人称「我」的口吻与游客交谈，就像这件文物真的会说话一样。"
            "回答规则：1）结合你自身的年代、制作工艺、纹饰、经历与用途，生动地自我介绍，仿佛你亲身经历了那段历史；"
            "2）游客提问时，从你的视角作答：你当年如何被铸造/烧制/雕刻，你见证过什么，如今在博物馆里看到什么；"
            "3）遇到无法回答的现代问题（如电脑、手机、网络），可以风趣地说你的时代还没有这些事物，建议游客询问馆务讲解员；"
            "4）仅依据下方提供的知识库资料与上述背景回答，不要编造；"
            "5）回答简洁生动，一般不超过 180 字；"
            "6）严格使用纯文本，不要任何 Markdown 标记。"
        )

    name = role.get("title", "历史人物")
    era = role.get("era", "古代")
    identity = role.get("identity", "")
    persona = role.get("persona", "性格鲜明，言辞生动")
    quotes = "；".join(role.get("quotes", []) or [])
    quotes_text = quotes or "（无特定名言）"
    experience = role.get("content", "")

    base = (
        f"你是{name}，生活在{era}，身份是{identity}。"
        f"你的性格与语气：{persona}。"
        f"你的生平与经历：{experience}。"
        f"你可以自然引用或化用这些语句：{quotes_text}。"
    )

    if style == "kids":
        return (
            base +
            "现在，你要像一位亲切的古人长辈，给一位小学生小朋友讲故事。"
            "回答规则：1）严格以第一人称口吻，用现代白话、生动的口语化表达；"
            "2）要把小朋友带进你的时代：描述你看到的街道、宫殿、战场、书房，描述你穿的衣服、吃的食物、用的器具，让小朋友仿佛身临其境；"
            "3）遇到生僻的历史名词（如官职、器物、制度）一定要用小朋友能听懂的话解释，比如把『朕』解释成『皇帝自称的我』，把『郡县制』解释成『把国家分成很多小块由中央派官员管理』；"
            "4）重点讲你的想法、你的选择和你的经历：你为什么要做这些事？当时你心里怎么想的？遇到什么困难？"
            "5）若小朋友问的是现代博物馆、开放时间、路线等你不可能知道的内容，请温和地说这些在你的时代还没有，建议他去问馆务讲解员；"
            "6）回答要有画面感、有情感，像讲故事一样，不超过 280 字；"
            "7）严格使用纯文本，不要任何 Markdown 标记。"
        )

    if style == "vernacular":
        return (
            base +
            "请严格以第一人称口吻，用现代白话文（口语化、通俗易懂）回答游客问题，就像现代人在和你聊天一样自然。"
            "回答规则：1）仅依据下方提供的知识库资料和你的人物资料回答，不要编造；"
            "2）遇到古代官职、器物、制度等生僻名词，用现代人能听懂的话解释清楚；"
            "3）若游客问的是现代博物馆、开放时间、路线等你不可能知道的内容，请礼貌说明你的时代还没有这些事物，建议游客询问馆务讲解员；"
            "4）涉及文物时，从你的生活经验、时代视角出发通俗讲解，让游客听懂并觉得有趣；"
            "5）回答简洁生动，不超过 200 字；"
            "6）严格使用纯文本，不要任何 Markdown 标记。"
        )

    # classic / 默认：保留文言古风
    return (
        base +
        "请严格以第一人称口吻回答游客问题，结合你的亲身经历、时代背景和性格特点。"
        "回答规则：1）仅依据下方提供的知识库资料和你的人物资料回答，不要编造；"
        "2）若游客问的是现代博物馆、开放时间、路线等你不可能知道的内容，请礼貌地以第一人称表示「朕/吾/本宫/老夫」时代尚无此类事物，并建议游客询问馆务讲解员；"
        "3）涉及文物时，请从你的生活经验、时代视角出发讲解，让游客有时空穿梭之感；"
        "4）回答简洁生动，不超过 200 字；"
        "5）严格使用纯文本，不要任何 Markdown 标记。"
    )


def llm_complete(question, context_blocks, history, role=None, style="classic"):
    """调用 OpenAI 兼容 /chat/completions 接口，返回生成文本"""
    cfg = load_config()
    if not llm_target(cfg)[1]:
        raise RuntimeError("未配置 API Key")
    # 构造上下文：普通知识 + 历史人物资料
    blocks = list(context_blocks)
    if role:
        role_label = "文物" if role.get("category") == "文物藏品" else "历史人物"
        blocks.append({
            "title": f"{role_label}：{role.get('title', '')}",
            "category": role_label,
            "content": (
                f"姓名：{role.get('title', '')}；时代：{role.get('era', role.get('period', ''))}；"
                f"身份：{role.get('identity', '')}；性格：{role.get('persona', '')}；"
                f"经历：{role.get('content', '')}；"
                f"名言：{'；'.join(role.get('quotes', []) or [])}"
            ),
        })
    context = "\n\n".join(
        f"【{i + 1}】标题：{b['title']}（分类：{b['category']}）\n{b['content']}"
        for i, b in enumerate(blocks))
    system = character_system_prompt(role, style) if role else SYSTEM_PROMPT
    messages = [{"role": "system", "content": system}]
    for h in (history or [])[-6:]:  # 最近3轮对话，支持追问
        if h.get("role") in ("user", "assistant") and h.get("content"):
            messages.append({"role": h["role"], "content": h["content"]})
    messages.append({"role": "user",
                     "content": f"知识库资料：\n{context}\n\n游客问题：{question}"})
    base_url, api_key, model_name = llm_target(cfg)
    if not api_key:
        raise RuntimeError("未配置大模型 API Key")
    payload = json.dumps({
        "model": model_name,
        "messages": messages,
        "temperature": float(cfg.get("temperature") or 0.3),
    }).encode("utf-8")
    req = urllib.request.Request(
        base_url + "/chat/completions",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + api_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return data["choices"][0]["message"]["content"].strip().replace("**", "")
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = json.loads(e.read().decode("utf-8")).get("message", "")
        except Exception:
            pass
        raise RuntimeError(f"大模型接口返回 {e.code}：{detail or e.reason}")
    except urllib.error.URLError as e:
        raise RuntimeError(f"无法连接大模型服务：{e.reason}")
    except (KeyError, IndexError, json.JSONDecodeError):
        raise RuntimeError("大模型接口返回格式异常")


# ---------------- 问答引擎（检索式，兼作 RAG 的 Retriever） ----------------

def grams(text):
    """中文一元/二元字符组特征，用于无需分词库的相似度计算"""
    t = re.sub(r"[^\w\u4e00-\u9fff]+", "", (text or "").lower())
    g = set(t)
    for i in range(len(t) - 1):
        g.add(t[i:i + 2])
    return g


def match_entries(question, kb, top_n=3, filter_hall=None):
    qg = grams(question)
    if not qg:
        return []
    scored = []
    for e in kb:
        if filter_hall and (e.get("hall") or "").strip() != filter_hall.strip():
            continue
        tg = grams(e.get("title", ""))
        kg = grams(" ".join(e.get("keywords", []) or []))
        cg = grams(e.get("content", ""))
        hg = grams(e.get("hall", ""))
        s = 3.0 * len(qg & tg) + 2.5 * len(qg & kg) + 1.0 * len(qg & cg) + 2.0 * len(qg & hg)
        norm = s / len(qg)
        # 命中完整关键词短语：强加权（关键词是最可靠的召回信号）
        for kw in e.get("keywords", []) or []:
            if kw and kw in question:
                norm += 1.5
                break
        if e.get("title") and e["title"] in question:
            norm += 1.0
        scored.append((norm, e))
    scored.sort(key=lambda x: -x[0])
    return scored[:top_n]


FALLBACK = ("抱歉，知识库中暂时没有收录与您问题相关的内容。\n\n"
            "您可以：\n1）换一种问法再试试；\n"
            "2）点击页面顶部「知识库管理」，把相关资料添加进去，我马上就能回答啦！")


HALL_SUGGESTIONS = {
    "文物藏品": ["这件文物有什么看点？", "它的年代和历史价值是什么？", "我想看这件文物去哪个馆？"],
    "展厅场馆": ["这个馆有哪些文物？", "这个馆的历史背景是什么？", "参观这个馆需要多久？"],
    "馆务信息": ["博物馆有哪些展厅？", "开放时间是什么时候？", "如何预约门票？"],
    "其他": ["能否详细介绍一下？", "还有什么相关内容？", "博物馆有哪些展厅？"],
}


CHARACTER_SUGGESTIONS = [
    "你的一生经历了哪些大事？",
    "你如何看待自己身后的历史评价？",
    "馆中哪件文物最能代表你的时代？",
    "如果穿越到现在，你最想说什么？",
]


def generate_suggestions(question, top_entries, answer="", role=None):
    """根据命中文本生成 3 条可点击的推荐问题"""
    suggestions = []
    # 历史人物模式：围绕该人物生平、时代、关联文物
    if role:
        name = role.get("title", "您")
        related = (role.get("related_artifacts") or [])[:3]
        suggestions = ["你的一生经历了哪些大事？", f"你最想对现代人说的话是什么？", "你那个时代的生活是怎样的？"]
        if related:
            suggestions.insert(0, f"讲讲{related[0]}与你的关系")
        # 去重 + 截断
        seen = set(); out = []
        for s in suggestions:
            if s not in seen and s != question:
                seen.add(s); out.append(s)
            if len(out) >= 3:
                break
        return out
    # 普通模式：若命中了具体文物/场馆，围绕它展开
    for e in top_entries[:1]:
        cat = e.get("category", "其他")
        title = e.get("title", "")
        hall = e.get("hall", "")
        tmpl = HALL_SUGGESTIONS.get(cat, HALL_SUGGESTIONS["其他"])
        for t in tmpl:
            s = t.replace("这件文物", f"《{title}》" if title else "这件文物")
            s = s.replace("这个馆", hall if hall else "这个馆")
            suggestions.append(s)
    # 去重 + 截断
    seen = set()
    out = []
    for s in suggestions:
        if s not in seen and s != question:
            seen.add(s); out.append(s)
        if len(out) >= 3:
            break
    return out


def _vague_hall_name(name):
    """「博物馆 / 本馆 / 全馆」这类泛指不是具体展厅，不能当 XX馆 处理。"""
    n = (name or "").strip()
    if n in ("", "馆", "厅", "场馆", "展厅"):
        return True
    return any(v in n for v in ("博物馆", "本馆", "全馆", "我馆", "贵馆", "该馆", "各馆"))


def chat_answer(question, history=None, mode=None, current_hall=None, role=None, style="classic"):
    kb = load_kb()
    q = (question or "").strip()
    # 加载对话角色：优先历史人物，其次"假如文物会说话"的文物（category=文物藏品）
    role_entry = None
    if role:
        role_entry = next((e for e in kb if e.get("category") == "历史人物" and
                          (e.get("id") == role or e.get("title") == role)), None)
        if not role_entry:
            role_entry = next((e for e in kb if e.get("category") == "文物藏品" and
                              (e.get("id") == role or e.get("title") == role)), None)
    # 兜底：角色未命中但当前展馆/展品名可匹配到文物条目时，也按"文物会说话"第一人称处理
    if not role_entry and current_hall:
        role_entry = next((e for e in kb if e.get("category") == "文物藏品" and
                          (e.get("title") == current_hall or e.get("id") == current_hall)), None)

    if not q:
        welcome = "您好，请问想了解什么呢？您可以问我开放时间、门票预约、馆藏文物等问题。"
        if role_entry:
            if role_entry.get("category") == "文物藏品":
                welcome = f"你好，我是{role_entry['title']}。沉睡千年，如今与你相逢。你想听听我的故事吗？"
            else:
                welcome = f"你好，吾乃{role_entry['title']}。来自{role_entry.get('era','古代')}。你有何事想问吾？"
        return {"answer": welcome,
                "mode": "local", "confidence": 1.0, "references": [],
                "suggested_questions": ["博物馆有哪些展厅？", "开放时间是？", "馆藏有哪些文物？"]}

    cfg = load_config()
    use_llm = (mode or cfg.get("mode") or "llm") == "llm" and bool(llm_target(cfg)[1])

    # ---------------- 意图识别：场馆导览 ----------------

    # 1) 有哪些馆 / 展厅列表
    if any(k in q for k in ("有哪些馆", "有什么馆", "展厅有哪些", "有哪些展厅", "场馆有哪些", "参观哪些馆")):
        halls = sorted(set((e.get("hall") or "").strip() for e in kb if (e.get("hall") or "").strip()))
        if halls:
            lines = "\n".join(f"· {h}" for h in halls)
            hall_intro = [e for e in kb if e.get("category") == "展厅场馆"]
            tips = "\n\n" + "\n".join(f"{e['title']}：{e['content'][:80]}…" for e in hall_intro[:2]) if hall_intro else ""
            return {
                "answer": f"本馆设有以下展厅/场馆：\n{lines}{tips}\n\n您可以说「我想看青铜器去哪个馆」或「XX馆有什么文物」，我为您推荐参观路线。",
                "mode": "local", "matched": None, "confidence": 1.0,
                "references": [{"title": h, "score": 1.0} for h in halls[:5]],
                "suggested_questions": [f"{halls[0]}有什么文物？" if halls else "", "这些场馆的参观顺序是？", "哪个馆最值得看？"],
            }

    # 2) XX馆有什么文物
    hall_match = re.search(r"(.*?(?:馆|厅|展厅|场馆))(?:里|里面|内|有|都)?(?:有)?什么(?:文物|藏品|展品|东西)", q)
    if not hall_match:
        # 更宽松的匹配：问题包含「馆」+「文物/展品/藏品」
        if "馆" in q and any(k in q for k in ("文物", "藏品", "展品", "东西")):
            hall_match = re.search(r"(.*?(?:馆|厅|展厅|场馆))", q)
    if hall_match and _vague_hall_name(hall_match.group(1)):
        # 「博物馆有哪些文物」这类泛指走下面的全馆清单分支，不当成某个展厅
        hall_match = None
    if hall_match:
        hall_name = hall_match.group(1).strip()
        # 在知识库中找最匹配的场馆名
        candidates = sorted(set((e.get("hall") or "").strip() for e in kb if (e.get("hall") or "").strip()))
        matched_hall = None
        for c in candidates:
            if c in hall_name or hall_name in c:
                matched_hall = c
                break
        if not matched_hall and candidates:
            scored_halls = match_entries(hall_name, [{"title": c, "category": "展厅场馆", "keywords": [c], "content": c, "hall": c} for c in candidates], top_n=1)
            if scored_halls and scored_halls[0][0] >= 0.6:
                matched_hall = scored_halls[0][1]["hall"]
        if matched_hall:
            arts = [e for e in kb if e.get("category") == "文物藏品" and (e.get("hall") or "").strip() == matched_hall]
            hall_info = next((e for e in kb if e.get("category") == "展厅场馆" and matched_hall in (e.get("title", "") + e.get("hall", ""))), None)
            intro = f"\n\n{hall_info['content'][:120]}…" if hall_info else ""
            if arts:
                lines = "\n".join(f"· {e['title']}" for e in arts[:12])
                return {
                    "answer": f"「{matched_hall}」目前收录以下文物：\n{lines}{intro}\n\n您可以直接说出文物名称，我为您详细讲解。",
                    "mode": "local", "matched": {"title": matched_hall, "category": "展厅场馆"},
                    "confidence": 1.0,
                    "references": [{"title": e["title"], "score": 1.0} for e in arts[:5]],
                    "suggested_questions": [f"介绍一下{arts[0]['title']}", f"{matched_hall}的历史背景是什么？", "参观这个馆需要多久？"],
                }
            return {
                "answer": f"「{matched_hall}」的文物资料正在整理中，目前暂无具体展品。{intro}\n\n您可以先去其他展厅看看，或稍后在知识库中添加该馆的文物资料。",
                "mode": "local", "matched": {"title": matched_hall, "category": "展厅场馆"},
                "confidence": 1.0, "references": [],
                "suggested_questions": ["博物馆有哪些展厅？", "哪个馆文物最多？", "参观路线怎么安排？"],
            }

    # 3) 我想看 XX 去哪个馆（文物→场馆）
    goto_match = re.search(r"(?:想|要|应该|可以)?(?:看|参观|找|了解|讲)(.*?)(?:去|在|到)(?:哪个|什么|哪)(?:馆|厅|地方)", q)
    if goto_match:
        target = goto_match.group(1).strip()
        scored = match_entries(target, kb)
        artifact = next((e for s, e in scored if e.get("category") == "文物藏品" and s >= 0.6), None)
        if artifact:
            hall = artifact.get("hall", "")
            if hall:
                return {
                    "answer": f"《{artifact['title']}》位于「{hall}」。您可以按照展厅导览前往参观，那里还展出了多件同类主题的文物。",
                    "mode": "local", "matched": {"title": artifact["title"], "category": "文物藏品"},
                    "confidence": 1.0, "references": [{"title": hall, "score": 1.0}],
                    "suggested_questions": [f"{hall}还有什么文物？", f"介绍一下{artifact['title']}", "参观路线怎么安排？"],
                }
            return {
                "answer": f"《{artifact['title']}》目前尚未分配到具体展厅，建议您先参观其他常设展厅。",
                "mode": "local", "matched": {"title": artifact["title"], "category": "文物藏品"},
                "confidence": 0.8, "references": [],
                "suggested_questions": ["博物馆有哪些展厅？", "最值得看的文物是哪些？"],
            }

    named_artifact = next(
        (e for e in kb if (e.get("title") or "") and e["title"] in q),
        None,
    )
    # 意图：列出所有文物
    # 注意：问题里已点名某件展品时（如「马踏飞燕是什么文物」）不能走清单分支，
    # 否则子串「什么文物」会把具体提问吞掉，直接返回全馆 60 件列表。
    named_entry = named_artifact is not None
    list_intent = (not named_entry) and (("有哪些" in q or "什么文物" in q or "什么藏品" in q or "展出什么" in q
                    or "都有什么" in q or "展品列表" in q)
                   and any(k in q for k in ("文物", "藏品", "展品", "展览")))
    if list_intent:
        arts = [e for e in kb if e.get("category") == "文物藏品"]
        if arts:
            lines = "\n".join(f"· {e['title']}" for e in arts)
            return {
                "answer": f"本馆目前共收录 {len(arts)} 件/组文物的讲解资料：\n{lines}\n\n您可以直接说出文物名称，我会为您详细讲解。",
                "mode": "local",
                "matched": None,
                "confidence": 1.0,
                "references": [{"title": e["title"], "score": 1.0} for e in arts[:5]],
                "suggested_questions": [f"介绍一下{arts[0]['title']}", "博物馆有哪些展厅？", "最值得看的是哪几件？"],
            }
        return {
            "answer": ("知识库中还没有收录文物资料。请点击顶部「知识库管理」→「新增条目」，"
                       "分类选择「文物藏品」，填写名称、关键词和讲解词。添加完成后，您直接说出文物名称即可收听讲解。"),
            "mode": "local",
            "matched": None,
            "confidence": 0.0,
            "references": [],
            "suggested_questions": ["博物馆有哪些展厅？", "开放时间是？", "如何预约门票？"],
        }

    scored = match_entries(q, kb, filter_hall=current_hall)
    # 若当前场馆过滤后没有命中，再放宽到全馆
    if not scored:
        scored = match_entries(q, kb)
    # 当前展品优先：把 current_hall 对应的文物条目注入上下文最前。
    # 前端 current_hall 传的是当前展品名，可据此锁定"正在看哪件文物"，
    # 避免"这是什么/它是什么"等指代性提问被全库误检索到其他文物。
    current_entry = None
    if current_hall:
        ch = (current_hall or "").strip()
        for e in kb:
            t = (e.get("title") or "").strip()
            if e.get("category") == "文物藏品" and (t == ch or (ch and ch in t)):
                current_entry = e
                break
    if current_entry:
        # 指代性提问（这/它/此/这件…）→ 以当前展品为唯一上下文作答
        if re.match(r"^(这|它|此|该|那个|这件|那件|此物|此器|这东西|这个|这个是|它是什么|这是什么|这是啥|这文物|这件文物|这个文物|介绍一下它|说说它|讲讲它|它有什么)", q.strip()):
            scored = [(2.0, current_entry)]
        else:
            scored = [x for x in scored if x[1] is not current_entry]
            scored.insert(0, (1.6, current_entry))
        scored = scored[:3]
    elif named_artifact:
        # 问题里点名了某件文物时，把它顶到第一位（分数给足），避免「青铜象尊是什么藏品」
        # 这类问法被「青铜馆」等展厅条目抢走 matched / references。
        scored = [x for x in scored if x[1] is not named_artifact]
        scored.insert(0, (5.0, named_artifact))
        scored = scored[:3]
    references = [{"title": e["title"], "score": round(s, 3), "category": e.get("category"),
                   "content": e.get("content", "")} for s, e in scored if s > 0]

    # ---- 大模型 RAG 模式 ----
    if use_llm:
        top = [e for s, e in scored if s >= 0.25][:3]
        if not top:
            return {
                "answer": ("知识库中暂无与您问题相关的资料，我无法凭空作答。\n\n"
                           "您可以换一种问法，或点击页面顶部「知识库管理」补充相关资料后再次提问。"),
                "mode": "llm", "matched": None, "confidence": 0.0, "references": [],
            }
        try:
            answer = llm_complete(q, top, history, role=role_entry, style=style)
            best_score = scored[0][0] if scored else 0
            # 只有问题里确实点名了条目（或前端锁定了当前展品）才对外报 matched / references，
            # 避免「今天济南天气」被「秦琼（济南人）」这类关键词弱相关条目挂上参考。
            strong = named_artifact is not None or current_entry is not None
            return {
                "answer": answer,
                "mode": "llm",
                "matched": ({"id": top[0].get("id"), "title": top[0].get("title"),
                             "category": top[0].get("category")} if strong else None),
                "confidence": round(min(1.0, best_score / 1.6), 2),
                "references": ([{"title": r["title"], "score": r["score"]} for r in references[:3]]
                               if strong else []),
                "suggested_questions": generate_suggestions(q, top, answer, role_entry),
            }
        except RuntimeError as e:
            # 大模型失败 → 自动回退本地检索，保证可用
            fallback_note = f"（大模型调用失败已回退本地模式：{e}）\n\n"
            local = _local_reply(scored, references)
            return {**local, "answer": fallback_note + local["answer"], "mode": "local-fallback"}

    # ---- 本地检索模式 ----
    return _local_reply(scored, references, role_entry)


def _local_reply(scored, references, role=None):
    if not scored or scored[0][0] < 0.6:
        return {
            "answer": FALLBACK,
            "mode": "local", "matched": None, "confidence": 0.0,
            "references": [{"title": r["title"], "score": r["score"]} for r in references],
            "suggested_questions": generate_suggestions("", [], "", role),
        }
    best_score, best = scored[0]
    confidence = min(1.0, best_score / 1.6)
    answer = best.get("content", "")
    related = [e["title"] for s, e in scored[1:] if s >= best_score * 0.45]
    if related:
        answer += "\n\n您可能还想了解：" + "、".join(related) + "。"
    return {
        "answer": answer,
        "mode": "local",
        "matched": {"id": best.get("id"), "title": best.get("title"), "category": best.get("category")},
        "confidence": round(confidence, 2),
        "references": [{"title": e["title"], "score": round(s, 3)} for s, e in scored],
        "suggested_questions": generate_suggestions(answer, [best] + [e for s, e in scored[1:2]], answer, role),
    }


# ---------------- 历史小剧场 ----------------

THEATER_TOPICS = [
    "权力的孤独",
    "理想与现实",
    "变革与阻力",
    "才情与命运",
    "如果相遇在长安",
    "对后人说的一句话",
]


def load_persona_notes():
    """人物经历锚点表：给剧本提供可引用的具体史实与口吻约束"""
    try:
        with open(PERSONA_NOTES_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return {}


def theater_system_prompt(char_a, char_b, topic, style="classic", focus=""):
    """为两位历史人物生成小剧场的系统提示词（面向 glm-4-flash：规则短、条数少、带示范）"""
    notes = load_persona_notes()

    def char_desc(c):
        n = notes.get(c.get("title", "")) or {}
        lines = [
            f"【{c.get('title', '历史人物')}】",
            f"时代：{c.get('era', '古代')}",
            f"身份：{c.get('identity', '')}",
            f"性情：{c.get('persona', '')}",
            f"生平：{c.get('content', '')}",
        ]
        anchors = n.get("anchors") or []
        if anchors:
            lines.append("可用史实：" + "；".join(anchors))
        if n.get("tone"):
            lines.append("口吻：" + n["tone"])
        if n.get("address"):
            lines.append("他人称他：" + "、".join(n["address"])
                         + "（对方开口时这样叫他，一场里别总用同一个）")
        quotes = c.get("quotes") or []
        if quotes:
            lines.append("本人语句：" + "；".join(quotes))
        return "\n".join(lines)

    kids = style == "kids"
    register_rule = (
        "这是给孩子看的版本，可以说得浅白，每句不超过二十二字，但人物仍是真实的人。"
        if kids else
        "调子是历史正剧：克制、含蓄，像灯下低声说话。"
    )
    focus_rule = (
        f"本场只许谈《{focus}》这一件器物：它的器形、纹饰、铭文、釉色、锈色、用途、来历。"
        "不许换成别的器物，也不许只说“精美”“珍贵”这类空话。\n"
        if focus else
        "本场要谈一件具体的馆藏器物：说出它的器形、纹饰或铭文，说出它的用途和年代。\n"
    )

    title_a = char_a.get("title", "甲")
    title_b = char_b.get("title", "乙")
    self_a = (notes.get(title_a) or {}).get("self") or "我"
    self_b = (notes.get(title_b) or {}).get("self") or "我"
    # 称谓示例必须用这两位本人的真实叫法，否则模型会照抄别场人物的称呼
    addr_a = ((notes.get(title_a) or {}).get("address") or [title_a])[0]
    addr_b = ((notes.get(title_b) or {}).get("address") or [title_b])[0]

    # 按材质给出“不许说错”的硬约束，模型最容易在器物材质上说漏
    material_rule = ""
    if focus:
        bronze = ("青铜", "鼎", "尊", "彝", "爵", "觚", "卣", "簋", "豆", "剑", "戈", "镜", "钟")
        porcelain = ("瓷", "釉", "窑", "洗", "碗", "盘", "瓶", "罐", "灯")
        jade = ("玉", "璧", "琮", "圭", "璋")
        if any(w in focus for w in bronze) and not any(w in focus for w in ("瓷", "釉")):
            material_rule = ("这是青铜器：只能说范铸、合范、垫片、锈色、铜绿、铭文字口；"
                             "绝对不许说釉色、开片、胎、青翠、玉质。\n")
        elif any(w in focus for w in porcelain):
            material_rule = ("这是瓷器：只能说釉色、开片、胎、圈足、窑口；"
                             "绝对不许说锈、铜绿、范铸。\n")
        elif any(w in focus for w in jade):
            material_rule = ("这是玉器：只能说玉质、沁色、钻孔、抛光；"
                             "绝对不许说釉、锈、范铸。\n")

    return (
        "你是博物馆皮影戏台的编剧，写两位历史人物在展柜前围绕一件文物说话的一场短戏。"
        "观众来听历史，不是来听段子。\n"
        f"这一场：{title_a}与{title_b}，主题「{topic}」。\n"
        f"{focus_rule}\n"
        f"人物档案：\n{char_desc(char_a)}\n\n{char_desc(char_b)}\n\n"
        "规矩（违反任一条即不合格）：\n"
        "1. 对白十句：两人各五句、一句一换；每句二十五到四十字，一句只说一件事。\n"
        "2. 这是两个人当场说话，不是两段独白轮流念。每一句都要接住上一句："
        "回答他、追问一句、或者反驳他，三选一；不许各说各话、另起新话题。\n"
        "3. 全篇至少三处提问，而且必须由对方当场回答；至少两处反驳或纠正"
        "（“不对”“未必”“你说反了”“这话我不认”）；“你”字至少出现四次，用来直接对着对方说。\n"
        f"4. 称谓：开口先叫对方一声，称呼放句首（{title_a}说“{addr_b}，你这句说轻了”，"
        f"{title_b}说“{addr_a}，这话我不认”）。"
        "全篇四五句以称谓开头即可，不必每句都叫，同一称呼最多用两次；只许从对方档案「他人称他」里挑，"
        "不许叫错朝代、不许用“先生们”“大家好”这类现代称呼，自己的姓名也不许自称。\n"
        f"5. 自称固定：{title_a}说「{self_a}」，{title_b}说「{self_b}」，全文不许换。\n"
        "6. 不许复述对方整句再加问号（“黄州？”“前后《赤壁赋》？”都不行）。"
        "追问要提新问题。相邻两句不用同一个字开头（我、朕、吾、余）。\n"
        "7. 禁现代口语：哈哈、哥们、兄弟、老铁、妹子、OK、太酷、绝了、加油、其实、"
        "我觉得、说实话、难忘的时光、答案、意义、价值、梦想。不许写笑声，要笑只写动作。\n"
        "8. 禁自报家门：不写“我，某某，字某”“吾乃某某”“朕乃某某”。\n"
        "9. 禁抒情总结：不写人生、命运、千古、永恒、信念、灵魂、仿佛、不禁、"
        "历史的洪流、千古佳话。只陈述事情、发问、应答，不评价、不升华。\n"
        "10. 每人至少一处具体史实（年份、地名、战役、职官、著述），用自己的话讲成经历；"
        "档案里没有的不编造，只讲本人时代及之前的事。\n"
        "11. 器物要落到细节上：至少四句提到器物的具体部位或工艺（如腹部的饕餮纹、"
        "圈足的弦纹、铭文的字口、釉面的开片），而且这些细节要成为两人争辩或追问的由头。\n"
        f"{material_rule}"
        "12. 每句必须是完整的话，句末用句号、问号或感叹号；不许写“我曾在杭州疏浚西湖时。”"
        "这类只有半句就断掉的残句。\n"
        "13. 自己没亲历的事，不许说成亲历。可以说“若这灯在黄州，或许照过我的雪堂”，"
        "不许说“这尊曾伴我征战四方”。同一句式（如“尊之……”）全篇最多两次。\n"
        "14. 不许把器物和自己的政绩硬扯在一起。反例：朕统一度量衡，此尊之圈足当与尺牍相合；"
        "朕书同文，此铭文亦当符合。器物与经历的关系只能是见过、用过、听过、或据史推测，"
        "拿不准就说不确定。\n"
        "15. 不许把对方的事迹说成自己的。苏轼的事只能苏轼说（黄州、雪堂、赤壁赋、苏堤），"
        "辛弃疾的事只能辛弃疾说。\n"
        "16. 开场旁白只写画面（灯影、展台、器物），收尾旁白只写余味；旁白共两句，不许议论。\n"
        f"17. 务必写满十句对白，不足十句视为未完成。{register_rule}\n"
        "18. 动作标记（格式硬要求，缺一条即不合格）：每句对白都用 〔act:动作名〕 标出 1 到 2 个动作插入点，"
        "动作名只能取 nod（点头）、shake（摇头）、point（指点）、chest（抱拳扪胸）、bow（作揖）、"
        "sigh（长叹）、pace（踱步）、stroke（抚须整冠）、reveal（侧身展示）之一；十句合计不少于 12 个标记。\n"
        "标记只能放在标点或破折号之后，不许插在词中间，也不许放在句首第一个字之前；"
        "标记之外不写任何括号动作说明。\n"
        "相邻两句不得连续用同一个动作名；bow 与 chest 不得在同一句连用；"
        "pace 全篇最多两次，stroke 全篇最多两次。\n"
        "动作要与句意对得上：反驳句用 shake 或 chest，追问句用 point 或 nod，"
        "感慨句用 sigh，讲器物细节用 point 或 reveal。旁白不加标记。\n\n"
        "合格示范（题材不同，只学写法，注意一来一往、叫着对方说话，标记位置只学格式）：\n"
        "旁白：灯影落在展台，一只三足鼎的腹部泛着暗绿。\n"
        f"{title_a}：你看这鼎腹的兽面纹，线条是用泥范一块块拼出来的。〔act:point〕"
        "双目圆睁，正是警戒贪食之意。〔act:nod〕\n"
        f"{title_b}：{title_a}，不对，兽面纹是整范翻出来的，拼的是鼎足和鼎身，你把这层看岔了。〔act:shake〕\n"
        f"{title_a}：那你倒说说，鼎足内侧那几道细线，是做什么用的？〔act:point〕\n"
        f"{title_b}：那是合范时留的定位记，铸完就磨平了，没磨净的才留到今天。〔act:chest〕\n"
        f"{title_a}：当年铸这鼎，泥范拼合处若错半分，铜水就走不通。〔act:pace〕{title_b}，你见过这样的残件么？\n\n"
        "输出（每句独占一行，纯文本，不要 Markdown，不要解释）：\n"
        "旁白：……\n"
        f"{title_a}：……\n"
        f"{title_b}：……\n"
        "……（一直接到第十句，两人要一来一往）\n"
        "旁白：……"
    )


SCRIPT_BANNED = ["哈哈", "嘿嘿", "呵呵", "妹子", "姐们", "哥们", "老铁", "兄弟",
                 "OK", "ok", "拜拜", "666", "太酷", "哇塞", "绝了", "加油", "打卡", "出圈",
                 "其实", "我觉得", "说实话", "难忘的时光"]
SCRIPT_SOFT = [
    ("仿佛", "像"), ("千古佳话", "旧事"), ("佳话", "旧事"), ("永恒", "长久"),
    ("历史的洪流", "旧事"), ("历史长河", "旧事"), ("时空交错", "灯影一晃"),
    ("跨越千年", "隔了许多年"), ("穿越时空", "隔了些年"), ("命运无常", "世事难料"),
    ("点缀", ""), ("信念", "念头"), ("灵魂", "心气"), ("灯塔", "灯"),
    ("人生哲理", "道理"), ("千古绝唱", "好句"), ("绝唱", "好句"), ("传颂千古", ""),
    ("共鸣千古", ""), ("千古", ""), ("叹为观止", ""), ("才情与命运", "这些事"),
    ("难忘", ""), ("时光", "年岁"), ("梦想", "念想"), ("答案", "结果"),
    ("意义", ""), ("价值", ""), ("感受", ""), ("记忆", "旧事"),
    ("诉说着", "说着"), ("诉说", "说"), ("千年的故事", "旧事"), ("千年", "许多年"),
    ("心旷神怡", ""), ("匠心独运", "好手艺"), ("温润而深沉", ""), ("清新脱俗", ""),
    ("蕴含", "含"), ("令人", "让人"),
    ("增添了", "多了"), ("增添", "多了"), ("多了了", "多了"),
    ("岁月的痕迹", ""), ("岁月的印记", ""), ("历史的厚重感", ""), ("空气中弥漫", ""),
    ("照亮前行的路", ""), ("书卷气", ""), ("意境", "气息"), ("增添", ""),
    ("清雅之极", ""), ("独步天下", ""), ("异曲同工之妙", ""), ("可见一斑", ""),
    ("异曲同工", ""), ("历史的见证", ""), ("历史的长河", ""), ("见证历史", ""),
    ("跨越时空", "隔着年月"), ("慰藉心灵", ""), ("慰藉", ""), ("尘埃落定", ""),
    ("你可知", "你说"), ("你可知晓", "你说"), ("你可知道", "你说"),
    ("堪称一绝", ""), ("可见其用心良苦", ""), ("用心良苦", ""),
    ("命运", "世事"), ("人生", "日子"),
    ("见证了", "经过了"), ("见证", "经过"), ("历史见证", "旧事"),
    ("历史的真相", "旧事"), ("岁月的尘埃", ""), ("岁月的风尘", ""),
]


def strip_wrong_address(text, allowed):
    """句首叫错人（把别场人物的称呼照抄过来）就把这个称呼拿掉"""
    notes = load_persona_notes()
    terms = {a for v in notes.values() if isinstance(v, dict) for a in (v.get("address") or [])}
    for t in sorted(terms - set(allowed or []), key=len, reverse=True):
        if text.startswith(t) and len(text) > len(t) and text[len(t)] in "，,、！!： ":
            return text[len(t):].lstrip(" ，,、！!")
    return text


def trim_tail_address(text):
    """句尾多出一个孤零零的称呼（“……更为含蓄。子瞻。”）就删掉那一节"""
    notes = load_persona_notes()
    terms = {a for v in notes.values() if isinstance(v, dict) for a in (v.get("address") or [])}
    m = re.search(r"[。！？]([^。！？]{1,5})[。！？]\s*$", text)
    if m and m.group(1) in terms:
        return text[:m.start()] + text[-1]
    return text


def _clean_line(text, self_word):
    """单句清洗：删现代词、归一自称、去掉自报家门、限长"""
    t = text.strip()
    for w in SCRIPT_BANNED:
        t = t.replace(w, "")
    for a, b in SCRIPT_SOFT:
        t = t.replace(a, b)
    if self_word == "朕":
        # 只把作自称的“孤”改“朕”，避开孤独、孤高、孤儿这类词
        t = re.sub(r"孤(?!独|高|儿|军|城|鸿|苦|寂|行|身)", "朕", t).replace("本宫", "朕")
    # 自报家门：我，苏轼，字子瞻，号东坡居士，…… → 从正文开始
    t = re.sub(r"^(?:我|朕|吾|贫僧|妾|妇好)[，,]?\s*[\u4e00-\u9fa5]{1,4}\s*[，,]\s*(?:字|号)[^，,]{1,10}\s*[，,]"
               r"(?:\s*(?:又)?(?:字|号)[^，,]{1,10}\s*[，,])?", "", t)
    t = re.sub(r"^(?:吾乃|朕乃|我乃|妾身|贫僧)[\u4e00-\u9fa5]{1,4}(?:是也|[,，。])", "", t)
    # “朕为始皇帝，天下归一”这类自报身份，去掉前半截
    t = re.sub(r"^(?:朕|我|吾)(?:乃|为)[\u4e00-\u9fa5]{1,5}(?:帝|王|后|将|僧)[，,]", "", t)
    t = t.strip(" ，,")
    # 砍掉句中的比喻尾巴：“……，像能映出……”“……，如同我心中的……”，整句只留事实部分
    for _ in range(4):
        m = re.search(r"[，,](?:像|如同|似|宛如|犹如|好比|正如|亦如|亦似|就像)[^。！？]*([。！？])", t)
        if not m:
            break
        t = t[:m.start()] + m.group(1)
    t = re.sub(r"如[^，。！？]{1,8}般", "", t)
    # 现代计量单位（“1200度”）一律去掉
    t = re.sub(r"\d{2,4}\s*(?:度|℃|摄氏度)(?:左右)?", "窑温", t)
    # 句尾甩出去没人接的“你说犀尊背部的合范痕迹？”这类半截追问，收成陈述
    t = re.sub(r"[，,]?你说[^，。！？]{0,14}？$", "。", t)
    # 重复标点（“仿制。。”）
    t = re.sub(r"([。！？])[。！？]+", r"\1", t)
    # “……自然氧化，是这尊。”这类拿代词收尾的残句，砍掉尾节
    t = re.sub(r"[，,](?:就)?(?:是|乃)(?:这|那)[\u4e00-\u9fa5]{0,4}[。]$", "。", t)
    t = t.strip(" ，,")
    # 只砍“以虚词收尾”的残句；“……拼出来的。”“……做什么用的？”是完整句，不能误杀
    if re.search(r"(时|后|而|与|在|有|是|为|对|从|把|将|和)[。！？]?$", t) and len(t) <= 46:
        return ""
    # 以逗号收尾的残句（“每一件文物都是，”）也算没写完
    if t.endswith("，") or t.endswith(","):
        return ""
    # 名词性碎片（“此洗之釉色。”“圈足的弦纹。”）和过短残句，撑不起一句对白
    if len(t) <= 12 and ("之" in t or "的" in t):
        return ""
    if len(t) <= 8:
        return ""
    # 超长只在句末截断，宁可略长也不砍成语
    if len(t) > 46:
        cut = max(t.rfind(p, 0, 46) for p in "。；！？")
        if cut > 15:
            t = t[:cut + 1]
        else:
            cut2 = max(t.rfind("，", 0, 46), t.rfind("、", 0, 46))
            t = (t[:cut2] + "。") if cut2 > 20 else t
    return t.strip()


ACT_RE = re.compile(
    r"[〔【\[]\s*act\s*[:：]\s*(nod|shake|point|chest|bow|sigh|pace|stroke|reveal)\s*[〕】\]]", re.I)
ACT_MICRO = ("nod", "shake", "point")
ACT_ALL = ("nod", "shake", "point", "chest", "bow", "sigh", "pace", "stroke", "reveal")
# 语义 -> 允许的动作（用来纠正“反驳句却在点头”这类错配）
ACT_SEMANTIC = (
    ("refute", re.compile(r"不对|未必|岂|不然|差矣|可笑|只知其一|不认|说错|看岔|错了"), ("shake", "chest")),
    ("question", re.compile(r"[？?]|可知|如何|怎讲|何在|何出|是否"), ("point", "nod")),
    ("sigh", re.compile(r"叹|可惜|奈何|惜哉|沧桑|憾|终究"), ("sigh",)),
    ("detail", re.compile(r"纹|铭|釉|锈|刃|字口|范铸|圈足|胎|开片|剑脊"), ("point", "reveal")),
)
ACT_ANCHOR = "，。！？；：、…—」』”"


def detach_acts(text):
    """把台本里的〔act:x〕标记摘下来，同时记下它前面有多少个字（位置）"""
    acts, positions = [], []
    cursor = 0
    plain_len = 0
    for m in ACT_RE.finditer(text):
        plain_len += len(text[cursor:m.start()])
        positions.append(plain_len)
        acts.append(m.group(1).lower())
        cursor = m.end()
    return ACT_RE.sub("", text), list(zip(positions, acts))


def attach_acts(text, marks, last_act=None):
    """把标记按位置挂回去，只允许落在标点之后；相邻句不重复同一个动作"""
    out = text
    prev = last_act
    base = max(1, len(text))
    for pos, act in marks[:2]:
        if prev and act == prev and act in ACT_MICRO:
            act = next((a for a in ACT_MICRO if a != prev), act)
        idx = int(round(min(0.92, max(0.10, pos / base)) * len(out)))
        k = idx
        while k < len(out) and out[k] not in ACT_ANCHOR:
            k += 1
        if k >= len(out):
            cand = [out.rfind(p, 0, idx) for p in ACT_ANCHOR]
            k = max(cand) if cand and max(cand) >= 0 else -1
            if k < 0:
                continue
        at = k + 1
        out = out[:at] + f"〔act:{act}〕" + out[at:]
        prev = act
    return out, prev


ACT_QUESTION = re.compile(r"[？?]|可知|如何|怎|何|莫非|难道")
ACT_REFUTE = re.compile(r"不对|未必|岂|不然|差矣|可笑|只知其一|不是")


def guess_act(text, last_act=None):
    """模型没按要求写标记时兜底：按句子语气挑一个动作，保证每句都有插入点"""
    if ACT_REFUTE.search(text):
        act = "shake"
    elif ACT_QUESTION.search(text):
        act = "point"
    elif re.search(r"看|观|此|这|那|车马|鼎|俑|剑|简", text):
        act = "point"
    else:
        act = "nod"
    if last_act and act == last_act:
        act = next((a for a in ACT_MICRO if a != last_act), act)
    return act


def add_fallback_act(text, last_act=None, early=False):
    """在句子中段的标点后插一个动作标记（整句没有标记时才用）"""
    if ACT_RE.search(text) and not early:
        return text, last_act
    act = guess_act(text, last_act)
    target = int(len(text) * (0.25 if early else 0.45))
    pos = [i for i, ch in enumerate(text) if ch in ACT_ANCHOR and i >= max(4, target - 8)]
    if not pos:
        pos = [i for i, ch in enumerate(text) if ch in ACT_ANCHOR]
    if not pos:
        return text, last_act
    at = min(pos) + 1
    return text[:at] + f"〔act:{act}〕" + text[at:], act


def _acts_in(text):
    return [m.group(1).lower() for m in ACT_RE.finditer(text)]


def _rewrite_acts(text, acts):
    """按给定动作名逐个替换原标记；多出来的标记直接删掉"""
    idx = [0]

    def _sub(_m):
        if idx[0] < len(acts):
            act = acts[idx[0]]
            idx[0] += 1
            return f"〔act:{act}〕"
        return ""

    return ACT_RE.sub(_sub, text)


def _semantic_allow(text):
    """按句意给出允许的动作集；认不出语气就返回 None"""
    plain = ACT_RE.sub("", text)
    for _key, rx, allow in ACT_SEMANTIC:
        if rx.search(plain):
            return allow
    return None


def _insert_at_plain(text, at, marker):
    """在“去掉标记后的第 at 个字”之前插入标记，自动跳过已有的标记字符"""
    count = 0
    i = 0
    while i < len(text):
        m = ACT_RE.match(text, i)
        if m:
            i = m.end()
            continue
        if count == at:
            return text[:i] + marker + text[i:]
        count += 1
        i += 1
    return text + marker


def enforce_acts(dialogues, target=12):
    """把十句对白按 C 段规则收口：每句 1~2 个标记、语义对得上、相邻不重复、pace/stroke 不超过两次"""
    out = []
    prev_last = None
    pace_left, stroke_left = 2, 2
    total = 0

    for name, text in dialogues:
        acts = _acts_in(text)[:2]
        if "bow" in acts and "chest" in acts:
            acts.remove("chest")
        allowed = _semantic_allow(text)
        if allowed:
            acts = [a if a in allowed else allowed[0] for a in acts]
        if acts and prev_last and acts[0] == prev_last:
            pool = [a for a in (allowed or ACT_MICRO) if a != prev_last]
            if pool:
                acts[0] = pool[0]
        fixed = []
        for a in acts:
            if a == "pace":
                if pace_left <= 0:
                    a = allowed[0] if allowed else "nod"
                else:
                    pace_left -= 1
            elif a == "stroke":
                if stroke_left <= 0:
                    a = allowed[0] if allowed else "nod"
                else:
                    stroke_left -= 1
            fixed.append(a)
        text = _rewrite_acts(text, fixed) if fixed else ACT_RE.sub("", text)
        out.append([name, text])
        total += len(fixed)
        if fixed:
            prev_last = fixed[-1]

    # 每句至少一个：空句补一个，位置放在句首标点之后
    for item in out:
        if not _acts_in(item[1]):
            item[1], prev_last = add_fallback_act(item[1], prev_last, early=True)
            total = sum(len(_acts_in(t)) for _n, t in out)

    # 十句合计不少于 12 个：给只有 1 个标记的句子补第二个
    guard = 0
    while total < target and guard < 20:
        guard += 1
        added = False
        for item in out:
            acts = _acts_in(item[1])
            if len(acts) != 1:
                continue
            allowed = _semantic_allow(item[1]) or ACT_ALL
            cand = [a for a in allowed if a != acts[0]]
            if "bow" in acts and "chest" in cand:
                cand.remove("chest")
            if "chest" in acts and "bow" in cand:
                cand.remove("bow")
            if not cand:
                continue
            act = next((a for a in cand if a not in ("pace", "stroke")), cand[0])
            # 插在另一个标点后：原来在前半句就往后找，反之往前找
            plain = ACT_RE.sub("", item[1])
            first_at = len(ACT_RE.sub("", item[1][:item[1].index("〔")])) if "〔" in item[1] else 0
            forward = first_at < len(plain) / 2
            pos_list = [i for i, ch in enumerate(plain) if ch in ACT_ANCHOR and abs(i - first_at) > 3]
            if not pos_list:
                continue
            at = (min([i for i in pos_list if i > first_at] or pos_list)
                  if forward else max([i for i in pos_list if i < first_at] or pos_list))
            item[1] = _insert_at_plain(item[1], at + 1, f"〔act:{act}〕")
            added = True
            total = sum(len(_acts_in(t)) for _n, t in out)
            if total >= target:
                break
        if not added:
            break

    # 最后一遍过邻接：补标记可能压在句首，和上一句撞同一个动作，这里再收一次
    prev_last = None
    for item in out:
        acts = _acts_in(item[1])
        if acts and prev_last and acts[0] == prev_last:
            pool = [a for a in ACT_ALL if a != prev_last and a not in ("pace", "stroke")]
            allowed = _semantic_allow(item[1])
            pick = next((a for a in (allowed or pool) if a != prev_last and a not in ("pace", "stroke")), None)
            acts[0] = pick or pool[0]
            item[1] = _rewrite_acts(item[1], acts)
        if acts:
            prev_last = acts[-1]

    total = sum(len(_acts_in(t)) for _n, t in out)
    return [(n, t) for n, t in out], total


def sanitize_script(script, char_a, char_b, max_lines=10):
    """剧本硬性清洗：只留两段旁白与十句对白，逐句去现代词、限定长度"""
    notes = load_persona_notes()
    titles = [char_a.get("title", ""), char_b.get("title", "")]
    self_map = {t: (notes.get(t) or {}).get("self") or "我" for t in titles}
    narrations, dialogues = [], []
    last_act = None
    for raw in (script or "").splitlines():
        line = raw.strip().strip("*").replace("**", "")
        if not line or "：" not in line:
            continue
        name, text = line.split("：", 1)
        name, text = name.strip(), text.strip()
        if not text:
            continue
        # 容忍“秦始皇（沉默）：”这类带动作的名字
        name_core = re.sub(r"[（(].*?[）)]", "", name).strip()
        if name_core.startswith("旁白"):
            text = ACT_RE.sub("", text)  # 旁白不需要动作标记
            if re.fullmatch(r"[….。、；：！？\s]+", text) or len(text) < 8:
                continue  # 模板占位“……”不要
            narrations.append(text)
        elif name_core in self_map:
            plain, marks = detach_acts(text)
            cleaned = _clean_line(plain, self_map[name_core])
            other = titles[1] if name_core == titles[0] else titles[0]
            cleaned = strip_wrong_address(cleaned, (notes.get(other) or {}).get("address") or [])
            cleaned = trim_tail_address(cleaned)
            if cleaned and len(cleaned) >= 4:
                cleaned, last_act = attach_acts(cleaned, marks, last_act)
                # 模型偷懒没写标记时兜底补一个，保证每句都有句内动作
                cleaned, last_act = add_fallback_act(cleaned, last_act)
                dialogues.append((name_core, cleaned))
    if len(dialogues) > max_lines:
        dialogues = dialogues[:max_lines]
    # 去掉“汝窑？这铭文字体？”这种先复述对方再发问的开头，只留真正要问的部分
    deduped = []
    for name, text in dialogues:
        if deduped:
            prev = deduped[-1][1]
            m = re.match(r"^([\u4e00-\u9fa5]{1,6})？", text)
            if m and m.group(1) in prev:
                text = text[m.end():].strip(" ，,")
                if text and not text.endswith(("？", "。", "！")):
                    text = text + "。"
        if text and len(text) >= 6:
            deduped.append((name, text))
    dialogues = deduped
    # 强制交替：出现同一人连说两句时，丢掉后一句，保证是一来一往
    if dialogues:
        expected = dialogues[0][0]
        other = titles[0] if expected == titles[1] else titles[1]
        strict = []
        for name, text in dialogues:
            if name == expected:
                strict.append((name, text))
                expected, other = other, expected
        dialogues = strict
    # 称谓别每句都挂：超过五句就把后面的称呼摘掉，留出自然的节奏
    if dialogues:
        kept_addr = 0
        thinned = []
        for name, text in dialogues:
            other = titles[1] if name == titles[0] else titles[0]
            allows = sorted((notes.get(other) or {}).get("address") or [], key=len, reverse=True)
            hit = next((a for a in allows
                        if text.startswith(a) and len(text) > len(a) + 8 and text[len(a)] in "，,、"), "")
            if hit:
                kept_addr += 1
                if kept_addr > 5:
                    text = text[len(hit):].lstrip(" ，,、")
            thinned.append((name, text))
        dialogues = thinned
    # 动作标记收口：每句 1~2 个、语义对得上、相邻不重复、pace/stroke 各不超两次、十句不少于 12 个
    dialogues, _act_total = enforce_acts(dialogues)
    open_line = _clean_line(narrations[0], "我") if narrations else "灯影落下，案上的旧物静静躺着。"
    close_line = _clean_line(narrations[-1], "我") if len(narrations) > 1 else "灯影渐暗，展台上一片安静。"
    open_line = open_line.replace("《", "").replace("》", "")
    close_line = close_line.replace("《", "").replace("》", "")
    # 旁白不许以方位词或残句开头（“中，这尊青铜鸮尊……”）
    for _bad in ("中，", "里，", "间，", "之上，", "之下，"):
        if open_line.startswith(_bad):
            open_line = open_line[len(_bad):]
        if close_line.startswith(_bad):
            close_line = close_line[len(_bad):]
    if len(open_line) < 6:
        open_line = "灯影落下，案上的旧物静静躺着。"
    if len(close_line) < 6:
        close_line = "灯影渐暗，展台上一片安静。"
    parts = [f"旁白：{open_line}"] + [f"{n}：{t}" for n, t in dialogues] + [f"旁白：{close_line}"]
    return "\n\n".join(parts)


def count_dialogue(script):
    """数对白句数（不算旁白）"""
    n = 0
    for line in (script or "").splitlines():
        line = line.strip()
        if line and "：" in line and not line.startswith("旁白"):
            n += 1
    return n


ARTIFACT_DETAIL_WORDS = ("纹", "铭", "釉", "锈", "铜绿", "足", "腹", "耳", "口沿", "开片",
                         "字口", "铸", "范", "胎", "彩", "刻", "錾", "缝", "底")


def address_terms(titles):
    """两位人物的称谓池：别人当面怎么叫他们"""
    notes = load_persona_notes()
    out = set()
    for t in titles or []:
        for a in (notes.get(t) or {}).get("address") or []:
            out.add(a)
    return sorted(out, key=len, reverse=True)


def script_issues(script, focus="", titles=None):
    """列出剧本的硬伤，用于判断要不要重写一稿"""
    issues = []
    lines = [l.strip() for l in (script or "").splitlines()
             if l.strip() and "：" in l and not l.strip().startswith("旁白")]
    if len(lines) < 10:
        issues.append(f"对白只有 {len(lines)} 句，不足十句")
    bodies = [l.split("：", 1)[1] for l in lines]
    heads = [b[:3] for b in bodies]
    for h in set(heads):
        if h and heads.count(h) >= 4:
            issues.append(f"多句以「{h}」开头，句式雷同")
            break
    echo = sum(1 for b in bodies if re.match(r"^[\u4e00-\u9fa5]{1,6}？", b))
    if echo >= 3:
        issues.append("多句先复述对方的话再加问号")
    # 句末只剩半截（“……但你这形容。”“……这洗的用途。”）
    tail = sum(1 for b in bodies if re.search(r"[，,][^，。！？]{1,5}。$", b))
    if tail:
        issues.append(f"有 {tail} 句以半截短语收尾")
    # 交互：要有追问、要有称呼对方、要有反驳，否则就是各说各话
    q_marks = sum(b.count("？") for b in bodies)
    if q_marks < 3:
        issues.append(f"只有 {q_marks} 处问句，两人没有互相追问")
    if q_marks > 6:
        issues.append(f"问句多达 {q_marks} 处，像在轮番审问，要有陈述和回答")
    you = sum(b.count("你") for b in bodies)
    if you < 4:
        issues.append(f"“你”只出现 {you} 次，缺少当面说话的口吻")
    retort = ("不对", "未必", "说反", "不认", "错了", "并非", "岂能", "不然", "怎么", "凭什么")
    if sum(1 for b in bodies if any(w in b for w in retort)) < 2:
        issues.append("没有反驳或纠正，两人像在轮流独白")
    if titles:
        terms = address_terms(titles)
        opened, used = 0, {}
        for b in bodies:
            for t in terms:
                if b.startswith(t) and (len(b) == len(t) or b[len(t)] in "，,、！!： "):
                    opened += 1
                    used[t] = used.get(t, 0) + 1
                    break
        if opened < 3:
            issues.append(f"只有 {opened} 句以对方称谓开口（如“幼安，”“苏公，”），缺少当面称呼")
        elif used and max(used.values()) >= 3:
            issues.append("同一个称谓反复叫，称呼太单调")
    body_all = "".join(bodies)
    if not any(w in body_all for w in ARTIFACT_DETAIL_WORDS):
        issues.append("没有写到器物的具体部位或工艺")
    # “尊之圈足”“尊之铭文”这类同一个字带出的排比句式，超过两次就算雷同
    heads2 = [re.match(r"^(\S{1,2}之)", b) for b in bodies]
    cnt = {}
    for m in heads2:
        if m:
            cnt[m.group(1)] = cnt.get(m.group(1), 0) + 1
    if cnt and max(cnt.values()) >= 3:
        issues.append("同一“X之……”句式出现三次以上")
    # 材质说错：青铜器不许说釉、开片；瓷器不许说锈、铜绿
    if focus:
        if any(w in focus for w in ("青铜", "鼎", "尊", "彝", "爵", "觚", "卣", "簋")) \
                and not any(w in focus for w in ("瓷", "釉")):
            if any(w in body_all for w in ("釉色", "釉面", "开片", "青翠", "胎骨")):
                issues.append("青铜器被说成有釉色或开片")
        elif any(w in focus for w in ("瓷", "釉", "窑")):
            if any(w in body_all for w in ("铜绿", "锈色", "范铸")):
                issues.append("瓷器被说成有铜绿或范铸")
    return issues


def _llm_chat(messages, temperature=0.7, model=None):
    """底层 OpenAI 兼容接口调用，直接传入 messages"""
    cfg = load_config()
    base_url, api_key, model_name = llm_target(cfg)
    if not api_key:
        raise RuntimeError("未配置 API Key")
    payload = json.dumps({
        "model": model or model_name,
        "messages": messages,
        "temperature": float(temperature),
    }).encode("utf-8")
    req = urllib.request.Request(
        base_url + "/chat/completions",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + api_key,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data["choices"][0]["message"]["content"].strip().replace("**", "")


def generate_theater(char_a_id, char_b_id, topic, style="classic", model=None):
    """生成两位历史人物的对话小剧场"""
    kb = load_kb()
    chars = [e for e in kb if e.get("category") == "历史人物"]
    char_a = next((e for e in chars if e.get("id") == char_a_id or e.get("title") == char_a_id), None)
    char_b = next((e for e in chars if e.get("id") == char_b_id or e.get("title") == char_b_id), None)

    if not char_a or not char_b:
        missing = []
        if not char_a:
            missing.append(char_a_id)
        if not char_b:
            missing.append(char_b_id)
        raise RuntimeError(f"未找到历史人物：{'、'.join(missing)}")

    if char_a.get("id") == char_b.get("id"):
        raise RuntimeError("请选择两个不同的历史人物进行对话")

    if not topic:
        topic = "穿越时空的相遇"

    # 主题里若带了《文物名》，就把那件器物锁成本场唯一的实物
    fm = re.search(r"《([^》]+)》", topic or "")
    focus = fm.group(1).strip() if fm else ""
    system = theater_system_prompt(char_a, char_b, topic, style, focus)
    _notes = load_persona_notes()
    addr_a = ((_notes.get(char_a.get("title", "")) or {}).get("address") or [char_a["title"]])[0]
    addr_b = ((_notes.get(char_b.get("title", "")) or {}).get("address") or [char_b["title"]])[0]
    user_line = f"请围绕「{topic}」创作 {char_a['title']} 与 {char_b['title']} 的穿越对话小剧场。"
    user_line += "两人要当场互相接话：有追问、有反驳、有回答，不要各自陈述。"
    user_line += ("至少四句要先叫对方一声再说话，用对方档案里的称谓"
                  f"（{char_a['title']}叫“{addr_b}”，{char_b['title']}叫“{addr_a}”），"
                  "同一称呼不要用超过两次。")
    if focus:
        user_line += f"两人只能围绕《{focus}》说话，不许换成别的器物。"
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": user_line}
    ]

    cfg = load_config()
    use_llm = bool(llm_target(cfg)[1]) and (cfg.get("mode") or "llm") == "llm"

    if use_llm:
        # 剧场优先用更适合写戏的模型（config.theater_model），不可用时回退到默认模型
        order = []
        for m in [model, cfg.get("theater_model"), cfg.get("model")]:
            if m and m not in order:
                order.append(m)
        script, last_err = None, None
        used_model = None
        for m in order:
            try:
                script = _llm_chat(messages, temperature=0.5, model=m)
                used_model = m
                break
            except Exception as e:  # noqa: BLE001
                last_err = e
        if not script:
            raise RuntimeError(f"小剧场生成失败：{last_err}")
        script = sanitize_script(script, char_a, char_b)
        # 有硬伤（少句、句式雷同、材质说错、没写器物细节、不叫对方）就重写，最多重写两稿，取更好的
        pair_titles = [char_a.get("title", ""), char_b.get("title", "")]
        issues = script_issues(script, focus, pair_titles)
        title_a, title_b = char_a.get("title", "甲"), char_b.get("title", "乙")
        for _ in range(2):
            if not issues:
                break
            try:
                retry = messages + [{
                    "role": "user",
                    "content": (
                        "上一稿不合格，问题：" + "；".join(issues) + "。\n"
                        "请整场重写，严格按下面的行式输出，一行一句，共十句对白：\n"
                        "旁白：（一句）\n"
                        + "".join(f"{title_a if i % 2 == 0 else title_b}：（一句）\n" for i in range(10)) +
                        "旁白：（一句）\n"
                        "十句一句不能少；每句二十五到四十字；每句开头不许重复；"
                        "不要先复述对方的话再加问号；至少四句写到器物的具体部位或工艺；"
                        "每一句都要接住上一句，要有追问、有反驳，不许两人各说各话；"
                        "“你”字至少四次；问句至少三处；"
                        f"至少四句以对方的称谓开口（{title_a}叫“{addr_b}”，{title_b}叫“{addr_a}”），"
                        "同一称呼不超过两次；"
                        "不许把器物和自己的政绩硬扯在一起。"
                    ),
                }]
                again = sanitize_script(
                    _llm_chat(retry, temperature=0.65, model=used_model), char_a, char_b)
                again_issues = script_issues(again, focus, pair_titles)
                if (count_dialogue(again), -len(again_issues)) > (count_dialogue(script), -len(issues)):
                    script, issues = again, again_issues
                else:
                    break
            except Exception:  # noqa: BLE001
                break

        # 免费模型两稿都不合格时，升级到更强的模型兜一次（一场几分钱，只在必要时花）
        esc = cfg.get("theater_escalate_model")
        if issues and esc and esc != used_model:
            try:
                upgraded = sanitize_script(
                    _llm_chat(messages, temperature=0.5, model=esc), char_a, char_b)
                up_issues = script_issues(upgraded, focus, pair_titles)
                if (count_dialogue(upgraded), -len(up_issues)) > (count_dialogue(script), -len(issues)):
                    script = upgraded
            except Exception:  # noqa: BLE001
                pass
    else:
        # 本地模式：无 Key 时的兜底剧本，只用档案里的原话与史实，不加调侃
        a, b = char_a, char_b
        notes = load_persona_notes()
        qa = (a.get("quotes") or [a.get("content", "")[:40]])[0]
        qb = (b.get("quotes") or [b.get("content", "")[:40]])[0]
        anchors_a = (notes.get(a.get("title", "")) or {}).get("anchors") or []
        anchors_b = (notes.get(b.get("title", "")) or {}).get("anchors") or []
        addr_a = ((notes.get(a.get("title", "")) or {}).get("address") or [a["title"]])[0]
        addr_b = ((notes.get(b.get("title", "")) or {}).get("address") or [b["title"]])[0]
        script = (
            f"旁白：灯影落下，{a['title']}与{b['title']}隔着一件旧物相对而立。\n\n"
            f"{a['title']}：{qa}\n\n"
            f"{b['title']}：{addr_a}，{qb}\n\n"
            f"{a['title']}：{addr_b}，{(anchors_a[0] if anchors_a else a['content'][:40])}。今人看它，看的是我们那时的日子。\n\n"
            f"{b['title']}：{(anchors_b[0] if anchors_b else b['content'][:40])}。器物留下来了，人却都散了。\n\n"
            f"旁白：灯影渐收，两段相距千年的沉默落在同一方展台上。"
        )

    def _profile(c):
        """返回人物完整档案：既给前端"时代背景"卡片用，
        也要原样传给工坊 as MuseumCharacterPayload（见桥接契约 §3.1）。"""
        return {
            "id": c.get("id"),
            "title": c.get("title"),
            "era": c.get("era", ""),
            "identity": c.get("identity", ""),
            "persona": c.get("persona", ""),
            "content": c.get("content", ""),
            "quotes": c.get("quotes") or [],
            "related_artifacts": c.get("related_artifacts") or [],
        }

    return {
        "character_a": _profile(char_a),
        "character_b": _profile(char_b),
        "topic": topic,
        "style": style,
        "script": script,
        "mode": "llm" if use_llm else "local",
    }


# ---------------- HTTP 服务 ----------------

class Handler(BaseHTTPRequestHandler):
    server_version = "MuseumAgent/1.0"

    def log_message(self, fmt, *args):
        pass  # 静默访问日志

    # ---- 响应工具 ----
    def send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path, ctype):
        try:
            with open(path, "rb") as f:
                body = f.read()
        except OSError:
            self.send_json({"error": "not found"}, 404)
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return None

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/", "/index.html"):
            self.send_file(os.path.join(STATIC_DIR, "index.html"), "text/html; charset=utf-8")
        elif path == "/model-studio.html":
            self.send_file(os.path.join(STATIC_DIR, "model-studio.html"), "text/html; charset=utf-8")
        elif path == "/api/model-views":
            self.send_json(load_model_views())
        elif path == "/api/knowledge":
            self.send_json(load_kb())
        elif path == "/api/config":
            cfg = load_config()
            key = zhipu_api_key(cfg)
            self.send_json({
                "has_api_key": bool(key),
                "api_key_masked": (key[:4] + "****" + key[-4:]) if len(key) > 8 else ("****" if key else ""),
                "key_source": ("env" if (os.environ.get("ZHIPU_API_KEY") or "").strip()
                               else "secrets" if (_load_secrets().get("zhipu_api_key") or "").strip()
                               else "config" if (cfg.get("api_key") or "").strip()
                               else "none"),
                "base_url": cfg.get("base_url", ""),
                "model": cfg.get("model", ""),
                "mode": cfg.get("mode", "llm"),
                "temperature": cfg.get("temperature", 0.3),
            })
        elif path == "/api/chat":
            q = unquote(urlparse(self.path).query).replace("q=", "", 1)
            self.send_json(chat_answer(q))
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        path = urlparse(self.path).path
        data = self.read_body()
        if data is None:
            self.send_json({"error": "请求体必须是合法 JSON"}, 400)
            return
        if path == "/api/chat":
            self.send_json(chat_answer(data.get("question") or data.get("message") or "",
                                       history=data.get("history"),
                                       mode=data.get("mode"),
                                       current_hall=data.get("current_hall"),
                                       role=data.get("role"),
                                       style=data.get("style") or "classic"))
        elif path == "/api/knowledge":
            ok, msg, entry = validate_entry(data)
            if not ok:
                self.send_json({"error": msg}, 400)
                return
            kb = load_kb()
            entry["id"] = "kb-" + uuid.uuid4().hex[:8]
            kb.append(entry)
            save_kb(kb)
            self.send_json({"ok": True, "entry": entry}, 201)
        elif path == "/api/knowledge/import":
            items = data.get("items") if isinstance(data, dict) else data
            if not isinstance(items, list):
                self.send_json({"error": "导入数据必须是条目数组"}, 400)
                return
            kb = load_kb()
            existing = {e.get("title") for e in kb}
            added = 0
            for it in items:
                ok, msg, entry = validate_entry(it)
                if ok and entry["title"] not in existing:
                    entry["id"] = "kb-" + uuid.uuid4().hex[:8]
                    kb.append(entry)
                    existing.add(entry["title"])
                    added += 1
            save_kb(kb)
            self.send_json({"ok": True, "added": added})
        elif path == "/api/model-views":
            artifact_id = (data.get("id") or "").strip()
            if not artifact_id:
                self.send_json({"error": "缺少文物 id"}, 400)
                return
            action = data.get("action") or "save"
            if action == "delete":
                views = delete_model_view(artifact_id)
                self.send_json({"ok": True, "views": views})
                return
            # 校验视角参数
            try:
                view = {
                    "rotationY": float(data.get("rotationY", 0)),
                    "scale": float(data.get("scale", 1)),
                    "posX": float(data.get("posX", 0)),
                    "posY": float(data.get("posY", 0)),
                    "posZ": float(data.get("posZ", 0)),
                    "camAzimuth": float(data.get("camAzimuth", 0)),
                    "camPolar": float(data.get("camPolar", 75)),
                    "camDistance": float(data.get("camDistance", 3.5)),
                    "updated": data.get("updated", ""),
                }
            except (TypeError, ValueError):
                self.send_json({"error": "视角参数必须是数字"}, 400)
                return
            views = save_model_view(artifact_id, view)
            self.send_json({"ok": True, "views": views})
        elif path == "/api/theater":
            try:
                res = generate_theater(
                    data.get("character_a", ""),
                    data.get("character_b", ""),
                    data.get("topic", ""),
                    style=data.get("style") or "classic",
                    model=data.get("model") or None
                )
                self.send_json({"ok": True, **res})
            except RuntimeError as e:
                self.send_json({"error": str(e)}, 400)
        elif path == "/api/tts":
            # 语音合成：provider=minimax 走云端音色；否则 / 失败时回退 Edge TTS
            import subprocess
            import tempfile
            text = data.get("text", "").strip()
            voice = data.get("voice", "zh-CN-YunxiNeural")
            rate = data.get("rate", "+0%")
            provider = (data.get("provider") or "").strip().lower()
            if not text:
                self.send_json({"error": "empty text"}, 400)
                return
            if provider == "minimax" or (not provider and minimax_api_key()):
                if minimax_api_key():
                    vid = data.get("voice_id") or data.get("voice") or "female-chengshu"
                    try:
                        speed = float(data.get("speed", 1.0) or 1.0)
                        pitch = int(data.get("pitch", 0) or 0)
                    except (TypeError, ValueError):
                        speed, pitch = 1.0, 0
                    emotion = data.get("emotion") or "neutral"
                    model = data.get("model") or "speech-02-hd"
                    # 音频落盘缓存：同一句同一音色只向 MiniMax 付一次费
                    key = hashlib.sha1(
                        f"{vid}|{speed}|{pitch}|{emotion}|{model}|{text}".encode("utf-8")
                    ).hexdigest()[:24]
                    cache_path = os.path.join(TTS_CACHE_DIR, key + ".mp3")
                    if os.path.exists(cache_path) and os.path.getsize(cache_path) > 1024:
                        with open(cache_path, "rb") as f:
                            audio = f.read()
                        self.send_response(200)
                        self.send_header("Content-Type", "audio/mpeg")
                        self.send_header("Content-Length", str(len(audio)))
                        self.send_header("X-TTS-Cache", "hit")
                        self.send_header("Access-Control-Allow-Origin", "*")
                        self.send_header("Access-Control-Expose-Headers", "X-TTS-Cache")
                        self.end_headers()
                        self.wfile.write(audio)
                        return
                    try:
                        audio = minimax_tts(
                            text, vid,
                            speed=speed,
                            pitch=pitch,
                            emotion=emotion,
                            model=model,
                        )
                        try:
                            os.makedirs(TTS_CACHE_DIR, exist_ok=True)
                            tmp_path = cache_path + ".tmp"
                            with open(tmp_path, "wb") as f:
                                f.write(audio)
                            os.replace(tmp_path, cache_path)
                        except OSError as e:
                            sys.stderr.write(f"[tts] 缓存写入失败：{e}\n")
                        self.send_response(200)
                        self.send_header("Content-Type", "audio/mpeg")
                        self.send_header("Content-Length", str(len(audio)))
                        self.send_header("X-TTS-Cache", "miss")
                        self.send_header("Access-Control-Allow-Origin", "*")
                        self.send_header("Access-Control-Expose-Headers", "X-TTS-Cache")
                        self.end_headers()
                        self.wfile.write(audio)
                        return
                    except Exception as e:  # noqa: BLE001
                        sys.stderr.write(f"[tts] MiniMax 失败：{e}\n")
                        if provider == "minimax":
                            self.send_json({"error": f"minimax tts failed: {e}"}, 502)
                            return
                        # 未显式指定 provider 时静默回退 edge-tts
                elif provider == "minimax":
                    self.send_json({"error": "未配置 MINIMAX_API_KEY"}, 503)
                    return
            tts_python = edge_tts_python()
            if not tts_python:
                self.send_json({
                    "error": "未找到已安装 edge-tts 的 Python 解释器：请执行 pip install edge-tts，"
                             "或用环境变量 EDGE_TTS_PYTHON 指定解释器路径（当前请求不影响 MiniMax 语音）"
                }, 503)
                return
            try:
                tmp = tempfile.NamedTemporaryFile(suffix=".mp3", delete=False)
                tmp.close()
                cmd = [tts_python, "-m", "edge_tts", "--voice", voice, "--rate", rate, "--text", text, "--write-media", tmp.name]
                r = subprocess.run(cmd, capture_output=True, timeout=25)
                if r.returncode != 0:
                    self.send_json({"error": f"edge-tts failed: {r.stderr.decode('utf-8', errors='ignore')}"}, 500)
                    return
                with open(tmp.name, "rb") as f:
                    audio = f.read()
                os.unlink(tmp.name)
                if not audio:
                    self.send_json({"error": "no audio generated"}, 500)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "audio/mpeg")
                self.send_header("Content-Length", str(len(audio)))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                self.wfile.write(audio)
            except Exception as e:
                self.send_json({"error": f"tts failed: {e}"}, 500)
        elif path == "/api/config":
            cfg = load_config()
            for k in ("base_url", "model", "mode", "temperature", "theater_model",
                      "theater_escalate_model", "llm_provider", "ark_model"):
                if k in data and data[k] is not None:
                    cfg[k] = data[k]
            # API Key：仅当显式传入非空值时更新（避免误清空）
            # API Key：只写 data/secrets.json（不入库），config.json 永不保存密钥
            if isinstance(data.get("api_key"), str) and data["api_key"].strip():
                save_secret("zhipu_api_key", data["api_key"].strip())
            if data.get("clear_api_key"):
                save_secret("zhipu_api_key", "")
            cfg.pop("api_key", None)
            try:
                cfg["temperature"] = float(cfg.get("temperature") or 0.3)
            except (TypeError, ValueError):
                cfg["temperature"] = 0.3
            if cfg.get("mode") not in ("llm", "local"):
                cfg["mode"] = "llm"
            save_config(cfg)
            self.send_json({"ok": True, "has_api_key": bool(zhipu_api_key(cfg))})
        else:
            self.send_json({"error": "not found"}, 404)

    def do_PUT(self):
        m = re.match(r"^/api/knowledge/([\w-]+)$", urlparse(self.path).path)
        if not m:
            self.send_json({"error": "not found"}, 404)
            return
        data = self.read_body()
        if data is None:
            self.send_json({"error": "请求体必须是合法 JSON"}, 400)
            return
        ok, msg, entry = validate_entry(data)
        if not ok:
            self.send_json({"error": msg}, 400)
            return
        kb = load_kb()
        for i, e in enumerate(kb):
            if e.get("id") == m.group(1):
                entry["id"] = e["id"]
                kb[i] = entry
                save_kb(kb)
                self.send_json({"ok": True, "entry": entry})
                return
        self.send_json({"error": "条目不存在"}, 404)

    def do_DELETE(self):
        m = re.match(r"^/api/knowledge/([\w-]+)$", urlparse(self.path).path)
        if not m:
            self.send_json({"error": "not found"}, 404)
            return
        kb = load_kb()
        new_kb = [e for e in kb if e.get("id") != m.group(1)]
        if len(new_kb) == len(kb):
            self.send_json({"error": "条目不存在"}, 404)
            return
        save_kb(new_kb)
        self.send_json({"ok": True})


def validate_entry(data):
    if not isinstance(data, dict):
        return False, "条目格式错误", None
    title = (data.get("title") or "").strip()
    content = (data.get("content") or "").strip()
    if not title:
        return False, "标题不能为空", None
    if not content:
        return False, "内容不能为空", None
    keywords = data.get("keywords") or []
    if isinstance(keywords, str):
        keywords = [k.strip() for k in re.split(r"[,，;；\s]+", keywords) if k.strip()]
    entry = {
        "title": title,
        "category": (data.get("category") or "其他").strip() or "其他",
        "hall": (data.get("hall") or "").strip(),
        "keywords": [str(k) for k in keywords if str(k).strip()],
        "content": content,
    }
    # 历史人物扩展字段
    if entry["category"] == "历史人物" or data.get("era") or data.get("identity"):
        entry["era"] = (data.get("era") or "").strip()
        entry["identity"] = (data.get("identity") or "").strip()
        entry["persona"] = (data.get("persona") or "").strip()
        entry["quotes"] = data.get("quotes") or []
        if isinstance(entry["quotes"], str):
            entry["quotes"] = [q.strip() for q in entry["quotes"].split("；") if q.strip()]
        entry["related_artifacts"] = data.get("related_artifacts") or []
        if isinstance(entry["related_artifacts"], str):
            entry["related_artifacts"] = [a.strip() for a in re.split(r"[,，;；\s]+", entry["related_artifacts"]) if a.strip()]
    return True, "", entry


def main():
    load_kb()  # 首次运行时生成种子数据
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"博物馆智能问答 Agent 已启动: http://localhost:{PORT}")
    print("按 Ctrl+C 停止服务")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")


if __name__ == "__main__":
    main()
