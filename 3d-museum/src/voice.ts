/**
 * 全站语音中枢：按「板块」和「角色」分配音色，不是全站一把嗓子。
 *
 * 分工（每块默认用不同音色，可在本文件统一调）：
 *   guide     纹饰讲解 / 知识卡 / 讲解面板  → 女声自然口语（晓晓系）
 *   hall      主厅文物简介「朗读」按钮       → 男中音沉稳（云健系）
 *   film      历史影像 / 短片字幕旁白         → 男声温润叙述（云野系）
 *   narrator  历史小剧场旁白                 → 男声偏低（云枫系）
 *   角色对白   秦始皇、武则天等历史人物        → pickCharacterVoice() 按人物逐个分配，互不重复
 *
 * 通用原则：
 *   1. 优先 Edge 在线自然音（Natural / Online / Neural），避开新闻播报腔与老 SAPI 机械音；
 *   2. 一段讲解要拆成多句念时，先取一次 voice 再逐句传给 narrationUtteranceWith()，保证同段不换嗓子；
 *   3. 系统音色是异步加载的，取不到时会返回 null，调用方用 lang=zh-CN 交给系统兜底。
 *
 * 调试覆盖（不改代码）：
 *   localStorage.setItem("sdu:voice:film", "Microsoft 云野 Online (Natural) - Chinese (Mandarin, Simplified)")
 *   URL 加 ?voice=Xiaoyi 会让所有板块都强制用含该片段的音色
 */

export type VoiceRole = "guide" | "hall" | "film" | "narrator";

type RoleSpec = {
  label: string;
  rate: number;
  pitch: number;
  /** 按优先级排列的音色名匹配（越靠前越优先） */
  prefer: RegExp[];
};

const ROLE_SPECS: Record<VoiceRole, RoleSpec> = {
  guide: {
    label: "纹饰讲解 / 知识卡",
    rate: 0.93,
    pitch: 1.0,
    prefer: [/Xiaoxiao/i, /Xiaoyi/i],
  },
  hall: {
    label: "主厅文物简介",
    rate: 0.95,
    pitch: 0.95,
    prefer: [/Yunjian/i, /Yunyang/i, /Yunxi(?![a-z])/i],
  },
  film: {
    label: "历史影像旁白",
    rate: 0.92,
    pitch: 0.9,
    prefer: [/Yunyang/i, /Yunjian/i, /Yunxi(?![a-z])/i],
  },
  narrator: {
    label: "历史小剧场旁白",
    rate: 0.88,
    pitch: 0.82,
    prefer: [/Yunxi(?![a-z])/i, /Yunjian/i, /Yunyang/i],
  },
};

/** 明确不用的：新闻播报腔、老一代机械合成音（仅作减分，实在没有别的时候仍可用） */
const AVOID = [/Huihui/i, /Yaoyao/i, /Kangkang/i, /News/i, /Announcer/i, /Narrat/i, /新闻|播报|播音|朗读/i];

const roleCache = new Map<VoiceRole, SpeechSynthesisVoice | null>();
let bound = false;

function forcedName(role?: VoiceRole): string {
  if (typeof window === "undefined") return "";
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("voice");
    if (fromUrl) return fromUrl;
    const scoped = role ? localStorage.getItem(`sdu:voice:${role}`) : "";
    if (scoped) return scoped;
    return localStorage.getItem("sdu:voice") || "";
  } catch {
    return "";
  }
}

function zhVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  if (!bound) {
    bound = true;
    // 系统音色异步加载，列表变化后要让各板块重新挑一次
    window.speechSynthesis.addEventListener?.("voiceschanged", () => {
      roleCache.clear();
      assigned.clear();
    });
  }
  const all = window.speechSynthesis.getVoices();
  // 优先普通话（zh-CN / Mainland）：粤语、台湾、东北话、陕西话这些留给别的场景，讲解不用
  const cn = all.filter((v) => /zh[-_]CN/i.test(v.lang) || /Mainland|PRC/i.test(v.lang));
  if (cn.length) return cn;
  const zh = all.filter((v) => /^zh|Chinese/i.test(v.lang));
  return zh.length ? zh : all;
}

function scoreVoice(v: SpeechSynthesisVoice, prefer: RegExp[]): number {
  let score = 0;
  if (/zh[-_]CN/i.test(v.lang)) score += 3;
  if (/Natural|Neural|Online/i.test(v.name)) score += 8;
  if (v.localService) score += 1;
  prefer.forEach((re, i) => {
    if (re.test(v.name)) score += 40 - i * 2;
  });
  AVOID.forEach((re) => {
    if (re.test(v.name)) score -= 80;
  });
  return score;
}

/** 某个板块专属的音色（每板块缓存一把，保证同一段朗读不换嗓子） */
export function pickVoiceFor(role: VoiceRole): SpeechSynthesisVoice | null {
  if (roleCache.has(role)) return roleCache.get(role) ?? null;
  const pool = zhVoices();
  if (!pool.length) return null; // 未加载完，不缓存，下次再挑

  const forced = forcedName(role);
  if (forced) {
    const hit = pool.find((v) => v.name.includes(forced));
    if (hit) {
      roleCache.set(role, hit);
      return hit;
    }
  }

  const spec = ROLE_SPECS[role];
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -Infinity;
  for (const v of pool) {
    const s = scoreVoice(v, spec.prefer);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  roleCache.set(role, best);
  return best;
}

// ---------------- 角色对白：按人物逐个分配，尽量不重复 ----------------

// 本机实测可用（Edge 159 · Mainland）：晓晓、晓伊、云夏（女）／云健、云希、云扬（男）
// 人物分配按顺序占用，尽量让同场两人、相邻角色不撞嗓子；Kangkang/Huihui 等老 SAPI 音只在前面的自然音都用满后才兜底。
// 注意：Yunxia（云夏，女）里含「Yunxi」，匹配云希必须加右边界，否则男声池会混进女声。
const MALE_POOL = [/Yunyang/i, /Yunxi(?![a-z])/i, /Yunjian/i, /Kangkang/i];
const FEMALE_POOL = [/Xiaoyi/i, /Yunxia/i, /Xiaoxiao/i, /Huihui/i, /Yaoyao/i];
const NATURAL = /Natural|Neural|Online/i;

const assigned = new Map<string, SpeechSynthesisVoice | null>();
const characterTurn = new Map<boolean, number>();

function genderPool(female: boolean): SpeechSynthesisVoice[] {
  const pool = zhVoices();
  const hints = female ? FEMALE_POOL : MALE_POOL;
  const matched: SpeechSynthesisVoice[] = [];
  hints.forEach((re) => {
    pool.forEach((v) => {
      if (re.test(v.name) && !matched.includes(v)) matched.push(v);
    });
  });
  // 自然音在前，机械音在后
  matched.sort((a, b) => {
    const na = /Natural|Neural|Online/i.test(a.name) ? 1 : 0;
    const nb = /Natural|Neural|Online/i.test(b.name) ? 1 : 0;
    return nb - na;
  });
  return matched;
}

function hashKey(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * 历史人物专用音色：第一次出现时占用一个还没被别的角色用掉的音色，
 * 这样同一场戏里的两位人物、以及不同板块之间不会共用同一个嗓子。
 */
export function pickCharacterVoice(key: string, female: boolean): SpeechSynthesisVoice | null {
  const k = key || (female ? "女" : "男");
  if (assigned.has(k)) return assigned.get(k) ?? null;
  const pool = genderPool(female);
  if (!pool.length) return null; // 未加载完，下次再挑

  const used = new Set<string>();
  assigned.forEach((v) => {
    if (v) used.add(v.name);
  });
  // 先抢「还没被用过」的自然音；自然音被占满时，在自然音里按轮转均摊复用（配合各自的音高语速，听起来仍是不同人），
  // 只有整个池子里没有自然音时才落到 Kangkang / Huihui 这类老机械音。
  const naturals = pool.filter((v) => NATURAL.test(v.name));
  const freeNatural = naturals.find((v) => !used.has(v.name));
  const freeAny = pool.find((v) => !used.has(v.name));
  // 自然音用满后按轮转均摊（不是散列，避免一堆人挤在同一个音色上）
  const turn = (characterTurn.get(female) ?? 0) + 1;
  characterTurn.set(female, turn);
  const picked = freeNatural
    || (naturals.length ? naturals[turn % naturals.length] : null)
    || freeAny
    || pool[hashKey(k) % pool.length];
  assigned.set(k, picked);
  return picked;
}

// ---------------- 语句构造 ----------------

/** 通用：按板块造一条已配置好的朗读语句 */
export function utteranceFor(text: string, role: VoiceRole): SpeechSynthesisUtterance | null {
  if (typeof window === "undefined" || typeof SpeechSynthesisUtterance === "undefined") return null;
  const spec = ROLE_SPECS[role];
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "zh-CN";
  u.rate = spec.rate;
  u.pitch = spec.pitch;
  const v = pickVoiceFor(role);
  if (v) u.voice = v;
  return u;
}

/** 按人物造一条朗读语句（音色按 key 分配，rate/pitch 由调用方按气质覆写） */
export function utteranceForCharacter(
  text: string,
  key: string,
  female: boolean,
  opts: { rate?: number; pitch?: number } = {},
): SpeechSynthesisUtterance | null {
  if (typeof window === "undefined" || typeof SpeechSynthesisUtterance === "undefined") return null;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "zh-CN";
  u.rate = opts.rate ?? 1;
  u.pitch = opts.pitch ?? 1;
  const v = pickCharacterVoice(key, female);
  if (v) u.voice = v;
  return u;
}

// ---------------- 兼容旧接口（纹饰讲解沿用） ----------------

/** 纹饰讲解 / 知识卡的音色 */
export function pickNarrationVoice(): SpeechSynthesisVoice | null {
  return pickVoiceFor("guide");
}

/** 纹饰讲解的朗读参数（与以前一致） */
export function narrationParams(): { lang: string; rate: number; pitch: number; voice: SpeechSynthesisVoice | null } {
  const spec = ROLE_SPECS.guide;
  return { lang: "zh-CN", rate: spec.rate, pitch: spec.pitch, voice: pickNarrationVoice() };
}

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
  const spec = ROLE_SPECS.guide;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "zh-CN";
  u.rate = spec.rate;
  u.pitch = spec.pitch;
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

/** 各板块/角色实际拿到的音色，控制台自查用：window.__voiceReport() */
export function voiceReport(): Record<string, string> {
  const out: Record<string, string> = {};
  (Object.keys(ROLE_SPECS) as VoiceRole[]).forEach((role) => {
    const v = pickVoiceFor(role);
    out[ROLE_SPECS[role].label] = v ? v.name : "(系统默认)";
  });
  assigned.forEach((v, k) => {
    out[`角色·${k}`] = v ? v.name : "(系统默认)";
  });
  return out;
}

if (typeof window !== "undefined") {
  (window as unknown as { __voiceReport?: () => Record<string, string> }).__voiceReport = voiceReport;
  (window as unknown as { __voiceDebug?: unknown }).__voiceDebug = {
    pickCharacterVoice,
    pickVoiceFor,
  };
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
