# 系统架构

[返回首页](../README.md)

`app/server.py` 提供网页和 HTTP 接口，`app/service.py` 负责串联识别、问答和动画生成。

![手语问答主页](images/homepage.png)

## 输入与识别

`web/` 将摄像头录制或上传的视频送入 `app/recognition/`。MediaPipe 提取关键点后，系统用 DTW 对齐动作序列与问题模板，返回匹配的问题和展品编号。文字输入可直接提交问题。

![整句录制与上传](images/recognition.png)

## 问答与手语编排

`app/knowledge/` 根据问题检索展品资料。默认在本地组织回答，配置模型后可调用模型生成回答。演示问答有预编排的讲解内容。`app/translation/` 将中文语义片段映射到动作词条，复合词按规则展开，字幕保留中文原句。

![中文回答与词条](images/answer.png)

## 骨骼动画

`app/pose/` 读取词条的 NPZ 文件并衔接动作。`app/avatar/` 将关键点映射到讲解员骨骼并生成 GLB。`web/viewer/` 用 Three.js 播放动画，问答页按时间轴高亮手语词条。

![数字人播放画面](images/avatar.png)
