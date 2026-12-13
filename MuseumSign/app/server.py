from __future__ import annotations

import argparse
import ipaddress
import json
import mimetypes
import os
import re
import socket
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import unquote, urlsplit

from dotenv import load_dotenv

from app.config import PROJECT_ROOT, ServiceError
from app.knowledge.llm_client import _remote_chat_endpoint
from app.recognition.sign_recognition import SignRecognitionError
from app.service import MuseumWebService

MAX_REQUEST_BYTES = 8192
MAX_RECOGNITION_BYTES = 4 * 1024 * 1024
MAX_VIDEO_BYTES = 20 * 1024 * 1024
mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("model/gltf-binary", ".vrm")


def lan_addresses(peer: str) -> tuple[str, str]:
    """Use the adapter Windows routes to this peer, without sending a packet."""
    networks = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
    address = ipaddress.IPv4Address(peer.strip())
    if not any(address in network for network in networks):
        raise ValueError("请输入同学电脑的局域网 IPv4 地址，例如 10.x.x.x 或 192.168.x.x")
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
        route.connect((str(address), 8765))
        local = ipaddress.IPv4Address(route.getsockname()[0])
    if not any(local in network for network in networks):
        raise ValueError("没有找到可用的局域网网卡，请检查 WiFi 连接")
    if local == address:
        raise ValueError("这是本机地址，请输入同学电脑的 IPv4 地址")
    return str(local), str(address)


class DemoServer(ThreadingHTTPServer):
    """Restrict LAN sessions before accepting uploads or invoking the model."""

    def __init__(self, address, handler, peer: str | None = None):
        self.peer = peer
        super().__init__(address, handler)

    def verify_request(self, request, client_address):
        return self.peer is None or client_address[0] in (self.server_address[0], self.peer)


class MuseumHandler(SimpleHTTPRequestHandler):
    def __init__(
        self, *args, service: MuseumWebService, allowed_origins: set[str], slots: BoundedSemaphore, **kwargs
    ):
        self.service = service
        self.allowed_origins = allowed_origins
        self.slots = slots
        super().__init__(*args, directory=str(PROJECT_ROOT), **kwargs)

    def _origin_allowed(self) -> bool:
        origin = self.headers.get("Origin", "")
        host, port = self.server.server_address[:2]
        local_origins = {f"http://{host}:{port}"}
        if host == "127.0.0.1":
            local_origins.add(f"http://localhost:{port}")
        return bool(
            origin
            and (origin in local_origins or origin in self.allowed_origins or "*" in self.allowed_origins)
        )

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        if self._origin_allowed():
            origin = self.headers["Origin"]
            self.send_header("Access-Control-Allow-Origin", "*" if "*" in self.allowed_origins else origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Video-Filename")
        super().end_headers()

    def _json(self, status: int, value: dict) -> None:
        data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _error(self, error: ServiceError) -> None:
        self._json(error.status, {"error": {"code": error.code, "message": error.message}, **error.details})

    def do_OPTIONS(self) -> None:
        path = urlsplit(self.path).path
        if not path.startswith("/api/v1/"):
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        if self.headers.get("Origin") and not self._origin_allowed():
            self.send_error(HTTPStatus.FORBIDDEN, "Origin not allowed")
            return
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Content-Length", "0")
        if self._origin_allowed() and self.headers.get("Access-Control-Request-Private-Network") == "true":
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()

    def do_GET(self) -> None:
        path = urlsplit(self.path).path
        if path == "/api/v1/health":
            self._json(200, self.service.health())
            return
        if path == "/api/v1/glosses":
            self._json(200, self.service.glosses())
            return
        if path == "/api/v1/demo-questions":
            self._json(200, self.service.demo_questions())
            return
        if path.startswith("/api/"):
            self._error(ServiceError("not_found", "接口不存在。", 404))
            return
        super().do_GET()

    def translate_path(self, path):
        # Serve only frontend files and generated animations. Never expose the project root.
        decoded = unquote(urlsplit(path).path)
        rel = decoded.lstrip("/")
        root = PROJECT_ROOT / "web"
        if re.fullmatch(r"outputs/generated/[a-f0-9]{24}\.glb", rel):
            root = PROJECT_ROOT / "outputs/generated"
            rel = Path(rel).name
        target = (root / rel).resolve()
        if "\\" in rel or ":" in rel or not target.is_relative_to(root.resolve()):
            return str(root / "_invalid_")
        return str(target)

    def do_POST(self) -> None:
        path = urlsplit(self.path).path
        if path not in {
            "/api/v1/ask",
            "/api/v1/recognize",
            "/api/v1/recognize_video",
            "/api/v1/recognize_sequence",
        }:
            self._error(ServiceError("not_found", "接口不存在。", 404))
            return
        if self.headers.get("Origin") and not self._origin_allowed():
            self._error(ServiceError("origin_not_allowed", "当前网页来源未获准调用接口。", 403))
            return
        is_video = path in {"/api/v1/recognize_video", "/api/v1/recognize_sequence"}
        content_type = self.headers.get("Content-Type", "").lower()
        if is_video:
            if not (content_type.startswith("video/") or content_type.startswith("application/octet-stream")):
                self._error(
                    ServiceError("invalid_content_type", "视频接口需上传 video/webm 或 video/mp4。", 415)
                )
                return
        elif "application/json" not in content_type:
            self._error(ServiceError("invalid_content_type", "请求需使用 application/json。", 415))
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._error(ServiceError("invalid_length", "请提供有效的 Content-Length。", 411))
            return
        if is_video:
            max_bytes = MAX_VIDEO_BYTES
        else:
            max_bytes = MAX_RECOGNITION_BYTES if path == "/api/v1/recognize" else MAX_REQUEST_BYTES
        if not 0 < length <= max_bytes:
            self._error(ServiceError("request_too_large", "请求内容过大。", 413))
            return
        raw_body = self.rfile.read(length)
        if is_video:
            filename = self.headers.get("X-Video-Filename", "camera.webm")
            try:
                if path == "/api/v1/recognize_sequence":
                    result = self.service.recognize_video_sequence(raw_body, filename=filename)
                else:
                    result = self.service.recognize_video(raw_body, filename=filename)
            except SignRecognitionError as error:
                self._json(
                    error.status, {"error": {"code": error.code, "message": error.message}, **error.details}
                )
            except Exception as error:
                self.log_error("video recognition failed: %s", type(error).__name__)
                self._error(ServiceError("recognition_failed", "视频动作识别失败，请检查服务日志。", 500))
            else:
                self._json(200, result)
            return
        try:
            body = json.loads(raw_body)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self._error(ServiceError("invalid_json", "请求内容不是合法 JSON。", 400))
            return
        if not isinstance(body, dict):
            self._error(ServiceError("invalid_json", "请求内容需为 JSON 对象。", 400))
            return
        if path == "/api/v1/recognize":
            try:
                result = self.service.recognize_sign(body)
            except SignRecognitionError as error:
                self._json(
                    error.status, {"error": {"code": error.code, "message": error.message}, **error.details}
                )
            except Exception as error:
                self.log_error("recognize failed: %s", type(error).__name__)
                self._error(ServiceError("recognition_failed", "摄像头动作识别失败，请检查服务日志。", 500))
            else:
                self._json(200, result)
            return
        if not self.slots.acquire(blocking=False):
            self._error(ServiceError("busy", "上一条手语回答仍在生成，请稍后再试。", 503))
            return
        try:
            result = self.service.ask(
                body.get("question"), body.get("input_mode", "text"), exhibit_id=body.get("exhibit_id")
            )
        except ServiceError as error:
            self._error(error)
        except Exception as error:
            self.log_error("ask failed: %s", type(error).__name__)
            self._error(ServiceError("generation_failed", "回答生成失败，请检查本地服务日志。", 500))
        else:
            self._json(200, result)
        finally:
            self.slots.release()

    def list_directory(self, path: str):
        self.send_error(HTTPStatus.NOT_FOUND)
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="博物馆文字问答与数字人手语输出本地服务")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument(
        "--lan-peer", nargs="?", const="", metavar="IP", help="仅允许本机与指定同学访问，省略 IP 时交互输入"
    )
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "localhost"}:
        parser.error("本机模式只允许回环地址，局域网演示请使用 --lan-peer 同学的IPv4地址")
    if args.lan_peer is not None:
        peer = args.lan_peer or input("请输入同学电脑的 WLAN IPv4 地址，然后按回车：")
        try:
            args.host, args.lan_peer = lan_addresses(peer)
        except (ValueError, OSError) as error:
            parser.error(f"无法启动局域网演示，请核对同学的 IPv4 地址及网络连接。{error}")
    # The user's local key stays in the ignored project .env file. Explicit
    # PyCharm/OS environment variables retain priority when supplied.
    load_dotenv(PROJECT_ROOT / ".env", override=False)
    remote_requested = os.environ.get("MUSEUM_LLM_PROVIDER", "off").lower() in {"auto", "openai"}
    if remote_requested and os.environ.get("MUSEUM_LLM_API_KEY") and os.environ.get("MUSEUM_LLM_MODEL"):
        allow_http = os.environ.get("MUSEUM_ALLOW_HTTP_GATEWAY", "").strip() == "1"
        if not _remote_chat_endpoint(os.environ.get("MUSEUM_LLM_BASE_URL", ""), allow_http=allow_http):
            print(
                "远程大模型未启用：地址需要 HTTPS；如确需使用 HTTP，请先明确启用 MUSEUM_ALLOW_HTTP_GATEWAY=1。密钥未发送。",
                flush=True,
            )
        elif allow_http and os.environ.get("MUSEUM_LLM_BASE_URL", "").startswith("http://"):
            print("已启用 HTTP 网关：API Key 将通过未加密连接发送。", flush=True)
    allowed_origins = {
        origin.strip() for origin in os.environ.get("MUSEUM_ALLOWED_ORIGINS", "").split(",") if origin.strip()
    }
    service = MuseumWebService()
    handler = partial(
        MuseumHandler, service=service, allowed_origins=allowed_origins, slots=BoundedSemaphore(1)
    )
    try:
        server = DemoServer((args.host, args.port), handler, args.lan_peer)
    except OSError as error:
        parser.error(f"无法监听 {args.host}:{args.port}，请检查网络或关闭重复启动的演示窗口。{error}")
    if args.lan_peer:
        print(f"局域网演示仅允许本机和 {args.lan_peer} 访问。请保持窗口打开，按 Ctrl+C 停止。")
        print(f"请同学先打开：http://{args.host}:{args.port}/")
        print(
            f'嵌入代码：<iframe src="http://{args.host}:{args.port}/?embed=1" '
            'title="手语问答" style="width:100%;height:950px;border:0"></iframe>'
        )
    else:
        print(f"本地手语问答页面：http://{args.host}:{args.port}/", flush=True)
    print(f"接口：http://{args.host}:{args.port}/api/v1/ask", flush=True)
    print(f"视频识别接口：http://{args.host}:{args.port}/api/v1/recognize_video", flush=True)
    print(f"整句识别接口：http://{args.host}:{args.port}/api/v1/recognize_sequence", flush=True)
    print(
        f"知识库 {len(service.entries)} 件；大模型：{service.llm.model if service.llm else '未配置，使用资料直答'}",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
