/**
 * 皮影操纵杆 + 牵引线（纯视觉，零交互）
 * ------------------------------------------------------------------
 * 真实皮影的影窗后面：艺人握着竹签/铁丝做的操纵杆，杆尖用细铁丝
 * 系在影人的颈、腰、双手上。本模块把这一层"幕后机关"画出来：
 *
 *   · 每具影人四根杆：颈（主杆，最粗）、腰、双手（细杆）；
 *   · 杆子从幕布下沿之外伸上来，只露半截；
 *   · 杆尖到骨骼节点之间是一根细铁丝，带一点松弛弧度和抖动；
 *   · 杆身用阻尼弹簧追骨骼，动作停下后仍在轻微回正——像有人握着。
 *
 * 直接画进影人自己的 canvas，且画在蒙皮网格之前：
 * 层级天然是「背景幕布 → 操纵杆/铁丝 → 影人」，也不会出现额外的合成层。
 */

export type RodPoint = { x: number; y: number };

export type RodAnchors = {
  neck: RodPoint;
  waist: RodPoint;
  nearHand: RodPoint;
  farHand: RodPoint;
};

type RodKey = keyof RodAnchors;

type RodSpec = {
  key: RodKey;
  width: number; // 杆底宽度（画布像素）
  gap: number; // 杆尖到骨骼的铁丝长度
  offset: number; // 杆底相对骨骼的水平偏移（占画布宽度比例）
  alpha: number; // 杆身不透明度
  phase: number;
};

const SPECS: RodSpec[] = [
  { key: "farHand", width: 4.0, gap: 16, offset: -0.34, alpha: 0.3, phase: 1.7 },
  { key: "neck", width: 6.0, gap: 14, offset: -0.1, alpha: 0.36, phase: 0.4 },
  { key: "waist", width: 5.0, gap: 18, offset: 0.14, alpha: 0.3, phase: 3.1 },
  { key: "nearHand", width: 4.0, gap: 16, offset: 0.34, alpha: 0.3, phase: 2.3 },
];

type RodState = RodSpec & {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ready: boolean;
};

const STIFF = 130; // 弹簧刚度：越大越跟手
const DAMP = 15; // 阻尼：越大越不抖
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export class PuppetRods {
  private states: RodState[] = SPECS.map((s) => ({ ...s, x: 0, y: 0, vx: 0, vy: 0, ready: false }));
  private t = 0;

  draw(ctx: CanvasRenderingContext2D, anchors: RodAnchors, dt: number, w: number, h: number): void {
    if (!w || !h) return;
    const step = clamp(dt, 0.001, 0.05);
    this.t += step;
    const baseY = h + 30; // 伸出画布下沿，看起来插在幕布外

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    this.states.forEach((st) => {
      const target = anchors[st.key];
      if (!target) return;
      if (!st.ready) {
        st.x = target.x;
        st.y = target.y;
        st.ready = true;
      }
      // 阻尼弹簧：杆尖带惯性追随骨骼，停下后轻微回摆
      st.vx += ((target.x - st.x) * STIFF - st.vx * DAMP) * step;
      st.vy += ((target.y - st.y) * STIFF - st.vy * DAMP) * step;
      st.x += st.vx * step;
      st.y += st.vy * step;

      const baseX = st.x + st.offset * w;
      const dx = st.x - baseX;
      const dy = st.y - baseY;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const tipX = st.x - ux * st.gap;
      const tipY = st.y - uy * st.gap;

      // 「手握竹签」的受力：横向速度让杆身略微弯
      const bow = clamp(st.vx * 0.012, -3.2, 3.2) + Math.sin(this.t * 1.7 + st.phase) * 0.9;
      const nx = -uy;
      const ny = ux;
      const w0 = st.width;
      const w1 = st.width * 0.36;
      const b0 = { x: baseX + nx * w0 * 0.5, y: baseY + ny * w0 * 0.5 };
      const b1 = { x: baseX - nx * w0 * 0.5, y: baseY - ny * w0 * 0.5 };
      const t0 = { x: tipX + nx * w1 * 0.5, y: tipY + ny * w1 * 0.5 };
      const t1 = { x: tipX - nx * w1 * 0.5, y: tipY - ny * w1 * 0.5 };
      const m0 = { x: (b0.x + t0.x) / 2 + nx * bow, y: (b0.y + t0.y) / 2 + ny * bow };
      const m1 = { x: (b1.x + t1.x) / 2 + nx * bow, y: (b1.y + t1.y) / 2 + ny * bow };

      const rodPath = new Path2D();
      rodPath.moveTo(b0.x, b0.y);
      rodPath.quadraticCurveTo(m0.x, m0.y, t0.x, t0.y);
      rodPath.lineTo(t1.x, t1.y);
      rodPath.quadraticCurveTo(m1.x, m1.y, b1.x, b1.y);
      rodPath.closePath();

      // 幕后的投影：杆子压在透光绢面上，先落一层虚影
      ctx.save();
      ctx.translate(2.2, 3.2);
      ctx.fillStyle = "rgba(22,10,2,0.2)";
      ctx.fill(rodPath);
      ctx.restore();

      // 竹木杆身
      ctx.fillStyle = `rgba(72,46,22,${st.alpha})`;
      ctx.strokeStyle = "rgba(30,18,8,0.5)";
      ctx.lineWidth = 0.9;
      ctx.fill(rodPath);
      ctx.stroke(rodPath);

      // 受光棱线
      ctx.strokeStyle = "rgba(255,228,176,0.34)";
      ctx.lineWidth = Math.max(1, w0 * 0.22);
      ctx.beginPath();
      ctx.moveTo(baseX + nx * w0 * 0.18, baseY + ny * w0 * 0.18);
      ctx.quadraticCurveTo(
        (baseX + tipX) / 2 + nx * (w0 * 0.12 + bow),
        (baseY + tipY) / 2 + ny * (w0 * 0.12 + bow),
        tipX + nx * w1 * 0.14,
        tipY + ny * w1 * 0.14,
      );
      ctx.stroke();

      // 竹木纹理：一暗一亮两道，避免木杆变成塑料棍
      const grainEdge = (sign: number, alpha: number, color: string, width: number) => {
        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(baseX + nx * w0 * 0.3 * sign, baseY + ny * w0 * 0.3 * sign + (baseY - baseY) * 0);
        ctx.quadraticCurveTo(
          (baseX + tipX) / 2 + nx * (w0 * 0.24 * sign + bow * 0.6),
          (baseY + tipY) / 2 + ny * (w0 * 0.24 * sign + bow * 0.6),
          tipX + nx * w1 * 0.26 * sign,
          tipY + ny * w1 * 0.26 * sign,
        );
        ctx.stroke();
        ctx.globalAlpha = 1;
      };
      grainEdge(1, 0.34, "#170d04", 0.8);
      grainEdge(-1, 0.2, "#e8c58f", 0.6);

      // 牵引铁丝：杆尖 → 骨骼，松弛弧度带呼吸抖动
      const sag = 3 + 2.4 * Math.sin(this.t * 1.5 + st.phase) + Math.min(4, Math.hypot(st.vx, st.vy) * 0.02);
      const mx = (tipX + st.x) / 2 + nx * sag;
      const my = (tipY + st.y) / 2 + ny * sag;

      ctx.strokeStyle = "rgba(24,14,4,0.3)";
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(tipX + 1.2, tipY + 1.8);
      ctx.quadraticCurveTo(mx + 1.2, my + 1.8, st.x + 1.2, st.y + 1.8);
      ctx.stroke();

      ctx.strokeStyle = "rgba(48,34,18,0.62)";
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.quadraticCurveTo(mx, my, st.x, st.y);
      ctx.stroke();

      // 铁丝受光的一丝亮边
      ctx.strokeStyle = "rgba(236,212,166,0.16)";
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(tipX + 0.4, tipY - 0.5);
      ctx.quadraticCurveTo(mx + 0.4, my - 0.5, st.x + 0.4, st.y - 0.5);
      ctx.stroke();

      // 杆尖的系线环
      ctx.fillStyle = "rgba(148,110,64,0.6)";
      ctx.beginPath();
      ctx.arc(tipX, tipY, Math.max(1.4, w1 * 0.6), 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.restore();
  }
}
