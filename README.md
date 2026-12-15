# 智识千面 · 有声无界 —— 面向听障观众的数字博物馆平台

<p align="center">
  <img src="docs/images/promo-banner.jpg" alt="智识千面 · 有声无界：52 件三维文物 · 可漫游数字展厅 · 手语无障碍讲解" width="100%">
</p>

一个可漫游的 3D 数字博物馆：52 件馆藏在同一座展厅里陈列，观众除了看图鉴、读简介，还能看数字人用**手语**把文物讲清楚，让历史人物开口对话，让文物线索变成电影化短片。

面向**听障观众**：普通数字展厅默认"能听见"，而我们把讲解从声音里拿出来，重新放进画面和手语里。

---

## 一、四种真实场景

| 场景 | 入口 | 实际说明 |
| --- | --- | --- |
| 手语智能讲解 | 展厅右侧「手语讲解」 | 提问 → 中文手语数字人实时演示 + 词条顺序 + 讲解文本。核心是本地姿态识别与手语动作库，断网也能用 |
| 古人对话 | 「古人对话」 | 选中文物自动推荐相关历史人物（霍去病、妇好、李清照……），可用古文/白话两种文体追问，答案基于馆藏知识库 RAG |
| 儿童动画 / 历史影像 | 「儿童动画」「历史影像」 | 儿童版白话讲解动画；文物线索电影化短片，独立放映层。《踏燕而行》为完整成片，其余 11 件为 4 幕剧照轮播的图文影片 |
| 馆藏图鉴 | 首页 → 馆藏图鉴 | 3D 文物转台、纹饰放大镜（金线描纹+热区讲解）、文物地图分布、检索与分类 |

另有文博小游戏（games.html）与项目介绍页（about.html）。

## 二、技术栈

- 前端：Vite + TypeScript + Three.js（`@pixiv/three-vrm` 渲染数字人），无 UI 框架，样式手写
- 展厅后端：Python 标准库 HTTP 服务（`http.server`），零第三方依赖，负责问答、知识库、剧本、语音
- 手语服务：Python + MediaPipe 姿态识别 + 本地手语动作库（NPZ 关键帧），独立进程，可局域网共享给其他终端
- 数据：JSON 知识库 + 文物清单自动生成脚本；3D 模型为 glTF/Draco

## 三、目录结构

```
new/
├─ 一键启动.bat            三个服务一键拉起
├─ 启动方法.txt            换电脑/给同学演示的完整步骤与排查
├─ 答辩演示手册.md         8 分钟演示动线、兜底方案、评委提问准备
├─ 3d-museum/              展厅前端 + 问答后端
│  ├─ src/                 展厅、图鉴、讲解员、皮影、短片、小游戏
│  ├─ public/              模型、人物图、戏台与短片素材、文物清单
│  ├─ agent/museum-agent/  问答后端、知识库、人物档案、后台页面
│  ├─ scripts/             构建期脚本（文物清单、Echo 资源导入、dev-all）
│  └─ tools/               剧本抽检、语音预渲染、音色验收
└─ MuseumSign/             手语讲解服务（独立进程，端口 8765）
   ├─ app/                 识别、检索、动作生成、HTTP 服务
   ├─ data/                手语知识库、词表、复合规则、识别模板
   ├─ assets/              动作关键帧、数字人模型、姿态模型
   └─ web/                 手语问答页面与 3D 数字人播放器
```

## 四、怎么跑起来

最快：双击根目录 `一键启动.bat`，然后打开 <http://127.0.0.1:5173/hall.html>。

手动分三窗口（第一次装依赖见 `启动方法.txt`）：

```bash
# 1) 手语服务（端口 8765）
cd MuseumSign && setup.bat        # 只需第一次
start.bat

# 2) 展厅前端（端口 5173）+ 3) 问答后端（端口 8300）
cd 3d-museum
npm install                       # 只需第一次
npm run dev:all
```

没装 Python 的电脑可以跳过 `setup.bat`：把便携运行时的 `runtime` 文件夹放进 `MuseumSign`（得到 `MuseumSign\runtime\python.exe`），`start.bat` 与 `一键启动.bat` 都会自动优先用它。

只演示手语讲解时，第 3 步可以不做；抽屉会自动探活，服务后起也会自己连上。

## 五、模型与素材来源

- 52 件文物的三维扫描：Smithsonian Open Access（CC0）等公开馆藏，逐件在 `src/worldArtifacts.ts` 的 `modelCredit` 字段标注
- 本地补充模型：`public/my_art/` 下 7 件（编钟、马踏飞燕、四羊方尊等）
- 历史人物形象：AI 生成定妆图，用于对话头像与皮影戏台
- 电影化短片：AI 视频生成，成片与分镜 prompt 均在 `public/theater/films.json`；缺片的 11 件用 AI 生成的 4 幕文物剧照补位（`public/theater/films/<文物id>/stills/`）
- 详细授权见 `3d-museum/ATTRIBUTION.md` 与 `MuseumSign/THIRD_PARTY_NOTICES.md`

## 六、已知限制

1. 手语服务依赖本地 Python 环境与姿态模型；换机器要么重跑 `setup.bat`，要么解压便携运行时到 `MuseumSign\runtime`。首次启动需要十几秒。
2. 大模型问答需要 API Key；没有 Key 时自动降级为本地知识库检索，回答更短但不会空。
3. 仓库含 3D 模型与视频，约 1.1 GB，克隆建议 `git clone --depth 1`。

## 七、更多文档

- `3d-museum/README.md`：前端工程细节与开发脚本
- `MuseumSign/README.md`：识别管线、动作库格式、接口说明
- `3d-museum/agent/museum-agent/README.md`：问答后端接口、知识库维护、后台页面
