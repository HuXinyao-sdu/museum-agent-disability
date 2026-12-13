/**
 * 文物放大镜 · 纹饰解析层
 * 在馆藏图鉴详情页的文物图上提供一个放大镜入口，点击后在原图之上叠加解析层：
 * 金色描线（由静帧纹理的自适应边缘抽取生成，与图像同分辨率、像素级对齐）+ 编号热区 + 释义卡片。
 * 支持 ESC 退出、点击空白退出、滚轮/双指缩放、开关状态记忆。
 */

export interface LensSpot {
  name: string;
  kind: string;
  era: string;
  desc: string;
  /** 热区中心，归一化坐标（相对静帧，0–1） */
  x: number;
  y: number;
}

export interface LensArt {
  /** 静帧：/theater/lens/<id>.png */
  image: string;
  /** 金色描线层：/theater/lens/<id>_gold.png */
  gold: string;
  /** 深色器物的线稿加强系数（默认 1） */
  boost?: number;
  spots: LensSpot[];
}

export const LENS_ARTS: Record<string, LensArt> = {
  siyangfangzun: {
    image: "/theater/lens/siyangfangzun.png",
    gold: "/theater/lens/siyangfangzun_gold.png",
    boost: 1.38,
    spots: [
      {
        name: "卷角羊首",
        kind: "圆雕动物造型",
        era: "商代晚期 · 约前 13–11 世纪",
        desc: "尊肩四角各铸一只立体羊首，羊角粗壮盘曲、双目圆睁，羊身与器腹融为一体，四羊相背而合。把写实动物与方形礼器结合，是商代青铜铸造的巅峰手法。",
        x: 0.29,
        y: 0.49,
      },
      {
        name: "羊首（正面）",
        kind: "圆雕 · 高浮雕",
        era: "商代晚期",
        desc: "正对观者的一只羊首，双角自额顶向两侧翻卷，颈下与器壁相接，形成肩部最强的立体转折，也是整器最醒目的视觉中心。",
        x: 0.52,
        y: 0.49,
      },
      {
        name: "扉棱",
        kind: "铸造工艺构件",
        era: "商代晚期",
        desc: "器身四角与中线处凸起的棱脊称扉棱，既是合范铸造留下的范缝，又被有意做成装饰，把器表纵向分段，让厚重的方尊显得挺拔峭立。",
        x: 0.47,
        y: 0.29,
      },
      {
        name: "颈部纹饰带",
        kind: "蕉叶纹 / 云雷纹",
        era: "商代晚期",
        desc: "尊颈修长，满饰细密的云雷纹地，纹样随器壁纵向展开，与肩部的羊首相接，形成由疏到密的节奏。",
        x: 0.52,
        y: 0.23,
      },
      {
        name: "圈足夔纹",
        kind: "夔龙纹",
        era: "商代晚期",
        desc: "圈足一周饰夔龙纹，龙身侧视、蜿蜒盘曲，托住整器的重心。夔龙为独足神龙，是商代礼器上最常见的动物母题之一。",
        x: 0.5,
        y: 0.78,
      },
    ],
  },
  matafeiyan: {
    image: "/theater/lens/matafeiyan.png",
    gold: "/theater/lens/matafeiyan_gold.png",
    spots: [
      {
        name: "昂首嘶鸣",
        kind: "圆雕头部",
        era: "东汉 · 约公元 2 世纪",
        desc: "马头高昂、张口露齿，双耳如削，作奔跑中的嘶鸣状。头部微微偏向一侧，把疾驰中的力量感与野性一并带出。",
        x: 0.32,
        y: 0.28,
      },
      {
        name: "颈鬃",
        kind: "线刻鬃毛",
        era: "东汉",
        desc: "颈背鬃毛以细密平行的刻线表现，随颈部弧线扬起，是判断奔马速度与风向的细节，也是汉代青铜线刻的典型处理。",
        x: 0.43,
        y: 0.3,
      },
      {
        name: "流云纹",
        kind: "错银 / 线刻云气纹",
        era: "东汉",
        desc: "颈胸之间满布线刻流云纹，线条回旋连绵，如风掠体表。汉人以此表现天马行空的气韵，也让青铜表面在光下有细密的层次。",
        x: 0.46,
        y: 0.5,
      },
      {
        name: "后躯卷云纹",
        kind: "云气纹",
        era: "东汉",
        desc: "臀股处云纹卷曲收束，与颈部流云首尾呼应，把整匹马的动势串成一条连续的线。",
        x: 0.61,
        y: 0.52,
      },
      {
        name: "扬尾",
        kind: "圆雕尾饰",
        era: "东汉",
        desc: "马尾上扬打结，末端作流云状收尾，既符合奔跑时的惯性，又让整器的轮廓在空中多出一道轻盈的弧。",
        x: 0.64,
        y: 0.35,
      },
    ],
  },
  qingtongniu: {
    image: "/theater/lens/qingtongniu.png",
    gold: "/theater/lens/qingtongniu_gold.png",
    spots: [
      {
        name: "回望牛首",
        kind: "圆雕头部",
        era: "商周 · 约前 13–11 世纪",
        desc: "牛首向后回望，双角横出、双目圆鼓，口鼻写实。回望的姿态让静态的铜牛有了动作，是先民观察写生能力的直接证据。",
        x: 0.68,
        y: 0.23,
      },
      {
        name: "卷角",
        kind: "圆雕角饰",
        era: "商周",
        desc: "牛角自额顶横出再上卷，角身刻有横向的节状纹，是整器最有力的轮廓线，也是判断牛种与铸造分范方式的关键。",
        x: 0.51,
        y: 0.26,
      },
      {
        name: "背部夔纹带",
        kind: "夔龙纹",
        era: "商周",
        desc: "牛背至颈侧环绕夔龙纹带，龙身侧视、一足卷尾，与牛体浑然一体。动物造型上再饰动物纹，是商周青铜的常见做法。",
        x: 0.41,
        y: 0.36,
      },
      {
        name: "腹部云雷纹",
        kind: "云雷纹",
        era: "商周",
        desc: "牛腹满铺云雷纹，以连续回旋的方折线条构成，象征流动的云气与雷声。线条随牛体起伏转折，贴合肌理，不见生硬拼接。",
        x: 0.49,
        y: 0.51,
      },
      {
        name: "垂尾",
        kind: "圆雕尾饰",
        era: "商周",
        desc: "尾部贴体下垂、末端外撇，与四蹄共同构成稳定的支撑，让写实的牛身在礼器体系中保持庄重的立姿。",
        x: 0.29,
        y: 0.47,
      },
    ],
  },
  handaiqingtongbianzhong: {
    image: "/theater/lens/handaiqingtongbianzhong.png",
    gold: "/theater/lens/handaiqingtongbianzhong_gold.png",
    spots: [
      {
        name: "蟠螭钮",
        kind: "钟钮 · 圆雕",
        era: "汉代 · 约前 2 世纪",
        desc: "钟顶的悬挂钮铸成蟠螭相缠之形，龙身交绕、首尾互衔。钮既是受力构件，也是编钟上最自由的一处圆雕。",
        x: 0.48,
        y: 0.22,
      },
      {
        name: "篆带",
        kind: "纹饰带",
        era: "汉代",
        desc: "钟体上横向的条带称篆带，带内填细密纹样，把钟面分成数层，既划分了音区，也让厚重的钟体有了横向的节奏。",
        x: 0.39,
        y: 0.41,
      },
      {
        name: "乳钉",
        kind: "枚 · 声学构件",
        era: "汉代",
        desc: "钟面凸起的圆钉称“枚”或“乳钉”，成组排列。它不只是装饰：枚能改变钟体的振动分布，使敲击时泛音更集中、音色更清亮悠远。",
        x: 0.59,
        y: 0.36,
      },
      {
        name: "鼓部纹饰",
        kind: "蟠虺纹 / 云纹",
        era: "汉代",
        desc: "钟体下部敲击处称鼓部，满饰蟠虺云纹，线条细若游丝。此处壁厚经过调校，是决定音高的关键部位，纹饰之下藏着汉代的声学经验。",
        x: 0.51,
        y: 0.63,
      },
    ],
  },
};

const STYLE_ID = "lens-style";
const CSS = `
.detail-img.lens-on canvas{visibility:hidden}
.lens-fab{position:absolute;right:18px;bottom:18px;z-index:6;width:54px;height:54px;border-radius:50%;
  border:1px solid rgba(201,162,39,.75);background:rgba(18,15,11,.82);backdrop-filter:blur(6px);
  color:#e6c766;display:flex;align-items:center;justify-content:center;cursor:pointer;
  transition:transform .28s cubic-bezier(.22,.9,.24,1),box-shadow .28s,background .28s;box-shadow:0 8px 24px rgba(0,0,0,.22);}
.lens-fab:hover{transform:scale(1.08);background:rgba(18,15,11,.94);box-shadow:0 10px 30px rgba(201,162,39,.28);}
.lens-fab svg{width:26px;height:26px;display:block}
.lens-fab-tip{position:absolute;right:64px;bottom:26px;z-index:6;white-space:nowrap;font-size:12px;letter-spacing:1px;
  color:#f4e9d2;background:rgba(24,20,15,.78);border:1px solid rgba(201,162,39,.34);border-radius:999px;
  padding:5px 12px;opacity:0;transform:translateX(6px);transition:.24s;pointer-events:none}
.lens-fab:hover + .lens-fab-tip,.lens-fab-tip.on{opacity:1;transform:none}

.lens-layer{position:absolute;inset:0;z-index:8;display:flex;align-items:center;justify-content:center;
  background:#15120e;opacity:0;pointer-events:none;transition:opacity .42s ease}
.lens-layer.on{opacity:1;pointer-events:auto}
.lens-frame{position:relative;aspect-ratio:1/1;height:100%;max-height:100%;max-width:100%;overflow:hidden;
  background:radial-gradient(120% 120% at 50% 38%,#2a251d 0%,#17140f 62%,#100e0a 100%);
  cursor:grab;touch-action:none}
.lens-frame.grabbing{cursor:grabbing}
.lens-zoom{position:absolute;inset:0;transform-origin:50% 50%;will-change:transform;transition:transform .12s linear}
.lens-base,.lens-gold{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;user-select:none;-webkit-user-drag:none}
.lens-base{filter:saturate(1.06) contrast(1.05) brightness(.9)}
.lens-vignette{position:absolute;inset:0;pointer-events:none;
  background:radial-gradient(58% 58% at 50% 46%,rgba(0,0,0,0) 40%,rgba(8,6,4,.42) 78%,rgba(8,6,4,.82) 100%)}
.lens-gold{opacity:0;transition:opacity .8s ease .12s;filter:drop-shadow(0 0 1.5px rgba(0,0,0,.6)) drop-shadow(0 0 4px rgba(201,162,39,.35))}
.lens-layer.on .lens-gold{opacity:.96}
.lens-frame.pulse .lens-gold{filter:drop-shadow(0 0 6px rgba(226,193,102,.85)) brightness(1.12)}

.lens-spot{position:absolute;width:26px;height:26px;border-radius:50%;transform:translate(-50%,-50%);
  border:1px solid rgba(244,233,210,.7);background:rgba(24,20,15,.55);color:#f0d89b;font-size:12px;line-height:1;
  display:flex;align-items:center;justify-content:center;cursor:pointer;letter-spacing:0;
  transition:transform .22s,background .22s,border-color .22s,box-shadow .22s;box-shadow:0 0 0 0 rgba(201,162,39,.4)}
.lens-spot:hover,.lens-spot.active{background:rgba(201,162,39,.9);color:#1b1710;border-color:#f4e9d2;
  box-shadow:0 0 0 6px rgba(201,162,39,.18)}
.lens-spot::after{content:"";position:absolute;inset:-9px;border-radius:50%;border:1px solid rgba(201,162,39,.0);transition:.3s}
.lens-spot.active::after{border-color:rgba(201,162,39,.5)}

.lens-hud{position:absolute;left:20px;top:18px;z-index:3;pointer-events:none;color:#f4e9d2}
.lens-hud b{display:block;font-size:13px;letter-spacing:3px;font-weight:500}
.lens-hud span{display:block;margin-top:6px;font-size:11px;letter-spacing:1.5px;color:rgba(244,233,210,.55)}

.lens-card{position:absolute;left:16px;bottom:16px;max-width:332px;z-index:4;
  background:rgba(22,18,13,.86);backdrop-filter:blur(10px);border:1px solid rgba(201,162,39,.3);
  border-radius:10px;padding:16px 18px;color:#efe4cd;opacity:0;transform:translateY(10px);transition:.34s;pointer-events:none}
.lens-card.on{opacity:1;transform:none;pointer-events:auto}
.lens-card h4{margin:0 0 4px;font-size:16px;letter-spacing:2px;color:#f6e6bd;font-weight:500}
.lens-card .k{font-size:11px;letter-spacing:1.5px;color:#c9a227;margin-bottom:10px}
.lens-card p{margin:0;font-size:12.5px;line-height:1.95;color:rgba(239,228,205,.86)}
.lens-card .x{position:absolute;right:10px;top:8px;background:none;border:none;color:rgba(239,228,205,.5);cursor:pointer;font-size:14px}

.lens-hint{position:absolute;right:18px;top:20px;z-index:3;font-size:11px;letter-spacing:1.5px;
  color:rgba(244,233,210,.45);pointer-events:none}
.lens-tip{position:absolute;z-index:5;transform:translate(-50%,-140%);background:rgba(201,162,39,.94);color:#1b1710;
  font-size:11px;letter-spacing:1px;padding:4px 9px;border-radius:4px;pointer-events:none;opacity:0;transition:.18s;white-space:nowrap}
.lens-tip.on{opacity:1}
@media (max-width:820px){
  .lens-fab{width:60px;height:60px;right:14px;bottom:14px}
  .lens-card{left:12px;right:12px;bottom:12px;max-width:none;padding:14px}
  .lens-hud{left:14px;top:14px}
  .lens-spot{width:30px;height:30px}
}
`;

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement("style");
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

const MAG_SVG = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <circle cx="10.5" cy="10.5" r="6.6" stroke="currentColor" stroke-width="1.6"/>
  <path d="M15.4 15.4 L21 21" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  <path d="M8.2 9.4c.5-.8 1.3-1.3 2.3-1.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity=".7"/>
</svg>`;

export function hasLens(id: string) {
  return Boolean(LENS_ARTS[id]);
}

interface MountOptions {
  container: HTMLElement;
  id: string;
  name: string;
}

export function mountArtifactLens({ container, id, name }: MountOptions) {
  const art = LENS_ARTS[id];
  if (!art) return null;
  ensureStyle();
  container.querySelector(".lens-root")?.remove();

  const root = document.createElement("div");
  root.className = "lens-root";
  root.innerHTML = `
    <button class="lens-fab" type="button" aria-label="文物放大镜 · 查看纹饰细节">${MAG_SVG}</button>
    <div class="lens-fab-tip">点击放大纹饰细节</div>
    <div class="lens-layer" role="dialog" aria-modal="false" aria-label="纹饰解析">
      <div class="lens-frame">
        <div class="lens-zoom">
          <img class="lens-base" src="${art.image}" alt="${name} 高清静帧" draggable="false" />
          <div class="lens-vignette"></div>
          <img class="lens-gold" src="${art.gold}" alt="" aria-hidden="true" draggable="false" style="filter:brightness(${(art.boost ?? 1).toFixed(2)}) drop-shadow(0 0 1.5px rgba(0,0,0,.6)) drop-shadow(0 0 4px rgba(201,162,39,.35))" />
          ${art.spots
            .map(
              (s, i) =>
                `<button class="lens-spot" type="button" data-i="${i}" style="left:${(s.x * 100).toFixed(2)}%;top:${(
                  s.y * 100
                ).toFixed(2)}%">${i + 1}</button>`,
            )
            .join("")}
        </div>
        <div class="lens-hud"><b>纹饰解析 · ${name}</b><span>金线沿纹理轮廓描出，点击编号查看释义</span></div>
        <div class="lens-hint">滚轮 / 双指缩放 · ESC 退出</div>
        <div class="lens-card">
          <button class="x" type="button" aria-label="收起释义">✕</button>
          <h4></h4>
          <div class="k"></div>
          <p></p>
        </div>
        <div class="lens-tip"></div>
      </div>
    </div>`;
  container.appendChild(root);

  const fab = root.querySelector<HTMLButtonElement>(".lens-fab")!;
  const fabTip = root.querySelector<HTMLElement>(".lens-fab-tip")!;
  const layer = root.querySelector<HTMLElement>(".lens-layer")!;
  const frame = root.querySelector<HTMLElement>(".lens-frame")!;
  const zoom = root.querySelector<HTMLElement>(".lens-zoom")!;
  const card = root.querySelector<HTMLElement>(".lens-card")!;
  const cardTitle = card.querySelector("h4")!;
  const cardKind = card.querySelector(".k")!;
  const cardDesc = card.querySelector("p")!;
  const tip = root.querySelector<HTMLElement>(".lens-tip")!;
  const spots = Array.from(root.querySelectorAll<HTMLButtonElement>(".lens-spot"));
  const memKey = `sdu:lens:${id}`;

  let open = false;
  let scale = 1;
  let tx = 0;
  let ty = 0;
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchStart = 0;
  let scaleAtPinch = 1;

  function applyTransform() {
    zoom.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
  }

  function clampPan() {
    const max = (scale - 1) * frame.clientWidth * 0.5;
    const maxY = (scale - 1) * frame.clientHeight * 0.5;
    tx = Math.min(max, Math.max(-max, tx));
    ty = Math.min(maxY, Math.max(-maxY, ty));
  }

  function setOpen(next: boolean, remember = true) {
    if (next === open) return;
    open = next;
    layer.classList.toggle("on", open);
    container.classList.toggle("lens-on", open);
    if (!open) {
      card.classList.remove("on");
      spots.forEach((s) => s.classList.remove("active"));
      scale = 1;
      tx = 0;
      ty = 0;
      applyTransform();
    }
    if (remember) {
      try {
        localStorage.setItem(memKey, open ? "1" : "0");
      } catch {
        /* ignore */
      }
    }
  }

  function showCard(i: number) {
    const s = art.spots[i];
    cardTitle.textContent = s.name;
    cardKind.textContent = `${s.kind} · ${s.era}`;
    cardDesc.textContent = s.desc;
    card.classList.add("on");
    spots.forEach((el, idx) => el.classList.toggle("active", idx === i));
  }

  function selectSpot(i: number) {
    spots.forEach((el, idx) => el.classList.toggle("active", idx === i));
    // 详情页接入了右侧纹饰面板时优先用面板，避免卡片压住文物
    const hooked = (window as unknown as { __lensPanelHooked?: boolean }).__lensPanelHooked;
    window.dispatchEvent(new CustomEvent("lens-spot", { detail: art.spots[i] }));
    if (!hooked) showCard(i);
  }

  fab.addEventListener("click", () => setOpen(!open));
  fab.addEventListener("mouseenter", () => fabTip.classList.add("on"));
  fab.addEventListener("mouseleave", () => fabTip.classList.remove("on"));

  spots.forEach((el, i) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      selectSpot(i);
    });
    el.addEventListener("mouseenter", () => {
      const s = art.spots[i];
      const r = el.getBoundingClientRect();
      const fr = frame.getBoundingClientRect();
      tip.textContent = s.name;
      tip.style.left = `${r.left - fr.left + r.width / 2}px`;
      tip.style.top = `${r.top - fr.top}px`;
      tip.classList.add("on");
      frame.classList.add("pulse");
    });
    el.addEventListener("mouseleave", () => {
      tip.classList.remove("on");
      frame.classList.remove("pulse");
    });
  });

  card.querySelector(".x")!.addEventListener("click", () => {
    card.classList.remove("on");
    spots.forEach((s) => s.classList.remove("active"));
  });

  // 点击空白处退出（点在编号或卡片上不退出）
  layer.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement;
    if (t.closest(".lens-spot") || t.closest(".lens-card")) return;
    if (scale > 1.02) {
      // 放大状态下先复位
      scale = 1;
      tx = 0;
      ty = 0;
      applyTransform();
      return;
    }
    setOpen(false);
  });

  // 缩放与拖动
  frame.addEventListener("pointerdown", (ev) => {
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    frame.setPointerCapture(ev.pointerId);
    frame.classList.add("grabbing");
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
      scaleAtPinch = scale;
    }
  });
  frame.addEventListener("pointermove", (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    const prev = pointers.get(ev.pointerId)!;
    const dx = ev.clientX - prev.x;
    const dy = ev.clientY - prev.y;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchStart > 0) {
        scale = Math.min(3.2, Math.max(1, (scaleAtPinch * dist) / pinchStart));
        clampPan();
        applyTransform();
      }
    } else if (scale > 1.02) {
      tx += dx;
      ty += dy;
      clampPan();
      applyTransform();
    }
  });
  const endPointer = (ev: PointerEvent) => {
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) pinchStart = 0;
    if (pointers.size === 0) frame.classList.remove("grabbing");
  };
  frame.addEventListener("pointerup", endPointer);
  frame.addEventListener("pointercancel", endPointer);
  frame.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      const next = Math.min(3.2, Math.max(1, scale - ev.deltaY * 0.0016));
      scale = next;
      if (scale <= 1.02) {
        scale = 1;
        tx = 0;
        ty = 0;
      }
      clampPan();
      applyTransform();
    },
    { passive: false },
  );

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape" && open) {
      ev.stopPropagation();
      if (scale > 1.02) {
        scale = 1;
        tx = 0;
        ty = 0;
        applyTransform();
      } else {
        setOpen(false);
      }
    }
  };
  window.addEventListener("keydown", onKey);

  // 记忆：上次开着，回来仍开着；?lens=1 便于截图与演示直接进入
  try {
    if (localStorage.getItem(memKey) === "1") setOpen(true, false);
  } catch {
    /* ignore */
  }
  const qs = new URLSearchParams(location.search);
  if (qs.get("lens") === "1") {
    setOpen(true, false);
    const rawSpot = qs.get("spot");
    const n = rawSpot === null ? NaN : Number(rawSpot);
    if (Number.isFinite(n) && n >= 0 && n < art.spots.length) selectSpot(n);
  }

  return { open: () => setOpen(true), close: () => setOpen(false), destroy: () => { window.removeEventListener("keydown", onKey); root.remove(); container.classList.remove("lens-on"); } };
}
