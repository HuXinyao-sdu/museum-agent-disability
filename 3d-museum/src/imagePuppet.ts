/**
 * 图片影人（定妆图 + 网格蒙皮）
 * ------------------------------------------------------------------
 * 「木偶皮影」那套纯矢量骨架只是 demo；正式演出要用 13 张定妆图本身。
 *
 * v2：不再用 16 条 CSS 切片，改成「一具影人 = 一张 canvas + 一张网格」。
 *   · 身体网格：横向剪切式脊骨弯曲（和原来切片同一套数学，但连续，
 *     不会在条与条之间露缝），头颈单独一根骨头，绕颈部枢轴点头转头。
 *   · 手臂网格：只有近侧手臂那一小块，按权重图绑到 肩 / 肘 / 腕 三段，
 *     线性混合蒙皮。身体层用的是「让出手臂」的贴图，所以不会出现双份胳膊。
 * 这样抬手、指着说话、作揖这些动作是真的有胳膊在动，而不是整身晃。
 */

import { resolvePuppetSkin } from "./puppetSkins";
import { resolvePuppetRig, type PuppetRig } from "./puppetRig";
import { createShadowPuppet, type ShadowPuppetHandle, type ShadowPuppetOptions } from "./shadowPuppet";
import { PuppetRods, type RodAnchors } from "./puppetRods";

export type { ShadowPuppetHandle } from "./shadowPuppet";

type Pose = {
  bend: number; // 脊骨总弯曲（度，正 = 向前/向镜头低头）
  lean: number; // 整体侧倾（度）
  head: number; // 低头量（0~1 权重）
  headTurn: number; // 转头（-1 左 ~ 1 右）
  sway: number; // 下摆摆动（度）
  dy: number; // 整体上下（px，以 300px 高的人物为基准）
  dx: number; // 整体左右（px）
  arm: number; // 近侧手臂抬落（度，正 = 抬起）
  fore: number; // 近侧前臂屈伸（度）
};

const basePose = (): Pose => ({
  bend: 0,
  lean: 0,
  head: 0,
  headTurn: 0,
  sway: 0,
  dy: 0,
  dx: 0,
  arm: 0,
  fore: 0,
});

type Clip = { dur: number; keys: Array<[number, Partial<Pose>]> };

const CLIPS: Record<string, Clip> = {
  bow: { dur: 1600, keys: [[0, {}], [0.32, { bend: 13, head: 0.9, dy: 2.4, sway: -2, arm: 5, fore: 8 }], [0.64, { bend: 11, head: 0.8, dy: 2.2, sway: -1.8, arm: 4, fore: 7 }], [1, {}]] },
  point: { dur: 1500, keys: [[0, {}], [0.3, { bend: 3, lean: 4.5, headTurn: 0.8, dx: 2, dy: -1, arm: 19, fore: 4 }], [0.72, { bend: 2.6, lean: 4, headTurn: 0.7, dx: 1.8, dy: -1, arm: 17.5, fore: 3.6 }], [1, {}]] },
  nod: { dur: 1100, keys: [[0, {}], [0.26, { head: 1, bend: 2.6 }], [0.48, { head: -0.25, bend: 0 }], [0.7, { head: 0.7, bend: 1.6 }], [1, {}]] },
  shake: { dur: 1300, keys: [[0, {}], [0.2, { headTurn: -0.9, head: 0.3 }], [0.42, { headTurn: 0.85, head: 0.3 }], [0.64, { headTurn: -0.6, head: 0.2 }], [1, {}]] },
  chest: { dur: 1500, keys: [[0, {}], [0.3, { bend: 5, head: 0.5, dy: 1.2, arm: 4, fore: 6 }], [0.7, { bend: 4.4, head: 0.45, dy: 1.1, arm: 3.4, fore: 5.4 }], [1, {}]] },
  raise: { dur: 1100, keys: [[0, {}], [0.24, { bend: -6, head: -0.7, dy: -3.2, sway: 2.4, lean: -1.6, arm: 14, fore: -6 }], [0.5, { bend: -5.6, head: -0.65, dy: -3, sway: 2.1, lean: -1.4, arm: 13, fore: -5.2 }], [1, {}]] },
  sigh: { dur: 1900, keys: [[0, {}], [0.34, { bend: 9, head: 1, dy: 2.8, sway: -1.2, arm: -4, fore: 3 }], [0.7, { bend: 8, head: 0.95, dy: 2.5, sway: -1, arm: -3.4, fore: 2.6 }], [1, {}]] },
  reveal: { dur: 1400, keys: [[0, {}], [0.3, { bend: -4, lean: -3.4, head: -0.8, headTurn: 0.7, sway: 3, arm: 11, fore: -3 }], [0.58, { bend: -3.6, lean: -3, head: -0.72, headTurn: 0.6, sway: 2.6, arm: 10, fore: -2.6 }], [1, {}]] },
};

const RULES: Array<[RegExp, keyof typeof CLIPS]> = [
  [/大胆|放肆|岂有此理|住口|惊|怒|竟敢/, "raise"],
  [/请|愿|恳|敢问|劳烦|恭|赐教|请教|拜/, "bow"],
  [/看|观|此物|这件|那件|方向|何处|哪里|这边|那边/, "point"],
  [/叹|惜|哀|悲|遗憾|可惜|奈何/, "sigh"],
  [/难道|莫非|岂|何曾|未曾/, "shake"],
  [/吾乃|在下|臣|本人|我辈|余/, "chest"],
  [/善|妙|好|正是|确实|不错|然也|诚然/, "nod"],
];

function pickClip(text: string, seed: number): keyof typeof CLIPS {
  for (const [re, name] of RULES) if (re.test(text)) return name;
  const fallback: Array<keyof typeof CLIPS> = ["nod", "chest", "point", "sigh"];
  return fallback[seed % fallback.length];
}

const smooth = (t: number): number => t * t * (3 - 2 * t);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const rad = (deg: number): number => (deg * Math.PI) / 180;

const NECK_U = 0.66; // 颈部高度（占整体高度的比例，从脚底往上算）
const BASE_H = 300; // 位移量以 300px 高的人物为基准，按真实高度换算

/** 身体网格：横向 12 条，纵向在颈部一带加密 */
const BODY_COLS = 12;
function bodyRows(): number[] {
  const rows = [0];
  let v = 0;
  while (v < 0.999) {
    const step = v >= 0.5 && v <= 0.82 ? 0.045 : 0.075;
    v = Math.min(1, v + step);
    rows.push(v);
  }
  return rows;
}

type V = { x: number; y: number; wu: number; wf: number; wh: number; hw: number };

export interface ImagePuppetOptions extends ShadowPuppetOptions {
  /** 图片加载失败时是否退回矢量影人（默认 true） */
  allowFallback?: boolean;
}

class ImagePuppet implements ShadowPuppetHandle {
  el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private h = 0;
  private phase = Math.random() * Math.PI * 2;
  private seed = 0;
  private action: { clip: Clip; start: number; name: keyof typeof CLIPS } | null = null;
  private entry: { start: number; dur: number; from: number; dir: 1 | -1 } | null = null;
  private travelling = 0;
  private side: "left" | "right";
  private ro: ResizeObserver | null = null;
  private tickId = 0;
  private running = true;
  private rods = new PuppetRods();
  private lastNow = 0;
  // 走位：谁说话谁向台中前移半步；听戏时侧身、偏头看向对方
  private facing: 1 | -1;
  private stageX = 0;
  private stageTarget = 0;
  private listen = 0;
  private listenTarget = 0;
  private failed = false;

  // 贴图与网格
  private iw = 0;
  private ih = 0;
  private texBody: HTMLImageElement | null = null;
  private texArm: HTMLImageElement | null = null;
  private rig: PuppetRig | null = null;
  private bodyVerts: V[] = [];
  private bodyTris: number[] = [];
  private armVerts: V[] = [];
  private armTris: number[] = [];
  private dstBody: Float32Array = new Float32Array(0);
  private dstArm: Float32Array = new Float32Array(0);

  constructor(opts: ImagePuppetOptions, slug: string) {
    this.side = opts.side;
    this.facing = opts.side === "left" ? 1 : -1;
    const el = document.createElement("div");
    el.className = "ip-figure";
    el.dataset.side = opts.side;
    el.style.height = `${Math.round((opts.heightRatio ?? 0.92) * 100)}%`;
    el.style.aspectRatio = "0.674"; // 兜底，载入后按真实比例改写

    const canvas = document.createElement("canvas");
    canvas.className = "ip-canvas";
    el.appendChild(canvas);
    this.el = el;
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d") as CanvasRenderingContext2D;

    this.rig = resolvePuppetRig(slug);
    const base = `/echo/assets/puppets/${slug}.png`;

    void this.load(this.rig?.bodyUrl ?? base, this.rig?.armUrl ?? null);

    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver(() => this.measure());
      this.ro.observe(el);
    }
    this.tickId = requestAnimationFrame((t) => this.frame(t));
  }

  private async load(bodyUrl: string, armUrl: string | null): Promise<void> {
    const load = (src: string): Promise<HTMLImageElement> =>
      new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = src;
      });

    try {
      const body = await load(bodyUrl);
      this.texBody = body;
      this.iw = body.naturalWidth;
      this.ih = body.naturalHeight;
      this.el.style.aspectRatio = `${(this.iw / this.ih).toFixed(3)}`;

      if (armUrl) {
        const [arm, weights] = await Promise.all([
          load(armUrl),
          load(this.rig!.weightsUrl),
        ]);
        this.texArm = arm;
        this.buildBodyMesh();
        this.buildArmMesh(weights);
      } else {
        this.buildBodyMesh();
      }
      this.measure();
    } catch (err) {
      /* 图片挂了就走 createImagePuppet 的兜底矢量影人；留在台上也要说清楚为什么空 */
      const tip = document.createElement("span");
      tip.className = "ip-error";
      tip.textContent = `影人载入失败：${err instanceof Error ? err.message : String(err)}`;
      this.el.appendChild(tip);
    }
  }

  /** 身体网格：整图均匀铺，顶到颈线以上交给头部骨 */
  private buildBodyMesh(): void {
    const rows = bodyRows();
    const verts: V[] = [];
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c <= BODY_COLS; c++) {
        const u = 1 - rows[r];
        const hw = smooth(clamp01((u - (NECK_U - 0.055)) / 0.085));
        verts.push({ x: (c / BODY_COLS) * this.iw, y: rows[r] * this.ih, wu: 0, wf: 0, wh: 0, hw });
      }
    }
    const tris: number[] = [];
    const stride = BODY_COLS + 1;
    for (let r = 0; r < rows.length - 1; r++) {
      for (let c = 0; c < BODY_COLS; c++) {
        const a = r * stride + c;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        tris.push(a, b, d, b, e, d);
      }
    }
    this.bodyVerts = verts;
    this.bodyTris = tris;
    this.dstBody = new Float32Array(verts.length * 2);
  }

  /** 手臂网格：只铺权重图里手臂的外接矩形，按三通道权重绑 肩/肘/腕 */
  private buildArmMesh(weightsImg: HTMLImageElement): void {
    const c = document.createElement("canvas");
    c.width = this.iw;
    c.height = this.ih;
    const g = c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
    g.drawImage(weightsImg, 0, 0, this.iw, this.ih);
    const data = g.getImageData(0, 0, this.iw, this.ih).data;
    const at = (x: number, y: number) => {
      const px = Math.min(this.iw - 1, Math.max(0, Math.round(x)));
      const py = Math.min(this.ih - 1, Math.max(0, Math.round(y)));
      const i = (py * this.iw + px) * 4;
      return [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255] as const;
    };

    // 外接矩形
    let x0 = this.iw;
    let y0 = this.ih;
    let x1 = 0;
    let y1 = 0;
    for (let y = 0; y < this.ih; y += 2) {
      for (let x = 0; x < this.iw; x += 2) {
        const i = (y * this.iw + x) * 4;
        if (data[i] + data[i + 1] + data[i + 2] > 24) {
          if (x < x0) x0 = x;
          if (y < y0) y0 = y;
          if (x > x1) x1 = x;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 <= x0 || y1 <= y0) return; // 权重图是空的，就当没有手臂骨
    const pad = 10;
    x0 = Math.max(0, x0 - pad);
    y0 = Math.max(0, y0 - pad);
    x1 = Math.min(this.iw, x1 + pad);
    y1 = Math.min(this.ih, y1 + pad);

    const cols = 8;
    const rows = 11;
    const verts: V[] = [];
    for (let r = 0; r <= rows; r++) {
      for (let col = 0; col <= cols; col++) {
        const x = x0 + ((x1 - x0) * col) / cols;
        const y = y0 + ((y1 - y0) * r) / rows;
        const [wu, wf, wh] = at(x, y);
        const sum = wu + wf + wh;
        if (sum < 0.02) {
          // 边缘几乎没权重：让最近的骨带着走，避免这一圈被拉出细刺
          const best = wu >= wf && wu >= wh ? [1, 0, 0] : wf >= wh ? [0, 1, 0] : [0, 0, 1];
          verts.push({ x, y, wu: best[0], wf: best[1], wh: best[2], hw: 0 });
        } else {
          verts.push({ x, y, wu: wu / sum, wf: wf / sum, wh: wh / sum, hw: 0 });
        }
      }
    }
    const tris: number[] = [];
    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const a = r * stride + col;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        tris.push(a, b, d, b, e, d);
      }
    }
    this.armVerts = verts;
    this.armTris = tris;
    this.dstArm = new Float32Array(verts.length * 2);
  }

  private measure(): void {
    const rect = this.el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.h = rect.height;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.round(rect.width * dpr);
    const hh = Math.round(rect.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== hh) {
      this.canvas.width = w;
      this.canvas.height = hh;
    }
  }

  speak(text: string): void {
    const name = pickClip(text, this.seed);
    this.seed += 1;
    this.action = { clip: CLIPS[name], start: performance.now(), name };
  }

  settle(): void {
    this.action = null;
  }

  narrate(): void {
    this.action = { clip: CLIPS.nod, start: performance.now() + 100, name: "nod" };
  }

  farewell(): void {
    this.action = { clip: CLIPS.bow, start: performance.now(), name: "bow" };
  }

  enter(delay = 0): void {
    this.entry = { start: performance.now() + delay, dur: 1200, from: 64, dir: 1 };
  }

  leave(): void {
    this.entry = { start: performance.now(), dur: 950, from: 76, dir: -1 };
  }

  /** 轮到我说话：向台中前移半步，正面朝外 */
  takeStage(): void {
    this.stageTarget = 0.09;
    this.listenTarget = 0;
  }

  /** 别人说话/旁白：退回本位，侧身听 */
  yieldStage(): void {
    this.stageTarget = 0;
    this.listenTarget = 1;
  }

  /** 谢幕或重置：回本位、正身 */
  restPose(): void {
    this.stageTarget = 0;
    this.listenTarget = 0;
  }

  private frame(now: number): void {
    if (!this.running) return;
    const t = now / 1000 + this.phase;
    const pose = basePose();

    // 走位与听戏姿态平滑过渡，避免"瞬移"
    this.stageX += (this.stageTarget - this.stageX) * 0.075;
    this.listen += (this.listenTarget - this.listen) * 0.07;

    // 待机：呼吸、微摆、头轻晃、手臂微微起伏
    pose.bend += Math.sin(t * 0.92) * 1.15;
    pose.lean += Math.sin(t * 0.47 + 0.8) * 0.7;
    pose.head += Math.sin(t * 1.16 + 0.6) * 0.16 + 0.1;
    pose.headTurn += Math.sin(t * 0.63 + 1.3) * 0.28 + this.listen * 5.2 * this.facing;
    pose.sway += Math.sin(t * 0.84 + 0.3) * 1.3;
    pose.dy += Math.sin(t * 1.34) * 0.9;
    pose.arm += Math.sin(t * 0.83 + 0.4) * 1.25;
    pose.fore += Math.sin(t * 1.07 + 1.1) * 1.1;

    if (this.action) {
      const elapsed = now - this.action.start;
      const clip = this.action.clip;
      if (elapsed > clip.dur) {
        this.action = null;
      } else if (elapsed >= 0) {
        const p = clamp01(elapsed / clip.dur);
        let a = clip.keys[0];
        let b = clip.keys[clip.keys.length - 1];
        for (let i = 0; i < clip.keys.length - 1; i++) {
          if (p >= clip.keys[i][0] && p <= clip.keys[i + 1][0]) {
            a = clip.keys[i];
            b = clip.keys[i + 1];
            break;
          }
        }
        const span = b[0] - a[0] || 1;
        const k = smooth(clamp01((p - a[0]) / span));
        const keys: Array<keyof Pose> = ["bend", "lean", "head", "headTurn", "sway", "dy", "dx", "arm", "fore"];
        keys.forEach((key) => {
          const av = a[1][key] ?? 0;
          const bv = b[1][key] ?? 0;
          pose[key] += av + (bv - av) * k;
        });
      }
    }

    // 入退场
    if (this.entry) {
      const p = clamp01((now - this.entry.start) / this.entry.dur);
      if (p >= 1) {
        this.entry = null;
        this.travelling = 0;
      } else {
        const eased = smooth(p);
        this.travelling = this.entry.dir > 0 ? this.entry.from * (1 - eased) : this.entry.from * eased;
        pose.dy -= Math.abs(Math.sin(p * Math.PI * 4)) * 2.2;
        pose.sway += Math.sin(p * Math.PI * 4) * 2.4;
      }
    }

    try {
      this.render(pose, now);
    } catch (err) {
      if (!this.failed) {
        this.failed = true;
        const tip = document.createElement("span");
        tip.className = "ip-error";
        tip.textContent = `绘制失败：${err instanceof Error ? err.message : String(err)} · 画布 ${this.canvas.width}×${this.canvas.height}`;
        this.el.appendChild(tip);
      }
    }
    this.tickId = requestAnimationFrame((n) => this.frame(n));
  }

  /** 脊骨剪切变形：越往上横向偏移越大，每行再按角度转一点点 */
  private baseX(vx: number, vy: number, pose: Pose, px: number): number {
    const u = 1 - vy / this.ih;
    const a = rad(pose.bend * Math.pow(u, 1.5) + pose.sway * (1 - u) * 0.6);
    const shift = this.ih * 0.5 * rad(pose.bend) * u * u + pose.lean * u * this.ih * 0.0022;
    return this.iw / 2 + shift + (vx - this.iw / 2) * Math.cos(a) + px;
  }

  private baseY(vx: number, vy: number, pose: Pose, py: number): number {
    const u = 1 - vy / this.ih;
    const a = rad(pose.bend * Math.pow(u, 1.5) + pose.sway * (1 - u) * 0.6);
    const drop = -this.ih * 0.06 * Math.pow(rad(pose.bend), 2) * u;
    return vy + drop + (vx - this.iw / 2) * Math.sin(a) + py;
  }

  /** 上一帧网格绘制的耗时（毫秒），联调面板用来体检 */
  lastRenderMs = 0;
  private renderStart = 0;

  /** 操纵杆锚点：与骨骼同一套数学算出来，保证杆端贴着关节走 */
  private rodAnchors(pose: Pose, px: number, py: number): RodAnchors {
    const iw = this.iw;
    const ih = this.ih;
    const at = (x: number, y: number) => ({
      x: this.baseX(x, y, pose, px),
      y: this.baseY(x, y, pose, py),
    });
    const rotate = (p: { x: number; y: number }, c: { x: number; y: number }, a: number) => {
      const dx = p.x - c.x;
      const dy = p.y - c.y;
      return { x: c.x + dx * Math.cos(a) - dy * Math.sin(a), y: c.y + dx * Math.sin(a) + dy * Math.cos(a) };
    };

    const neck = at(iw / 2, ih * (1 - NECK_U));
    const waist = at(iw / 2, ih * 0.58);

    let nearHand = at(iw * 0.3, ih * 0.62);
    let farHand = at(iw * 0.7, ih * 0.6);
    if (this.rig) {
      const S = at(this.rig.shoulder[0] * iw, this.rig.shoulder[1] * ih);
      const E = at(this.rig.elbow[0] * iw, this.rig.elbow[1] * ih);
      const W = at(this.rig.wrist[0] * iw, this.rig.wrist[1] * ih);
      const a1 = rad(pose.arm * (this.rig.armScale ?? 1));
      const E2 = rotate(E, S, a1);
      const W2 = rotate(rotate(W, S, a1), E2, rad(pose.fore * (this.rig.armScale ?? 1)));
      nearHand = W2;
      // 远侧手是烤进贴图的静态臂，用镜像近似它此刻的位置
      farHand = at(iw - this.rig.wrist[0] * iw, this.rig.wrist[1] * ih);
    }
    return { neck, waist, nearHand, farHand };
  }

  private render(pose: Pose, now: number): void {
    const ctx = this.ctx;
    this.renderStart = performance.now();
    const iw = this.iw;
    const ih = this.ih;
    if (!this.texBody || !iw || !ih || !this.canvas.width) {
      this.decorate(pose);
      return;
    }
    // 画面缩进一圈：影人别顶满画布，四周留出操纵杆要被看见的空隙
    const fit = 0.94;
    const k = (this.canvas.width / iw) * fit; // 图像像素 → 画布像素
    const offX = (this.canvas.width - iw * k) / 2;
    const offY = 0; // 影人吊在幕上沿，下沿留出一截给操纵杆
    const px = pose.dx * (ih / BASE_H);
    const py = pose.dy * (ih / BASE_H);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // 操纵杆与牵引线：从幕布下沿伸上来，画在影人之前，被影人挡住一部分
    {
      const a = this.rodAnchors(pose, px, py);
      const dt = this.lastNow ? (now - this.lastNow) / 1000 : 0.016;
      this.lastNow = now;
      const sc = (q: { x: number; y: number }) => ({ x: q.x * k + offX, y: q.y * k + offY });
      this.rods.draw(
        ctx,
        { neck: sc(a.neck), waist: sc(a.waist), nearHand: sc(a.nearHand), farHand: sc(a.farHand) },
        dt,
        this.canvas.width,
        this.canvas.height,
      );
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    // 头部骨：绕颈部枢轴
    const neckU = NECK_U;
    const neckX = this.baseX(iw / 2, ih * (1 - neckU), pose, px);
    const neckY = this.baseY(iw / 2, ih * (1 - neckU), pose, py);
    const headRot = rad(pose.head * 3.4 + pose.lean * 0.3);
    const headDx = pose.headTurn * 0.012 * ih;
    const headDy = pose.head * 0.0053 * ih;

    const out = this.dstBody;
    for (let i = 0; i < this.bodyVerts.length; i++) {
      const v = this.bodyVerts[i];
      let x = this.baseX(v.x, v.y, pose, px);
      let y = this.baseY(v.x, v.y, pose, py);
      if (v.hw > 0.001) {
        const dx = x - neckX;
        const dy = y - neckY;
        const rx = dx * Math.cos(headRot) - dy * Math.sin(headRot) + neckX;
        const ry = dx * Math.sin(headRot) + dy * Math.cos(headRot) + neckY;
        x += (rx + headDx - x) * v.hw;
        y += (ry + headDy - y) * v.hw;
      }
      out[i * 2] = x * k + offX;
      out[i * 2 + 1] = y * k + offY;
    }
    this.drawMesh(this.texBody, this.bodyVerts, this.bodyTris, out);

    // 手臂骨：肩 → 肘 → 腕，三角网格线性混合蒙皮
    if (this.texArm && this.rig && this.armVerts.length) {
      const S = [this.rig.shoulder[0] * iw, this.rig.shoulder[1] * ih];
      const E = [this.rig.elbow[0] * iw, this.rig.elbow[1] * ih];
      const sX = this.baseX(S[0], S[1], pose, px);
      const sY = this.baseY(S[0], S[1], pose, py);
      const e0X = this.baseX(E[0], E[1], pose, px);
      const e0Y = this.baseY(E[0], E[1], pose, py);
      // 定妆图本身已经抬手的人物（如屈原抬手版），动作幅度按 rig 里的系数收着来
      const a1 = rad(pose.arm * (this.rig.armScale ?? 1));
      // 肘跟着肩转过去的新位置
      const edx = e0X - sX;
      const edy = e0Y - sY;
      const eX = sX + edx * Math.cos(a1) - edy * Math.sin(a1);
      const eY = sY + edx * Math.sin(a1) + edy * Math.cos(a1);
      const a2 = rad(pose.fore * (this.rig.armScale ?? 1));
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const c2 = Math.cos(a2);
      const s2 = Math.sin(a2);

      const aout = this.dstArm;
      for (let i = 0; i < this.armVerts.length; i++) {
        const v = this.armVerts[i];
        const bx = this.baseX(v.x, v.y, pose, px);
        const by = this.baseY(v.x, v.y, pose, py);
        // 上臂段
        const ux = bx - sX;
        const uy = by - sY;
        const p1x = sX + ux * c1 - uy * s1;
        const p1y = sY + ux * s1 + uy * c1;
        // 前臂段：在上臂结果基础上再绕肘转
        const fx = p1x - eX;
        const fy = p1y - eY;
        const p2x = eX + fx * c2 - fy * s2;
        const p2y = eY + fx * s2 + fy * c2;
        const wf = v.wf + v.wh;
        aout[i * 2] = (v.wu * p1x + wf * p2x) * k + offX;
        aout[i * 2 + 1] = (v.wu * p1y + wf * p2y) * k + offY;
      }
      this.drawMesh(this.texArm, this.armVerts, this.armTris, aout);
    }


    this.lastRenderMs = performance.now() - this.renderStart;
    this.decorate(pose);
  }

  private drawMesh(tex: CanvasImageSource, verts: V[], tris: number[], dst: Float32Array): void {
    const ctx = this.ctx;
    for (let t = 0; t < tris.length; t += 3) {
      const i0 = tris[t];
      const i1 = tris[t + 1];
      const i2 = tris[t + 2];
      // 源坐标必须用「图像像素」，仿射才会带上 k 的缩放；否则贴图按 1:1 画，画布一缩小就只剩左上角
      const s0x = verts[i0].x;
      const s0y = verts[i0].y;
      const s1x = verts[i1].x;
      const s1y = verts[i1].y;
      const s2x = verts[i2].x;
      const s2y = verts[i2].y;
      const d0x = dst[i0 * 2];
      const d0y = dst[i0 * 2 + 1];
      const d1x = dst[i1 * 2];
      const d1y = dst[i1 * 2 + 1];
      const d2x = dst[i2 * 2];
      const d2y = dst[i2 * 2 + 1];

      const denom = s0x * (s1y - s2y) + s1x * (s2y - s0y) + s2x * (s0y - s1y);
      if (Math.abs(denom) < 1e-6) continue;

      const a = (d0x * (s1y - s2y) + d1x * (s2y - s0y) + d2x * (s0y - s1y)) / denom;
      const b = (d0y * (s1y - s2y) + d1y * (s2y - s0y) + d2y * (s0y - s1y)) / denom;
      const c = (d0x * (s2x - s1x) + d1x * (s0x - s2x) + d2x * (s1x - s0x)) / denom;
      const d = (d0y * (s2x - s1x) + d1y * (s0x - s2x) + d2y * (s1x - s0x)) / denom;
      const e = d0x - a * s0x - c * s0y;
      const f = d0y - b * s0x - d * s0y;

      // 三角形各向外扩 0.7px：消掉相邻三角之间的发丝缝
      const cx = (d0x + d1x + d2x) / 3;
      const cy = (d0y + d1y + d2y) / 3;
      const grow = (x: number, y: number): [number, number] => {
        const dx = x - cx;
        const dy = y - cy;
        const len = Math.hypot(dx, dy) || 1;
        return [x + (dx / len) * 0.7, y + (dy / len) * 0.7];
      };
      const [g0x, g0y] = grow(d0x, d0y);
      const [g1x, g1y] = grow(d1x, d1y);
      const [g2x, g2y] = grow(d2x, d2y);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(g0x, g0y);
      ctx.lineTo(g1x, g1y);
      ctx.lineTo(g2x, g2y);
      ctx.closePath();
      ctx.clip();
      ctx.setTransform(a, b, c, d, e, f);
      ctx.drawImage(tex, 0, 0);
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** 走位、听戏、整身姿态（这些交给 CSS，省得每帧重算网格） */  private decorate(pose: Pose): void {
    const H = this.h || 200;
    const facing = this.facing;
    const travelPx = this.travelling * facing + this.stageX * H * facing;
    const squish = 1 - 0.045 * this.listen;
    const listenTilt = -1.4 * this.listen * facing;
    // 定妆图原图一律朝左：左位影人镜像后才是面向台中的文物，右位保持原朝向
    const flip = this.side === "left" ? -1 : 1;
    this.el.style.transform =
      `translate3d(${travelPx.toFixed(2)}px, 0, 0) scaleX(${(flip * squish).toFixed(3)}) rotate(${listenTilt.toFixed(2)}deg)`;
    this.el.style.setProperty("--ip-listen", this.listen.toFixed(2));
    this.el.style.setProperty("--ip-tilt", `${(pose.bend * 0.06).toFixed(2)}deg`);
  }

  /** 联调用：把一帧的网格极值摊出来，方便查「为什么画布空了」 */
  debugStats(): Record<string, unknown> {
    const extent = (dst: Float32Array) => {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < dst.length; i += 2) {
        x0 = Math.min(x0, dst[i]);
        x1 = Math.max(x1, dst[i]);
        y0 = Math.min(y0, dst[i + 1]);
        y1 = Math.max(y1, dst[i + 1]);
      }
      return [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)];
    };
    return {
      bitmap: [this.canvas.width, this.canvas.height],
      img: [this.iw, this.ih],
      k: this.iw ? +(this.canvas.width / this.iw).toFixed(3) : 0,
      bodyVerts: this.bodyVerts.length,
      armVerts: this.armVerts.length,
      texBody: !!this.texBody,
      texArm: !!this.texArm,
      h: this.h,
      bodyExtent: extent(this.dstBody),
      armExtent: extent(this.dstArm),
      travel: this.travelling,
      stageX: this.stageX,
    };
  }

  destroy(): void {
    this.running = false;
    cancelAnimationFrame(this.tickId);
    this.ro?.disconnect();
    this.el.remove();
  }
}

/**
 * 创建图片影人。找不到该人物的定妆图、或图片加载失败时，
 * 自动退回矢量影人，保证舞台永不空场。
 */
export function createImagePuppet(opts: ImagePuppetOptions): ShadowPuppetHandle {
  const skin = resolvePuppetSkin(opts.name);
  if (!skin) return createShadowPuppet(opts);

  const url = `/echo/assets/puppets/${skin.slug}.png`;
  const puppet = new ImagePuppet(opts, skin.slug);

  // 图片挂了就换矢量影人（同一时刻只保留一个）
  const probe = new Image();
  probe.onerror = () => {
    if (opts.allowFallback === false) return;
    const fallback = createShadowPuppet(opts);
    puppet.el.replaceWith(fallback.el);
    puppet.destroy();
    fallback.enter(0);
  };
  probe.src = url;

  return puppet;
}
