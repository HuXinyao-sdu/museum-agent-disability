/**
 * 皮影动作调度（v2）
 * ---------------------------------------------------------------
 * 这一层只做三件事：把一句台词拆成「主动作 + 句内微动作」的时间表、
 * 补两组长动作（pace / stroke）、再叠一层待机微动。它不改网格、不改蒙皮，
 * 只输出和原来一模一样的 9 通道 Pose，交给 imagePuppet 的 render 使用。
 *
 * 与旧接口的兼容点：
 * - 8 个旧片段（bow/point/nod/shake/chest/raise/sigh/reveal）的关键帧与时长
 *   一字未改，CLIPS 里仍是同名同形状，外部按名字取片段的地方不受影响。
 * - ImagePuppet.speak(text) / settle() / narrate() / farewell() 语义不变，
 *   只是 speak 现在会解析台词里的〔act:xxx〕标记并排多段动作。
 * - 新增可选方法 retime(ms) 与 voice(on)，老调用方不传也不报错。
 */

export type Pose = {
  bend: number;
  lean: number;
  head: number;
  headTurn: number;
  sway: number;
  dy: number;
  dx: number;
  arm: number;
  fore: number;
};

export type ActName =
  | "bow" | "point" | "nod" | "shake" | "chest" | "raise" | "sigh" | "reveal"
  | "pace" | "stroke" | "refute";

export type Clip = {
  dur: number;
  keys: Array<[number, Partial<Pose>]>;
  /** main=1.1~1.9s 常规动作，long=2.5~3s 长动作，micro=0.6~0.8s 句内微动作 */
  kind: "main" | "long" | "micro";
};

/* ---------------------------------------------------------------- 动作库 */

export const CLIPS: Record<ActName, Clip> = {
  // ---- 旧的 8 段，关键帧与时长保持原样 ----
  bow: { kind: "main", dur: 1600, keys: [[0, {}], [0.32, { bend: 13, head: 0.9, dy: 2.4, sway: -2, arm: 5, fore: 8 }], [0.64, { bend: 11, head: 0.8, dy: 2.2, sway: -1.8, arm: 4, fore: 7 }], [1, {}]] },
  point: { kind: "main", dur: 1500, keys: [[0, {}], [0.3, { bend: 3, lean: 4.5, headTurn: 0.8, dx: 2, dy: -1, arm: 19, fore: 4 }], [0.72, { bend: 2.6, lean: 4, headTurn: 0.7, dx: 1.8, dy: -1, arm: 17.5, fore: 3.6 }], [1, {}]] },
  nod: { kind: "main", dur: 1100, keys: [[0, {}], [0.26, { head: 1, bend: 2.6 }], [0.48, { head: -0.25, bend: 0 }], [0.7, { head: 0.7, bend: 1.6 }], [1, {}]] },
  shake: { kind: "main", dur: 1300, keys: [[0, {}], [0.2, { headTurn: -0.9, head: 0.3 }], [0.42, { headTurn: 0.85, head: 0.3 }], [0.64, { headTurn: -0.6, head: 0.2 }], [1, {}]] },
  chest: { kind: "main", dur: 1500, keys: [[0, {}], [0.3, { bend: 5, head: 0.5, dy: 1.2, arm: 4, fore: 6 }], [0.7, { bend: 4.4, head: 0.45, dy: 1.1, arm: 3.4, fore: 5.4 }], [1, {}]] },
  raise: { kind: "main", dur: 1100, keys: [[0, {}], [0.24, { bend: -6, head: -0.7, dy: -3.2, sway: 2.4, lean: -1.6, arm: 14, fore: -6 }], [0.5, { bend: -5.6, head: -0.65, dy: -3, sway: 2.1, lean: -1.4, arm: 13, fore: -5.2 }], [1, {}]] },
  sigh: { kind: "main", dur: 1900, keys: [[0, {}], [0.34, { bend: 9, head: 1, dy: 2.8, sway: -1.2, arm: -4, fore: 3 }], [0.7, { bend: 8, head: 0.95, dy: 2.5, sway: -1, arm: -3.4, fore: 2.6 }], [1, {}]] },
  reveal: { kind: "main", dur: 1400, keys: [[0, {}], [0.3, { bend: -4, lean: -3.4, head: -0.8, headTurn: 0.7, sway: 3, arm: 11, fore: -3 }], [0.58, { bend: -3.6, lean: -3, head: -0.72, headTurn: 0.6, sway: 2.6, arm: 10, fore: -2.6 }], [1, {}]] },

  // ---- 新增：长句填充，只用主签与既有关节 ----
  // pace：主签左右平移（dx）+ 下半身交替剪切（sway/bend 相位差半拍），像踱步
  pace: { kind: "long", dur: 2800, keys: [[0, {}], [0.16, { dx: -6, sway: 2.6, bend: 1.4, headTurn: -0.32, arm: 3.5 }], [0.38, { dx: 5, sway: -2.4, bend: 2.4, headTurn: 0.3, arm: 4.5, fore: 3 }], [0.6, { dx: -4.5, sway: 2, bend: 1.8, headTurn: -0.28, arm: 3.8 }], [0.82, { dx: 2.5, sway: -1, bend: 1.2, headTurn: 0.12, arm: 2.4 }], [1, {}]] },
  // stroke：腕骨慢转（fore 走一圈正负）+ 头微低，抚须 / 整冠的意味
  stroke: { kind: "long", dur: 2000, keys: [[0, {}], [0.2, { arm: 7, fore: 12, head: 0.34, bend: 2 }], [0.46, { arm: 6, fore: -9, head: 0.3, bend: 2.5 }], [0.72, { arm: 7.5, fore: 8, head: 0.32, bend: 2.1 }], [1, {}]] },

  // ---- 弱反驳：shake 前半段 0.5s + chest 后半段 0.6s，拼成一段 ----
  refute: { kind: "long", dur: 1100, keys: [[0, {}], [0.10, { headTurn: -0.9, head: 0.25 }], [0.22, { headTurn: 0.85, head: 0.3 }], [0.34, { headTurn: -0.55, head: 0.2 }], [0.44, { headTurn: 0, bend: 1 }], [0.62, { bend: 5, head: 0.5, dy: 1.2, arm: 4, fore: 6 }], [0.84, { bend: 4.4, head: 0.45, dy: 1.1, arm: 3.4, fore: 5.4 }], [1, {}]] },
};

/** 句内微动作：0.6~0.8s，起止都回零，能塞进一句话中间 */
export const MICRO: Record<"nod" | "shake" | "point", Clip> = {
  nod: { kind: "micro", dur: 700, keys: [[0, {}], [0.3, { head: 0.95, bend: 2.2 }], [0.55, { head: -0.2, bend: 0 }], [0.78, { head: 0.55, bend: 1.2 }], [1, {}]] },
  shake: { kind: "micro", dur: 650, keys: [[0, {}], [0.25, { headTurn: -0.8, head: 0.22 }], [0.55, { headTurn: 0.75, head: 0.24 }], [0.8, { headTurn: -0.35, head: 0.12 }], [1, {}]] },
  point: { kind: "micro", dur: 750, keys: [[0, {}], [0.32, { arm: 16, fore: 3, headTurn: 0.6, lean: 3, dx: 1.4 }], [0.7, { arm: 14.5, fore: 2.4, headTurn: 0.5, lean: 2.6, dx: 1.2 }], [1, {}]] },
};

/**
 * 动作层统一增益：原有 8 段关键帧数值一字不改，只在这里整体放大。
 * 1.3 = 幅度加三成；待机呼吸、漂移、偏头、发声抖动都不走这一层，保持原样。
 */
export const ACT_GAIN = 1.3;

/* ---------------------------------------------------------------- 触发规则 */

const REFUTE_RE = /差矣|未必|只知其一|不然|岂能|可笑/;
const REFUTE_POINT_RE = /何以|怎讲|何出此言/;
const PACE_RE = /且听|待我|当年|那时/;
const STROKE_RE = /老夫|老身|记得|曾记/;

/** 顺序即优先级：反驳类必须先于 /岂|难道/ 这类泛疑问命中 */
const RULES: Array<[RegExp, ActName]> = [
  [REFUTE_RE, "refute"],
  [REFUTE_POINT_RE, "point"],
  [/大胆|放肆|岂有此理|住口|惊|怒|竟敢/, "raise"],
  [PACE_RE, "pace"],
  [STROKE_RE, "stroke"],
  [/请|愿|恳|敢问|劳烦|恭|赐教|请教|拜/, "bow"],
  [/看|观|此物|这件|那件|方向|何处|哪里|这边|那边/, "point"],
  [/叹|惜|哀|悲|遗憾|可惜|奈何/, "sigh"],
  [/难道|莫非|岂|何曾|未曾/, "shake"],
  [/吾乃|在下|臣|本人|我辈|余/, "chest"],
  [/善|妙|好|正是|确实|不错|然也|诚然/, "nod"],
];

export function pickClip(text: string): ActName | null {
  for (const [re, name] of RULES) if (re.test(text)) return name;
  return null;
}

/* ---------------------------------------------------------------- 标记解析 */

const MARK_RE = /[〔【\[]\s*act\s*[:：]\s*(nod|shake|point|chest|bow|sigh|pace|stroke|reveal)\s*[〕】\]]/gi;
/** 标记只能落在这些字符之后（标点或破折号），或者是句首 */
const ANCHOR_RE = /[，。！？；：、…—」』”)\]】]$/;

export type ActMark = {
  index: number;
  act: "nod" | "shake" | "point" | "chest" | "bow" | "sigh" | "pace" | "stroke" | "reveal";
};

export type ParsedText = {
  /** 去掉标记后的纯文本，用来送 TTS 与字幕 */
  plain: string;
  marks: ActMark[];
  /** 位置不合法被丢弃的标记数（用于日志，不静默吞掉） */
  dropped: number;
};

export function parseActMarkers(text: string): ParsedText {
  let plain = "";
  const marks: ActMark[] = [];
  let dropped = 0;
  let last = 0;
  let m: RegExpExecArray | null;
  MARK_RE.lastIndex = 0;
  while ((m = MARK_RE.exec(text)) !== null) {
    const before = text.slice(last, m.index);
    plain += before;
    const at = plain.length;
    const prev = at > 0 ? plain[at - 1] : "";
    const ok = at === 0 || ANCHOR_RE.test(prev);
    if (ok) marks.push({ index: at, act: m[1].toLowerCase() as ActMark["act"] });
    else dropped += 1;
    last = m.index + m[0].length;
  }
  plain += text.slice(last);
  // 顺手收掉标记留下的双空格
  plain = plain.replace(/[ \t]{2,}/g, " ").trim();
  return { plain, marks, dropped };
}

/* ---------------------------------------------------------------- 句子规划 */

export type Cue = {
  /** 在整句中的位置，0~1 */
  at: number;
  dur: number;
  act: ActName;
  layer: "main" | "micro" | "accent";
  /** 组合动作里允许缩放幅度 */
  scale?: number;
};

export type SentencePlan = {
  plain: string;
  cues: Cue[];
  /** “你”字触发的前倾：句内位置 0~1 */
  accents: number[];
  /** 关键帧总时长（ms），便于外部按语音时长换算 */
  span: number;
  dropped: number;
};

const DEFAULT_CPS = 4.6; // 与 tts.estimateSpeechMs 同一口径：每秒 4.6 字

export function estimateSpeechMs(text: string, speed = 1): number {
  return Math.max(900, (text.length / (DEFAULT_CPS * Math.max(0.5, speed))) * 1000);
}

export type PlanOptions = {
  durationMs?: number;
  /** 上句用过的动作，用来避免两句连着同一个动作 */
  avoid?: ActName[];
};

export function planSentence(text: string, opts: PlanOptions = {}): SentencePlan {
  const parsed = parseActMarkers(text);
  const plain = parsed.plain;
  const dur = opts.durationMs ?? estimateSpeechMs(plain);
  const len = Math.max(1, plain.length);
  const cues: Cue[] = [];
  const avoid = opts.avoid ?? [];

  const main = pickClip(plain);
  // 台词够长（>=3.6s）且有长动作触发词时，主段用长动作铺中段，避免演完就僵住
  const longEnough = dur >= 3600;
  let chosen: ActName | null = main;

  // 两句之间不连着同一个动作
  if (chosen && avoid.length && avoid[avoid.length - 1] === chosen) {
    const alt: ActName[] = ["nod", "chest", "point", "sigh", "stroke", "pace"];
    chosen = alt.find((a) => !avoid.includes(a)) ?? chosen;
  }

  if (chosen) {
    const clip = CLIPS[chosen];
    cues.push({ at: 0.03, dur: clip.dur, act: chosen, layer: "main" });
  }

  // 长句且没有长动作：中段补一段 pace（有“记得/曾记”意味时用 stroke）
  const hasLong = cues.some((c) => CLIPS[c.act].kind === "long");
  if (longEnough && !hasLong) {
    const filler: ActName = STROKE_RE.test(plain) ? "stroke" : "pace";
    cues.push({ at: 0.42, dur: CLIPS[filler].dur, act: filler, layer: "main" });
  }

  // 标记点：转成 0.6~0.8s 微动作，按位置插进句子
  const used = new Set<ActName>(cues.map((c) => c.act));
  parsed.marks.slice(0, 2).forEach((mk, i) => {
    let act: ActName = mk.act === "pace" || mk.act === "stroke" ? mk.act : mk.act;
    if (act === "nod" || act === "shake" || act === "point") {
      if (used.has(act)) {
        const alt = (["nod", "shake", "point"] as const).find((a) => !used.has(a));
        if (alt) act = alt;
      }
    }
    used.add(act);
    const isMicro = act === "nod" || act === "shake" || act === "point";
    cues.push({
      at: Math.min(0.9, Math.max(0.12, mk.index / len)),
      dur: isMicro ? MICRO[act as "nod" | "shake" | "point"].dur : CLIPS[act].dur,
      act,
      layer: "micro",
    });
    void i;
  });

  // 没有标记又是长句：句尾再补一个微动作，别让后半小时空着
  if (parsed.marks.length === 0 && dur >= 3400) {
    const tail: ActName = used.has("nod") ? "shake" : "nod";
    cues.push({ at: 0.62, dur: MICRO[tail as "nod" | "shake"].dur, act: tail, layer: "micro" });
  }

  // “你”字：叠一次 0.4s 的前倾（与当前动作并行，不互斥）
  const accents: number[] = [];
  const you = plain.indexOf("你");
  if (you >= 0) accents.push(Math.min(0.85, Math.max(0.08, you / len)));

  // 收口：任何动作都不许越过本句结尾（否则会压到下一句的人身上）
  cues.forEach((c) => {
    const room = Math.max(520, dur * (0.98 - c.at));
    if (c.dur > room) c.dur = room;
  });

  cues.sort((a, b) => a.at - b.at);
  return { plain, cues, accents, span: dur, dropped: parsed.dropped };
}

/* ---------------------------------------------------------------- 导演层 */

const smooth = (t: number): number => t * t * (3 - 2 * t);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const mixPose = (a: Partial<Pose>, b: Partial<Pose>, k: number): Partial<Pose> => {
  const out: Record<string, number> = {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.forEach((key) => {
    const av = (a as Record<string, number>)[key] ?? 0;
    const bv = (b as Record<string, number>)[key] ?? 0;
    out[key] = av + (bv - av) * k;
  });
  return out as Partial<Pose>;
};

function sampleClip(clip: Clip, p: number): Partial<Pose> {
  const keys = clip.keys;
  let a = keys[0];
  let b = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (p >= keys[i][0] && p <= keys[i + 1][0]) {
      a = keys[i];
      b = keys[i + 1];
      break;
    }
  }
  const span = b[0] - a[0] || 1;
  const k = smooth(clamp01((p - a[0]) / span));
  return mixPose(a[1], b[1], k);
}

type Running = { act: ActName; start: number; dur: number; layer: Cue["layer"] };

export type DirectorFrame = {
  pose: Partial<Pose>;
  /** 是否有动作在演（外部据此把呼吸/摆手减半） */
  action: boolean;
  speaking: boolean;
};

export class ActDirector {
  private plan: SentencePlan | null = null;
  private startAt = 0;
  private scale = 1; // 真机时长 / 估时，retime 时更新
  private running: Running[] = [];
  /** 已排好但还没起演：等语音真开口那一刻 go() 才起步 */
  private armed = false;
  /** 旁白那一记点头也一起等开口 */
  private pendingNod = false;
  private speaking = false;
  private voiceOffAt = 0;
  private lastActs: ActName[] = [];
  private amp = 1; // 待机层幅度：动作期间 0.5，300ms 平滑过渡
  private ampFrom = 1;
  private ampTo = 1;
  private ampT0 = 0;
  private tiltAt = 0;
  private tiltDir: 1 | -1 = 1;
  private rand = 0.37;
  private phase = Math.random() * Math.PI * 2;

  private nextRand(): number {
    this.rand = (this.rand * 9301 + 49297) % 233280;
    return this.rand / 233280;
  }

  /**
   * 排一句（只做准备，不起演）：解析标记、排动作，返回去掉标记的纯文本（送 TTS 用）。
   * 真正的起步交给 go()，由配音「开始播放」那一刻触发，避免动作抢在声音前面。
   */
  speak(text: string): string {
    const plan = planSentence(text, { avoid: this.lastActs });
    this.plan = plan;
    this.startAt = 0;
    this.scale = 1;
    this.running = [];
    this.armed = true;
    this.pendingNod = false;
    this.lastActs = plan.cues.map((c) => c.act).slice(-2);
    return plan.plain;
  }

  /** 语音真开口时调一次：从这里开始排时间轴（leadMs 默认 60ms，动作略早于声带一点点） */
  go(now = performance.now(), leadMs = 60): void {
    if (!this.armed && !this.pendingNod) return;
    this.startAt = now + Math.max(0, leadMs);
    this.armed = false;
    if (this.pendingNod) {
      this.pendingNod = false;
      this.running = [{ act: "nod", start: this.startAt, dur: MICRO.nod.dur, layer: "micro" }];
      return;
    }
    this.schedule();
  }

  /** 按当前 startAt 与 span 重排每个动作的绝对时间 */
  private schedule(): void {
    if (!this.plan || this.startAt <= 0) return;
    const span = this.plan.span * this.scale;
    // 第一段动作贴到 startAt：不留下"开口后先空站两百毫秒"的迟滞
    const t0 = this.plan.cues.reduce((m, c) => Math.min(m, c.at), 1);
    this.running = this.plan.cues.map((c) => ({
      act: c.act,
      start: this.startAt + Math.max(0, c.at - t0) * span,
      dur: c.dur,
      layer: c.layer,
    }));
  }

  /** 云端语音回来后用真实时长重排，保证动作和字音对齐 */
  retime(durationMs: number): void {
    if (!this.plan || !isFinite(durationMs) || durationMs <= 0) return;
    this.plan.span = durationMs;
    this.scale = 1;
    if (!this.armed && !this.pendingNod) this.schedule();
  }

  /**
   * 发声抖动（唯一实现）：语音在放时 4.5Hz ±2° 颈骨 pitch，
   * 语音一停，0.2 秒内 smoothstep 归零；动作播放期间幅度减半。
   * 嘴不动是皮影形制决定，口型就用这一层替代，别再另加第二处抖动。
   */
  private voiceGain(now: number): number {
    if (this.speaking) return 1;
    if (!this.voiceOffAt) return 0;
    return 1 - smooth(clamp01((now - this.voiceOffAt) / 200));
  }

  /** 语音是否正在播放：说话抖动只在播放期间叠加 */
  voice(on: boolean, now = performance.now()): void {
    if (on) {
      this.speaking = true;
      this.voiceOffAt = 0;
    } else if (this.speaking) {
      // 只在“刚开始停”那一刻打点，重复调用不会把衰减窗口一直往后推
      this.speaking = false;
      this.voiceOffAt = now;
    }
  }

  settle(): void {
    this.plan = null;
    this.running = [];
    this.armed = false;
    this.pendingNod = false;
  }

  /** 旁白：只排一记点头，同样等开口（go）才动 */
  narrate(): void {
    this.plan = null; // 旁白不该继承上一句的“你”字前倾
    this.running = [];
    this.startAt = 0;
    this.pendingNod = true;
    this.armed = false;
  }

  farewell(now = performance.now()): void {
    this.plan = null;
    this.armed = false;
    this.pendingNod = false;
    this.running = [{ act: "bow", start: now, dur: CLIPS.bow.dur, layer: "main" }];
  }

  update(now: number): DirectorFrame {
    const t = now / 1000 + this.phase;
    const action = this.running.some((r) => now >= r.start && now <= r.start + r.dur);

    // 待机层幅度：动作期间 0.5，用 300ms smoothstep 过渡，不跳变
    const target = action ? 0.5 : 1;
    if (target !== this.ampTo) {
      this.ampFrom = this.amp;
      this.ampTo = target;
      this.ampT0 = now;
    }
    const ap = clamp01((now - this.ampT0) / 300);
    this.amp = this.ampFrom + (this.ampTo - this.ampFrom) * smooth(ap);
    const amp = this.amp;

    // 呼吸与摆手（原有那一层，只是幅度现在跟着 amp 走）
    const pose: Record<string, number> = {
      bend: Math.sin(t * 0.92) * 1.15 * amp,
      lean: Math.sin(t * 0.47 + 0.8) * 0.7 * amp,
      head: Math.sin(t * 1.16 + 0.6) * 0.16 * amp + 0.1 * amp,
      headTurn: Math.sin(t * 0.63 + 1.3) * 0.28 * amp,
      sway: Math.sin(t * 0.84 + 0.3) * 1.3 * amp,
      dy: Math.sin(t * 1.34) * 0.9 * amp,
      dx: 0,
      arm: Math.sin(t * 0.83 + 0.4) * 1.25 * amp,
      fore: Math.sin(t * 1.07 + 1.1) * 1.1 * amp,
    };

    // ① 主签极低频横漂 ±2px，周期 3~4s（只在待机时，免得和 pace 抢位移）
    if (!action) pose.dx += Math.sin((t * Math.PI * 2) / 3.6) * 2;

    // ② 每 2~3s 随机偏一次头，用 shake 的 0.3 倍幅度
    if (!action) {
      if (this.tiltAt === 0) this.tiltAt = now + 2000 + this.nextRand() * 1000;
      if (now > this.tiltAt) {
        this.tiltAt = now + 2000 + this.nextRand() * 1000;
        this.tiltDir = this.tiltDir > 0 ? -1 : 1;
      }
      const left = this.tiltAt - now;
      if (left < 360 && left > 0) {
        const env = Math.sin((1 - left / 360) * Math.PI);
        pose.headTurn += 0.9 * 0.3 * this.tiltDir * env;
      }
    }

    // ③ 发声抖动（语音播放中 4.5Hz ±2°，停后 0.2s 归零，动作时减半）
    const gain = this.voiceGain(now);
    if (gain > 0.001) {
      pose.head += Math.sin(t * Math.PI * 2 * 4.5) * (2 / 3.4) * (action ? 0.5 : 1) * gain;
    }

    // 动作层（幅度统一乘 ACT_GAIN；待机呼吸与微动不受影响）
    for (const r of this.running) {
      if (now < r.start) continue;
      const p = clamp01((now - r.start) / r.dur);
      if (p >= 1) continue;
      const clip = r.act in MICRO ? MICRO[r.act as "nod" | "shake" | "point"] : CLIPS[r.act as ActName];
      if (!clip) continue;
      const part = sampleClip(clip, p);
      (Object.keys(part) as Array<keyof Pose>).forEach((key) => {
        pose[key] = (pose[key] ?? 0) + (part[key] ?? 0) * ACT_GAIN;
      });
    }

    // “你”字前倾：颈骨 +8°、持续 0.4s，与动作并行
    if (this.plan) {
      const elapsed = now - this.startAt;
      const span = this.plan.span * this.scale;
      if (elapsed >= 0 && elapsed <= span) {
        for (const at of this.plan.accents) {
          const t0 = at * span;
          const local = elapsed - t0;
          if (local >= -60 && local <= 400) {
            const env = local < 0 ? 0 : Math.sin(clamp01(local / 400) * Math.PI);
            pose.head += (8 / 3.4) * env;
          }
        }
      }
    }

    return { pose: pose as Partial<Pose>, action, speaking: this.speaking };
  }
}
