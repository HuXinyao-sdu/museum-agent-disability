# 智识千面 · 有声无界 —— 数字博物馆平台

山东大学人工智能应用实践课程项目：一个可漫游的 3D 数字博物馆，含"文物会说话"的智能讲解员、历史人物皮影戏台、馆藏图鉴纹饰放大镜与文博小游戏。

- 主工程与详细说明：[`3d-museum/README.md`](3d-museum/README.md)
- 后端服务（问答 / 剧本 / 语音）：`3d-museum/agent/museum-agent/server.py`
- 前端源码：`3d-museum/src/`

## 快速开始

```bash
cd 3d-museum
npm install
npm run dev            # 前端 http://127.0.0.1:5173

# 另开终端启动后端
cd agent/museum-agent
python server.py       # 后端 http://127.0.0.1:8300
```

密钥放在 `3d-museum/agent/museum-agent/data/secrets.json`（已在 .gitignore 中，不会上传），没有密钥时问答与语音会自动退到本地模板与浏览器语音，页面仍可运行。

## 目录速览

| 目录 | 内容 |
| --- | --- |
| `3d-museum/src/` | 前端 TypeScript：展厅、图鉴、讲解员、皮影戏台、小游戏 |
| `3d-museum/public/` | 文物模型、人物定妆图、戏台素材等静态资源 |
| `3d-museum/agent/museum-agent/` | Python 后端、知识库、人物档案、后台页面 |
| `3d-museum/tools/` | 剧本抽检、语音预渲染、音色验收等辅助脚本 |
| `3d-museum/scripts/` | 构建期脚本（文物清单生成、Echo 资源导入） |
