# 运行与接入

首次安装见 [快速运行](../README.md)。若系统无法识别 `py`，可用 Python 3.12 的 python.exe 完整路径创建虚拟环境。启动后访问 http://127.0.0.1:8765/ ，按 Ctrl+C 停止服务。

## 可选大模型

复制根目录的 `.env.example` 为 `.env`，按需填写一组配置并重启服务。

- 本地 Ollama 使用 `MUSEUM_LLM_PROVIDER=ollama`，将 `MUSEUM_OLLAMA_URL` 和 `MUSEUM_OLLAMA_MODEL` 指向已启动的服务及已安装的模型。
- 兼容 OpenAI 的服务使用 `MUSEUM_LLM_PROVIDER=openai`，填写 `MUSEUM_LLM_BASE_URL`（HTTPS 基础地址）、`MUSEUM_LLM_MODEL` 和 `MUSEUM_LLM_API_KEY`。使用远程模型时，问题和检索到的相关资料会发送给服务商。密钥仅存放在服务端的本地配置中。
- 使用 `MUSEUM_LLM_PROVIDER=off` 恢复本地资料问答。

## 嵌入网页

参考 [embed.html](../examples/embed.html)。在同一台电脑上使用以下代码。

```html
<iframe src="http://127.0.0.1:8765/?embed=1" title="手语问答"
        allow="camera" style="width:100%;height:950px;border:0"></iframe>
```

两台电脑演示时，运行 `start_lan.bat`，输入访问方的 IPv4 地址。访问方先打开终端打印的地址，再复制终端给出的嵌入代码。两台设备需能互访。局域网 HTTP 演示可使用视频上传，摄像头录制建议使用本机 localhost 或 HTTPS。跨域调用 [API](api.md) 时，将允许的页面来源写入 `MUSEUM_ALLOWED_ORIGINS`，多个来源用逗号分隔。

## 运行测试

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -q
```

视频测试会逐段提取关键点，在 CPU 上可能需要几分钟。
