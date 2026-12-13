/**
 * 网格侧车读取（{slug}-mesh.json）
 * ------------------------------------------------------------------
 * 由离线管线 make_rig.py 产出：颈线、关节、躯干列带（肩线加密 14 列）、
 * 头茬独立块及其颈骨权重、袖摆块参数。
 *
 * 这里只负责取数据，不解释语义；渲染侧在 imagePuppet.buildBodyMesh 里消费。
 * 取不到（404 / 解析失败）就返回 null，调用方退回原来的 12 列均分网格，
 * 所以侧车缺失不会把画面弄坏。
 */

export type MeshPoint = [number, number];

export type TorsoBlock = {
  cols: number;
  colsShoulder?: number;
  verts: MeshPoint[];
  tris: number[];
  /** 顶点下标 → 颈骨权重，可能是数组也可能是 {"0":0.5} 这种对象 */
  headWeights: number[] | Record<string, number>;
  bands?: Array<{ rows: number[]; cols: number[]; v0: number; n: number }>;
};

export type HeadBlock = {
  cols?: number;
  rows?: number;
  verts: MeshPoint[];
  tris: number[];
  weights: number[] | Record<string, number>;
  bone?: string;
  seamWidth?: number;
};

export type SleeveBlock = {
  cols?: number;
  rows?: number;
  verts: MeshPoint[];
  tris: number[];
  bone?: string;
  lag?: number;
  amp?: number;
  texture?: string | null;
  reason?: string;
};

export type MeshSidecar = {
  v: number;
  slug: string;
  name?: string;
  size?: [number, number];
  /** 颈线在图片里的纵向位置（0 = 图顶，1 = 图底） */
  neckV: number;
  joints?: Partial<Record<"shoulder" | "elbow" | "wrist", MeshPoint>>;
  torso: TorsoBlock;
  head?: HeadBlock;
  sleeve?: SleeveBlock | null;
};

const cache = new Map<string, Promise<MeshSidecar | null>>();

function pickWeights(w: number[] | Record<string, number>, i: number): number {
  if (Array.isArray(w)) return typeof w[i] === "number" ? w[i] : 0;
  const v = w[String(i)];
  return typeof v === "number" ? v : 0;
}

export function torsoHeadWeight(mesh: MeshSidecar, i: number): number {
  return pickWeights(mesh.torso.headWeights, i);
}

export function headBoneWeight(mesh: MeshSidecar, i: number): number {
  return mesh.head ? pickWeights(mesh.head.weights, i) : 1;
}

/** 读侧车；同一个 slug 只请求一次 */
export function loadPuppetMesh(slug: string): Promise<MeshSidecar | null> {
  const hit = cache.get(slug);
  if (hit) return hit;
  const url = `/echo/assets/puppets/arm/${slug}-mesh.json`;
  const task = fetch(url, { cache: "force-cache" })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as MeshSidecar;
      if (!data || !data.torso || !Array.isArray(data.torso.verts) || !Array.isArray(data.torso.tris)) return null;
      return data;
    })
    .catch(() => null);
  cache.set(slug, task);
  return task;
}
