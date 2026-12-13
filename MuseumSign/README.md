# MuseumSign · 博物馆手语交互系统

MuseumSign 让观众用手语或文字提问，由三维数字人用手语讲解展品。网页同步展示中文回答，并随动画高亮当前手语词条。

项目包含 **47 件展品资料**和 **350 个手语动作词条**。本地知识库可独立运行，也可接入 Ollama 或兼容 OpenAI 接口的大语言模型。

## 系统流程

1. **识别提问**　用户上传手语视频或用摄像头录制整句问题。MediaPipe 提取人体和双手关键点，系统通过动态时间规整（DTW）匹配问题模板，得到中文问题。文字提问直接进入问答环节。
2. **检索与分词**　系统检索展品资料，生成中文回答。手语编排先按语义分词，再把复合名称拆成可检索的动作词条，并按手语表达顺序排列。
3. **驱动数字人**　系统从动作库检索骨骼关键点序列（Pose），裁剪首尾停顿、平滑衔接相邻动作，再映射到数字人的手臂、手腕和手指骨骼，由 Three.js 在网页中播放。

## 快速运行

在 Windows 10 / 11 上安装 Python 3.12（64 位，含 Python Launcher），将项目完整解压到英文路径。首次联网双击 `setup.bat` 安装依赖，完成后双击 `start.bat` 并保持窗口打开。

也可以在项目根目录打开 PowerShell，手动执行以下命令。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m tools.prepare_assets
.\.venv\Scripts\python.exe -m app.server
```

打开 [手语问答页面](http://127.0.0.1:8765/)。以后只需启动服务。默认使用本地知识库，接入大模型或嵌入其他网站请参阅[运行与接入](docs/deployment.md)。

## 体验一次手语问答

选择「视频手语输入」→「上传整句视频」，打开 `examples/videos/EX002.mp4`。也可以直接在文字输入框中提问。

**识别出的问题**　青铜象尊是什么造型？

**中文回答**

> 青铜象尊是中国商代的青铜器，器物被铸成大象的样子。它的长鼻子向上卷起，整个造型显得很有气势。

**数字人手语词条顺序**

青铜器 → 大象 → 尊 → 中国 → 商代 → 青铜器 → 铸成 → 大象 → 样子 → 鼻子 → 长 → 向上 → 卷起 → 造型 → 气势


[系统架构](docs/architecture.md) · [数据集](docs/dataset.md) · [API](docs/api.md) · [素材与许可](docs/assets.md)
