// 戏台氛围层：整台背景（空戏台底板）+ 朝代幕上景片 + 幕后灯光
// 底板与幕面都来自 AI 出图，这里只负责「按朝代选景」和「把景片压进幕布里」。

export type StageScene = {
  slug: string;
  label: string;
  scrim: string;
};

const PLATE_URL = "/echo/assets/stages/plate-front.jpg";

/** 朝代 → 景片；顺序即优先级（隋末唐初要落在唐上，先秦材料归商楚） */
const ERA_RULES: Array<[RegExp, string]> = [
  [/新石器|仰韶|龙山|马家窑|商|殷/, "shang"],
  [/西周|春秋|战国|东周|楚/, "chu"],
  [/秦/, "qin"],
  [/汉/, "han"],
  [/魏晋|南北朝|隋|唐|武周/, "tang"],
  [/宋|辽|金/, "song"],
  [/元|明|清/, "qing"],
];

const LABELS: Record<string, string> = {
  shang: "商",
  chu: "楚",
  qin: "秦",
  han: "汉",
  tang: "唐",
  song: "宋",
  qing: "清",
};

const FALLBACK = "tang";

export function scrimUrl(slug: string): string {
  return `/echo/assets/stages/scrim-${LABELS[slug] ? slug : FALLBACK}.jpg`;
}

export function toScrimSlug(era: string): string | null {
  const text = (era ?? "").trim();
  if (!text) return null;
  for (const [pattern, slug] of ERA_RULES) {
    if (pattern.test(text)) return slug;
  }
  return null;
}

/**
 * 选景优先级：文物所属朝代 → 甲（主讲）→ 乙。
 * 这样「秦始皇 × 李白 讲秦代青铜器」会落到秦，而不是随机一个唐代。
 */
export function resolveStageScene(eras: Array<string | undefined | null>): StageScene {
  let slug: string | null = null;
  for (const era of eras) {
    slug = toScrimSlug(era ?? "");
    if (slug) break;
  }
  const picked = slug ?? FALLBACK;
  return { slug: picked, label: LABELS[picked] ?? "唐", scrim: scrimUrl(picked) };
}

export function plateUrl(): string {
  return PLATE_URL;
}
