// 文物"皮影化"道具层：把展厅里的 3D 模型离屏渲成多角度剪影序列，
// 再用一层轻量 rAF 播放器把它摆到皮影台上——待机缓慢自转、被台词点到时亮起。
//
// 设计要点：
// 1. 用正交相机（OrthographicCamera）而不是透视相机，剪影不产生近大远小的畸变，更像皮影。
// 2. 每个角度渲两遍：一遍纯深棕实体（作轮廓），一遍法线图（作内部浮雕/镂空感），
//    再在 2D 画布上用 source-atop 把法线叠进轮廓内部，得到"有肉"的剪影而不是一片死黑。
// 3. 结果按文物 id 缓存进 IndexedDB，第二次打开秒出；失败静默降级，舞台保留原占位。

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export type ArtifactFramesOptions = {
  angleCount?: number;
  size?: number;
  cacheKey?: string;
};

export type ArtifactRigHandle = {
  el: HTMLDivElement;
  play: () => void;
  pause: () => void;
  /** 被台词点名：亮起、加速旋转、轻微放大 */
  highlight: (level?: number) => void;
  /** 回到待机 */
  calm: () => void;
  destroy: () => void;
};

const DB_NAME = "museum-artifact-frames";
const DB_STORE = "frames";
const DB_VERSION = 1;

const INK = 0x1d1209;

let renderer: THREE.WebGLRenderer | null = null;
let loader: GLTFLoader | null = null;

function getRenderer(size: number): THREE.WebGLRenderer {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setClearColor(0x000000, 0);
  }
  renderer.setSize(size, size, false);
  return renderer;
}

function getLoader(): GLTFLoader {
  if (!loader) loader = new GLTFLoader();
  return loader;
}

/* ---------- IndexedDB 缓存 ---------- */

function openDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function cacheGet(key: string): Promise<string[] | null> {
  const db = await openDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, "readonly");
      const req = tx.objectStore(DB_STORE).get(key);
      req.onsuccess = () => {
        const v = req.result;
        resolve(Array.isArray(v) && v.length > 0 ? (v as string[]) : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function cacheSet(key: string, frames: string[]): Promise<void> {
  const db = await openDB();
  if (!db) return;
  try {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).put(frames, key);
  } catch {
    /* 缓存失败不影响播放 */
  }
}

/* ---------- 剪影渲染 ---------- */

function frameModel(model: THREE.Object3D): void {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const scale = 1.7 / maxDim;
  model.scale.setScalar(scale);
  model.position.copy(center).multiplyScalar(-scale);
}

function applyMaterial(model: THREE.Object3D, make: () => THREE.Material): void {
  model.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.material = make();
      mesh.castShadow = false;
      mesh.receiveShadow = false;
    }
  });
}

/** 把深色剪影与法线浮雕合成成一张"皮影道具"彩图 */
async function composeFrame(solidUrl: string, reliefUrl: string, size: number): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return solidUrl;

  const load = (src: string) =>
    new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });

  const [solid, relief] = await Promise.all([load(solidUrl), load(reliefUrl)]);
  if (!solid) return solidUrl;

  ctx.drawImage(solid, 0, 0, size, size);
  if (relief) {
    // 只在剪影内部叠一层很淡的浮雕，让镂空花纹"有肉"；
    // 用 canvas filter 把法线图压成"牛皮暖褐"单色，避免出现红绿蓝的塑料感
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.globalAlpha = 0.3;
    ctx.filter = "sepia(1) saturate(1.7) hue-rotate(-8deg) brightness(0.82)";
    ctx.drawImage(relief, 0, 0, size, size);
    ctx.restore();
  }
  return canvas.toDataURL("image/png");
}

/**
 * 渲染文物多角度剪影序列。
 * @param modelPath 展厅里同一份 glb/bin 路径，例如 /echo/assets/models/cn-bronze-wine-ewer-gong.bin
 */
export async function renderArtifactFrames(
  modelPath: string,
  options: ArtifactFramesOptions = {},
): Promise<string[]> {
  const angleCount = options.angleCount ?? 24; // 15° 一帧，转起来才不像"四面翻牌"
  const size = options.size ?? 512;
  // 版本号参与缓存键：改了渲染参数就会自动重算，不会读到旧图
  const cacheKey = `${options.cacheKey ?? modelPath}#${angleCount}x${size}-v4`;

  const cached = await cacheGet(cacheKey);
  if (cached) return cached;

  const r = getRenderer(size);
  const scene = new THREE.Scene();
  const half = 1.0;
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 100);
  camera.position.set(0, 0.35, 3.2);
  camera.lookAt(0, 0, 0);

  const gltf = await getLoader().loadAsync(modelPath);
  const model = gltf.scene;
  frameModel(model);
  scene.add(model);

  const frames: string[] = [];
  for (let i = 0; i < angleCount; i++) {
    model.rotation.y = (i / angleCount) * Math.PI * 2;

    applyMaterial(model, () => new THREE.MeshBasicMaterial({ color: INK }));
    r.render(scene, camera);
    const solidUrl = r.domElement.toDataURL("image/png");

    applyMaterial(model, () => new THREE.MeshNormalMaterial());
    r.render(scene, camera);
    const reliefUrl = r.domElement.toDataURL("image/png");

    frames.push(await composeFrame(solidUrl, reliefUrl, size));
  }

  scene.remove(model);
  await cacheSet(cacheKey, frames);
  return frames;
}

/* ---------- 舞台道具播放器 ---------- */

export function createArtifactRig(frames: string[]): ArtifactRigHandle {
  const el = document.createElement("div");
  el.className = "artifact-rig";

  const imgs = frames.map((src, i) => {
    const img = new Image();
    img.className = "ar-frame";
    img.alt = "";
    img.decoding = "async";
    img.src = src;
    if (i === 0) img.dataset.on = "1";
    el.appendChild(img);
    return img;
  });

  let frameIdx = 0;
  let rafId = 0;
  let running = false;
  let last = 0;
  let acc = 0;
  let level = 0; // 0 待机 → 1 高亮
  let levelTarget = 0;
  let phase = 0;

  function show(idx: number) {
    if (idx === frameIdx) return;
    imgs[frameIdx]?.removeAttribute("data-on");
    frameIdx = idx;
    imgs[frameIdx]?.setAttribute("data-on", "1");
  }

  function tick(now: number) {
    if (!running) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;

    // 高亮程度平滑逼近目标（不硬切）
    level += (levelTarget - level) * Math.min(1, dt * 5);

    // 待机：慢慢自转，让观众看到器物的各个面
    // 被台词点到：转到正面帧停住，配合放大与暖光，像是"被端上台的展品"
    if (level > 0.55) {
      if (frameIdx !== 0) {
        acc += dt;
        const settlePer = 1.1 / frames.length; // 约 1.1 秒转回正面，帧多了不能太快
        while (acc >= settlePer) {
          acc -= settlePer;
          show((frameIdx + 1) % frames.length);
        }
      } else {
        acc = 0;
      }
    } else {
      const period = 10.5 - 4.5 * level; // 待机一圈约 10.5 秒
      acc += dt;
      const perFrame = period / frames.length;
      while (acc >= perFrame) {
        acc -= perFrame;
        show((frameIdx + 1) % frames.length);
      }
    }

    // 浮动 + 呼吸 + 高亮放大
    phase += dt * 1.1;
    const float = Math.sin(phase) * 1.6;
    const scale = 1 + 0.08 * level;
    el.style.transform = `translateX(-50%) translateY(${float.toFixed(2)}px) scale(${scale.toFixed(3)})`;
    el.style.setProperty("--ar-glow", (0.25 + 0.55 * level).toFixed(2));

    rafId = requestAnimationFrame(tick);
  }

  return {
    el,
    play() {
      if (running) return;
      running = true;
      last = 0;
      rafId = requestAnimationFrame(tick);
    },
    pause() {
      running = false;
      cancelAnimationFrame(rafId);
    },
    highlight(next = 0.9) {
      levelTarget = Math.max(0, Math.min(1, next));
    },
    calm() {
      levelTarget = 0;
    },
    destroy() {
      running = false;
      cancelAnimationFrame(rafId);
      el.remove();
    },
  };
}
