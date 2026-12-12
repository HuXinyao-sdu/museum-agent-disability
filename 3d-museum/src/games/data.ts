// 趣味游戏内容数据：五款游戏的题目、通关解锁内容、游戏中心卡片元信息。
// 文物年代/名称尽量复用 worldArtifacts 的口径，保持与图鉴一致。
// 图片统一放在 public/images/games/ 下（清明上河图 / 纹饰特写 / 文物照片），版权归因见 ATTRIBUTION.md。

export type GameMeta = {
  id: string;
  title: string;
  tagline: string;
  glyph: string;
  level: "P0" | "P1" | "P2";
  theme: string;
};

export const GAME_META: GameMeta[] = [
  {
    id: "puzzle3d",
    title: "瓷器 3D 拼图",
    tagline: "把打碎的瓷瓶，按口沿—颈—腹—足底重新拼回。",
    glyph: "瓷",
    level: "P0",
    theme: "瓷韵千年",
  },
  {
    id: "casting",
    title: "青铜铸造还原",
    tagline: "按制范、熔炼、浇筑、打磨，亲历青铜器诞生。",
    glyph: "铸",
    level: "P1",
    theme: "青铜礼乐",
  },
  {
    id: "scroll",
    title: "书画长卷拼接",
    tagline: "把《清明上河图》的画面段落，拼回卷轴的正确顺序。",
    glyph: "卷",
    level: "P1",
    theme: "丹青长卷",
  },
  {
    id: "motif",
    title: "纹饰配对",
    tagline: "把纹饰与器物、寓意一一配对，读懂吉祥密码。",
    glyph: "纹",
    level: "P2",
    theme: "器物纹样",
  },
  {
    id: "timeline",
    title: "年代排序",
    tagline: "把文物放回时间轴的正确朝代，点亮朝代图鉴。",
    glyph: "序",
    level: "P2",
    theme: "千年序列",
  },
];

// ---------- 青铜铸造还原 ----------
// 四步各配一幅统一风格的国风线描插画（内联 SVG，离线自包含）。

const ink = "#5c5140";
const gold = "#b8913a";
const paper = "#efe3c6";

export type CastingStep = { name: string; desc: string; hint: string; art: string };

export const CASTING_STEPS: CastingStep[] = [
  {
    name: "制范",
    desc: "以陶土塑出器物内范与外范",
    hint: "先用陶土做出内外两层的模范",
    art: `<svg viewBox="0 0 120 90" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="制范">
      <rect width="120" height="90" fill="${paper}"/>
      <path d="M28 72 V42 Q28 28 46 28 H74 Q92 28 92 42 V72" fill="none" stroke="${ink}" stroke-width="2.4"/>
      <path d="M50 34 V60 Q50 66 60 66 Q70 66 70 60 V34" fill="none" stroke="${ink}" stroke-width="2.4"/>
      <path d="M60 20 V25 M60 20 L56 24 M60 20 L64 24" fill="none" stroke="${ink}" stroke-width="1.6"/>
      <circle cx="36" cy="50" r="1.4" fill="${ink}"/><circle cx="84" cy="48" r="1.4" fill="${ink}"/>
      <circle cx="40" cy="58" r="1.4" fill="${ink}"/><circle cx="80" cy="56" r="1.4" fill="${ink}"/>
    </svg>`,
  },
  {
    name: "熔炼",
    desc: "铜、锡、铅按比例熔成铜液",
    hint: "把铜、锡、铅按配比加热熔炼",
    art: `<svg viewBox="0 0 120 90" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="熔炼">
      <rect width="120" height="90" fill="${paper}"/>
      <path d="M40 30 H80 V52 Q80 62 60 62 Q40 62 40 52 Z" fill="none" stroke="${ink}" stroke-width="2.4"/>
      <path d="M43 35 H77" stroke="${ink}" stroke-width="1.6"/>
      <path d="M48 62 Q52 70 48 78 M60 62 Q64 73 60 82 M72 62 Q76 70 72 78" fill="none" stroke="${gold}" stroke-width="2.2"/>
      <path d="M52 22 Q56 18 52 14 M64 22 Q68 18 64 14" fill="none" stroke="${ink}" stroke-width="1.5"/>
    </svg>`,
  },
  {
    name: "浇筑",
    desc: "铜液注入范腔，冷却成形",
    hint: "把铜液浇进范的腔体里",
    art: `<svg viewBox="0 0 120 90" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="浇筑">
      <rect width="120" height="90" fill="${paper}"/>
      <path d="M40 74 V62 Q40 54 52 54 H68 Q80 54 80 62 V74" fill="none" stroke="${ink}" stroke-width="2.4"/>
      <path d="M50 20 L70 20 L78 46 L44 46 Z" fill="none" stroke="${ink}" stroke-width="2.4"/>
      <path d="M72 46 Q80 56 60 58" fill="none" stroke="${ink}" stroke-width="2.4"/>
      <circle cx="60" cy="60" r="1.7" fill="${ink}"/>
      <circle cx="54" cy="66" r="1.3" fill="${ink}"/><circle cx="66" cy="66" r="1.3" fill="${ink}"/>
    </svg>`,
  },
  {
    name: "打磨",
    desc: "破范取器，修整打磨纹饰",
    hint: "打碎陶范、取出器物再打磨",
    art: `<svg viewBox="0 0 120 90" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="打磨">
      <rect width="120" height="90" fill="${paper}"/>
      <path d="M50 14 Q60 10 70 14 L68 26 Q60 30 52 26 Z" fill="none" stroke="${ink}" stroke-width="2.2"/>
      <path d="M52 26 Q49 44 52 60 L68 60 Q71 44 68 26" fill="none" stroke="${ink}" stroke-width="2.2"/>
      <path d="M52 60 Q49 70 54 78 L66 78 Q71 70 68 60" fill="none" stroke="${ink}" stroke-width="2.2"/>
      <path d="M56 34 Q58 40 56 46 M62 36 Q64 42 62 48" fill="none" stroke="${gold}" stroke-width="1.8"/>
    </svg>`,
  },
];

export const CASTING_UNLOCK = {
  title: "工艺词条 · 范铸法",
  body: "范铸法：先以陶土制作内范与外范，合范后浇入铜液，待冷却破范取器，再行打磨修整。商周青铜器的绝大多数重器，皆以此法铸成。",
};

// ---------- 书画长卷拼接 ----------
// 换成真实作品《清明上河图》：取全卷五段（自右向左的叙事顺序）。

export type ScrollSegment = { id: string; title: string; line: string; clue: string; img: string };

export const SCROLL_SEGMENTS: ScrollSegment[] = [
  {
    id: "s1",
    title: "城郊晨曦",
    line: "画卷开端，疏林薄雾，几处茅舍小桥，农人赶着驮炭的驴队进城，一派早春的宁静。",
    clue: "画卷的开端，郊野清寂，天色未明",
    img: "/images/games/qingming/seg-1.jpg",
  },
  {
    id: "s2",
    title: "漕运繁忙",
    line: "汴河之上漕船云集，纤夫拉纤、船工撑篙，满载粮货的船只往来如梭。",
    clue: "晨曦之后，河面千帆竞渡",
    img: "/images/games/qingming/seg-2.jpg",
  },
  {
    id: "s3",
    title: "虹桥观景",
    line: "全卷高潮——虹桥飞架汴河，桥上桥下人群喧嚷，一只大船正要过桥，众人呼喊相助。",
    clue: "一座木拱桥飞跨河上，是全卷最热闹处",
    img: "/images/games/qingming/seg-3.jpg",
  },
  {
    id: "s4",
    title: "城楼巍峨",
    line: "高大的城门楼巍然矗立，城下驼队与行人进进出出，城防森严而有序。",
    clue: "高大的城门楼，进出城门的人流",
    img: "/images/games/qingming/seg-4.jpg",
  },
  {
    id: "s5",
    title: "市井喧闹",
    line: "画卷收束，街市商铺林立，酒楼茶肆、肉铺药铺鳞次栉比，行人如织。",
    clue: "画卷收尾，商铺最密集的街市",
    img: "/images/games/qingming/seg-5.jpg",
  },
];

export const SCROLL_TITLE = "清明上河图";

// ---------- 纹饰配对 ----------
// 每条纹饰配一幅真实纹饰特写照片。

export type MotifPair = {
  id: string;
  motif: string; // 纹饰名
  img: string; // 纹饰特写
  artifact: string; // 器物
  meaning: string; // 寓意
};

export const MOTIF_PAIRS: MotifPair[] = [
  { id: "cloud", motif: "云雷纹", img: "/images/games/motifs/yunlei.jpg", artifact: "青铜方彝", meaning: "回环绵延 · 敬天礼神" },
  { id: "lotus", motif: "缠枝莲纹", img: "/images/games/motifs/chanzhilian.jpg", artifact: "景泰蓝瓶炉", meaning: "连绵不绝 · 清雅吉祥" },
  { id: "dragon", motif: "蟠龙纹", img: "/images/games/motifs/panlong.jpg", artifact: "青花龙纹盘", meaning: "皇权威仪 · 祥瑞之兆" },
  { id: "taotie", motif: "兽面纹", img: "/images/games/motifs/taotie.jpg", artifact: "青铜兽面纹觥", meaning: "狰狞威严 · 祭祀通灵" },
];

// ---------- 年代排序 ----------
// 每件文物配一张真实文物照片。

export type TimelineItem = { id: string; artifact: string; dynasty: string; hint: string; img: string };

// 朝代按时间先后排列（index 即正确位置）
export const TIMELINE_ITEMS: TimelineItem[] = [
  { id: "shang", artifact: "青铜兽面纹觥", dynasty: "商", hint: "三千多年前，甲骨与青铜并盛", img: "/images/games/artifacts/gong.jpg" },
  { id: "xizhou", artifact: "青铜方彝", dynasty: "西周", hint: "礼乐制度确立的时代", img: "/images/games/artifacts/fangyi.jpg" },
  { id: "xihan", artifact: "镶嵌博山炉", dynasty: "西汉", hint: "博山炉焚香，仙山缥缈", img: "/images/games/artifacts/boshanlu.jpg" },
  { id: "beiqin", artifact: "宇宙佛", dynasty: "北齐", hint: "石窟造像兴盛的南北朝", img: "/images/games/artifacts/cosmic-buddha.jpg" },
  { id: "qing", artifact: "青花龙纹盘", dynasty: "清", hint: "景德镇青花的鼎盛年代", img: "/images/games/artifacts/dragon-dish.jpg" },
];

// ---------- 瓷器 3D 拼图：通关解锁的深度讲解与瓷片档案 ----------

export const PORCELAIN_INFO = {
  name: "清康熙青花瓷瓶",
  period: "清 · 康熙年间（1662–1722）",
  glaze: "青花（钴蓝料，发色青翠明快，浓淡五色）",
  kiln: "景德镇窑",
  craft: "釉下彩绘，一次性高温烧成",
  shard: {
    title: "瓷片档案",
    body: "在考古中，一片带款识的瓷片，往往就能精确断代一座窑口、还原一段贸易史。你刚刚拼回的这件瓷瓶，正来自景德镇——从一块胎土，到窑火中的一次涅槃，青花在釉下永恒定格。",
  },
};
