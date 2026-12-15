/**
 * 讲解朗读的音色与参数（唯一来源）
 *
 * 规定：讲解类朗读用自然口播音色，避开新闻播报腔与老一代机械音；
 * 一段讲解要拆成多句念时，先用 pickNarrationVoice() 锁定一次，再用
 * narrationUtteranceWith(text, voice) 逐句造语句——保证同一段话不换嗓子。
 * 说明：古人对话 / 数字影人属于「角色演绎」，音色按人物身份走 voiceProfiles.ts，不在此列。
 *
 * 覆盖方式（调试用，不改代码）：
 *   localStorage.setItem("sdu:voice", "Microsoft 晓伊 Online (Natural) - Chinese (Mandarin, Simplified)")
 *   URL 加 ?voice=Xiaoyi 按名字片段强指定
 */

const RATE = 0.93;
const PITCH = 1;

/** 统一音色优先级：先「晓晓」，再「晓伊」，再其它自然音色 */
const PREFER = [
  /Xiaoxiao/i,
  /Xiaoyi/i,
  /Xiaomo/i,
  /Xiaorui/i,
  /Xiaoshuang/i,
  /Xiaochen/i,
  /Xiaohan/i,
  /Xiaozhen/i,
  /Yunjian/i,
  /Yunye/i,
  /Yunxia/i,
  /Tingting/i,
  /Meijia/i,
];

/** 明确不用的：新闻播报腔、老一代机械合成音 */
const AVOID = [
  /Yunxi/i,
  /Yunyang/i,
  /Kangkang/i,
  /Yaoyao/i,
  /Huihui/i,
  /Lili/i,
  /News/i,
  /Announcer/i,
  /Narrat/i,
  /新闻|播报|播音|朗读/i,
];

let cached: SpeechSynthesisVoice | null = null;
let cachedKey = "";
let bound = false;

function forcedName(): string {
  if (typeof window === "undefined") return "";
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("voice");
    if (fromUrl) return fromUrl;
    return localStorage.getItem("sdu:voice") || "";
  } catch {
    return "";
  }
}

/** 全站唯一的中文朗读音色 */
export function pickNarrationVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  if (!bound) {
    bound = true;
    // 系统音色异步加载，列表变化后重新挑一次
    window.speechSynthesis.addEventListener?.("voiceschanged", () => {
      cachedKey = "";
    });
  }

  const all = window.speechSynthesis.getVoices();
  if (!all.length) return null;
  const zh = all.filter((v) => /^zh|Chinese/i.test(v.lang));
  const pool = zh.length ? zh : all;

  const want = forcedName();
  if (want) {
    const hit = pool.find((v) => v.name.includes(want));
    if (hit) return hit;
  }

  const key = pool.map((v) => v.name).join("|");
  if (key === cachedKey && cached) return cached;
  cachedKey = key;

  let best: SpeechSynthesisVoice = pool[0];
  let bestScore = -Infinity;
  for (const v of pool) {
    let score = 0;
    if (/zh[-_]CN/i.test(v.lang)) score += 3;
    PREFER.forEach((re, i) => {
      if (re.test(v.name)) score += 30 - i;
    });
    AVOID.forEach((re) => {
      if (re.test(v.name)) score -= 60;
    });
    if (/Natural|Neural|Online/i.test(v.name)) score += 8;
    if (v.localService) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }
  cached = best;
  return cached;
}

/** 统一朗读参数（rate / pitch / voice 一处定义） */
export function narrationParams(): { lang: string; rate: number; pitch: number; voice: SpeechSynthesisVoice | null } {
  return { lang: "zh-CN", rate: RATE, pitch: PITCH, voice: pickNarrationVoice() };
}

/** 造一条已按统一规则配置好的朗读语句 */
export function narrationUtterance(text: string): SpeechSynthesisUtterance | null {
  return narrationUtteranceWith(text, pickNarrationVoice());
}

/**
 * 用「指定好的那一把嗓子」造语句。
 * 一段讲解要分成多句念时，必须先锁定一次音色再逐句传入，
 * 否则每句各自去挑，遇到音色列表异步加载就会前半段默认音、后半段自然音。
 */
export function narrationUtteranceWith(
  text: string,
  voice: SpeechSynthesisVoice | null,
): SpeechSynthesisUtterance | null {
  if (typeof window === "undefined" || typeof SpeechSynthesisUtterance === "undefined") return null;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "zh-CN";
  u.rate = RATE;
  u.pitch = PITCH;
  if (voice) u.voice = voice;
  return u;
}

/** 等系统音色列表就绪（首次可能异步加载），最多等 ms 毫秒 */
export function warmVoices(ms = 600): Promise<void> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return Promise.resolve();
  if (window.speechSynthesis.getVoices().length) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    window.speechSynthesis.addEventListener?.("voiceschanged", finish);
    window.setTimeout(finish, ms);
  });
}

/** 当前实际使用的音色名，自检/调试用 */
export function narrationVoiceName(): string {
  const v = pickNarrationVoice();
  return v ? v.name : "(系统默认)";
}

/**
 * 预热：先无声（volume=0）念一个字符，把在线自然音的音频通道建起来。
 * 实测冷启动「发起到开口」约 2 秒，预热之后只要 0.4 秒左右，
 * 所以要在用户刚打开讲解面板（有手势）时就调一次，而不是等回答到了再开口。
 */
export function primeNarration(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const u = narrationUtteranceWith("。", pickNarrationVoice());
  if (!u) return;
  u.volume = 0;
  try {
    window.speechSynthesis.speak(u);
  } catch {
    /* 被策略拦下就算了，正文朗读照常 */
  }
}
