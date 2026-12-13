// 历史人物音色档案
// 统一标准（对齐秦始皇）：全部使用 MiniMax voice_design 定制音色，而非系统音色库
//   1. 每个音色按人物年龄/身份写死音高区间与音色质感，杜绝系统库里「太粗 / 少女音 / 气音重」的问题；
//   2. 语速统一用 t2a_v2 的 speed 微调，保证「始终平稳、不忽快忽慢」；
//   3. 女性角色一律中年女声（女中音/女低音），不用少女音；
//   4. speed 0.5~2 倍速，pitch -12~12 半音，仅用于对定制音色做小幅校正。
export type VoiceProfile = {
  voiceId: string;
  label: string;
  speed: number;
  pitch: number;
  emotion?: string;
  /** 该人物专用的合成模型，不填则用服务端默认 speech-02-hd */
  model?: string;
  /** minimax = 云端定制音色；browser = 本机浏览器语音（零成本） */
  engine?: "minimax" | "browser";
};

/**
 * 语音模式，可用 URL 参数 ?tts= 切换：
 *   mix（默认）只让旗舰人物走 MiniMax 定制音色，其余全部浏览器语音
 *   browser     全部浏览器语音，零 API 开销
 *   cloud       全部走 MiniMax（答辩如果网络与额度都宽裕时才用）
 */
export type TtsMode = "mix" | "browser" | "cloud";

/** 免费用量：只保留四位旗舰人物的云端定制音色，其余同性别共用本机音色 */
export const CLOUD_FLAGSHIP = new Set(["qinshihuang", "sushi", "liqingzhao", "wuzetian"]);

export function ttsMode(): TtsMode {
  if (typeof window === "undefined") return "mix";
  try {
    const v = new URLSearchParams(window.location.search).get("tts");
    if (v === "browser" || v === "cloud") return v;
  } catch {
    /* 忽略 */
  }
  return "mix";
}

export const VOICE_PROFILES = {
  // 秦始皇：voice_design 定制帝王声，speech-02-hd + 1.12 倍速（对应用户验收的 qsh_A_v3.mp3）
  qinshihuang: { voiceId: "qinshihuang01a", label: "定制帝王声 · 沉稳威压", speed: 1.12, pitch: 0, emotion: "neutral", model: "speech-02-hd" },
  // 乾隆：男中音 115Hz，博雅从容
  qianlong: { voiceId: "qianlong02b", label: "定制盛世君主 · 男中音博雅", speed: 1.05, pitch: 0, emotion: "neutral" },
  // 李白：男高音 168Hz，洒脱明亮、干净无气声
  libai: { voiceId: "libai02b", label: "定制诗仙 · 男高音洒脱", speed: 1.12, pitch: 0, emotion: "neutral" },
  // 苏轼：男中音 136Hz，温润豁达
  sushi: { voiceId: "sushi01a", label: "定制东坡 · 温润男中音", speed: 1.05, pitch: 0, emotion: "neutral" },
  // 辛弃疾：男中音偏低 101Hz，沉郁雄浑
  xinqiji: { voiceId: "xinqiji01a", label: "定制稼轩 · 沉郁雄浑", speed: 1.05, pitch: 0, emotion: "neutral" },
  // 屈原：男中音 115Hz，清瘦忧愤
  quyuan: { voiceId: "quyuan01a", label: "定制灵均 · 清瘦忧愤", speed: 0.96, pitch: 0, emotion: "neutral" },
  // 玄奘：清朗中音 95Hz（气音 0.018，最干净的一版），升 2 半音提亮
  xuanzang: { voiceId: "xuanzang03c", label: "定制高僧 · 清朗沉静", speed: 0.96, pitch: 2, emotion: "neutral" },
  // 张骞：男中音 107Hz，坚毅沉着
  zhangqian: { voiceId: "zhangqian02b", label: "定制博望侯 · 坚毅沉稳", speed: 1.05, pitch: 0, emotion: "neutral" },
  // 霍去病：青年男中音 121Hz，锐利有冲劲
  huoqubing: { voiceId: "huoqubing02b", label: "定制少年将军 · 清亮锐气", speed: 1.12, pitch: 1, emotion: "neutral" },
  // 秦琼：男低音 95Hz，浑厚豪爽
  qinqiong: { voiceId: "qinqiong01a", label: "定制山东大汉 · 浑厚豪爽", speed: 1.05, pitch: 0, emotion: "neutral" },
  // 武则天：定制女声 235Hz，降 3 半音落到约 198Hz，中年女皇威仪
  wuzetian: { voiceId: "wuzetian02b", label: "定制女皇 · 低音威仪", speed: 0.98, pitch: -3, emotion: "neutral" },
  // 妇好：女中音 178Hz，冷静有威压（气音 0.002，最干净）
  fuhao: { voiceId: "fuhao02b", label: "定制女将军 · 女中音威压", speed: 1.02, pitch: 0, emotion: "neutral" },
  // 李清照：女声 205Hz，通透聪慧、不甜不嗲
  liqingzhao: { voiceId: "liqingzhao01a", label: "定制易安 · 清透独立", speed: 1.05, pitch: 0, emotion: "neutral" },
  // 剧场旁白已改走本机浏览器语音，此条仅作备用记录（当前不被调用）
  narrator: { voiceId: "Chinese (Mandarin)_Radio_Host", label: "叙事旁白 · 备用", speed: 0.92, pitch: -3, emotion: "neutral" },
} satisfies Record<string, VoiceProfile>;

// 顺序敏感：先具体后泛化
const MATCHERS: Array<[RegExp, keyof typeof VOICE_PROFILES]> = [
  [/秦始皇|嬴政|始皇帝/, "qinshihuang"],
  [/乾隆/, "qianlong"],
  [/李白|太白|青莲居士/, "libai"],
  [/苏轼|东坡/, "sushi"],
  [/辛弃疾|稼轩/, "xinqiji"],
  [/屈原|灵均/, "quyuan"],
  [/玄奘|唐僧|三藏/, "xuanzang"],
  [/张骞/, "zhangqian"],
  [/霍去病/, "huoqubing"],
  [/秦琼|叔宝/, "qinqiong"],
  [/武则天|则天|武曌/, "wuzetian"],
  [/妇好/, "fuhao"],
  [/李清照|易安/, "liqingzhao"],
];

/** 按人物身份信息匹配音色档案；未命中返回 null（调用方回退浏览器语音） */
export function getVoiceProfile(title = "", identity = "", persona = ""): VoiceProfile | null {
  const key = profileKey(title, identity, persona);
  return key ? VOICE_PROFILES[key] : null;
}

/** 命中的人物档案 key，用于判断是否旗舰人物 */
function profileKey(title = "", identity = "", persona = ""): keyof typeof VOICE_PROFILES | null {
  // 先只认标题，避免 persona 文本里提到别的人物名时串音色
  for (const [re, key] of MATCHERS) {
    if (re.test(title)) return key;
  }
  const hay = `${identity} ${persona}`;
  for (const [re, key] of MATCHERS) {
    if (re.test(hay)) return key;
  }
  return null;
}

/**
 * 是否该让这位人物走云端定制音色。
 * mix 模式下只有 CLOUD_FLAGSHIP 里的旗舰人物返回档案，其余一律返回 null → 前端走浏览器语音，不花钱。
 */
export function getCloudVoiceProfile(title = "", identity = "", persona = ""): VoiceProfile | null {
  const mode = ttsMode();
  if (mode === "browser") return null;
  const key = profileKey(title, identity, persona);
  if (!key) return null;
  if (mode === "mix" && !CLOUD_FLAGSHIP.has(key)) return null;
  return VOICE_PROFILES[key];
}

export const NARRATOR_PROFILE: VoiceProfile = VOICE_PROFILES.narrator;

export function voiceSummary(): string {
  return Object.entries(VOICE_PROFILES)
    .map(([k, v]) => `${k}=${v.voiceId}(${v.speed}/${v.pitch})`)
    .join(", ");
}
