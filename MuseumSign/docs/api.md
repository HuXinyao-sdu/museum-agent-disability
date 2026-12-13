# 本地接口

默认服务地址为 `http://127.0.0.1:8765`，以下路径均相对于该地址。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | /api/v1/health | 检查服务状态 |
| GET | /api/v1/glosses | 查询手语词条 |
| GET | /api/v1/demo-questions | 获取展示问题 |
| POST | /api/v1/ask | 发送 JSON 格式的中文问题 |
| POST | /api/v1/recognize_sequence | 识别整句视频 |
| POST | /api/v1/recognize_video | 识别单词视频 |
| POST | /api/v1/recognize | 提交单词关键点 JSON |

## 视频提问

以视频二进制内容作为请求体，最大 20 MiB。设置 `Content-Type: video/mp4` 和 `X-Video-Filename: EX002.mp4`。整句接口返回 `status`、`question`、`exhibit_id` 和 `glosses`。当状态为 `recognized` 时，把识别出的问题与展品编号提交给问答接口。

## 获取回答与动画

向 `/api/v1/ask` 提交 `application/json` 请求。手动输入问题时可省略展品编号。

```json
{"question":"青铜象尊是什么造型？","exhibit_id":"EX002","input_mode":"text"}
```

`answer_text` 为中文字幕，`glosses` 为词条顺序，`playable_glosses` 和 `gloss_timeline` 用于同步播放。检查 `missing_terms` 了解缺失词条。若返回 `viewer_url`，将它相对于服务地址解析后用于 iframe，也可用 `animation_url` 获取动画文件。
