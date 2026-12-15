/**
 * 纹饰金色定位框层（Canvas 2D 投影方案）
 *
 * 设计要点：
 * - 单个全尺寸透明 Canvas 叠在 3D 画布上，pointer-events:none，不抢 OrbitControls 的鼠标。
 * - 纹饰锚点用模型局部坐标给出，每帧 applyMatrix4(model.matrixWorld) 后 project(camera) 得到屏幕点，
 *   所以框选随旋转 / 缩放 / 视角变化始终锁在器身纹饰上。
 * - 不再描摹纹样轮廓，而是在纹饰所在位置画「取景定位框」：四角角标 + 细虚线外框 + 极淡暖色底，
 *   选中时加中心十字、扫描线与名称标签，未选中降到 0.2 透明度。
 * - 框的宽高比取自纹饰几何包围盒（OutlinesSpec 的点列 / path 只用来量比例，不再直接绘制），
 *   所以兽面偏宽、扉棱偏窄，框形跟纹饰本身对得上。
 * - 只有一个 rAF；相机 / 模型 / 动画都没变化时直接跳过绘制（静止降帧）。
 */
import * as THREE from "three";

export interface OutlinePoint {
  x: number;
  y: number;
}

/** 线稿数据：两种格式任选其一（同时给时优先 svgPath） */
export interface OutlineSpec {
  /** 归一化局部坐标点列（相对锚点，约 -1~1），按顺序连线 */
  points?: OutlinePoint[];
  /** SVG path 的 d 字符串，如 "M0,0 C..." */
  svgPath?: string;
  /** 点列是否闭合 */
  closed?: boolean;
}

export interface OutlineSpotData {
  name: string;
  description?: string;
  /** 3D 锚点：模型局部坐标 */
  anchor: { x: number; y: number; z: number };
  /** 锚点处器表的法线（模型局部坐标）；有它就把框摆成与纹饰垂直的切平面，没有则按「器心→锚点」估 */
  normal?: { x: number; y: number; z: number } | null;
  /** 纹饰几何；只用来推导定位框的宽高比，缺省时按名字兜底，仍无则用 1.35 */
  outline?: OutlineSpec | null;
  /** 框选半径 = 模型最长边 × size（默认 0.2） */
  size?: number;
}

export interface OutlineOptions {
  stage: HTMLElement;
  camera: THREE.PerspectiveCamera;
  getModel: () => THREE.Object3D | null;
  spots: OutlineSpotData[];
  /** 文物主题色，只用于线稿下的暖色填充，金色主线不变 */
  themeColor?: string;
  /** 点中框选时回调（反向高亮用） */
  onPick?: (index: number) => void;
}

export interface OutlineHandle {
  /** 手动触发一次重绘（一般不用，内部 rAF 会自己判断） */
  update: () => void;
  resize: () => void;
  setStage: (el: HTMLElement) => void;
  setActive: (index: number | null) => void;
  /** 让某个纹饰框选"闪一下"：放大到全亮，1.4 秒后回落到当前选中态 */
  flash: (indexOrName: number | string) => void;
  setVisible: (visible: boolean) => void;
  isVisible: () => boolean;
  /** 当前选中的纹饰下标 */
  activeIndex: () => number | null;
  /** 该纹饰此刻是否正对相机（<0.02 表示背面，框不会画出来） */
  facingOf: (index: number) => number;
  /** 正对相机的纹饰里最正的那一个，没有则 -1 */
  firstFacing: () => number;
  /** 右上角白色线稿小图开关（只有全屏讲解里需要） */
  setSketch: (on: boolean) => void;
  /** 命中测试（容器坐标系），返回纹饰下标，未命中 -1 */
  pickAt: (clientX: number, clientY: number) => number;
  setSpots: (next: OutlineSpotData[]) => void;
  destroy: () => void;
}

const GOLD = "#D4AF37";
const GOLD_HI = "#FFE9A8";
/** 未选中时的透明度：太淡会像噪点，0.26 在深色底上刚好能读出来 */
const DIM = 0.26;

/* ------------------------------ SVG path 采样 ------------------------------ */

type Pt = { x: number; y: number };

/**
 * 极简 path 解析：支持 M/m L/l H/h V/v C/c S/s Q/q T/t Z/z。
 * 曲线按固定步数采样成折线——线稿只需要形状与长度，不需要亚像素精度。
 */
function samplePath(d: string, curveSteps = 18): Pt[][] {
  const cmds = d.match(/[MmLlHhVvCcSsQqTtAaZz][^MmLlHhVvCcSsQqTtAaZz]*/g);
  if (!cmds) return [];
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let prevCtrl: Pt | null = null;

  const flush = () => {
    if (cur.length > 1) out.push(cur);
    cur = [];
  };
  const push = (px: number, py: number) => cur.push({ x: px, y: py });

  for (const raw of cmds) {
    const code = raw[0];
    const nums = (raw.slice(1).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || []).map(Number);
    let i = 0;
    const next = () => nums[i++];
    switch (code) {
      case "M":
      case "m": {
        while (i < nums.length) {
          const nx = code === "m" ? x + (next() || 0) : next() || 0;
          const ny = code === "m" ? y + (next() || 0) : next() || 0;
          flush();
          x = nx;
          y = ny;
          startX = nx;
          startY = ny;
          push(x, y);
          prevCtrl = null;
        }
        break;
      }
      case "L":
      case "l": {
        while (i < nums.length) {
          x = code === "l" ? x + (next() || 0) : next() || 0;
          y = code === "l" ? y + (next() || 0) : next() || 0;
          push(x, y);
          prevCtrl = null;
        }
        break;
      }
      case "H":
      case "h": {
        while (i < nums.length) {
          x = code === "h" ? x + (next() || 0) : next() || 0;
          push(x, y);
          prevCtrl = null;
        }
        break;
      }
      case "V":
      case "v": {
        while (i < nums.length) {
          y = code === "v" ? y + (next() || 0) : next() || 0;
          push(x, y);
          prevCtrl = null;
        }
        break;
      }
      case "C":
      case "c": {
        while (i < nums.length) {
          const rel = code === "c";
          const x1 = rel ? x + (next() || 0) : next() || 0;
          const y1 = rel ? y + (next() || 0) : next() || 0;
          const x2 = rel ? x + (next() || 0) : next() || 0;
          const y2 = rel ? y + (next() || 0) : next() || 0;
          const x3 = rel ? x + (next() || 0) : next() || 0;
          const y3 = rel ? y + (next() || 0) : next() || 0;
          for (let s = 1; s <= curveSteps; s += 1) {
            const t = s / curveSteps;
            const mt = 1 - t;
            const px = mt * mt * mt * x + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3;
            const py = mt * mt * mt * y + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3;
            push(px, py);
          }
          x = x3;
          y = y3;
          prevCtrl = { x: x2, y: y2 };
        }
        break;
      }
      case "S":
      case "s": {
        while (i < nums.length) {
          const rel = code === "s";
          const x1: number = prevCtrl ? 2 * x - prevCtrl.x : x;
          const y1: number = prevCtrl ? 2 * y - prevCtrl.y : y;
          const x2 = rel ? x + (next() || 0) : next() || 0;
          const y2 = rel ? y + (next() || 0) : next() || 0;
          const x3 = rel ? x + (next() || 0) : next() || 0;
          const y3 = rel ? y + (next() || 0) : next() || 0;
          for (let s = 1; s <= curveSteps; s += 1) {
            const t = s / curveSteps;
            const mt = 1 - t;
            const px = mt * mt * mt * x + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3;
            const py = mt * mt * mt * y + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3;
            push(px, py);
          }
          x = x3;
          y = y3;
          prevCtrl = { x: x2, y: y2 };
        }
        break;
      }
      case "Q":
      case "q": {
        while (i < nums.length) {
          const rel = code === "q";
          const x1 = rel ? x + (next() || 0) : next() || 0;
          const y1 = rel ? y + (next() || 0) : next() || 0;
          const x2 = rel ? x + (next() || 0) : next() || 0;
          const y2 = rel ? y + (next() || 0) : next() || 0;
          for (let s = 1; s <= curveSteps; s += 1) {
            const t = s / curveSteps;
            const mt = 1 - t;
            push(mt * mt * x + 2 * mt * t * x1 + t * t * x2, mt * mt * y + 2 * mt * t * y1 + t * t * y2);
          }
          x = x2;
          y = y2;
          prevCtrl = { x: x1, y: y1 };
        }
        break;
      }
      case "T":
      case "t": {
        while (i < nums.length) {
          const rel = code === "t";
          const x1: number = prevCtrl ? 2 * x - prevCtrl.x : x;
          const y1: number = prevCtrl ? 2 * y - prevCtrl.y : y;
          const x2 = rel ? x + (next() || 0) : next() || 0;
          const y2 = rel ? y + (next() || 0) : next() || 0;
          for (let s = 1; s <= curveSteps; s += 1) {
            const t = s / curveSteps;
            const mt = 1 - t;
            push(mt * mt * x + 2 * mt * t * x1 + t * t * x2, mt * mt * y + 2 * mt * t * y1 + t * t * y2);
          }
          x = x2;
          y = y2;
          prevCtrl = { x: x1, y: y1 };
        }
        break;
      }
      case "Z":
      case "z": {
        push(startX, startY);
        x = startX;
        y = startY;
        prevCtrl = null;
        flush();
        break;
      }
      default:
        break;
    }
  }
  flush();
  return out;
}

/* ------------------------------ 母题兜底库 ------------------------------ */

function circleLoop(cx: number, cy: number, r: number, steps = 26): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return pts;
}

function spiral(cx: number, cy: number, r0: number, turns = 2.2, steps = 60): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const a = t * Math.PI * 2 * turns;
    const r = r0 * (1 - t * 0.82);
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return pts;
}

/** 方形回纹螺旋：商周云雷纹的基本单元 */
function squareSpiral(cx: number, cy: number, r: number, turns = 3): Pt[] {
  const pts: Pt[] = [{ x: cx - r, y: cy + r }];
  let x = cx - r;
  let y = cy + r;
  let len = r * 2;
  const dirs = [
    [1, 0],
    [0, -1],
    [-1, 0],
    [0, 1],
  ];
  const total = turns * 4;
  for (let i = 0; i < total; i += 1) {
    const d = dirs[i % 4];
    x += d[0] * len;
    y += d[1] * len;
    pts.push({ x, y });
    if (i % 2 === 1) len -= (r * 2) / (turns * 2);
    if (len <= r * 0.16) break;
  }
  return pts;
}

function ptsToPath(pts: Pt[]): string {
  return pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(" ");
}

/** 按纹饰名兜底生成线稿：只在数据没写 outline 时用 */
export function motifOutline(name: string): OutlineSpec | null {
  const n = name;
  if (/饕餮|兽面/.test(n)) {
    return {
      svgPath:
        "M-0.92,0.26 C-0.88,0.00 -0.64,-0.18 -0.42,-0.12 L-0.30,-0.40 C-0.16,-0.54 0.16,-0.54 0.30,-0.40 L0.42,-0.12 " +
        "C0.64,-0.18 0.88,0.00 0.92,0.26 C0.66,0.50 0.30,0.56 0.14,0.38 C0.06,0.28 -0.06,0.28 -0.14,0.38 C-0.30,0.56 -0.66,0.50 -0.92,0.26 Z",
    };
  }
  if (/云雷|回纹|回形|雷纹/.test(n)) {
    // 四组方形回纹铺成地纹，正是云雷纹「满铺」的样子
    const quads: [number, number][] = [
      [-0.54, -0.52],
      [0.54, -0.52],
      [-0.54, 0.52],
      [0.54, 0.52],
    ];
    return { svgPath: quads.map(([x, y]) => ptsToPath(squareSpiral(x, y, 0.3, 3))).join(" ") };
  }
  if (/夔龙|蟠螭|龙纹|五爪龙/.test(n)) {
    return {
      svgPath:
        "M-0.9,0.3 C-0.6,0.34 -0.42,0.12 -0.2,0.06 C0.05,0.0 0.2,0.3 0.45,0.26 C0.7,0.22 0.82,-0.04 0.9,-0.2 " +
        "M-0.55,0.12 L-0.55,-0.24 M0.3,0.3 L0.3,-0.06",
    };
  }
  if (/缠枝|莲|花卉|牡丹/.test(n)) {
    return {
      svgPath:
        "M-0.92,0.18 C-0.62,0.44 -0.26,0.4 -0.06,0.12 C0.14,-0.16 0.52,-0.2 0.92,0.14 " +
        "M-0.58,0.02 C-0.54,-0.24 -0.3,-0.38 -0.12,-0.3 M0.16,-0.26 C0.36,-0.4 0.62,-0.32 0.72,-0.08",
    };
  }
  if (/云纹|流云|卷云/.test(n)) {
    return {
      svgPath:
        "M-0.9,0.05 C-0.68,-0.28 -0.3,-0.3 -0.16,0.02 C-0.06,0.26 0.2,0.3 0.34,0.06 C0.46,-0.14 0.72,-0.16 0.9,0.08",
    };
  }
  if (/乳钉|枚/.test(n)) {
    const pts: Pt[] = [];
    for (const cx of [-0.62, 0, 0.62]) pts.push(...circleLoop(cx, 0, 0.16, 20));
    return { points: pts };
  }
  if (/扉棱|棱脊/.test(n)) {
    const pts: Pt[] = [];
    for (let i = 0; i <= 10; i += 1) pts.push({ x: 0, y: -0.6 + i * 0.12 });
    for (let i = 0; i <= 5; i += 1) pts.push({ x: 0.12 * (i % 2 ? 1 : -1), y: -0.6 + i * 0.24 });
    return { points: pts };
  }
  if (/羊首|卷角羊|羊/.test(n)) {
    // 正视羊首：左右一对螺旋盘角 + 额顶到鼻口的中轴轮廓
    const hornL = ptsToPath(spiral(-0.52, 0.04, 0.34, 1.55, 56));
    const hornR = ptsToPath(spiral(0.52, 0.04, 0.34, 1.55, 56));
    const face =
      "M0,-0.44 C-0.15,-0.32 -0.23,-0.04 -0.19,0.2 C-0.15,0.4 -0.07,0.48 0,0.48 " +
      "C0.07,0.48 0.15,0.4 0.19,0.2 C0.23,-0.04 0.15,-0.32 0,-0.44 Z";
    const eyes = "M-0.13,-0.04 L-0.05,-0.04 M0.05,-0.04 L0.13,-0.04";
    return { svgPath: `${hornL} ${hornR} ${face} ${eyes}` };
  }
  if (/羽纹|羽毛/.test(n)) {
    const pts: Pt[] = [];
    for (let k = 0; k < 4; k += 1) {
      const y = -0.4 + k * 0.26;
      pts.push({ x: -0.7, y }, { x: 0.7, y: y + 0.1 });
    }
    return { points: pts };
  }
  if (/掐丝|珐琅|镶嵌/.test(n)) {
    return {
      svgPath:
        "M-0.86,-0.4 L0.86,-0.4 L0.86,0.4 L-0.86,0.4 Z " +
        "M-0.6,-0.2 C-0.3,-0.4 0.1,0.0 0.3,0.2 C0.45,0.32 0.6,0.3 0.7,0.2",
    };
  }
  return null;
}

/* ------------------------------ 主逻辑 ------------------------------ */

interface SpotRuntime {
  data: OutlineSpotData;
  /** 定位框宽高比（宽 / 高），由纹饰几何包围盒推导 */
  aspect: number;
  anchorWorld: THREE.Vector3;
  progress: number;
  target: number;
  flashUntil: number;
  ok: boolean;
}

const EASE_OUT = (t: number) => 1 - Math.pow(1 - t, 3);

export function mountPatternOutline(opts: OutlineOptions): OutlineHandle {
  const { camera } = opts;
  let host = opts.stage;
  host.querySelector(".po-canvas")?.remove();

  const canvas = document.createElement("canvas");
  canvas.className = "po-canvas";
  canvas.style.cssText =
    "position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:10;";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  // 右上角白色线稿示意：本地模型纹饰不够精细，用平面线图把纹样讲清楚
  host.querySelector(".po-sketch")?.remove();
  const sketchBox = document.createElement("div");
  sketchBox.className = "po-sketch";
  sketchBox.style.cssText =
    "position:absolute; top:14px; right:16px; width:146px; height:146px; z-index:11; pointer-events:none; display:none;" +
    "border:1px solid rgba(255,255,255,0.22); border-radius:8px; background:rgba(12,10,8,0.45); box-shadow:0 6px 20px rgba(0,0,0,0.28);";
  const sketchCanvas = document.createElement("canvas");
  sketchCanvas.style.cssText = "position:absolute; inset:0; width:100%; height:100%; border-radius:8px;";
  const sketchName = document.createElement("span");
  sketchName.style.cssText =
    "position:absolute; left:0; right:0; bottom:7px; text-align:center; color:rgba(255,255,255,0.85);" +
    "font:11px 'Songti SC', 'Noto Serif SC', 'Source Han Serif SC', serif; letter-spacing:1px;";
  sketchBox.append(sketchCanvas, sketchName);
  host.appendChild(sketchBox);

  let dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  let cw = 1;
  let ch = 1;
  let spots: SpotRuntime[] = [];
  let active: number | null = null;
  let visible = true;
  /** 右上角白色线稿小图只在全屏讲解里出现，回到预览区不占地方 */
  let showSketch = false;
  let fade = 1; // 0~1 全显隐
  let raf = 0;
  let timer = 0;
  let lastKey = "";
  let paused = false;
  let lastDrawn: unknown[] = [];

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const boxCenter = new THREE.Vector3();
  const boxSize = new THREE.Vector3();
  const worldBox = new THREE.Box3();
  // 贴器表的切平面基（法线 n、横向 u、纵向 v）
  const nV = new THREE.Vector3();
  const uV = new THREE.Vector3();
  const vV = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const worldRight = new THREE.Vector3(1, 0, 0);
  const cornerWorld = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const ndcV = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  function buildRuntime(data: OutlineSpotData): SpotRuntime {
    const spec = data.outline || motifOutline(data.name);
    let polylines: Pt[][] = [];
    if (spec?.svgPath) polylines = samplePath(spec.svgPath);
    else if (spec?.points && spec.points.length > 1) polylines = [spec.points.map((p) => ({ x: p.x, y: p.y }))];

    // 只量比例：宽高比决定框长什么样（兽面偏宽、扉棱偏窄），不再按折线描边
    let aspect = 1.35;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const line of polylines) {
      for (const p of line) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    if (Number.isFinite(spanX) && Number.isFinite(spanY) && spanX > 1e-4 && spanY > 1e-4) {
      aspect = Math.min(2.0, Math.max(0.9, spanX / spanY));
    }

    return {
      data,
      aspect,
      anchorWorld: new THREE.Vector3(data.anchor.x, data.anchor.y, data.anchor.z),
      progress: 0,
      target: 0,
      flashUntil: 0,
      ok: true,
    };
  }

  function setSpots(next: OutlineSpotData[]) {
    spots = next.map(buildRuntime);
    active = null;
    lastKey = "";
    // 打开页面时先让所有线稿安静地长出来一次，视觉上"被点亮"
    spots.forEach((s) => {
      s.progress = 0;
      s.target = DIM;
    });
    drawSketch();
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    // 以 Canvas 自身在页面上的实际盒子为准：它和 3D 画布是同宽同高（inset:0）的兄弟，
    // 这样即使宿主有 border/padding 也不会算出偏差
    const rect = canvas.getBoundingClientRect();
    cw = Math.max(1, Math.round(rect.width || host.clientWidth || 1));
    ch = Math.max(1, Math.round(rect.height || host.clientHeight || 1));
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lastKey = "";
  }

  /** 每帧核对一次盒子，防止 CSS / 动画改了尺寸而 ResizeObserver 还没触发 */
  function syncSize() {
    const rect = canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    if (w > 0 && h > 0 && (Math.abs(w - cw) > 0.6 || Math.abs(h - ch) > 0.6)) resize();
  }

  function themeFill(): string {
    const hex = (opts.themeColor || GOLD).replace("#", "");
    const n = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
    const r = parseInt(n.slice(0, 2), 16) || 212;
    const g = parseInt(n.slice(2, 4), 16) || 175;
    const b = parseInt(n.slice(4, 6), 16) || 55;
    return `rgba(${r}, ${g}, ${b}, 0.10)`;
  }

  /** 右上角：把当前纹饰画成白色线稿平面图（模型上只做框选定位） */
  function drawSketch() {
    const s = active !== null ? spots[active] : null;
    if (!s || !visible || !showSketch) {
      sketchBox.style.display = "none";
      return;
    }
    sketchBox.style.display = "block";
    sketchName.textContent = s.data.name;

    const W = 146;
    const H = 146;
    const k = Math.min(window.devicePixelRatio || 1, 2.5);
    sketchCanvas.width = Math.round(W * k);
    sketchCanvas.height = Math.round(H * k);
    const g = sketchCanvas.getContext("2d");
    if (!g) return;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, W, H);

    const spec = s.data.outline || motifOutline(s.data.name);
    let lines: Pt[][] = [];
    if (spec?.svgPath) lines = samplePath(spec.svgPath);
    else if (spec?.points && spec.points.length > 1) lines = [spec.points.map((p) => ({ x: p.x, y: p.y }))];

    if (!lines.length) {
      // 没有对应线图（如马身上的写实部位）就不占画面，别摆个空框
      sketchBox.style.display = "none";
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const line of lines) {
      for (const p of line) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
    }
    const bw = Math.max(1e-3, maxX - minX);
    const bh = Math.max(1e-3, maxY - minY);
    const padX = 18;
    const padTop = 16;
    const padBottom = 28;
    const scale = Math.min((W - padX * 2) / bw, (H - padTop - padBottom) / bh);
    const ox = padX + (W - padX * 2 - bw * scale) / 2 - minX * scale;
    const oy = padTop + (H - padTop - padBottom - bh * scale) / 2 - minY * scale;

    g.save();
    g.translate(ox, oy);
    g.scale(scale, scale);
    g.strokeStyle = "rgba(255,255,255,0.94)";
    g.lineWidth = 1.5 / scale;
    g.lineJoin = "round";
    g.lineCap = "round";
    g.shadowColor = "rgba(255,255,255,0.55)";
    g.shadowBlur = 4 / scale;
    g.beginPath();
    for (const line of lines) {
      g.moveTo(line[0].x, line[0].y);
      for (let i = 1; i < line.length; i += 1) g.lineTo(line[i].x, line[i].y);
    }
    g.stroke();
    g.restore();
  }


  function computeScale(model: THREE.Object3D): { maxDim: number; pxPerUnit: number } {
    model.updateMatrixWorld();
    worldBox.setFromObject(model);
    worldBox.getCenter(boxCenter);
    worldBox.getSize(boxSize);
    const maxDim = Math.max(boxSize.x, boxSize.y, boxSize.z) || 1;
    camera.getWorldPosition(camPos);
    tmpA.copy(boxCenter).project(camera);
    tmpB.copy(boxCenter).add(tmpC.set(0, 1, 0)).project(camera);
    const pxPerUnit = Math.max(4, Math.abs(tmpB.y - tmpA.y) * ch * 0.5);
    return { maxDim, pxPerUnit };
  }

  /** 定位框尺寸：宽度跟模型尺度走，再按比例与舞台边界收敛 */
  function frameSize(s: SpotRuntime, maxDim: number, pxPerUnit: number): { w: number; h: number } {
    let w = pxPerUnit * maxDim * (s.data.size ?? 0.2) * 0.64;
    let h = w / s.aspect;
    const maxW = cw * 0.34;
    const maxH = ch * 0.3;
    if (w > maxW) {
      w = maxW;
      h = w / s.aspect;
    }
    if (h > maxH) {
      h = maxH;
      w = h * s.aspect;
    }
    if (w < 54) {
      w = 54;
      h = w / s.aspect;
    }
    return { w, h };
  }

  /** 圆角矩形路径 */
  function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    g.beginPath();
    g.moveTo(x + rr, y);
    g.lineTo(x + w - rr, y);
    g.quadraticCurveTo(x + w, y, x + w, y + rr);
    g.lineTo(x + w, y + h - rr);
    g.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    g.lineTo(x + rr, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - rr);
    g.lineTo(x, y + rr);
    g.quadraticCurveTo(x, y, x + rr, y);
    g.closePath();
  }

  /** 画一个纹饰的定位框选：四边贴器表切平面，四角角标 + 细虚线 + 选中标签 */
/** 四边形面积（鞋带公式），用来识别被压成一条线的框 */
function quadArea(q: Pt[]): number {
  let a = 0;
  for (let i = 0; i < q.length; i += 1) {
    const p = q[i];
    const n = q[(i + 1) % q.length];
    a += p.x * n.y - n.x * p.y;
  }
  return Math.abs(a) / 2;
}

  function drawQuadFrame(
    g: CanvasRenderingContext2D,
    s: SpotRuntime,
    index: number,
    quad: Pt[],
    center: Pt,
    alpha: number,
    isActive: boolean,
    progress: number
  ) {
    const pe = EASE_OUT(Math.min(1, Math.max(0, progress)));
    // 生长：从 形态中心向外撑开
    const cx = center.x;
    const cy = center.y;
    const pts = quad.map((p) => ({ x: cx + (p.x - cx) * (0.78 + 0.22 * pe), y: cy + (p.y - cy) * (0.78 + 0.22 * pe) }));

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    if (maxX - minX < 10 || maxY - minY < 10) return;

    const path = () => {
      g.beginPath();
      g.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i].x, pts[i].y);
      g.closePath();
    };

    // 四角角标：沿真实的四条边取一段，所以透视里也是「贴在器表上」的
    const cornerBrackets = (lenRatio: number) => {
      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i];
        const next = pts[(i + 1) % pts.length];
        const prev = pts[(i + pts.length - 1) % pts.length];
        const dn = Math.hypot(next.x - p.x, next.y - p.y);
        const dp = Math.hypot(prev.x - p.x, prev.y - p.y);
        if (dn < 4 || dp < 4) continue;
        const ln = Math.min(dn, dp) * lenRatio;
        g.moveTo(p.x + ((next.x - p.x) / dn) * ln, p.y + ((next.y - p.y) / dn) * ln);
        g.lineTo(p.x, p.y);
        g.lineTo(p.x + ((prev.x - p.x) / dp) * ln, p.y + ((prev.y - p.y) / dp) * ln);
      }
    };

    if (!isActive) {
      g.save();
      g.globalAlpha = alpha;
      g.strokeStyle = GOLD;
      g.lineWidth = 1.2;
      g.lineCap = "butt";
      g.lineJoin = "miter";
      g.shadowColor = GOLD;
      g.shadowBlur = 4;
      g.beginPath();
      cornerBrackets(0.26);
      g.stroke();
      g.restore();
      return;
    }

    // 1) 框内极淡暖色底，标出被圈住的范围
    g.save();
    g.globalAlpha = alpha;
    g.fillStyle = "rgba(212, 175, 55, 0.09)";
    path();
    g.fill();
    g.restore();

    // 2) 细虚线四边
    g.save();
    g.globalAlpha = alpha * 0.5;
    g.strokeStyle = GOLD;
    g.lineWidth = 1;
    g.setLineDash([4, 5]);
    path();
    g.stroke();
    g.setLineDash([]);
    g.restore();

    // 3) 金色四角
    g.save();
    g.globalAlpha = alpha;
    g.strokeStyle = GOLD_HI;
    g.lineWidth = 2.2;
    g.lineCap = "butt";
    g.lineJoin = "miter";
    g.shadowColor = GOLD;
    g.shadowBlur = 12;
    g.beginPath();
    cornerBrackets(0.3);
    g.stroke();
    g.restore();

    // 4) 中心十字
    g.save();
    g.globalAlpha = alpha * 0.85;
    g.strokeStyle = GOLD_HI;
    g.lineWidth = 1;
    g.shadowColor = GOLD;
    g.shadowBlur = 8;
    const cr = Math.min(4.5, (maxX - minX) * 0.06);
    g.beginPath();
    g.moveTo(center.x - cr, center.y);
    g.lineTo(center.x + cr, center.y);
    g.moveTo(center.x, center.y - cr);
    g.lineTo(center.x, center.y + cr);
    g.stroke();
    g.restore();

    // 5) 扫描线：在上下两条边之间扫过，透视里也顺着器表走
    if (pe < 0.995) {
      const lerp = (a: Pt, b: Pt, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      const from = lerp(pts[3], pts[0], pe);
      const to = lerp(pts[2], pts[1], pe);
      g.save();
      g.globalAlpha = alpha * 0.55 * (1 - pe);
      g.strokeStyle = GOLD_HI;
      g.lineWidth = 1;
      g.shadowColor = GOLD;
      g.shadowBlur = 10;
      g.beginPath();
      g.moveTo(from.x, from.y);
      g.lineTo(to.x, to.y);
      g.stroke();
      g.restore();
    }

    // 6) 名称标签：贴在最上边外侧（只在全屏讲解里出现，预览区不压画面）
    if (!showSketch) return;
    const label = `${index + 1} · ${s.data.name}`;
    g.save();
    g.font = "600 11px 'Songti SC', 'Noto Serif SC', 'Source Han Serif SC', serif";
    const tw = g.measureText(label).width;
    const pw = tw + 14;
    const ph = 18;
    let lx = Math.min(...pts.map((p) => p.x));
    let ly = minY - ph - 7;
    if (ly < 2) ly = maxY + 7;
    lx = Math.min(Math.max(2, lx), Math.max(2, cw - pw - 2));
    g.globalAlpha = Math.min(1, alpha + 0.12);
    g.fillStyle = "rgba(20, 15, 10, 0.86)";
    roundRect(g, lx, ly, pw, ph, 4);
    g.fill();
    g.strokeStyle = "rgba(212, 175, 55, 0.55)";
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = GOLD_HI;
    g.textBaseline = "middle";
    g.fillText(label, lx + 7, ly + ph / 2 + 0.5);
    g.restore();
  }

  /** 每帧绘制；返回是否有动画在跑 */
  function draw(): boolean {
    if (!ctx) return false;
    syncSize();
    const model = opts.getModel();
    ctx.clearRect(0, 0, cw, ch);
    if (!model || !spots.length) return false;

    const { maxDim, pxPerUnit } = computeScale(model);
    const boxCenterRef = boxCenter;

    let animating = false;
    const drawList: {
      s: SpotRuntime;
      i: number;
      quad: Pt[];
      center: Pt;
      alpha: number;
      minX: number;
      minY: number;
      maxX: number;
      maxY: number;
    }[] = [];

    for (let i = 0; i < spots.length; i += 1) {
      const s = spots[i];
      if (!s.ok) continue;
      // 锚点 → 世界坐标
      tmpA.copy(s.anchorWorld).applyMatrix4(model.matrixWorld);
      // 法线：优先用建锚点时射线打到的真实面法线（最贴器表），没有才退回「器心→锚点」
      if (s.data.normal) {
        dir
          .set(s.data.normal.x, s.data.normal.y, s.data.normal.z)
          .applyMatrix3(normalMat.getNormalMatrix(model.matrixWorld))
          .normalize();
      } else {
        dir.copy(tmpA).sub(boxCenterRef);
      }
      if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1);
      dir.normalize();
      tmpB.copy(camPos).sub(tmpA).normalize();
      // 只画正对相机的一面：从背后看过来的纹饰框一律不画，避免「穿透器身」
      let facing = dir.dot(tmpB);
      if (facing <= 0.02) continue;
      // 器表在拐角处几乎与视线平行时，切平面会压成一条线（看着像「框飘到外面」）：
      // 把法线朝视线挤一点，限制最大倾角约 63°，既留透视又保证框始终读得出来
      const MIN_FACING = 0.45;
      nV.copy(dir);
      if (facing < MIN_FACING) {
        nV.addScaledVector(tmpB, MIN_FACING - facing).normalize();
        dir.copy(nV);
        facing = dir.dot(tmpB);
      }

      // 切平面基：u 横向（贴器壁水平方向），v 纵向
      uV.crossVectors(worldUp, nV);
      if (uV.lengthSq() < 1e-6) uV.crossVectors(worldRight, nV);
      uV.normalize();
      vV.crossVectors(nV, uV).normalize();

      const { w, h } = frameSize(s, maxDim, pxPerUnit);
      const hw = w / pxPerUnit / 2;
      const hh = h / pxPerUnit / 2;
      // 四个角都在切平面上，投影后自然带透视，像贴在器表上的取景框
      const buildQuad = (normal: THREE.Vector3, quadOut: Pt[]): boolean => {
        uV.crossVectors(worldUp, normal);
        if (uV.lengthSq() < 1e-6) uV.crossVectors(worldRight, normal);
        uV.normalize();
        vV.crossVectors(normal, uV).normalize();
        cornerWorld[0].copy(tmpA).addScaledVector(uV, hw).addScaledVector(vV, hh);
        cornerWorld[1].copy(tmpA).addScaledVector(uV, -hw).addScaledVector(vV, hh);
        cornerWorld[2].copy(tmpA).addScaledVector(uV, -hw).addScaledVector(vV, -hh);
        cornerWorld[3].copy(tmpA).addScaledVector(uV, hw).addScaledVector(vV, -hh);
        for (const c of cornerWorld) {
          ndcV.copy(c).project(camera);
          if (ndcV.z > 1) return false;
          quadOut.push({ x: (ndcV.x * 0.5 + 0.5) * cw, y: (-ndcV.y * 0.5 + 0.5) * ch });
        }
        return true;
      };
      const quad: Pt[] = [];
      let ok = buildQuad(nV, quad);
      if (ok && quadArea(quad) < 1600) {
        quad.length = 0;
        nV.copy(tmpB);
        ok = buildQuad(nV, quad);
      }
      if (!ok) continue;

      ndcV.copy(tmpA).project(camera);
      const center = { x: (ndcV.x * 0.5 + 0.5) * cw, y: (-ndcV.y * 0.5 + 0.5) * ch };

      const xs = quad.map((p) => p.x);
      const ys = quad.map((p) => p.y);
      // 掠射角淡出，正面全亮
      const graze = facing < 0.28 ? 0.45 + (facing / 0.28) * 0.55 : 1;
      drawList.push({
        s,
        i,
        quad,
        center,
        alpha: graze,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys),
      });
    }

    if (!drawList.length) return false;

    // 未选中的先画（更淡），选中的最后画（全亮），保证叠压关系稳定
    drawList.sort((a, b) => {
      const ai = active !== null && spots[active] === a.s ? 1 : 0;
      const bi = active !== null && spots[active] === b.s ? 1 : 0;
      return ai - bi;
    });

    lastDrawn = drawList.map((d) => ({
      i: d.i,
      x: Math.round(d.center.x),
      y: Math.round(d.center.y),
      minX: Math.round(d.minX),
      minY: Math.round(d.minY),
      maxX: Math.round(d.maxX),
      maxY: Math.round(d.maxY),
    }));

    for (const item of drawList) {
      const { s, i, quad, center } = item;
      const isActive = active !== null && spots[active] === s;
      const targetAlpha = visible ? (isActive ? 1 : DIM) * fade * item.alpha : 0;
      if (Math.abs(s.progress - s.target) > 0.001) animating = true;
      s.progress += (s.target - s.progress) * 0.14;
      if (Math.abs(s.target - s.progress) < 0.004) s.progress = s.target;
      if (s.progress <= 0.01) continue;

      const alpha = targetAlpha * Math.min(1, s.progress * 1.4);
      if (alpha <= 0.01) continue;

      drawQuadFrame(ctx, s, i, quad, center, alpha, isActive, s.progress);
    }
    return animating;
  }

  function stateKey(): string {
    const model = opts.getModel();
    if (!model) return "";
    return [
      camera.matrixWorld.elements.join(","),
      model.matrixWorld.elements.join(","),
      `${cw}x${ch}`,
      String(active),
      visible ? "1" : "0",
      spots.map((s) => s.target).join(","),
    ].join("|");
  }

  function frame() {
    raf = 0;
    if (paused) return;
    const animating = draw();
    const key = stateKey();
    if (animating || key !== lastKey) {
      lastKey = key;
      raf = requestAnimationFrame(frame);
    } else {
      // 静止：200ms 轮询一次，有交互再切回满帧
      timer = window.setTimeout(frame, 200);
    }
  }

  function kick() {
    if (paused) return;
    if (raf) return;
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    raf = requestAnimationFrame(frame);
  }

  /** 某处纹饰当前是否正对相机（用于让右侧面板自动选中「看得见的那一处」） */
  function facingOf(index: number): number {
    const model = opts.getModel();
    const s = spots[index];
    if (!model || !s || !s.ok) return -1;
    computeScale(model);
    tmpA.copy(s.anchorWorld).applyMatrix4(model.matrixWorld);
    if (s.data.normal) {
      dir
        .set(s.data.normal.x, s.data.normal.y, s.data.normal.z)
        .applyMatrix3(normalMat.getNormalMatrix(model.matrixWorld))
        .normalize();
    } else {
      dir.copy(tmpA).sub(boxCenter);
      if (dir.lengthSq() < 1e-8) return 1;
      dir.normalize();
    }
    tmpB.copy(camPos).sub(tmpA).normalize();
    return dir.dot(tmpB);
  }

  function setActive(index: number | null) {
    active = index;
    spots.forEach((s, i) => {
      s.target = i === index ? 1 : DIM;
    });
    drawSketch();
    kick();
  }

  function flash(indexOrName: number | string) {
    const idx =
      typeof indexOrName === "number"
        ? indexOrName
        : spots.findIndex((s) => s.data.name === indexOrName || s.data.name.includes(indexOrName));
    if (idx < 0 || !spots[idx]) return;
    const s = spots[idx];
    s.progress = 0;
    s.target = 1;
    s.flashUntil = performance.now() + 1400;
    window.setTimeout(() => {
      if (active !== idx) {
        s.target = DIM;
        kick();
      }
    }, 1400);
    kick();
  }

  function setVisible(v: boolean) {
    visible = v;
    fade = v ? 1 : 0;
    spots.forEach((s) => {
      s.target = v ? (active !== null && spots[active] === s ? 1 : DIM) : 0;
    });
    drawSketch();
    kick();
  }

  function pickAt(clientX: number, clientY: number): number {
    const model = opts.getModel();
    if (!model || !spots.length) return -1;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const { maxDim, pxPerUnit } = computeScale(model);
    // 落在框里就算命中；多个框重叠时取面积最小的那个（更精确的那个）
    let best = -1;
    let bestArea = Infinity;
    let nearest = -1;
    let nearestD = 34; // 兜底：贴得很近但没完全落框
    for (let i = 0; i < spots.length; i += 1) {
      const s = spots[i];
      if (!s.ok) continue;
      tmpA.copy(s.anchorWorld).applyMatrix4(model.matrixWorld).project(camera);
      if (tmpA.z > 1) continue;
      const x = (tmpA.x * 0.5 + 0.5) * rect.width;
      const y = (-tmpA.y * 0.5 + 0.5) * rect.height;
      const { w, h } = frameSize(s, maxDim, pxPerUnit);
      if (Math.abs(mx - x) <= w / 2 + 6 && Math.abs(my - y) <= h / 2 + 6) {
        const area = w * h;
        if (area < bestArea) {
          bestArea = area;
          best = i;
        }
      } else {
        const d = Math.hypot(x - mx, y - my);
        if (d < nearestD) {
          nearestD = d;
          nearest = i;
        }
      }
    }
    return best >= 0 ? best : nearest;
  }

  const onVisibility = () => {
    paused = document.hidden;
    if (!paused) kick();
  };

  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => resize()) : null;
  ro?.observe(host);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("resize", resize);

  resize();
  setSpots(opts.spots);
  kick();

  /** 换宿主容器（详情页预览 ⇄ 全屏模态框左侧舞台），Canvas 跟着搬 */
  function setStage(next: HTMLElement) {
    if (!next || next === host) return;
    ro?.unobserve(host);
    host = next;
    host.appendChild(canvas);
    host.appendChild(sketchBox);
    ro?.observe(host);
    resize();
    lastKey = "";
    kick();
  }

  /* DEBUG: 供 CDP 读取，确认投影结果 */
  (window as unknown as Record<string, unknown>).__poDebug = () => ({
    cw,
    ch,
    active,
    spots: spots.map((s, i) => {
      const m = opts.getModel();
      if (!m) return { i, name: s.data.name };
      const v = new THREE.Vector3(s.anchorWorld.x, s.anchorWorld.y, s.anchorWorld.z)
        .applyMatrix4(m.matrixWorld)
        .project(camera);
      return {
        i,
        name: s.data.name,
        x: Math.round((v.x * 0.5 + 0.5) * cw),
        y: Math.round((-v.y * 0.5 + 0.5) * ch),
        z: +v.z.toFixed(3),
        progress: +s.progress.toFixed(2),
        aspect: +s.aspect.toFixed(2),
      };
    }),
    drawn: lastDrawn,
  });

  return {
    update: () => {
      lastKey = "";
      kick();
    },
    resize,
    setStage,
    setActive,
    flash,
    setVisible,
    isVisible: () => visible,
    activeIndex: () => active,
    facingOf,
    setSketch: (on: boolean) => {
      showSketch = on;
      drawSketch();
    },
    firstFacing: () => {
      let best = -1;
      let bestF = 0.08;
      for (let i = 0; i < spots.length; i += 1) {
        const f = facingOf(i);
        if (f > bestF) {
          bestF = f;
          best = i;
        }
      }
      return best;
    },
    pickAt,
    setSpots,
    destroy: () => {
      if (raf) cancelAnimationFrame(raf);
      if (timer) window.clearTimeout(timer);
      ro?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", resize);
      canvas.remove();
      sketchBox.remove();
    },
  };
}
