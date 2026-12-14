/**
 * 金色线稿纹饰层（Canvas 2D 投影方案）
 *
 * 设计要点：
 * - 单个全尺寸透明 Canvas 叠在 3D 画布上，pointer-events:none，不抢 OrbitControls 的鼠标。
 * - 纹饰锚点用模型局部坐标给出，每帧 applyMatrix4(model.matrixWorld) 后 project(camera) 得到屏幕点，
 *   所以旋转 / 缩放 / 视角变化时线稿始终锚在器身纹饰上。
 * - 线稿数据两种格式都支持：outline.points（归一化点列，-1~1）与 outline.svgPath（SVG path d）。
 *   两种格式都会先采样成折线，这样能算出真实长度，用 dash 做「描边生长」。
 * - 只有一个 rAF；相机 / 模型 / 动画都没变化时直接跳过绘制（静止降帧）。
 * - 数据缺失只 console.warn 跳过，不影响别的纹饰和 3D 交互。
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
  /** 线稿几何；缺省时用内置母题库按名字兜底，仍无则跳过 */
  outline?: OutlineSpec | null;
  /** 线稿半径 = 模型最长边 × size（默认 0.11） */
  size?: number;
}

export interface OutlineOptions {
  stage: HTMLElement;
  camera: THREE.PerspectiveCamera;
  getModel: () => THREE.Object3D | null;
  spots: OutlineSpotData[];
  /** 文物主题色，只用于线稿下的暖色填充，金色主线不变 */
  themeColor?: string;
  /** 点中线稿时回调（反向高亮用） */
  onPick?: (index: number) => void;
}

export interface OutlineHandle {
  /** 手动触发一次重绘（一般不用，内部 rAF 会自己判断） */
  update: () => void;
  resize: () => void;
  setStage: (el: HTMLElement) => void;
  setActive: (index: number | null) => void;
  /** 让某个纹饰线稿"闪一下"：生长到全亮，1.4 秒后回落到当前选中态 */
  flash: (indexOrName: number | string) => void;
  setVisible: (visible: boolean) => void;
  isVisible: () => boolean;
  /** 命中测试（容器坐标系），返回纹饰下标，未命中 -1 */
  pickAt: (clientX: number, clientY: number) => number;
  setSpots: (next: OutlineSpotData[]) => void;
  destroy: () => void;
}

const GOLD = "#D4AF37";
const GOLD_HI = "#FFE9A8";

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
  if (/云雷|回纹|回形/.test(n)) {
    return { points: [...spiral(-0.55, 0, 0.3, 1.8), { x: 0.9, y: 0 }, ...spiral(0.55, 0, 0.3, 1.8)] };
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
  if (/羊首|羊/.test(n)) {
    return {
      svgPath:
        "M-0.5,0.2 C-0.56,-0.16 -0.34,-0.4 -0.1,-0.34 C0.02,-0.3 0.04,-0.16 -0.04,-0.1 " +
        "M0.5,0.2 C0.56,-0.16 0.34,-0.4 0.1,-0.34 C-0.02,-0.3 -0.04,-0.16 0.04,-0.1 " +
        "M-0.2,0.16 C-0.1,0.3 0.1,0.3 0.2,0.16",
    };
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
  polylines: Pt[][];
  /** 单位长度（局部坐标下的折线总长） */
  lengths: number[];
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

  let dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  let cw = 1;
  let ch = 1;
  let spots: SpotRuntime[] = [];
  let active: number | null = null;
  let visible = true;
  let fade = 1; // 0~1 全显隐
  let raf = 0;
  let timer = 0;
  let lastKey = "";
  let paused = false;

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const boxCenter = new THREE.Vector3();
  const boxSize = new THREE.Vector3();
  const worldBox = new THREE.Box3();

  const warn = (msg: string) => {
    // 只在开发/调试时提示，不打断渲染
    if (typeof console !== "undefined") console.warn("[patternOutline]", msg);
  };

  function buildRuntime(data: OutlineSpotData): SpotRuntime {
    const spec = data.outline || motifOutline(data.name);
    let polylines: Pt[][] = [];
    if (spec?.svgPath) polylines = samplePath(spec.svgPath);
    else if (spec?.points && spec.points.length > 1) {
      const pts = spec.points.map((p) => ({ x: p.x, y: p.y }));
      if (spec.closed) pts.push({ ...pts[0] });
      polylines = [pts];
    }
    const lengths = polylines.map((line) => {
      let len = 0;
      for (let i = 1; i < line.length; i += 1) len += Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
      return len;
    });
    const ok = polylines.length > 0 && lengths.every((l) => l > 0.01);
    if (!ok && data.name) warn(`纹饰「${data.name}」缺少可用 outline，已跳过`);
    return {
      data,
      polylines,
      lengths,
      anchorWorld: new THREE.Vector3(data.anchor.x, data.anchor.y, data.anchor.z),
      progress: 0,
      target: 0,
      flashUntil: 0,
      ok,
    };
  }

  function setSpots(next: OutlineSpotData[]) {
    spots = next.map(buildRuntime);
    active = null;
    lastKey = "";
    // 打开页面时先让所有线稿安静地长出来一次，视觉上"被点亮"
    spots.forEach((s) => {
      s.progress = 0;
      s.target = 0.2;
    });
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

  /** 每帧绘制；返回是否有动画在跑 */
  function draw(): boolean {
    if (!ctx) return false;
    syncSize();
    const model = opts.getModel();
    ctx.clearRect(0, 0, cw, ch);
    if (!model || !spots.length) return false;

    model.updateMatrixWorld();
    worldBox.setFromObject(model);
    worldBox.getCenter(boxCenter);
    worldBox.getSize(boxSize);
    const maxDim = Math.max(boxSize.x, boxSize.y, boxSize.z) || 1;

    camera.getWorldPosition(camPos);

    // 屏幕尺度：投影「器心」与「器心正上方 1 个世界单位」，得到每世界单位对应多少像素
    tmpA.copy(boxCenter).project(camera);
    tmpB.copy(boxCenter).add(tmpC.set(0, 1, 0)).project(camera);
    const pxPerUnit = Math.max(4, Math.abs(tmpB.y - tmpA.y) * ch * 0.5);

    let animating = false;
    const drawList: { s: SpotRuntime; x: number; y: number; scale: number; alpha: number }[] = [];

    for (const s of spots) {
      if (!s.ok) continue;
      tmpA.copy(s.anchorWorld).applyMatrix4(model.matrixWorld);
      // 背面剔除：器心→锚点 与 相机方向 的点积
      dir.copy(tmpA).sub(boxCenter).normalize();
      tmpB.copy(camPos).sub(tmpA).normalize();
      const facing = dir.dot(tmpB);
      const ndc = tmpC.copy(s.anchorWorld).applyMatrix4(model.matrixWorld).project(camera);
      if (ndc.z > 1 || facing < -0.05) continue;

      const x = (ndc.x * 0.5 + 0.5) * cw;
      const y = (-ndc.y * 0.5 + 0.5) * ch;
      const radius = pxPerUnit * maxDim * (s.data.size ?? 0.2);
      const back = facing < 0.16 ? 0.35 : 1;
      drawList.push({ s, x, y, scale: radius, alpha: back });
    }

    if (!drawList.length) return false;

    // 未选中的先画（更淡），选中的最后画（全亮），保证叠压关系稳定
    drawList.sort((a, b) => {
      const ai = active !== null && spots[active] === a.s ? 1 : 0;
      const bi = active !== null && spots[active] === b.s ? 1 : 0;
      return ai - bi;
    });

    for (const item of drawList) {
      const { s, x, y, scale } = item;
      const isActive = active !== null && spots[active] === s;
      const targetAlpha = visible ? (isActive ? 1 : 0.2) * fade * item.alpha : 0;
      if (Math.abs(s.progress - s.target) > 0.001) animating = true;
      s.progress += (s.target - s.progress) * 0.14;
      if (Math.abs(s.target - s.progress) < 0.004) s.progress = s.target;
      if (s.progress <= 0.01) continue;

      const alpha = targetAlpha * Math.min(1, s.progress * 1.4);
      if (alpha <= 0.01) continue;

      // 统一用 translate(x,y) + scale(scale) 落到投影点：坐标只算一次，线宽/虚线再按 scale 反算，
      // 保证锚点、线稿与 3D 画布始终严丝合缝
      const lw = (isActive ? 2 : 1.6) / scale;
      const lwHi = 0.9 / scale;

      // 半透明暖色垫底，"被点亮"的观感
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = alpha * 0.9;
      ctx.beginPath();
      for (const line of s.polylines) {
        ctx.moveTo(line[0].x, line[0].y);
        for (let i = 1; i < line.length; i += 1) ctx.lineTo(line[i].x, line[i].y);
      }
      ctx.fillStyle = themeFill();
      ctx.fill();
      ctx.restore();

      // 金色描边 + 发光，带 dash 生长
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = lw;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.shadowColor = GOLD;
      ctx.shadowBlur = isActive ? 10 : 6;
      for (let li = 0; li < s.polylines.length; li += 1) {
        const line = s.polylines[li];
        const lenLocal = s.lengths[li];
        const lenPx = lenLocal * scale;
        if (lenPx < 2) continue;
        const p = EASE_OUT(Math.min(1, s.progress));
        ctx.setLineDash([lenLocal, lenLocal]);
        ctx.lineDashOffset = lenLocal * (1 - p);
        ctx.beginPath();
        ctx.moveTo(line[0].x, line[0].y);
        for (let i = 1; i < line.length; i += 1) ctx.lineTo(line[i].x, line[i].y);
        ctx.stroke();
        // 高光细线，叠一道更亮的窄描边
        if (isActive && p > 0.98) {
          ctx.save();
          ctx.shadowBlur = 0;
          ctx.strokeStyle = GOLD_HI;
          ctx.globalAlpha = alpha * 0.5;
          ctx.lineWidth = lwHi;
          ctx.setLineDash([]);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.setLineDash([]);
      ctx.restore();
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

  function setActive(index: number | null) {
    active = index;
    spots.forEach((s, i) => {
      s.target = i === index ? 1 : 0.2;
    });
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
        s.target = 0.2;
        kick();
      }
    }, 1400);
    kick();
  }

  function setVisible(v: boolean) {
    visible = v;
    fade = v ? 1 : 0;
    spots.forEach((s) => {
      s.target = v ? (active !== null && spots[active] === s ? 1 : 0.2) : 0;
    });
    kick();
  }

  function pickAt(clientX: number, clientY: number): number {
    const model = opts.getModel();
    if (!model || !spots.length) return -1;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let best = -1;
    let bestD = 48; // 命中半径（CSS 像素）
    spots.forEach((s, i) => {
      if (!s.ok) return;
      tmpA.copy(s.anchorWorld).applyMatrix4(model.matrixWorld).project(camera);
      if (tmpA.z > 1) return;
      const x = (tmpA.x * 0.5 + 0.5) * rect.width;
      const y = (-tmpA.y * 0.5 + 0.5) * rect.height;
      const d = Math.hypot(x - mx, y - my);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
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
    ro?.observe(host);
    resize();
    lastKey = "";
    kick();
  }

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
    pickAt,
    setSpots,
    destroy: () => {
      if (raf) cancelAnimationFrame(raf);
      if (timer) window.clearTimeout(timer);
      ro?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", resize);
      canvas.remove();
    },
  };
}
