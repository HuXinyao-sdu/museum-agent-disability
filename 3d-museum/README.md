# 智识千面 · 有声无界 —— 展厅前端与问答后端

山东大学人工智能应用实践课程项目。把实体博物馆搬到网页里：3D 展厅可漫游，数字人用手语把文物讲清楚，历史人物能对话，文物还能变成电影化短片。

前端是 Vite + TypeScript + Three.js 的多页面应用，后端是一个零依赖的 Python 服务（`agent/museum-agent/server.py`），负责大模型问答、剧本生成与语音合成。手语能力由同仓库的独立服务 `MuseumSign` 提供，两者可在展厅里并排演示。

> 项目总览、换机部署与答辩动线见仓库根目录 `README.md`、`启动方法.txt`、`答辩演示手册.md`。

---

## 一、功能模块

| 模块 | 页面 / 入口 | 说明 |
| --- | --- | --- |
| 3D 数字展厅 | `hall.html` | Three.js 搭建中庭与主题展区，按需加载 52 件文物模型，可漫游、点选展品，右侧抽屉是全部 AI 能力的统一入口 |
| 手语讲解 | 展厅抽屉「手语讲解」 | 嵌入 `MuseumSign` 服务，提问后 3D 数字人打手语 + 词条顺序 + 讲解全文；字幕独立成栏，不遮挡人物 |
| 古人对话 | 展厅抽屉「古人对话」 | 选中文物推荐相关历史人物，古文/白话两种文体，基于知识库 RAG 多轮追问 |
| 儿童动画 | 展厅抽屉「儿童动画」 | 白话讲解动画剧本，皮影角色在戏台上演出 |
| 历史影像 | 展厅抽屉「历史影像」 | 文物线索电影化短片，整屏放映、镜头交叉淡切。《踏燕而行》为视频成片，其余 11 件为 4 幕剧照轮播的图文影片；无任何素材时提示而不黑屏 |
| 馆藏图鉴 | `index.html` / `gallerylist.html` / `gallery.html` | 牛皮纸风格图鉴、分类检索、文物地图分布与 3D 转台 |
| 纹饰放大镜 | `gallerydistract.html` | 叠加金线描出的纹饰轮廓（SVG + 热区），悬停显示名称与年代，按 8 视角锚点定位 |
| 皮影戏台 | `puppet-hall.html` | 两位历史人物围绕文物对话，2D 骨骼驱动皮影，含操纵杆与牵引线 |
| 文博小游戏 | `games.html` | 拼图、纹饰配对、时间轴等玩法 |
| 中英双语 | 全站 | `src/lang.ts` 统一词条，界面一键切换 |
| 管理后台 | `model-studio.html` | 知识库导入、模型配置、馆藏数据维护（由后端托管） |
| 自查与调试页 | `film-test.html`、`render-turntable.html`、`rig-preview.html`、`puppet-preview.html` | 短片自检、模型转台、皮影骨架标定；不进导航，答辩时不展示 |

## 二、技术栈

- 前端：Vite 5、TypeScript、Three.js、原生 DOM / Canvas2D / SVG
- 后端：Python 3.11+ 标准库 `http.server`，无第三方 Web 框架
- 大模型：智谱开放平台（`glm-4-flash` 日常问答，`glm-4-plus` 剧场剧本，失败自动回退）
- 语音：MiniMax TTS（`t2a_v2`，定制音色），带磁盘缓存与浏览器语音兜底

## 三、目录结构

```
3d-museum/
├─ index.html                 3D 展厅首页
├─ gallerylist.html           馆藏图鉴列表
├─ gallery.html               馆藏图鉴详情（含纹饰放大镜）
├─ puppet-hall.html           皮影戏台 / 历史小剧场
├─ games.html                 文博小游戏
├─ film-test.html             短片与文物旋转预览
├─ model-studio.html          管理后台（由后端托管）
├─ src/
│  ├─ main.ts                 展厅入口：场景、相机、展台、交互
│  ├─ home.ts                 首页逻辑：讲解员对话、板块联动
│  ├─ gallery.ts              图鉴列表与详情渲染
│  ├─ patternLens.ts          纹饰放大镜：金线图层、热区、ESС 退出
│  ├─ agentBridge.ts          前端 ↔ 后端桥接：问答、剧本、语音、字幕排期
│  ├─ tts.ts                  语音播放与内存缓存、时长探测
│  ├─ voiceProfiles.ts        13 位历史人物的音色参数表
│  ├─ shadowPuppet.ts         皮影戏台主逻辑（角色调度、台词驱动动作）
│  ├─ puppetAct.ts            动作调度层：9 段动作库、〔act:x〕标记解析、整句排程、待机微动
│  ├─ puppetMesh.ts           网格侧车读取（{slug}-mesh.json：颈线、加密列、头茬块）
│  ├─ imagePuppet.ts          定妆图影人渲染、镜像与缩放
│  ├─ puppetRig.ts            2D 骨骼定义与姿态插值
│  ├─ puppetRods.ts           操纵杆与牵引线绘制（Canvas2D）
│  ├─ puppetSkins.ts          影人皮肤 / 材质配置
│  ├─ artifactSilhouette.ts   文物 24 帧旋转序列
│  ├─ renderTurntable.ts      转台渲染
│  ├─ stageBackdrop.ts        戏台背景分层
│  ├─ theaterFilm.ts          短片合成与播放
│  ├─ games.ts / games/       小游戏入口与规则、3D 拼图、时间轴
│  ├─ worldArtifacts.ts       世界文物模型清单
│  ├─ artifactManifest.ts     馆藏清单（由脚本生成）
│  ├─ lang.ts                 中英词条
│  └─ styles.css              全站样式
├─ public/
│  ├─ echo/assets/models/     Echo 导出的文物 GLB / 纹理
│  ├─ echo/assets/puppets/    历史人物定妆图
│  ├─ echo/assets/puppets/arm/ 躯干/手臂贴图、权重图，以及 13 份网格侧车 `{slug}-mesh.json`
│  ├─ echo/assets/stages/     戏台场景图
│  ├─ theater/                小剧场音频与素材
│  └─ venue/openvgal/         OpenVGAL 博物馆场地模板（MIT）
├─ agent/museum-agent/
│  ├─ server.py               后端全部逻辑（路由、RAG、剧本、TTS、配置）
│  ├─ data/knowledge.json     文物知识库（问答检索源）
│  ├─ data/persona_notes.json 历史人物自称、口吻与可引用史实
│  ├─ data/model-views.json   模型视角预设
│  ├─ data/secrets.json       本地密钥（已 gitignore，不入库）
│  ├─ data/tts-cache/         语音磁盘缓存（已 gitignore）
│  ├─ static/                 后台与模型工作台页面
│  └─ README.md               后端说明
├─ tools/                     Python 辅助脚本
│  ├─ theater_dryrun.py       剧本抽检（句数、禁词、自称混用）
│  ├─ prerender_tts.py        剧本语音预渲染，把常用台词落盘缓存
│  ├─ design_voice*.py        定制音色设计与批量试听
│  ├─ verify_voices.py        音色正式链路验收与保活
│  └─ build_film.py           短片合成
└─ scripts/                   构建期脚本（文物清单生成、Echo 导入）
```

## 四、本地运行

需要 Node.js 18+ 与 Python 3.11+。

```bash
# 1. 前端
cd 3d-museum
npm install
npm run dev            # http://127.0.0.1:5173

# 2. 后端（另开一个终端）
cd 3d-museum/agent/museum-agent
python server.py       # http://127.0.0.1:8300
```

前端默认请求 `http://127.0.0.1:8300`。一次启动前后端可以用：

```bash
npm run dev:all
```

## 五、后端接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/chat` | 讲解员问答，返回回答文本；携带历史对话支持多轮 |
| GET | `/api/knowledge` | 读取知识库条目 |
| POST | `/api/knowledge/import` | 导入知识库（后台使用） |
| POST | `/api/theater` | 生成两位历史人物的对话剧本，字段 `character_a`、`character_b`、`topic`、`style`、`model?` |
| POST | `/api/tts` | 语音合成，返回 mp3；带磁盘缓存，响应头 `X-TTS-Cache: hit/miss` |
| GET/POST | `/api/config` | 读取 / 修改模型配置 |
| GET | `/api/model-views` | 模型视角预设 |

## 六、语音策略（省额度）

默认不靠云端也能完整演示，按三种模式切换，URL 加参数即可：

| 模式 | 地址 | 行为 |
| --- | --- | --- |
| `mix`（默认） | `/` | 只有四位旗舰人物（秦始皇、苏轼、李清照、武则天）走 MiniMax 定制音色，其余人物一律用本机浏览器语音 |
| `browser` | `/?tts=browser` | 全部本机语音，零 API 调用，断网也能讲 |
| `cloud` | `/?tts=cloud` | 全部走 MiniMax，仅在额度充足时使用 |

同性别角色共用同一套本机音色，靠语速与音高区分：男性分浑厚（帝王武将）、成熟（文臣）、年轻（少年）、低沉四档；女性统一用晓晓，武则天压低到 0.72 音高、李清照 0.95、妇好 1.05。

云端合成结果会落到 `agent/museum-agent/data/tts-cache/`，同一句第二次播放不再计费。

## 七、皮影动作与网格

戏台的动作不再"一句只演一个短片段"，而是按整句排程：

- 动作库 9 段：`bow` 作揖、`point` 指点、`nod` 点头、`shake` 摇头、`chest` 抱拳、`raise` 惊怒后仰、`sigh` 长叹、`reveal` 侧身展示，以及补的两段长动作 `pace` 踱步（2.8 s）、`stroke` 抚须整冠（2 s）；弱反驳句自动拼成 `shake` 半段 + `chest` 半段。
- 剧本每句带 1–2 个 `〔act:动作名〕` 标记（后端提示词第 18 条硬约束 + 兜底校正），前端 `parseActMarkers` 只认标点/破折号之后的位置，标记转成 0.6–0.8 s 的句中微动作。
- 待机叠三层微动：主签低频漂移（±2 px / 3.6 s）、每 2–3 s 一次小幅偏头、说话期间颈骨 4.5 Hz ±2° 发声抖动（代替口型，动作播放时幅度减半，停后 0.2 s 平滑归零）。
- 动作与配音同步起演：`speak()` 只排时间表不起步，等音频真正 `onplaying` / `utter.onstart` 才 `start()`，避免 TTS 合成延迟造成"先比划、后出声"；首段动作贴到起演时刻，不留迟滞。
- 动作幅度由 `ACT_GAIN = 1.3` 统一放大三成（关键帧数值不变，待机微动不走这一层）。

影人网格由离线管线烘焙成侧车 `public/echo/assets/puppets/arm/{slug}-mesh.json`：

- 躯干 12 列，肩线上下各插 2 列（`colsShoulder: 14`），列坐标按人物肩点对齐；
- 头茬与冠饰独立 8 列小网格，只绑颈骨，与躯干在颈部枢轴处留一列 0.5 权重软缝合，转头时冠饰不再被扯歪；
- `neckV` 给出真实颈线位置，前端枢轴、操纵杆锚点都按它算；
- 宽袍人物的袖摆（`sleeve` 块，绕腰骨二级摆动）已预留参数，需重烘 body（把袖子从躯干贴图里抠出）后才启用。

侧车取不到时 `buildBodyMesh` 自动退回原来的 12 列均分网格，画面不会坏。

## 八、密钥配置

`agent/museum-agent/data/secrets.json`（已加入 .gitignore）保存本地密钥：

```json
{
  "minimax_api_key": "你的 MiniMax Key",
  "ark_api_key": "可选的火山方舟 Key"
}
```

也可以用环境变量 `MINIMAX_API_KEY`、`ARK_API_KEY`。大模型配置在 `data/config.json`，字段说明：

- `model`：日常问答模型
- `theater_model`：剧本主模型
- `theater_escalate_model`：剧本质量兜底模型
- `llm_provider`：`zhipu`（默认）或 `ark`（火山方舟豆包）

没有配置密钥时，问答与剧场会退到本地模板，语音退到浏览器内置语音，页面仍可用。

## 九、第三方资源与许可

- 场地模板：OpenVGAL（MIT），见 `public/venue/openvgal/LICENSE`
- 文物模型与扫描数据：来源于 Echo 导出包与公开馆藏，各自遵循原许可，详见 `ATTRIBUTION.md`
- 本项目源码：MIT，见 `LICENSE`

## 十、常见问题

1. 页面能开但讲解不出声：确认后端 8300 已启动；若 MiniMax 余额不足，会自动改用浏览器语音，建议先在系统里装中文语音包。
2. 剧本生成慢或质量不稳：免费模型 `glm-4-flash` 速度约 10–40 秒，若连续两稿不合格会自动升级到 `theater_escalate_model`。
3. 语音反复扣费：`/api/tts` 已按「音色 + 参数 + 文本」哈希落盘缓存，同一句只付一次费；也可用 `tools/prerender_tts.py` 提前把整场台词渲染成本地文件。
