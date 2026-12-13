// 该文件由 D:\Doubao工作\皮影美术\make_puppet_skins.py 生成，请勿手改。
// 每个历史人物从定妆图里取到的：袍色 / 深色描边 / 亮色点缀 + 袍身与裙摆的纹样小图。

export interface PuppetSkin {
  slug: string;
  robe: string;
  deep: string;
  accent: string;
  palette: string[];
}

export const PUPPET_SKINS: Record<string, PuppetSkin> = {
  "妇好": {
    "slug": "fuhao",
    "robe": "#4a442d",
    "deep": "#34301f",
    "accent": "#cc8f51",
    "palette": [
      "#575035",
      "#9a2d1d",
      "#422214",
      "#cc8f51",
      "#b26236",
      "#777759"
    ]
  },
  "秦始皇": {
    "slug": "qinshihuang",
    "robe": "#2d120c",
    "deep": "#1f0d09",
    "accent": "#f3d396",
    "palette": [
      "#35160f",
      "#5a2919",
      "#82361e",
      "#965b34",
      "#bd7c46",
      "#daa766"
    ]
  },
  "张骞": {
    "slug": "zhangqian",
    "robe": "#2b150c",
    "deep": "#1e0f09",
    "accent": "#db9e66",
    "palette": [
      "#32190f",
      "#423225",
      "#61503f",
      "#603119",
      "#8f512a",
      "#9d7659"
    ]
  },
  "霍去病": {
    "slug": "huoqubing",
    "robe": "#3e3229",
    "deep": "#2b231c",
    "accent": "#eacea6",
    "palette": [
      "#493b30",
      "#655646",
      "#9f3b2d",
      "#99714d",
      "#351c15",
      "#81281c"
    ]
  },
  "屈原": {
    "slug": "quyuan",
    "robe": "#232220",
    "deep": "#181816",
    "accent": "#c6ad86",
    "palette": [
      "#c6ad86",
      "#292826",
      "#8e8e74",
      "#636a58",
      "#ecdac0",
      "#634929"
    ]
  },
  "李白": {
    "slug": "libai",
    "robe": "#755941",
    "deep": "#523e2d",
    "accent": "#c3855a",
    "palette": [
      "#89684c",
      "#cdb499",
      "#694830",
      "#4e1e13",
      "#9a8a76",
      "#eee0ce"
    ]
  },
  "武则天": {
    "slug": "wuzetian",
    "robe": "#7c311d",
    "deep": "#572214",
    "accent": "#913a22",
    "palette": [
      "#913a22",
      "#a36d42",
      "#511d13",
      "#c5986b",
      "#e0bf95",
      "#c57d2d"
    ]
  },
  "秦琼": {
    "slug": "qinqiong",
    "robe": "#623c24",
    "deep": "#452a19",
    "accent": "#e8c69a",
    "palette": [
      "#73462a",
      "#93623d",
      "#341d15",
      "#4d3325",
      "#721e16",
      "#bb865a"
    ]
  },
  "玄奘": {
    "slug": "xuanzang",
    "robe": "#3d2414",
    "deep": "#2b190e",
    "accent": "#d1a472",
    "palette": [
      "#d1a472",
      "#482b18",
      "#bd8345",
      "#a06634",
      "#873f1f",
      "#685b3f"
    ]
  },
  "苏轼": {
    "slug": "sushi",
    "robe": "#6c3d22",
    "deep": "#4b2b18",
    "accent": "#bc7d4b",
    "palette": [
      "#cdb398",
      "#ad9075",
      "#7e4828",
      "#613019",
      "#ebdccb",
      "#8c6649"
    ]
  },
  "李清照": {
    "slug": "liqingzhao",
    "robe": "#241e1e",
    "deep": "#191515",
    "accent": "#997466",
    "palette": [
      "#2b2323",
      "#40383b",
      "#66453a",
      "#786059",
      "#997466",
      "#ad8d86"
    ]
  },
  "辛弃疾": {
    "slug": "xinqiji",
    "robe": "#271f1b",
    "deep": "#1b1613",
    "accent": "#dfb88e",
    "palette": [
      "#2e2520",
      "#3c4341",
      "#b8895f",
      "#7e241a",
      "#7f5f44",
      "#dfb88e"
    ]
  },
  "乾隆": {
    "slug": "qianlong",
    "robe": "#6a421c",
    "deep": "#4a2e13",
    "accent": "#eab845",
    "palette": [
      "#eab845",
      "#b57825",
      "#7c4d21",
      "#452613",
      "#f0debe",
      "#bc976d"
    ]
  }
};

const BY_SLUG: Record<string, PuppetSkin> = {};
Object.values(PUPPET_SKINS).forEach((skin) => { BY_SLUG[skin.slug] = skin; });

/** 按人物名取皮肤；名字不带「」后缀，也允许用 slug 取 */
export function resolvePuppetSkin(text: string): PuppetSkin | null {
  if (!text) return null;
  const clean = text.replace(/[（(].*?[）)]/g, "").trim();
  for (const [name, skin] of Object.entries(PUPPET_SKINS)) {
    if (clean.includes(name)) return skin;
  }
  for (const [slug, skin] of Object.entries(BY_SLUG)) {
    if (clean.toLowerCase() === slug) return skin;
  }
  return null;
}

export function puppetTexUrl(skin: PuppetSkin, part: "torso" | "skirt"): string {
  return `/echo/assets/puppets/tex/${skin.slug}-${part}.jpg`;
}
