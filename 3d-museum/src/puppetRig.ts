// 由 make_rig.py 自动生成，勿手改：手臂分件的关节坐标（相对图宽高的比例）。
export type PuppetRig = {
  slug: string;
  name: string;
  size: [number, number];
  shoulder: [number, number];
  elbow: [number, number];
  wrist: [number, number];
  armUrl: string;
  bodyUrl: string;
  weightsUrl: string;
  armScale: number;
};

export const PUPPET_RIGS: Record<string, PuppetRig> = {
  "qinshihuang": {
    "slug": "qinshihuang",
    "name": "秦始皇",
    "size": [
      489,
      760
    ],
    "shoulder": [
      0.409,
      0.3132
    ],
    "elbow": [
      0.3027,
      0.4526
    ],
    "wrist": [
      0.2004,
      0.5316
    ],
    "armUrl": "/echo/assets/puppets/arm/qinshihuang-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/qinshihuang-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/qinshihuang-weights.png",
    "armScale": 1.0
  },
  "quyuan": {
    "slug": "quyuan",
    "name": "屈原",
    "size": [
      370,
      760
    ],
    "shoulder": [
      0.5784,
      0.2632
    ],
    "elbow": [
      0.4108,
      0.3579
    ],
    "wrist": [
      0.2486,
      0.2237
    ],
    "armUrl": "/echo/assets/puppets/arm/quyuan-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/quyuan-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/quyuan-weights.png",
    "armScale": 0.45
  },
  "libai": {
    "slug": "libai",
    "name": "李白",
    "size": [
      533,
      760
    ],
    "shoulder": [
      0.3846,
      0.3053
    ],
    "elbow": [
      0.2852,
      0.4105
    ],
    "wrist": [
      0.1876,
      0.4316
    ],
    "armUrl": "/echo/assets/puppets/arm/libai-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/libai-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/libai-weights.png",
    "armScale": 0.85
  },
  "fuhao": {
    "slug": "fuhao",
    "name": "妇好",
    "size": [
      507,
      760
    ],
    "shoulder": [
      0.5957,
      0.3684
    ],
    "elbow": [
      0.6351,
      0.5105
    ],
    "wrist": [
      0.643,
      0.5842
    ],
    "armUrl": "/echo/assets/puppets/arm/fuhao-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/fuhao-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/fuhao-weights.png",
    "armScale": 1.15
  },
  "zhangqian": {
    "slug": "zhangqian",
    "name": "张骞",
    "size": [
      444,
      760
    ],
    "shoulder": [
      0.3491,
      0.3053
    ],
    "elbow": [
      0.4099,
      0.4342
    ],
    "wrist": [
      0.4347,
      0.5197
    ],
    "armUrl": "/echo/assets/puppets/arm/zhangqian-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/zhangqian-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/zhangqian-weights.png",
    "armScale": 0.95
  },
  "huoqubing": {
    "slug": "huoqubing",
    "name": "霍去病",
    "size": [
      518,
      760
    ],
    "shoulder": [
      0.3668,
      0.3289
    ],
    "elbow": [
      0.2703,
      0.4342
    ],
    "wrist": [
      0.2124,
      0.5158
    ],
    "armUrl": "/echo/assets/puppets/arm/huoqubing-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/huoqubing-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/huoqubing-weights.png",
    "armScale": 1.22
  },
  "wuzetian": {
    "slug": "wuzetian",
    "name": "武则天",
    "size": [
      437,
      760
    ],
    "shoulder": [
      0.492,
      0.3553
    ],
    "elbow": [
      0.4485,
      0.4276
    ],
    "wrist": [
      0.4256,
      0.4763
    ],
    "armUrl": "/echo/assets/puppets/arm/wuzetian-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/wuzetian-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/wuzetian-weights.png",
    "armScale": 0.55
  },
  "xuanzang": {
    "slug": "xuanzang",
    "name": "玄奘",
    "size": [
      515,
      760
    ],
    "shoulder": [
      0.4369,
      0.3289
    ],
    "elbow": [
      0.3456,
      0.4237
    ],
    "wrist": [
      0.2757,
      0.4803
    ],
    "armUrl": "/echo/assets/puppets/arm/xuanzang-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/xuanzang-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/xuanzang-weights.png",
    "armScale": 0.9
  },
  "liqingzhao": {
    "slug": "liqingzhao",
    "name": "李清照",
    "size": [
      420,
      760
    ],
    "shoulder": [
      0.5119,
      0.3553
    ],
    "elbow": [
      0.4357,
      0.4579
    ],
    "wrist": [
      0.4,
      0.5526
    ],
    "armUrl": "/echo/assets/puppets/arm/liqingzhao-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/liqingzhao-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/liqingzhao-weights.png",
    "armScale": 0.6
  },
  "xinqiji": {
    "slug": "xinqiji",
    "name": "辛弃疾",
    "size": [
      493,
      760
    ],
    "shoulder": [
      0.2738,
      0.3053
    ],
    "elbow": [
      0.1947,
      0.3974
    ],
    "wrist": [
      0.1582,
      0.5026
    ],
    "armUrl": "/echo/assets/puppets/arm/xinqiji-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/xinqiji-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/xinqiji-weights.png",
    "armScale": 1.22
  },
  "qianlong": {
    "slug": "qianlong",
    "name": "乾隆",
    "size": [
      345,
      760
    ],
    "shoulder": [
      0.2754,
      0.4145
    ],
    "elbow": [
      0.1623,
      0.5263
    ],
    "wrist": [
      0.1159,
      0.6026
    ],
    "armUrl": "/echo/assets/puppets/arm/qianlong-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/qianlong-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/qianlong-weights.png",
    "armScale": 0.8
  },
  "sushi": {
    "slug": "sushi",
    "name": "苏轼",
    "size": [
      493,
      760
    ],
    "shoulder": [
      0.4057,
      0.3947
    ],
    "elbow": [
      0.3489,
      0.5263
    ],
    "wrist": [
      0.3286,
      0.6474
    ],
    "armUrl": "/echo/assets/puppets/arm/sushi-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/sushi-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/sushi-weights.png",
    "armScale": 0.5
  },
  "qinqiong": {
    "slug": "qinqiong",
    "name": "秦琼",
    "size": [
      525,
      760
    ],
    "shoulder": [
      0.5238,
      0.3447
    ],
    "elbow": [
      0.4419,
      0.4184
    ],
    "wrist": [
      0.3924,
      0.4684
    ],
    "armUrl": "/echo/assets/puppets/arm/qinqiong-arm.png",
    "bodyUrl": "/echo/assets/puppets/arm/qinqiong-body.png",
    "weightsUrl": "/echo/assets/puppets/arm/qinqiong-weights.png",
    "armScale": 1.25
  }
};

export function resolvePuppetRig(slug: string): PuppetRig | null {
  return PUPPET_RIGS[slug] ?? null;
}
