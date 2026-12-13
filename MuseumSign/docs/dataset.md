# 数据与录制

| 路径 | 用途 |
| --- | --- |
| data/knowledge.json | 47 件展品的讲解资料 |
| data/lexicon.json | 350 个词条与动作编号的对应关系 |
| data/compound_rules.json | 展品专名等组合词的拆分规则 |
| data/recognition_templates.json | 4 个整句问题及输入动作顺序 |
| assets/poses/ | 350 个清洗后的 NPZ 动作文件 |
| examples/videos/ | 与模板编号对应的 4 段问句视频 |

输入模板描述提问动作，回答动作由讲解内容决定。示例视频由同一套词条素材拼接，适合复现流程。评估新用户识别效果时，请另录独立样本。

## 维护动作库

在根目录打开 PowerShell，先按 [README](../README.md) 完成安装。查看词表和预览已有骨骼可使用以下命令。

```powershell
.\.venv\Scripts\python.exe -m tools.record --list
.\.venv\Scripts\python.exe -m tools.preview_pose --input assets/poses/MUS001_sign001_v01.npz --output preview.mp4
```

需要补录时，保持头部、上半身与双手完整入镜。以下命令从 MUS001 录制一个词，随后批量提取、清洗和检查动作。

```powershell
.\.venv\Scripts\python.exe -m tools.record --start-id MUS001 --limit 1
.\.venv\Scripts\python.exe -m tools.extract_pose --all
.\.venv\Scripts\python.exe -m tools.clean_pose --all
.\.venv\Scripts\python.exe -m tools.validate_pose
```

录制文件保存在 `assets/signs/`，原始关键点保存在 `assets/raw/`，清洗结果位于 `assets/poses/`。更新已有动作前请备份对应 NPZ，核对文件编号和版本。最后执行 `python -m tools.prepare_assets`（使用项目虚拟环境）并重启服务。
