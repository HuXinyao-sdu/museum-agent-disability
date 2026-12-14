/**
 * 2D 骨骼驱动皮影影人
 * ------------------------------------------------------------------
 * 用分层 SVG 部件 + 枢轴关节 + 动作曲线，让展厅「历史小剧场」的影人
 * 从静态剪影变成可动表演。零显存、零依赖，动作确定可复现。
 *
 * 骨架（自下而上）：
 *   root（脚下：整体平移 / 倾斜 / 左右翻转）
 *     └ hem（下摆，绕腰摆）
 *     └ spine（腰，前倾后仰）
 *          ├ farArm（远侧大臂）→ farFore（远侧小臂 + 手）
 *          ├ torso（袍身 + 腰带 + 领口）
 *          ├ head（头：转颈 + 转头）
 *          └ nearArm（近侧大臂）→ nearFore（近侧小臂 + 手 + 道具）
 *
 * 动作是「关节角度随时间的关键帧曲线」，播放时与待机呼吸叠加；
 * 说话触发动作、说完自动回落，字幕与 TTS 链路完全不动。
 */

export type PuppetRole = "emperor" | "scholar" | "warrior" | "lady" | "monk";
export type PuppetSide = "left" | "right";

import { puppetTexUrl, resolvePuppetSkin, type PuppetSkin } from "./puppetSkins";

type PoseKey =
  | "rootX"
  | "rootY"
  | "lean"
  | "bend"
  | "head"
  | "headTurn"
  | "hem"
  | "nearUpper"
  | "nearElbow"
  | "farUpper"
  | "farElbow";

type Pose = Record<PoseKey, number>;

const emptyPose = (): Pose => ({
  rootX: 0,
  rootY: 0,
  lean: 0,
  bend: 0,
  head: 0,
  headTurn: 0,
  hem: 0,
  nearUpper: 0,
  nearElbow: 0,
  farUpper: 0,
  farElbow: 0,
});

interface Clip {
  dur: number;
  keys: Array<{ at: number; pose: Partial<Pose> }>;
}

const clip = (dur: number, keys: Array<[number, Partial<Pose>]>): Clip => ({
  dur,
  keys: keys.map(([at, pose]) => ({ at, pose })),
});

/* ------------------------------------------------------------------ */
/* 动作库：每个动作是一组关节角度随时间的曲线                          */
/* 角度约定：绕枢轴顺时针为正；手臂 0 = 自然下垂，负值 = 向前抬起      */
/* ------------------------------------------------------------------ */

const CLIPS = {
  // 作揖 / 拱手：躬身、双手在胸前合拢
  bow: clip(1500, [
    [0, {}],
    [0.32, { bend: 8.5, head: 3.5, nearUpper: -40, nearElbow: -66, farUpper: -32, farElbow: -58, rootY: 1.5, hem: -1.5 }],
    [0.62, { bend: 7.5, head: 3, nearUpper: -37, nearElbow: -63, farUpper: -30, farElbow: -55, rootY: 1.5, hem: -1.5 }],
    [1, {}],
  ]),
  // 抬手指引：一臂前伸指向侧前方
  point: clip(1400, [
    [0, {}],
    [0.28, { nearUpper: -52, nearElbow: -14, bend: -2.5, head: -3, headTurn: 3, rootY: -1 }],
    [0.72, { nearUpper: -49, nearElbow: -17, bend: -2.5, head: -3, headTurn: 2.5, rootY: -1 }],
    [1, {}],
  ]),
  // 点头：认可
  nod: clip(1000, [
    [0, {}],
    [0.25, { head: 9, bend: 3 }],
    [0.45, { head: -3, bend: 0 }],
    [0.68, { head: 6, bend: 2 }],
    [1, {}],
  ]),
  // 摇头：置疑
  shakeHead: clip(1200, [
    [0, {}],
    [0.2, { headTurn: -9, head: 2 }],
    [0.42, { headTurn: 8, head: 2 }],
    [0.64, { headTurn: -6, head: 1 }],
    [0.82, { headTurn: 4, head: 1 }],
    [1, {}],
  ]),
  // 抚胸：自陈身份
  chest: clip(1400, [
    [0, {}],
    [0.3, { nearUpper: -22, nearElbow: -78, bend: 4, head: 4 }],
    [0.7, { nearUpper: -20, nearElbow: -76, bend: 4, head: 3 }],
    [1, {}],
  ]),
  // 抬手一惊：情绪拔高
  raise: clip(1000, [
    [0, {}],
    [0.24, { nearUpper: -72, nearElbow: -20, farUpper: -26, farElbow: -36, bend: -5, head: -6, rootY: -2.5, hem: 2 }],
    [0.5, { nearUpper: -69, nearElbow: -22, farUpper: -24, farElbow: -34, bend: -4.5, head: -5, rootY: -2.5, hem: 1.6 }],
    [1, {}],
  ]),
  // 长叹：垂首、塌肩
  sigh: clip(1800, [
    [0, {}],
    [0.35, { bend: 6, head: 10, nearUpper: 5, nearElbow: -8, farUpper: 4, farElbow: -6, rootY: 2 }],
    [0.7, { bend: 5, head: 8.5, nearUpper: 4, nearElbow: -7, farUpper: 3, farElbow: -5, rootY: 2 }],
    [1, {}],
  ]),
  // 亮相：身段一展
  reveal: clip(1300, [
    [0, {}],
    [0.3, { nearUpper: -74, nearElbow: -8, farUpper: 12, farElbow: -6, bend: -5, head: -7, headTurn: 4, lean: -2.5, hem: 3 }],
    [0.58, { nearUpper: -71, nearElbow: -10, farUpper: 11, farElbow: -5, bend: -4.5, head: -6, headTurn: 3.5, lean: -2, hem: 2.4 }],
    [1, {}],
  ]),
} as const;

type ActionName = keyof typeof CLIPS;

/* ------------------------------------------------------------------ */
/* 台词 → 动作：按语义关键词挑动作，同类轮换避免重复                    */
/* ------------------------------------------------------------------ */

const ACTION_RULES: Array<{ test: RegExp; actions: ActionName[] }> = [
  { test: /大胆|放肆|岂有此理|不可|住口|惊|怒|竟敢/, actions: ["raise"] },
  { test: /请|愿|恳|敢问|劳烦|烦请|恭|赐教|请教/, actions: ["bow"] },
  { test: /看|观|此物|这件|那件|方向|位置|何处|哪里|这边|那边/, actions: ["point"] },
  { test: /叹|惜|哀|悲|遗憾|可惜|奈何/, actions: ["sigh"] },
  { test: /难道|莫非|焉能|岂|何曾|未曾/, actions: ["shakeHead"] },
  { test: /吾乃|在下|臣|本人|我|余|吾/, actions: ["chest"] },
  { test: /善|妙|好|正是|确实|不错|然也|对的|诚然/, actions: ["nod"] },
];

const FALLBACK_ACTIONS: ActionName[] = ["nod", "chest", "point", "sigh"];

/** 为一句台词挑一个动作 */
export function pickAction(text: string, seed: number): ActionName {
  for (const rule of ACTION_RULES) {
    if (rule.test.test(text)) {
      return rule.actions[seed % rule.actions.length];
    }
  }
  return FALLBACK_ACTIONS[seed % FALLBACK_ACTIONS.length];
}

/* ------------------------------------------------------------------ */
/* 角色 → 造型：五套行当，靠冠帽、衣摆、道具、配色区分                  */
/* ------------------------------------------------------------------ */

export function resolvePuppetRole(text: string): PuppetRole {
  if (/玄奘|鉴真|达摩|僧|和尚|法师/.test(text)) return "monk";
  if (/武则天|慈禧|昭君|贵妃|西施|貂蝉|李清照|妇好|女/.test(text)) return "lady";
  if (/项羽|关羽|张飞|岳飞|韩信|李广|卫青|霍去病|秦琼|辛弃疾|将军|帅|武将/.test(text)) return "warrior";
  if (/秦始皇|汉武|唐太宗|宋太祖|成吉思汗|忽必烈|朱元璋|康熙|乾隆|帝|王|皇/.test(text)) return "emperor";
  return "scholar";
}

const THEMES: Record<PuppetRole, { accent: string; robe: string; deep: string; prop: string }> = {
  emperor: { accent: "#c08b34", robe: "#3c2514", deep: "#291709", prop: "hu" },
  scholar: { accent: "#5a7a5c", robe: "#3b2515", deep: "#27160a", prop: "fan" },
  warrior: { accent: "#a8452f", robe: "#38210f", deep: "#241306", prop: "spear" },
  lady: { accent: "#ad5072", robe: "#3e2418", deep: "#281509", prop: "moonfan" },
  monk: { accent: "#96743a", robe: "#3f2b16", deep: "#291a0b", prop: "staff" },
};

const HOLE = "#f2dcaa"; // 镂空透光色
const INK = "#180f06"; // 影人描边

/* ------------------------------------------------------------------ */
/* SVG 组装                                                            */
/* ------------------------------------------------------------------ */

interface PartCtx {
  uid: string;
  role: PuppetRole;
  theme: (typeof THEMES)[PuppetRole];
  skin: PuppetSkin | null;
}

function headwear(ctx: PartCtx): string {
  const { role, theme } = ctx;
  if (role === "emperor") {
    return `
      <g class="pp-wear">
        <rect x="-11.5" y="-247" width="23" height="13" rx="2.5" fill="${theme.deep}" stroke="${INK}" stroke-width=".9"/>
        <rect x="-20" y="-256" width="40" height="6" rx="2" fill="${theme.deep}" stroke="${INK}" stroke-width=".9"/>
        <rect x="-20" y="-254.2" width="40" height="2" fill="${theme.accent}" opacity=".9"/>
        <g stroke="${HOLE}" stroke-width=".7" opacity=".6">
          <path d="M-13,-250 V-241"/><path d="M-5,-250 V-242"/><path d="M3,-250 V-241"/>
        </g>
        <circle cx="-13" cy="-250" r="1.2" fill="${theme.accent}"/>
        <circle cx="-5" cy="-250" r="1.2" fill="${theme.accent}"/>
        <circle cx="3" cy="-250" r="1.2" fill="${theme.accent}"/>
      </g>`;
  }
  if (role === "scholar") {
    return `
      <g class="pp-wear">
        <path d="M-12.5,-236 C-12.5,-249 12.5,-249 12.5,-236 L12.5,-230 L-12.5,-230 Z"
              fill="${theme.deep}" stroke="${INK}" stroke-width=".9"/>
        <path d="M-11,-244 C-20,-243 -23,-237 -24,-230 C-17,-232 -13,-235 -9,-239 Z"
              fill="${theme.deep}" stroke="${INK}" stroke-width=".8"/>
        <path d="M11,-244 C18,-242 20,-237 21,-231 C16,-233 12,-236 9,-240 Z"
              fill="${theme.deep}" stroke="${INK}" stroke-width=".8"/>
        <path d="M-12.5,-233 H12.5" stroke="${theme.accent}" stroke-width="1.8" opacity=".9"/>
      </g>`;
  }
  if (role === "warrior") {
    return `
      <g class="pp-wear">
        <path d="M-13,-231 C-13,-250 13,-250 13,-231 Z" fill="${theme.deep}" stroke="${INK}" stroke-width=".9"/>
        <path d="M-13,-233 C-15,-241 -15,-245 -14,-249 C-9,-244 -9,-238 -9,-232 Z" fill="${theme.accent}" opacity=".92"/>
        <path d="M13,-233 C15,-241 15,-245 14,-249 C9,-244 9,-238 9,-232 Z" fill="${theme.accent}" opacity=".92"/>
        <path d="M0,-247 C2.5,-257 -3,-262 -8,-264 C1,-262 7,-256 5,-247 Z" fill="${theme.accent}"/>
        <circle cx="0" cy="-236" r="3" fill="${theme.accent}"/>
        <path d="M-13,-231 q 13,4 26,0" stroke="${INK}" stroke-width=".7" fill="none" opacity=".6"/>
      </g>`;
  }
  if (role === "lady") {
    return `
      <g class="pp-wear">
        <circle cx="-1" cy="-243" r="10.5" fill="${theme.deep}" stroke="${INK}" stroke-width=".9"/>
        <circle cx="-11" cy="-237" r="6.2" fill="${theme.deep}" stroke="${INK}" stroke-width=".8"/>
        <circle cx="8" cy="-239" r="5" fill="${theme.deep}" stroke="${INK}" stroke-width=".8"/>
        <circle cx="4" cy="-250" r="1.9" fill="${theme.accent}"/>
        <circle cx="-7" cy="-252" r="1.4" fill="${theme.accent}"/>
        <path d="M-12,-231 q 5,-4 10,-2" stroke="${theme.accent}" stroke-width="1.3" fill="none" opacity=".9"/>
      </g>`;
  }
  return `
      <g class="pp-wear">
        <path d="M-12,-231 C-12,-245 12,-245 12,-231 Z" fill="${theme.deep}" stroke="${INK}" stroke-width=".9"/>
        <path d="M-12,-232 H12" stroke="${theme.accent}" stroke-width="1.6" opacity=".85"/>
        <circle cx="0" cy="-244" r="2" fill="${theme.accent}" opacity=".9"/>
      </g>`;
}

function prop(ctx: PartCtx): string {
  const { theme, role } = ctx;
  if (role === "warrior") {
    return `
      <g class="pp-prop">
        <rect x="-1" y="-52" width="2" height="82" rx="1" fill="#6d4a22" stroke="${INK}" stroke-width=".4"/>
        <path d="M0,-60 L3.6,-49 L-3.6,-49 Z" fill="${theme.accent}" stroke="${INK}" stroke-width=".5"/>
        <path d="M-2.6,-49 q 2.6,-2 5.2,0" stroke="${INK}" stroke-width=".7" fill="none"/>
      </g>`;
  }
  if (role === "scholar") {
    return `
      <g class="pp-prop" transform="translate(0,26) rotate(20) scale(.8)">
        <path d="M0,0 L16,-12 A16,16 0 0,1 18,3 Z" fill="${theme.accent}" opacity=".92" stroke="${INK}" stroke-width=".5"/>
        <g stroke="${INK}" stroke-width=".55" opacity=".5">
          <path d="M0,0 L17,-9"/><path d="M0,0 L18,-2"/>
        </g>
      </g>`;
  }
  if (role === "lady") {
    return `
      <g class="pp-prop">
        <rect x="0" y="18" width="1.8" height="16" fill="#6d4a22"/>
        <circle cx="1" cy="11" r="8" fill="${theme.accent}" opacity=".95" stroke="${INK}" stroke-width=".6"/>
        <circle cx="1" cy="11" r="3.6" fill="none" stroke="${HOLE}" stroke-width=".7" opacity=".6"/>
      </g>`;
  }
  if (role === "emperor") {
    return `
      <g class="pp-prop">
        <rect x="1.5" y="6" width="4.6" height="21" rx="1" fill="${theme.accent}" opacity=".95" stroke="${INK}" stroke-width=".5"/>
        <path d="M1.5,8 h4.6" stroke="${HOLE}" stroke-width=".6" opacity=".5"/>
      </g>`;
  }
  return `
      <g class="pp-prop">
        <rect x="-1" y="-38" width="2" height="68" rx="1" fill="#6d4a22"/>
        <circle cx="0" cy="-41" r="4.6" fill="none" stroke="${theme.accent}" stroke-width="1.7"/>
      </g>`;
}

/** 组装一只影人（一律朝 +x 绘制；右侧人物由根节点横向翻转） */
function buildSvg(ctx: PartCtx): string {
  const { uid, theme, role } = ctx;

  // 上衣：斜肩、收腰（在腰处闭合，不含裙摆）
  const torso =
    "M-24,-186 C-26,-176 -24,-160 -20,-144 L-16,-126 L-15,-112 L15,-112 " +
    "L16,-126 L20,-144 C24,-160 26,-176 24,-186 C16,-191 -16,-191 -24,-186 Z";
  // 裙摆：挂在胯上，只做微摆，不随上身弯腰
  const skirt =
    "M-15,-116 L15,-116 C24,-80 32,-36 34,-2 L-34,-2 C-32,-36 -24,-80 -15,-116 Z";
  // 大袖：上窄下宽，垂到胯
  const sleeve = "M-7,2 C-14,8 -16,22 -13,36 C-6,39 6,39 10,35 C8,22 8,10 8,2 Z";
  const arm = "M-6.5,2 C-7.5,12 -6.5,22 -5,30 L4,30 C6,22 6,12 5,2 Z";
  const fore = "M-4.5,0 C-4.8,8 -4,16 -3.6,22 L3.6,22 C4,16 4.4,8 4.2,0 Z";
  const hand = "M-4,21 C-2,24 3,24 5,21 L5.5,27 C2,29 -2,29 -4.5,27 Z";

  return `
<svg class="pp-svg" viewBox="27 -6 76 264" preserveAspectRatio="xMidYMax meet" aria-hidden="true" style="width:100%;height:100%;display:block">
  <defs>
    <pattern id="pp-lat-${uid}" width="6" height="6" patternUnits="userSpaceOnUse">
      <path d="M0 3 L3 0 L6 3 L3 6 Z" fill="none" stroke="${HOLE}" stroke-width=".4" opacity=".45"/>
    </pattern>
    <clipPath id="pp-clip-${uid}"><path d="${torso}"/></clipPath>
    <clipPath id="pp-clip-skirt-${uid}"><path d="${skirt}"/></clipPath>
  </defs>

  <g class="pp-root">
    <!-- 靴（下摆下露出的足尖） -->
    <g class="pp-feet">
      <path d="M-21,-9 q 7,-4 14,0 q 1,3 -1,6 h -13 z" fill="#201206"/>
      <path d="M5,-9 q 8,-4 15,0 q 1,3 -1,6 h -14 z" fill="#2a1809"/>
    </g>

    <!-- 裙摆（挂在胯上，只做微摆） -->
    <g class="pp-skirt">
      <path d="${skirt}" fill="${theme.deep}" stroke="${INK}" stroke-width=".9"/>
      <g clip-path="url(#pp-clip-skirt-${uid})">
        <rect x="-36" y="-120" width="72" height="120" fill="url(#pp-lat-${uid})" opacity=".14"/>
        ${ctx.skin ? `<image href="${puppetTexUrl(ctx.skin, "skirt")}" x="-36" y="-118" width="72" height="116" preserveAspectRatio="xMidYMid slice" opacity=".66" style="mix-blend-mode:screen"/>` : ""}
      </g>
      <path d="M-23,-6 q 4,3 8,0 q 4,3 8,0 q 4,3 8,0 q 4,3 8,0" stroke="${HOLE}" stroke-width=".7"
            fill="none" opacity=".33"/>
      <path d="M-13,-14 L-6,-112 M0,-16 L0,-114 M13,-14 L7,-112" stroke="${HOLE}" stroke-width=".4" opacity=".16"/>
      <path d="M-15,-114 L15,-114" stroke="${theme.accent}" stroke-width="1.4" opacity=".5"/>
    </g>

    <g class="pp-spine">
      <!-- 远侧臂（压在袍身之后） -->
      <g class="pp-far-arm">
        <path d="${sleeve}" fill="${theme.deep}" stroke="${INK}" stroke-width=".7" opacity=".96"/>
        <path d="${arm}" fill="#291709" stroke="${INK}" stroke-width=".6"/>
        <g class="pp-far-fore">
          <path d="${fore}" fill="#291709" stroke="${INK}" stroke-width=".6"/>
          <path d="${hand}" fill="#291709" stroke="${INK}" stroke-width=".55"/>
          <circle class="pp-rivet" cx="0" cy="0" r="2" fill="${theme.accent}" stroke="${INK}" stroke-width=".55"/>
        </g>
        <circle class="pp-rivet" cx="0" cy="0" r="2.2" fill="${theme.accent}" stroke="${INK}" stroke-width=".55"/>
      </g>

      <!-- 袍身 -->
      <g class="pp-torso">
        <path d="${torso}" fill="${theme.robe}" stroke="${INK}" stroke-width="1.1"/>
        <ellipse cx="-21.5" cy="-183" rx="5.4" ry="6" fill="${theme.robe}" stroke="${INK}" stroke-width=".8"/>
        <ellipse cx="21.5" cy="-183" rx="5.4" ry="6" fill="${theme.robe}" stroke="${INK}" stroke-width=".8"/>
        <g clip-path="url(#pp-clip-${uid})">
          <rect x="-36" y="-192" width="72" height="192" fill="url(#pp-lat-${uid})" opacity=".17"/>
          ${ctx.skin ? `<image href="${puppetTexUrl(ctx.skin, "torso")}" x="-36" y="-193" width="72" height="84" preserveAspectRatio="xMidYMid slice" opacity=".6" style="mix-blend-mode:screen"/>` : ""}
        </g>
        <!-- 交领 -->
        <path d="M-21,-186 L-1,-142 M21,-186 L1,-142" stroke="${HOLE}" stroke-width="1.2" fill="none" opacity=".38"/>
        <!-- 腰带 -->
        <path d="M-16.5,-124 L16.5,-124 L16.5,-113 L-16.5,-113 Z" fill="${theme.accent}" opacity=".95" stroke="${INK}" stroke-width=".6"/>
        <circle cx="0" cy="-118.5" r="2.4" fill="none" stroke="${HOLE}" stroke-width=".8" opacity=".6"/>
        <circle class="pp-rivet" cx="0" cy="-118" r="1.8" fill="${theme.accent}" stroke="${INK}" stroke-width=".5"/>
        ${role === "lady" ? `<path d="M-19,-184 C-27,-158 -30,-124 -28,-92 C-22,-110 -21,-146 -16,-176 Z" fill="${theme.accent}" opacity=".32"/>
        <path d="M19,-184 C28,-158 27,-124 22,-96 C21,-114 20,-146 15,-174 Z" fill="${theme.accent}" opacity=".26"/>` : ""}
        ${role === "monk" ? `<g fill="none" stroke="${theme.accent}" stroke-width="1.2" opacity=".85">
          <circle cx="-9" cy="-176" r="1"/><circle cx="-5.5" cy="-172" r="1"/><circle cx="-1.5" cy="-169" r="1"/>
          <circle cx="2.5" cy="-168" r="1"/><circle cx="6.5" cy="-170" r="1"/><circle cx="10" cy="-173" r="1"/></g>` : ""}
      </g>

      <!-- 头 -->
      <g class="pp-head">
        <g transform="translate(0,7)">
        <path d="M-5.5,-196 h11 v13 h-11 Z" fill="${theme.deep}"/>
        <path d="M-9,-221 C-10,-230 -4,-234 1,-233 C7,-232 11,-227 12,-221
                 L15,-213 L12,-210 C13.5,-207 12,-204 9.5,-203 C7,-201.5 3,-199 -1,-200
                 C-5,-201 -7.5,-206 -9,-213 Z"
              fill="#4c3019" stroke="${INK}" stroke-width="1"/>
        <circle cx="-4" cy="-215" r="2.8" fill="#3d2614" stroke="${INK}" stroke-width=".6"/>
        <path d="M4.5,-220 q 4,-1.5 6.4,1" stroke="${HOLE}" stroke-width="1.2" fill="none" opacity=".9"/>
        <path d="M4,-224.5 q 4,-1.2 6.6,.2" stroke="${INK}" stroke-width="1" fill="none" opacity=".6"/>
        <path d="M8,-206 q 3,1.3 4.4,-.1" stroke="${HOLE}" stroke-width=".9" fill="none" opacity=".6"/>
        ${role === "lady" ? "" : `<path d="M2,-203 C6,-196 7,-187 5,-178 C3,-174 .5,-176 -.5,-181
                 C-1.5,-189 0,-198 2,-203 Z" fill="#241407" opacity=".95"/>`}
        ${headwear(ctx)}
        </g>
      </g>

      <!-- 近侧臂（前景） -->
      <g class="pp-near-arm">
        <path d="${sleeve}" fill="${theme.deep}" stroke="${INK}" stroke-width=".7"/>
        <path d="${arm}" fill="${theme.robe}" stroke="${INK}" stroke-width=".6"/>
        <path d="M-6,26 C-2,29 3,29 6,26" stroke="${HOLE}" stroke-width=".6" fill="none" opacity=".3"/>
        <g class="pp-near-fore">
          <path d="${fore}" fill="${theme.robe}" stroke="${INK}" stroke-width=".6"/>
          <path d="${hand}" fill="#4c3019" stroke="${INK}" stroke-width=".55"/>
          ${prop(ctx)}
          <circle class="pp-rivet" cx="0" cy="0" r="2" fill="${theme.accent}" stroke="${INK}" stroke-width=".55"/>
        </g>
        <circle class="pp-rivet" cx="0" cy="0" r="2.2" fill="${theme.accent}" stroke="${INK}" stroke-width=".55"/>
      </g>

      <circle class="pp-rivet" cx="0" cy="-196" r="2" fill="${theme.accent}" stroke="${INK}" stroke-width=".55"/>
    </g>
  </g>
</svg>`;
}

/* ------------------------------------------------------------------ */
/* 播放器                                                              */
/* ------------------------------------------------------------------ */

const smooth = (t: number): number => t * t * (3 - 2 * t);

function sampleClip(action: Clip, elapsed: number): Partial<Pose> {
  const t = Math.min(1, Math.max(0, elapsed / action.dur));
  const keys = action.keys;
  let a = keys[0];
  let b = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i].at && t <= keys[i + 1].at) {
      a = keys[i];
      b = keys[i + 1];
      break;
    }
  }
  const span = b.at - a.at || 1;
  const local = smooth(Math.min(1, Math.max(0, (t - a.at) / span)));
  const out: Partial<Pose> = {};
  (Object.keys(emptyPose()) as PoseKey[]).forEach((k) => {
    const av = a.pose[k] ?? 0;
    const bv = b.pose[k] ?? 0;
    out[k] = av + (bv - av) * local;
  });
  return out;
}

export interface ShadowPuppetOptions {
  name: string;
  roleText: string; // 身份 / 性格等文本，用于判定行当
  side: PuppetSide;
  heightRatio?: number; // 0~1，区分高矮
}

export interface ShadowPuppetHandle {
  el: HTMLDivElement;
  /** 说一句台词：挑一个动作（台词里的〔act:x〕标记会被解析成句内微动作） */
  speak(text: string): void;
  /** 配音真开口那一刻起演，避免动作抢在声音前面（矢量影人不支持，可选） */
  start?(leadMs?: number): void;
  /** 云端语音拿到真实时长后重排动作（矢量影人不支持，可选） */
  retime?(durationMs: number): void;
  /** 语音播放开始/结束，用于叠说话抖动（可选） */
  voice?(on: boolean): void;
  /** 一句说完，动作回落 */
  settle(): void;
  /** 旁白：轻微附和 */
  narrate(): void;
  /** 收场作揖 */
  farewell(): void;
  /** 入场 */
  enter(delay?: number): void;
  /** 退场 */
  leave(): void;
  /** 轮到自己说话：向台中前移半步（矢量影人不支持，可选） */
  takeStage?(): void;
  /** 别人说话：退回本位侧身听（可选） */
  yieldStage?(): void;
  /** 回本位正身（可选） */
  restPose?(): void;
  destroy(): void;
}

const liveRigs = new Set<PuppetRig>();
let tickerId = 0;

function tick(now: number): void {
  liveRigs.forEach((rig) => rig.frame(now));
  tickerId = liveRigs.size > 0 ? requestAnimationFrame(tick) : 0;
}

function ensureTicker(): void {
  if (!tickerId) tickerId = requestAnimationFrame(tick);
}

let instanceCount = 0;

class PuppetRig implements ShadowPuppetHandle {
  el: HTMLDivElement;
  private nodes: {
    root: SVGGElement;
    hem: SVGGElement;
    spine: SVGGElement;
    head: SVGGElement;
    nearArm: SVGGElement;
    nearFore: SVGGElement;
    farArm: SVGGElement;
    farFore: SVGGElement;
  };
  private facing: 1 | -1;
  private avatarSide: PuppetSide;
  private base: Pose = emptyPose();
  private action: { clip: Clip; start: number } | null = null;
  private entry: { start: number; dur: number; from: number; dir: 1 | -1 } | null = null;
  private phase = Math.random() * Math.PI * 2;
  private seed = 0;

  constructor(opts: ShadowPuppetOptions) {
    instanceCount += 1;
    const uid = `p${instanceCount}`;
    const role = resolvePuppetRole(`${opts.name} ${opts.roleText}`);
    // 有定妆图的人物：袍色/描边/点缀按定妆图取色，行当只决定冠帽、道具与动作
    const skin = resolvePuppetSkin(opts.name);
    const theme = skin
      ? { ...THEMES[role], accent: skin.accent, robe: skin.robe, deep: skin.deep }
      : THEMES[role];
    const ctx: PartCtx = { uid, role, theme, skin };

    this.avatarSide = opts.side;
    this.facing = opts.side === "left" ? 1 : -1;

    const wrapper = document.createElement("div");
    wrapper.className = "pp-figure";
    wrapper.dataset.side = opts.side;
    wrapper.style.height = `${Math.round((opts.heightRatio ?? 0.92) * 100)}%`;
    wrapper.style.aspectRatio = "76 / 264";
    wrapper.innerHTML = buildSvg(ctx);
    this.el = wrapper;

    const q = <T extends Element>(sel: string): T => {
      const found = wrapper.querySelector<T>(sel);
      if (!found) throw new Error(`皮影部件缺失: ${sel}`);
      return found;
    };
    this.nodes = {
      root: q<SVGGElement>(".pp-root"),
      hem: q<SVGGElement>(".pp-skirt"),
      spine: q<SVGGElement>(".pp-spine"),
      head: q<SVGGElement>(".pp-head"),
      nearArm: q<SVGGElement>(".pp-near-arm"),
      nearFore: q<SVGGElement>(".pp-near-fore"),
      farArm: q<SVGGElement>(".pp-far-arm"),
      farFore: q<SVGGElement>(".pp-far-fore"),
    };

    liveRigs.add(this);
    ensureTicker();
    this.apply(this.base);
  }

  speak(text: string): void {
    const name = pickAction(text, this.seed);
    this.seed += 1;
    this.action = { clip: CLIPS[name], start: performance.now() };
  }

  settle(): void {
    this.action = null;
  }

  narrate(): void {
    this.action = { clip: CLIPS.nod, start: performance.now() + 120 };
  }

  farewell(): void {
    this.action = { clip: CLIPS.bow, start: performance.now() };
  }

  enter(delay = 0): void {
    const from = this.avatarSide === "left" ? -76 : 76;
    this.entry = { start: performance.now() + delay, dur: 1150, from, dir: 1 };
    this.el.classList.add("pp-enter");
    window.setTimeout(() => this.el.classList.remove("pp-enter"), delay + 1200);
  }

  leave(): void {
    const to = this.avatarSide === "left" ? -90 : 90;
    this.entry = { start: performance.now(), dur: 900, from: to, dir: -1 };
    this.el.classList.add("pp-leave");
  }

  frame(now: number): void {
    const pose = { ...this.base };
    const t = now / 1000 + this.phase;

    // 待机：呼吸 + 微摆 + 袖角轻晃
    pose.bend += Math.sin(t * 1.45) * 0.9;
    pose.head += Math.sin(t * 1.2 + 0.6) * 0.8;
    pose.headTurn += Math.sin(t * 0.7 + 1.4) * 0.7;
    pose.rootY += Math.sin(t * 1.45) * 1.1;
    pose.nearElbow += Math.sin(t * 1.1 + 0.9) * 2.4;
    pose.farElbow += Math.sin(t * 1.0 + 2.1) * 2.0;
    pose.hem += Math.sin(t * 1.3 + 1.2) * 1.2;

    // 动作叠加
    if (this.action) {
      const elapsed = now - this.action.start;
      if (elapsed > this.action.clip.dur) {
        this.action = null;
      } else if (elapsed >= 0) {
        const add = sampleClip(this.action.clip, elapsed);
        (Object.keys(add) as PoseKey[]).forEach((k) => {
          pose[k] += add[k] ?? 0;
        });
      }
    }

    // 入退场位移 + 台步起伏
    let travel = 0;
    if (this.entry) {
      const p = Math.min(1, Math.max(0, (now - this.entry.start) / this.entry.dur));
      if (p >= 1) {
        this.entry = null;
      } else {
        const eased = smooth(p);
        travel = this.entry.dir > 0 ? this.entry.from * (1 - eased) : this.entry.from * eased;
        pose.rootY -= Math.abs(Math.sin(p * Math.PI * 5)) * 2.4;
        pose.hem += Math.sin(p * Math.PI * 5) * 3;
      }
    }
    pose.rootX += travel;

    this.apply(pose);
  }

  private apply(p: Pose): void {
    const f = this.facing;
    const n = (v: number): string => v.toFixed(2);
    this.nodes.root.setAttribute(
      "transform",
      `translate(65,252) scale(${f},1) translate(${n(p.rootX)},${n(p.rootY)}) rotate(${n(p.lean)},0,0)`,
    );
    this.nodes.hem.setAttribute("transform", `rotate(${n(p.hem)},0,-116)`);
    this.nodes.spine.setAttribute("transform", `rotate(${n(p.bend)},0,-112)`);
    this.nodes.head.setAttribute(
      "transform",
      `rotate(${n(p.head)},0,-190) rotate(${n(p.headTurn)},0,-213)`,
    );
    this.nodes.nearArm.setAttribute("transform", `translate(22,-184) rotate(${n(p.nearUpper)})`);
    this.nodes.nearFore.setAttribute("transform", `translate(0,28) rotate(${n(p.nearElbow)})`);
    this.nodes.farArm.setAttribute("transform", `translate(-22,-184) rotate(${n(p.farUpper)})`);
    this.nodes.farFore.setAttribute("transform", `translate(0,28) rotate(${n(p.farElbow)})`);
  }

  destroy(): void {
    liveRigs.delete(this);
    this.el.remove();
  }
}

/** 创建一只可动影人（返回可插入舞台的元素与动作接口） */
export function createShadowPuppet(opts: ShadowPuppetOptions): ShadowPuppetHandle {
  return new PuppetRig(opts);
}










