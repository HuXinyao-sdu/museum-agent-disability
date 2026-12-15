/**
 * 文物「纹饰讲解 + 假如文物会说话」融合浮层
 *
 * 设计要点：
 * - 只做界面与投影，不碰 three 的相机/控制器；3D 锚点由调用方每帧算好屏幕坐标传进来（screenOf）。
 * - 热区是 HTML 按钮，跟着投影跑，脉冲动画 + 序号，点它不会传给画布，因此不会误触发旋转。
 * - 主题色按文物类别注入 CSS 变量 --ag-main / --ag-soft / --ag-deep / --ag-ink，切换文物时平滑过渡。
 * - 桌面端停靠 3D 区域右侧（由调用方配合相机 setViewOffset 把模型让到左边），窄屏自动变底部抽屉。
 */

export interface GuideSpot {
  name: string;
  /** 位置，如「尊肩四角」 */
  loc?: string;
  /** 寓意 */
  meaning?: string;
  /** 工艺特征 */
  craft?: string;
  /** 补充描述 */
  desc?: string;
}

export interface GuideArt {
  id: string;
  name: string;
  category?: string;
  period?: string;
  desc?: string;
  museum?: string;
  origin?: string;
  /** 单件文物自定义主题色（优先于按类别推断），如 "#3E5C4B" */
  themeColor?: string;
}

export interface ScreenPoint {
  x: number;
  y: number;
  visible: boolean;
}

export type GuideMode = "pattern" | "history";

export interface GuideOptions {
  stage: HTMLElement;
  art: GuideArt;
  spots: GuideSpot[];
  /** 每帧把第 i 个锚点投到 stage 内的像素坐标；不可见时 visible=false */
  screenOf: (i: number) => ScreenPoint | null;
  /** 真正的问答调用（沿用页面原有的 /api/chat 逻辑） */
  ask: (q: string, ctx: { mode: GuideMode; spot: GuideSpot | null }) => Promise<string>;
  /** 浮层开合回调，用于让 3D 让位 */
  onOpenChange?: (open: boolean) => void;
  /** 选中纹饰变化，页面可据此做高亮 */
  onSelect?: (index: number | null) => void;
  /** 停靠模式：面板固定成一列（全屏模态框右侧），标题不可拖动、不显示收起按钮 */
  dock?: boolean;
}

export interface GuideHandle {
  update: () => void;
  open: (mode?: GuideMode) => void;
  close: () => void;
  toggle: () => void;
  select: (index: number | null) => void;
  focusByName: (name: string) => boolean;
  isOpen: () => boolean;
  /** 换宿主容器（详情页预览 ⇄ 全屏模态框），聊天记录与选中态保留 */
  setStage: (el: HTMLElement) => void;
  /** 整体切成停靠模式 / 恢复浮层模式 */
  setDock: (on: boolean) => void;
  destroy: () => void;
}

/* ---------------------------------- 主题 ---------------------------------- */

export interface ThemeSpec {
  key: string;
  label: string;
  main: string;
  soft: string;
  deep: string;
  ink: string;
  /** 器物类别的装饰语汇，浮层顶部会显示 */
  ornament: string;
}

const THEMES: Record<string, ThemeSpec> = {
  bronze: {
    key: "bronze",
    label: "青铜",
    main: "#3E5C4B",
    soft: "#6B8E6E",
    deep: "#1E2E25",
    ink: "#EAF0E4",
    ornament: "饕餮 · 回纹",
  },
  porcelain: {
    key: "porcelain",
    label: "瓷釉",
    main: "#2E5A88",
    soft: "#7FA8C9",
    deep: "#16283D",
    ink: "#EAF2FA",
    ornament: "缠枝 · 青花",
  },
  paper: {
    key: "paper",
    label: "宣纸",
    main: "#C9B48A",
    soft: "#E5D8BC",
    deep: "#3A3226",
    ink: "#F6EFDF",
    ornament: "留白 · 墨韵",
  },
  jade: {
    key: "jade",
    label: "青玉",
    main: "#7BA38C",
    soft: "#AECBB8",
    deep: "#2C463C",
    ink: "#EDF5EE",
    ornament: "谷纹 · 云雷",
  },
  default: {
    key: "default",
    label: "珍藏",
    main: "#C9A961",
    soft: "#E2CB98",
    deep: "#2A2218",
    ink: "#F6EFDF",
    ornament: "华夏 · 珍宝",
  },
};

export function themeOf(category?: string): ThemeSpec {
  const c = category || "";
  if (/青铜|铜器|铜|金银|铁/.test(c)) return THEMES.bronze;
  if (/瓷|陶|珐琅|釉|琉璃/.test(c)) return THEMES.porcelain;
  if (/书|画|卷|典|纸|札|碑帖|织物|丝/.test(c)) return THEMES.paper;
  if (/玉|翡翠|玛瑙|石/.test(c)) return THEMES.jade;
  return THEMES.default;
}

/* ---------------------------------- 样式 ---------------------------------- */

const STYLE_ID = "artifact-guide-style";

const CSS = `
/* 注册自定义属性，切换文物时主题色才能平滑过渡 */
@property --ag-main { syntax:"<color>"; inherits:true; initial-value:#C9A961; }
@property --ag-soft { syntax:"<color>"; inherits:true; initial-value:#E2CB98; }
@property --ag-deep { syntax:"<color>"; inherits:true; initial-value:#2A2218; }
@property --ag-ink  { syntax:"<color>"; inherits:true; initial-value:#F6EFDF; }

.ag-root{
  --ag-main:#C9A961; --ag-soft:#E2CB98; --ag-deep:#2A2218; --ag-ink:#F6EFDF;
  --ag-line: color-mix(in srgb, var(--ag-main) 46%, transparent);
  --ag-line-soft: color-mix(in srgb, var(--ag-main) 22%, transparent);
  --ag-glass: color-mix(in srgb, var(--ag-deep) 72%, transparent);
  position:absolute; inset:0; z-index:12; pointer-events:none;
  font-family:"STZhongsong","KaiTi","SimSun",serif;
  transition:--ag-main .45s ease, --ag-soft .45s ease, --ag-deep .45s ease, --ag-ink .45s ease;
}
.ag-root *{box-sizing:border-box}

/* 标注点 */
.ag-markers{position:absolute; inset:0; pointer-events:none; transition:opacity .3s ease}
.ag-markers.hidden{opacity:0}
.ag-marker{
  position:absolute; left:0; top:0; width:30px; height:30px; margin:-15px 0 0 -15px;
  border-radius:50%; border:1px solid var(--ag-soft); cursor:pointer;
  background: radial-gradient(circle at 34% 30%, color-mix(in srgb,var(--ag-soft) 92%, #fff 8%), var(--ag-main) 72%);
  color:#fff; font-size:13px; line-height:1; display:grid; place-items:center;
  box-shadow:0 4px 14px rgba(0,0,0,.3), 0 0 0 1px color-mix(in srgb,var(--ag-main) 40%, transparent);
  pointer-events:auto; transition:transform .22s cubic-bezier(.22,.9,.24,1), box-shadow .22s, opacity .22s;
  will-change:transform;
}
.ag-marker i{font-style:normal; transform:translateY(.5px); text-shadow:0 1px 2px rgba(0,0,0,.35)}
.ag-marker::before{
  content:""; position:absolute; inset:-6px; border-radius:50%;
  border:1px solid color-mix(in srgb,var(--ag-main) 60%, transparent);
  animation:ag-pulse 2.4s ease-out infinite; pointer-events:none;
}
.ag-marker:hover{transform:scale(1.14)}
.ag-marker.active{
  background: radial-gradient(circle at 34% 30%, #fff, var(--ag-soft) 70%);
  color:var(--ag-deep); box-shadow:0 0 0 5px color-mix(in srgb,var(--ag-main) 30%, transparent), 0 6px 18px rgba(0,0,0,.35);
}
.ag-marker.active::before{animation-duration:1.4s}
.ag-marker.off{opacity:0; pointer-events:none; transform:scale(.6)}
@keyframes ag-pulse{
  0%{transform:scale(.85); opacity:.85}
  70%{transform:scale(1.55); opacity:0}
  100%{transform:scale(1.55); opacity:0}
}
.ag-cluster{
  position:absolute; transform:translate(-50%,-50%); pointer-events:auto; cursor:pointer;
  padding:5px 11px; border-radius:999px; font-size:12px; letter-spacing:.5px;
  color:var(--ag-deep); background:var(--ag-soft); border:1px solid #fff6;
  box-shadow:0 4px 12px rgba(0,0,0,.28);
}

/* 收起态的入口 */
.ag-fab{
  position:absolute; right:12px; top:12px;
  pointer-events:auto; cursor:pointer; display:flex; align-items:center; gap:7px;
  padding:9px 13px; border-radius:10px; border:1px solid var(--ag-line);
  background: color-mix(in srgb, var(--ag-deep) 74%, transparent);
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
  color:var(--ag-ink); font-size:12.5px; letter-spacing:.14em;
  transition:background .3s, color .3s, transform .3s, opacity .3s;
}
.ag-fab:hover{background:color-mix(in srgb,var(--ag-main) 62%, transparent); transform:translateX(-2px)}
.ag-fab b{font-weight:400; font-size:9.5px; opacity:.7; letter-spacing:.12em}
.ag-root.open .ag-fab{opacity:0; pointer-events:none; transform:translateX(10px)}

/* 面板 */
.ag-panel{
  position:absolute; right:8px; top:8px; bottom:8px; width:clamp(224px, 48%, 304px);
  display:flex; flex-direction:column; pointer-events:auto; overflow:hidden;
  border-radius:14px; border:1px solid var(--ag-line);
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--ag-deep) 82%, transparent), color-mix(in srgb, var(--ag-deep) 90%, transparent));
  -webkit-backdrop-filter: blur(16px) saturate(1.1); backdrop-filter: blur(16px) saturate(1.1);
  box-shadow: 0 18px 48px rgba(0,0,0,.42), inset 0 1px 0 color-mix(in srgb,var(--ag-soft) 22%, transparent);
  color: var(--ag-ink);
  opacity:0; transform:translateX(18px) scale(.985); transition:opacity .32s ease, transform .36s cubic-bezier(.22,.9,.24,1);
}
.ag-root.open .ag-panel{opacity:1; transform:none}
.ag-panel::before{
  content:""; position:absolute; inset:6px; border-radius:10px; pointer-events:none;
  border:1px solid color-mix(in srgb,var(--ag-main) 18%, transparent);
}

.ag-head{
  position:relative; display:flex; align-items:center; gap:10px; padding:13px 14px 11px;
  border-bottom:1px solid var(--ag-line-soft); cursor:grab; user-select:none;
}
.ag-head.dragging{cursor:grabbing}
.ag-head h3{margin:0; font-size:14px; letter-spacing:.18em; font-weight:400; color:var(--ag-ink)}
.ag-head h3 em{font-style:normal; color:var(--ag-soft); margin-right:6px}
.ag-head .ag-ornament{
  font-size:10px; letter-spacing:.24em; color:color-mix(in srgb,var(--ag-soft) 78%, transparent);
}
.ag-head-tools{margin-left:auto; display:flex; gap:4px}
.ag-ico{
  width:26px; height:26px; display:grid; place-items:center; border-radius:7px; cursor:pointer;
  border:1px solid transparent; background:transparent; color:color-mix(in srgb,var(--ag-ink) 72%, transparent);
  font-size:13px; transition:.2s;
}
.ag-ico:hover{border-color:var(--ag-line); color:var(--ag-ink); background:color-mix(in srgb,var(--ag-main) 22%, transparent)}
.ag-ico.on{color:var(--ag-deep); background:var(--ag-soft); border-color:var(--ag-soft)}

.ag-modes{display:flex; gap:6px; padding:10px 14px 0}
.ag-mode{
  flex:1; padding:7px 0; font-family:inherit; font-size:12.5px; letter-spacing:.12em; cursor:pointer;
  border-radius:8px; border:1px solid var(--ag-line-soft); background:transparent;
  color:color-mix(in srgb,var(--ag-ink) 66%, transparent); transition:.24s;
}
.ag-mode:hover{color:var(--ag-ink); border-color:var(--ag-line)}
.ag-mode.on{
  color:var(--ag-deep); background:linear-gradient(160deg, var(--ag-soft), var(--ag-main));
  border-color:transparent; box-shadow:0 6px 16px color-mix(in srgb,var(--ag-main) 35%, transparent);
}

.ag-body{flex:1; min-height:0; overflow-y:auto; padding:10px 12px 6px; display:flex; flex-direction:column; gap:8px}
.ag-body::-webkit-scrollbar{width:6px}
.ag-body::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--ag-main) 45%, transparent); border-radius:99px}

.ag-index{display:flex; gap:6px; padding:9px 12px 0; flex:0 0 auto; overflow-x:auto; scrollbar-width:none}
.ag-index::-webkit-scrollbar{display:none}
.ag-idx{
  flex:0 0 auto; white-space:nowrap;
  display:inline-flex; align-items:center; gap:5px; padding:5px 9px; border-radius:999px; cursor:pointer;
  font-family:inherit; font-size:11.5px; letter-spacing:.06em;
  border:1px solid var(--ag-line-soft); background:transparent;
  color:color-mix(in srgb,var(--ag-ink) 72%, transparent); transition:.22s;
}
.ag-idx b{font-weight:500; color:var(--ag-soft)}
.ag-idx:hover{border-color:var(--ag-line); color:var(--ag-ink)}
.ag-idx.on{border-color:transparent; background:color-mix(in srgb,var(--ag-main) 72%, transparent); color:#fff}

.ag-detail{
  border-radius:10px; border:1px solid var(--ag-line-soft); padding:9px 10px;
  background:linear-gradient(160deg, color-mix(in srgb,var(--ag-main) 26%, transparent), transparent 62%);
}
.ag-detail h4{margin:0 0 2px; font-size:13.5px; letter-spacing:.12em; font-weight:400; color:var(--ag-ink)}
.ag-detail .ag-k{font-size:10px; letter-spacing:.14em; color:color-mix(in srgb,var(--ag-soft) 88%, transparent); margin-bottom:6px}
.ag-row{display:flex; gap:7px; font-size:11.8px; line-height:1.72; margin-top:3px}
.ag-row span{
  flex:0 0 36px; color:color-mix(in srgb,var(--ag-soft) 85%, transparent); letter-spacing:.1em; font-size:10.5px; padding-top:1px;
}
.ag-row p{margin:0; color:color-mix(in srgb,var(--ag-ink) 88%, transparent); display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden}

.ag-chat{display:flex; flex-direction:column; gap:9px; flex:0 0 auto}
.ag-msg{display:flex; gap:8px; align-items:flex-start; animation:ag-in .28s ease both}
.ag-msg .av{
  flex:0 0 24px; width:24px; height:24px; border-radius:50%; display:grid; place-items:center;
  font-size:11px; background:color-mix(in srgb,var(--ag-main) 55%, transparent); color:#fff;
  border:1px solid color-mix(in srgb,var(--ag-soft) 45%, transparent);
}
.ag-msg .bub{
  max-width:88%; padding:8px 11px; border-radius:10px; font-size:12.8px; line-height:1.85;
  background:color-mix(in srgb,var(--ag-main) 20%, transparent);
  border:1px solid var(--ag-line-soft); color:var(--ag-ink); white-space:pre-wrap; word-break:break-word;
}
.ag-msg.me{flex-direction:row-reverse}
.ag-msg.me .av{background:color-mix(in srgb,var(--ag-soft) 60%, transparent); color:var(--ag-deep)}
.ag-msg.me .bub{background:color-mix(in srgb,var(--ag-soft) 16%, transparent)}
.ag-msg.sys .bub{background:transparent; border-style:dashed; color:color-mix(in srgb,var(--ag-ink) 60%, transparent); font-size:11.5px}
.ag-ref{
  display:inline; font:inherit; color:var(--ag-soft); background:none; border:none; padding:0 1px; cursor:pointer;
  border-bottom:1px dashed color-mix(in srgb,var(--ag-soft) 70%, transparent);
}
.ag-ref:hover{color:#fff; border-bottom-color:#fff}
.ag-typing{display:inline-flex; gap:3px; align-items:center}
.ag-typing i{width:5px; height:5px; border-radius:50%; background:var(--ag-soft); animation:ag-blink 1.1s infinite}
.ag-typing i:nth-child(2){animation-delay:.16s}
.ag-typing i:nth-child(3){animation-delay:.32s}
@keyframes ag-blink{0%,80%,100%{opacity:.25; transform:translateY(0)}40%{opacity:1; transform:translateY(-2px)}}
@keyframes ag-in{from{opacity:0; transform:translateY(6px)}to{opacity:1; transform:none}}

.ag-chips{display:flex; gap:6px; padding:8px 12px 2px; overflow-x:auto; scrollbar-width:none}
.ag-chips::-webkit-scrollbar{display:none}
.ag-chip{
  flex:0 0 auto; white-space:nowrap;
  font-family:inherit; font-size:11.5px; padding:5px 10px; border-radius:999px; cursor:pointer;
  border:1px solid var(--ag-line-soft); background:color-mix(in srgb,var(--ag-main) 12%, transparent);
  color:color-mix(in srgb,var(--ag-ink) 84%, transparent); transition:.22s;
}
.ag-chip:hover{border-color:var(--ag-line); color:#fff; background:color-mix(in srgb,var(--ag-main) 38%, transparent); transform:translateY(-1px)}

.ag-form{display:flex; gap:7px; padding:10px 14px 13px}
.ag-input{
  flex:1; min-width:0; padding:9px 12px; border-radius:999px; font-family:inherit; font-size:12.5px;
  color:var(--ag-ink); background:color-mix(in srgb,var(--ag-deep) 60%, transparent);
  border:1px solid var(--ag-line-soft); outline:none; transition:.24s;
}
.ag-input::placeholder{color:color-mix(in srgb,var(--ag-ink) 42%, transparent)}
.ag-input:focus{
  border-color:var(--ag-main);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--ag-main) 26%, transparent);
  background:color-mix(in srgb,var(--ag-deep) 76%, transparent);
}
.ag-send{
  flex:0 0 auto; padding:9px 15px; border-radius:999px; cursor:pointer; font-family:inherit; font-size:12.5px;
  letter-spacing:.1em; border:1px solid transparent; color:var(--ag-deep);
  background:linear-gradient(150deg, var(--ag-soft), var(--ag-main));
  transition:transform .2s, box-shadow .24s, filter .24s;
}
.ag-send:hover{transform:translateY(-1px); box-shadow:0 8px 18px color-mix(in srgb,var(--ag-main) 45%, transparent); filter:brightness(1.06)}
.ag-send:disabled{opacity:.5; cursor:not-allowed; transform:none; box-shadow:none}

.ag-hint{padding:0 14px 10px; font-size:10.5px; letter-spacing:.1em; color:color-mix(in srgb,var(--ag-ink) 40%, transparent)}

@media (max-width:820px){
  .ag-panel{
    left:8px; right:8px; top:auto; bottom:0; width:auto; height:64vh;
    border-radius:16px 16px 0 0; transform:translateY(102%);
  }
  .ag-root.open .ag-panel{transform:none}
  .ag-fab{
    right:10px; top:auto; bottom:12px; transform:none; writing-mode:horizontal-tb;
    border-radius:999px; padding:10px 16px; letter-spacing:.12em;
  }
  .ag-root.open .ag-fab{transform:translateY(10px)}
  .ag-marker{width:26px; height:26px; margin:-13px 0 0 -13px; font-size:12px}
}
@media (prefers-reduced-motion: reduce){
  .ag-marker::before{animation:none}
}
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}

/* ---------------------------------- 工具 ---------------------------------- */

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

/* ---------------------------------- 主逻辑 ---------------------------------- */

export function mountArtifactGuide(opts: GuideOptions): GuideHandle {
  ensureStyle();
  const { art } = opts;
  let host = opts.stage;
  host.querySelector(".ag-root")?.remove();

  const theme = themeOf(art.category);
  const root = el("div", "ag-root");
  root.style.setProperty("--ag-main", theme.main);
  root.style.setProperty("--ag-soft", theme.soft);
  root.style.setProperty("--ag-deep", theme.deep);
  root.style.setProperty("--ag-ink", theme.ink);
  // 数据里给了 themeColor 就以它为准，浅色与深色由它调出来，保证同一套对比关系
  if (art.themeColor) {
    root.style.setProperty("--ag-main", art.themeColor);
    root.style.setProperty("--ag-soft", `color-mix(in srgb, ${art.themeColor} 58%, #fff)`);
    root.style.setProperty("--ag-deep", `color-mix(in srgb, ${art.themeColor} 34%, #12100c)`);
  }
  root.dataset.theme = theme.key;

  const shortName = art.name.length > 6 ? art.name.slice(0, 6) : art.name;

  root.innerHTML = `
    <div class="ag-markers" data-role="markers"></div>
    <button class="ag-fab" type="button" data-role="fab">纹饰讲解<b>PATTERN</b></button>
    <aside class="ag-panel" role="complementary" aria-label="纹饰讲解与文物问答">
      <header class="ag-head" data-role="head" title="拖动标题可移动浮层">
        <div>
          <h3><em>✦</em>${esc(shortName)}</h3>
          <div class="ag-ornament">${esc(theme.ornament)} · ${esc(theme.label)}</div>
        </div>
        <div class="ag-head-tools">
          <button class="ag-ico on" type="button" data-role="toggle-markers" title="显示 / 隐藏全部标注">◎</button>
          <button class="ag-ico" type="button" data-role="voice" title="朗读回答">♪</button>
          <button class="ag-ico" type="button" data-role="close" title="收起">✕</button>
        </div>
      </header>
      <div class="ag-modes">
        <button class="ag-mode on" type="button" data-mode="pattern">纹饰讲解</button>
        <button class="ag-mode" type="button" data-mode="history">文物历史</button>
      </div>
      <div class="ag-index" data-role="index"></div>
      <div class="ag-body" data-role="body">
        <div data-role="detail"></div>
        <div class="ag-chat" data-role="chat"></div>
      </div>
      <div class="ag-chips" data-role="chips"></div>
      <form class="ag-form" data-role="form">
        <input class="ag-input" data-role="input" type="text" autocomplete="off" placeholder="问问我身上的纹饰…" />
        <button class="ag-send" type="submit" data-role="send">提问</button>
      </form>
    </aside>`;
  host.appendChild(root);
  if (opts.dock) root.classList.add("ag-dock");

  const q = <T extends HTMLElement>(role: string) => root.querySelector(`[data-role="${role}"]`) as T;

  const markersBox = q<HTMLDivElement>("markers");
  const fab = q<HTMLButtonElement>("fab");
  const panel = root.querySelector(".ag-panel") as HTMLElement;
  const head = q<HTMLElement>("head");
  const body = q<HTMLDivElement>("body");
  const indexBox = q<HTMLDivElement>("index");
  const detailBox = q<HTMLDivElement>("detail");
  const chatBox = q<HTMLDivElement>("chat");
  const chipsBox = q<HTMLDivElement>("chips");
  const form = q<HTMLFormElement>("form");
  const input = q<HTMLInputElement>("input");
  const sendBtn = q<HTMLButtonElement>("send");
  const toggleMarkersBtn = q<HTMLButtonElement>("toggle-markers");
  const voiceBtn = q<HTMLButtonElement>("voice");
  const closeBtn = q<HTMLButtonElement>("close");
  const clusterEl = el("button", "ag-cluster") as HTMLButtonElement;
  clusterEl.type = "button";
  clusterEl.style.display = "none";
  markersBox.appendChild(clusterEl);

  let spots: GuideSpot[] = opts.spots.slice();
  let markerEls: HTMLButtonElement[] = [];
  let open = false;
  let mode: GuideMode = "pattern";
  let selected: number | null = null;
  let showAll = true;
  let busy = false;
  let history: { role: string; content: string }[] = [];
  let typingTimer: number | null = null;
  let voiceOn = false;
  let dragOffset = { x: 0, y: 0 };

  try {
    voiceOn = localStorage.getItem("sdu:guide:voice") !== "0"; // 默认开：文物会说话
    showAll = localStorage.getItem("sdu:guide:markers") !== "0";
  } catch {
    /* ignore */
  }

  /* ---------------- 标注点 ---------------- */

  function buildMarkers() {
    markerEls.forEach((m) => m.remove());
    markerEls = spots.map((s, i) => {
      const b = el("button", "ag-marker") as HTMLButtonElement;
      b.type = "button";
      b.dataset.i = String(i);
      b.innerHTML = `<i>${i + 1}</i>`;
      b.setAttribute("aria-label", `纹饰 ${i + 1}：${s.name}`);
      b.addEventListener("pointerdown", (ev) => ev.stopPropagation());
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        select(selected === i ? null : i);
      });
      b.addEventListener("mouseenter", () => {
        b.title = spots[i].name;
      });
      markersBox.insertBefore(b, clusterEl);
      return b;
    });
    syncToggleMarkers();
  }

  function syncToggleMarkers() {
    toggleMarkersBtn.classList.toggle("on", showAll);
    markersBox.classList.toggle("hidden", !showAll);
  }

  /** 每帧：把锚点投影到屏幕，窄屏做聚合 */
  function layoutMarkers() {
    if (!markerEls.length) return;
    const w = host.clientWidth;
    const narrow = window.innerWidth <= 820;
    const placed: { x: number; y: number }[] = [];
    let hidden = 0;
    let hx = 0;
    let hy = 0;

    for (let i = 0; i < markerEls.length; i += 1) {
      const m = markerEls[i];
      const p = opts.screenOf(i);
      const isActive = selected === i;
      if (!p || !p.visible) {
        m.classList.add("off");
        continue;
      }
      let keep = true;
      if (narrow && !isActive) {
        keep = placed.every((o) => Math.hypot(o.x - p.x, o.y - p.y) > 44);
        if (!keep) {
          hidden += 1;
          hx += p.x;
          hy += p.y;
        }
      }
      if (!keep) {
        m.classList.add("off");
        continue;
      }
      placed.push({ x: p.x, y: p.y });
      m.classList.remove("off");
      m.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      m.classList.toggle("active", isActive);
    }

    if (hidden > 0) {
      clusterEl.style.display = "";
      clusterEl.textContent = `+${hidden}`;
      clusterEl.style.left = `${(hx / hidden).toFixed(0)}px`;
      clusterEl.style.top = `${(hy / hidden).toFixed(0)}px`;
    } else {
      clusterEl.style.display = "none";
    }
  }

  clusterEl.addEventListener("click", (ev) => {
    ev.stopPropagation();
    openPanel("pattern");
    const first = spots.findIndex((_, i) => markerEls[i]?.classList.contains("off"));
    if (first >= 0) select(first);
  });

  /* ---------------- 纹饰条目 ---------------- */

  function renderIndex() {
    indexBox.innerHTML = "";
    spots.forEach((s, i) => {
      const b = el("button", "ag-idx") as HTMLButtonElement;
      b.type = "button";
      b.innerHTML = `<b>${i + 1}</b>${esc(s.name)}`;
      b.addEventListener("click", () => select(selected === i ? null : i));
      indexBox.appendChild(b);
    });
    indexBox.style.display = spots.length ? "" : "none";
  }

  function renderDetail() {
    if (selected === null) {
      detailBox.innerHTML = `<div class="ag-detail"><h4>选一处纹饰看细节</h4>
        <div class="ag-k">点击文物上的金色标注，或下面的序号</div>
        <div class="ag-row"><p>点开标注后，我会用第一人称讲讲这道纹饰的来头。</p></div></div>`;
      return;
    }
    const s = spots[selected];
    const rows: string[] = [];
    if (s.loc) rows.push(`<div class="ag-row"><span>位置</span><p>${esc(s.loc)}</p></div>`);
    if (s.meaning) rows.push(`<div class="ag-row"><span>寓意</span><p>${esc(s.meaning)}</p></div>`);
    if (s.craft) rows.push(`<div class="ag-row"><span>工艺</span><p>${esc(s.craft)}</p></div>`);
    if (!s.loc && !s.meaning && !s.craft && s.desc) {
      rows.push(`<div class="ag-row"><p>${esc(s.desc)}</p></div>`);
    }
    detailBox.innerHTML = `<div class="ag-detail">
      <h4>${esc(s.name)}</h4>
      <div class="ag-k">第 ${selected + 1} 处 · ${esc(art.name)}</div>
      ${rows.join("")}
    </div>`;
  }

  function syncActive() {
    markerEls.forEach((m, i) => m.classList.toggle("active", i === selected));
    indexBox.querySelectorAll<HTMLButtonElement>(".ag-idx").forEach((b, i) => {
      const on = i === selected;
      b.classList.toggle("on", on);
      if (on) b.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    });
    opts.onSelect?.(selected);
  }

  function select(i: number | null) {
    selected = i;
    renderDetail();
    syncActive();
    if (i !== null) {
      openPanel(mode);
      if (mode === "pattern") {
        input.placeholder = `问问我身上的${spots[i].name}…`;
      }
    } else if (mode === "pattern") {
      input.placeholder = "问问我身上的纹饰…";
    }
  }

  /* ---------------- 对话 ---------------- */

  const CHIPS: Record<GuideMode, string[]> = {
    pattern: ["讲讲你身上的纹饰", "这个纹饰有什么寓意", "它是怎么做出来的", "为什么铸成这个样子"],
    history: ["你来自哪个朝代", "你经历过什么", "你原来是做什么用的", "你怎么来到博物馆的"],
  };

  function renderChips() {
    chipsBox.innerHTML = "";
    const list = CHIPS[mode].slice();
    if (selected !== null) list.unshift(`说说「${spots[selected].name}」`);
    list.forEach((text) => {
      const b = el("button", "ag-chip") as HTMLButtonElement;
      b.type = "button";
      b.textContent = text;
      b.addEventListener("click", () => {
        input.value = text;
        void send();
      });
      chipsBox.appendChild(b);
    });
  }

  function setMode(next: GuideMode) {
    if (mode === next) return;
    mode = next;
    root.querySelectorAll<HTMLButtonElement>(".ag-mode").forEach((b) => {
      b.classList.toggle("on", b.dataset.mode === next);
    });
    input.placeholder = next === "pattern" ? "问问我身上的纹饰…" : "问问我经历过什么…";
    renderChips();
    pushMsg("sys", next === "pattern" ? "已切到「纹饰讲解」：我说说我身上的花纹。" : "已切到「文物历史」：我说说我的身世。", false);
  }

  function scrollBodyToEnd() {
    body.scrollTop = body.scrollHeight;
    requestAnimationFrame(() => {
      body.scrollTop = body.scrollHeight;
    });
  }

  function pushMsg(role: "bot" | "me" | "sys", text: string, scroll = true) {
    const row = el("div", `ag-msg ${role}`);
    row.innerHTML = `<div class="av">${role === "bot" ? "物" : role === "me" ? "我" : "·"}</div>
      <div class="bub">${esc(text)}</div>`;
    chatBox.appendChild(row);
    if (scroll) scrollBodyToEnd();
    return row.querySelector(".bub") as HTMLElement;
  }

  function highlight(text: string): string {
    if (!spots.length) return esc(text);
    const names = spots
      .map((s, i) => ({ name: s.name, i }))
      .filter((s) => s.name && text.includes(s.name))
      .sort((a, b) => b.name.length - a.name.length);
    if (!names.length) return esc(text);
    let out = "";
    let rest = text;
    while (rest.length) {
      const hit = names.find((n) => rest.startsWith(n.name));
      if (hit) {
        out += `<button class="ag-ref" type="button" data-i="${hit.i}">${esc(hit.name)}</button>`;
        rest = rest.slice(hit.name.length);
      } else {
        out += esc(rest[0]);
        rest = rest.slice(1);
      }
    }
    return out;
  }

  chatBox.addEventListener("click", (ev) => {
    const t = (ev.target as HTMLElement).closest(".ag-ref") as HTMLElement | null;
    if (!t) return;
    const i = Number(t.dataset.i);
    if (Number.isFinite(i)) select(i);
  });

  function typeOut(
    bubble: HTMLElement,
    text: string,
    hooks?: { onChar?: (shown: number) => void },
  ): Promise<void> {
    return new Promise((resolve) => {
      let i = 0;
      const step = () => {
        i += 1;
        bubble.textContent = text.slice(0, i);
        scrollBodyToEnd();
        hooks?.onChar?.(i);
        if (i >= text.length) {
          bubble.innerHTML = highlight(text);
          typingTimer = null;
          resolve();
          return;
        }
        const ch = text[i - 1];
        const pause = /[。！？；\n]/.test(ch) ? 130 : /[，、：]/.test(ch) ? 70 : 26;
        typingTimer = window.setTimeout(step, pause);
      };
      step();
    });
  }

  /* ---------------- 语音（自然口播，不用播音腔；随文字边打边说） ---------------- */

  // 音色偏好：先找偏「日常说话」的神经音，再退到普通中文音色
  const VOICE_PREFER = [
    /Xiaoxiao/i, /Xiaoyi/i, /Xiaomo/i, /Xiaorui/i, /Xiaoshuang/i, /Xiaochen/i,
    /Xiaohan/i, /Xiaozhen/i, /Yunjian/i, /Yunye/i, /Yunxia/i, /Tingting/i, /Meijia/i, /Google/i,
  ];
  // 明确回避：新闻播报腔、念稿感强的男声，以及老一代机械合成音
  const VOICE_AVOID = [
    /Yunxi/i, /Yunyang/i, /Kangkang/i, /Yaoyao/i, /Huihui/i, /Lili/i,
    /News/i, /Announcer/i, /Narrat/i, /新闻|播报|播音|朗读/i,
  ];

  let narratorVoice: SpeechSynthesisVoice | null = null;
  let voiceListKey = "";
  let voiceEventsBound = false;

  function pickNarratorVoice(): SpeechSynthesisVoice | null {
    if (!("speechSynthesis" in window)) return null;
    if (!voiceEventsBound) {
      voiceEventsBound = true;
      // 系统音色是异步加载的，加载完清一次缓存重新挑
      window.speechSynthesis.addEventListener?.("voiceschanged", () => {
        voiceListKey = "";
      });
    }
    const all = window.speechSynthesis.getVoices();
    if (!all.length) return null;
    const zh = all.filter((v) => /^zh|Chinese/i.test(v.lang));
    const pool = zh.length ? zh : all;
    const key = pool.map((v) => v.name).join("|");
    if (key === voiceListKey && narratorVoice) return narratorVoice;
    voiceListKey = key;

    let best: SpeechSynthesisVoice = pool[0];
    let bestScore = -Infinity;
    for (const v of pool) {
      let score = 0;
      if (/zh[-_]CN/i.test(v.lang)) score += 3;
      VOICE_PREFER.forEach((re, i) => {
        if (re.test(v.name)) score += 24 - i;
      });
      VOICE_AVOID.forEach((re) => {
        if (re.test(v.name)) score -= 50;
      });
      if (/Natural|Neural|Online/i.test(v.name)) score += 8; // 神经音更像真人
      if (v.localService) score += 2; // 本地音不抖、不受网络影响
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    narratorVoice = best;
    return narratorVoice;
  }

  /** 按句末标点切句，并记下每句在全文里的结束位置（用来跟着打字进度开口） */
  function sentenceSpans(clean: string): { text: string; end: number }[] {
    const spans: { text: string; end: number }[] = [];
    const re = /[。！？!?；;…\n]/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(clean))) {
      spans.push({ text: clean.slice(last, m.index + 1), end: m.index + 1 });
      last = m.index + 1;
    }
    if (last < clean.length) spans.push({ text: clean.slice(last), end: clean.length });

    // 太碎的句子并到前一句：一句一句蹦会像念稿，合并后更像人在说话
    const bare = (s: string) => s.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, "").length;
    const merged: { text: string; end: number }[] = [];
    for (const s of spans) {
      const prev = merged[merged.length - 1];
      if (prev && (bare(s.text) < 8 || bare(prev.text) < 6)) {
        merged[merged.length - 1] = { text: prev.text + s.text, end: s.end };
      } else {
        merged.push({ text: s.text, end: s.end });
      }
    }
    return merged;
  }

  let narrToken = 0;
  const narrQueue: string[] = [];
  let narrBusy = false;

  function speakOne(text: string, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (token !== narrToken || !("speechSynthesis" in window)) {
        resolve();
        return;
      }
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-CN";
      // 自然口播：接近日常对话的语速，音高不下压也不抬高，避免播音腔
      u.pitch = 1;
      u.rate = 0.92;
      u.volume = 1;
      const v = pickNarratorVoice();
      if (v) u.voice = v;
      // 兜底：某些环境（无可用音色 / 被浏览器策略卡住）不会派发 end 事件，
      // 用估算时长兜一下，避免整条队列停住
      const guard = window.setTimeout(() => resolve(), Math.max(2000, text.length * 220) + 4000);
      const done = () => {
        window.clearTimeout(guard);
        resolve();
      };
      u.onend = done;
      u.onerror = done;
      window.speechSynthesis.speak(u);
    });
  }

  async function drainNarration(token: number) {
    if (narrBusy) return;
    narrBusy = true;
    try {
      while (narrQueue.length && token === narrToken) {
        const seg = narrQueue.shift() as string;
        await speakOne(seg, token);
      }
    } finally {
      narrBusy = false;
    }
  }

  function enqueueNarration(seg: string, token: number) {
    if (!seg.trim()) return;
    narrQueue.push(seg);
    void drainNarration(token);
  }

  /** 边打字边念：第一句在文字露头前就开口，后面的句子随打字进度续上 */
  function narrate(bubble: HTMLElement, raw: string): Promise<void> {
    const clean = raw.replace(/\s+/g, " ").trim();
    if (!voiceOn || !("speechSynthesis" in window)) return typeOut(bubble, clean);
    const spans = sentenceSpans(clean);
    const token = ++narrToken;
    narrQueue.length = 0;
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
    // 先把第一句送进队列，别等整段文字输出完
    if (spans[0]) enqueueNarration(spans[0].text, token);
    let next = 1;
    return typeOut(bubble, clean, {
      onChar: (shown) => {
        while (next < spans.length && shown >= spans[next - 1].end) {
          enqueueNarration(spans[next].text, token);
          next += 1;
        }
      },
    });
  }

  function stopSpeak() {
    narrToken += 1;
    narrQueue.length = 0;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  /* ---------------- 发送 ---------------- */

  async function send() {
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    sendBtn.disabled = true;
    pushMsg("me", text);
    input.value = "";
    const spot = selected !== null ? spots[selected] : null;
    const bubble = (() => {
      const row = el("div", "ag-msg bot");
      row.innerHTML = `<div class="av">物</div><div class="bub"><span class="ag-typing"><i></i><i></i><i></i></span></div>`;
      chatBox.appendChild(row);
      body.scrollTop = body.scrollHeight;
      return row.querySelector(".bub") as HTMLElement;
    })();

    try {
      const answer = await opts.ask(text, { mode, spot });
      bubble.innerHTML = "";
      history.push({ role: "user", content: text });
      history.push({ role: "assistant", content: answer });
      await narrate(bubble, answer);
    } catch {
      bubble.innerHTML = "";
      await typeOut(bubble, "……方才走神了，你再说一遍好不好？");
    }
    busy = false;
    sendBtn.disabled = false;
    renderChips();
  }

  /* ---------------- 开合 ---------------- */

  function openPanel(next?: GuideMode) {
    if (next) setMode(next);
    if (open) return;
    open = true;
    root.classList.add("open");
    opts.onOpenChange?.(true);
    if (!chatBox.childElementCount) {
      const intro =
        mode === "pattern"
          ? `我是${art.name}。${art.period ? `我活在${art.period}，` : ""}身上的每一道纹路，都是一句话。你想问哪一处？`
          : `我是${art.name}${art.origin ? `，来自${art.origin}` : ""}。${art.desc || ""}`;
      pushMsg("bot", intro, false);
    }
  }

  function closePanel() {
    if (!open) return;
    open = false;
    root.classList.remove("open");
    opts.onOpenChange?.(false);
    stopSpeak();
    panel.style.transform = "";
    dragOffset = { x: 0, y: 0 };
  }

  /* ---------------- 拖拽 ---------------- */

  let dragging = false;
  let dragStart = { x: 0, y: 0 };

  head.addEventListener("pointerdown", (ev) => {
    if (root.classList.contains("ag-dock")) return; // 停靠时面板不可拖
    if ((ev.target as HTMLElement).closest("button")) return;
    dragging = true;
    head.classList.add("dragging");
    dragStart = { x: ev.clientX - dragOffset.x, y: ev.clientY - dragOffset.y };
    head.setPointerCapture(ev.pointerId);
  });
  head.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    const w = host.clientWidth;
    const h = host.clientHeight;
    let dx = ev.clientX - dragStart.x;
    let dy = ev.clientY - dragStart.y;
    dx = Math.max(-(w - 220), Math.min(w - 240, dx));
    dy = Math.max(-h + 160, Math.min(h - 140, dy));
    dragOffset = { x: dx, y: dy };
    panel.style.transform = `translate(${dx}px, ${dy}px)`;
  });
  const endDrag = () => {
    dragging = false;
    head.classList.remove("dragging");
  };
  head.addEventListener("pointerup", endDrag);
  head.addEventListener("pointercancel", endDrag);

  /* ---------------- 绑定 ---------------- */

  fab.addEventListener("click", () => openPanel(mode));
  closeBtn.addEventListener("click", closePanel);
  toggleMarkersBtn.addEventListener("click", () => {
    showAll = !showAll;
    syncToggleMarkers();
    try {
      localStorage.setItem("sdu:guide:markers", showAll ? "1" : "0");
    } catch {
      /* ignore */
    }
  });
  voiceBtn.addEventListener("click", () => {
    voiceOn = !voiceOn;
    voiceBtn.classList.toggle("on", voiceOn);
    if (!voiceOn) stopSpeak();
    try {
      localStorage.setItem("sdu:guide:voice", voiceOn ? "1" : "0");
    } catch {
      /* ignore */
    }
  });
  voiceBtn.classList.toggle("on", voiceOn);

  root.querySelectorAll<HTMLButtonElement>(".ag-mode").forEach((b) => {
    b.addEventListener("click", () => setMode((b.dataset.mode as GuideMode) || "pattern"));
  });

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    void send();
  });
  form.addEventListener("pointerdown", (ev) => ev.stopPropagation());
  panel.addEventListener("pointerdown", (ev) => ev.stopPropagation());

  const onKey = (ev: KeyboardEvent) => {
    // 停靠（全屏模态框）时 Esc 交给页面统一关模态框，这里不再单独收面板
    if (root.classList.contains("ag-dock")) return;
    if (ev.key === "Escape" && open) {
      ev.stopPropagation();
      if (selected !== null) select(null);
      else closePanel();
    }
  };
  window.addEventListener("keydown", onKey);

  /* ---------------- 初始化 ---------------- */

  function setSpots(next: GuideSpot[]) {
    spots = next.slice();
    selected = null;
    buildMarkers();
    renderIndex();
    renderDetail();
    renderChips();
  }

  setSpots(spots);

  const params = new URLSearchParams(location.search);
  if (params.get("guide") === "1") {
    openPanel((params.get("mode") as GuideMode) || "pattern");
    const n = Number(params.get("spot"));
    if (Number.isFinite(n) && n >= 0 && n < spots.length) select(n);
  }
  // 调试入口：?ask=问题 直接发问，便于验收问答链路
  const autoAsk = params.get("ask");
  if (autoAsk) {
    openPanel((params.get("mode") as GuideMode) || "pattern");
    input.value = autoAsk;
    window.setTimeout(() => void send(), 400);
  }

  const handle: GuideHandle = {
    update: layoutMarkers,
    open: (next) => openPanel(next),
    close: closePanel,
    toggle: () => (open ? closePanel() : openPanel()),
    select,
    focusByName: (name) => {
      const i = spots.findIndex((s) => s.name === name || s.name.includes(name) || name.includes(s.name));
      if (i < 0) return false;
      openPanel("pattern");
      select(i);
      return true;
    },
    isOpen: () => open,
    setStage: (next) => {
      if (!next || next === host) return;
      host = next;
      host.appendChild(root);
      layoutMarkers();
    },
    setDock: (on) => {
      root.classList.toggle("ag-dock", on);
      if (on) {
        panel.style.transform = "";
        dragOffset = { x: 0, y: 0 };
      }
      layoutMarkers();
    },
    destroy: () => {
      window.removeEventListener("keydown", onKey);
      stopSpeak();
      if (typingTimer) window.clearTimeout(typingTimer);
      root.remove();
    },
  };

  // 默认保持收起（只有 ?guide=1 或用户点击才展开），避免自动弹窗挡住文物
  return handle;
}
