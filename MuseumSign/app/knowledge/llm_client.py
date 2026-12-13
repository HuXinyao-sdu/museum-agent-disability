from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from app.translation.segmenter import parse_json_object


def _remote_chat_endpoint(base: str, *, allow_http: bool = False) -> str | None:
    """Accept an API base or full Chat Completions URL; HTTP requires opt-in."""
    base = base.strip().rstrip("/")
    parsed = urlsplit(base)
    if (parsed.scheme != "https" and not (allow_http and parsed.scheme == "http")) or not parsed.netloc:
        return None
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        return None
    if parsed.path.endswith("/chat/completions"):
        return base
    return f"{base}/chat/completions"


def _post_json(url: str, payload: dict[str, Any], headers: dict[str, str], timeout: int) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json; charset=utf-8", **headers},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            result = json.load(response)
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        raise RuntimeError(f"大模型接口调用失败：{type(error).__name__}") from error
    if not isinstance(result, dict):
        raise RuntimeError("大模型接口没有返回JSON对象")
    return result


@dataclass(frozen=True)
class LLMClient:
    provider: str
    model: str
    endpoint: str
    api_key: str = ""

    @classmethod
    def from_environment(cls) -> LLMClient | None:
        preference = os.environ.get("MUSEUM_LLM_PROVIDER", "off").strip().lower()
        if preference == "off":
            return None
        # A complete remote configuration takes priority in auto mode. This
        # lets a blank-key local .env keep using Ollama until the user supplies
        # their own API key, without changing any code or run arguments.
        if preference in {"auto", "openai"}:
            key = os.environ.get("MUSEUM_LLM_API_KEY", "").strip()
            model = os.environ.get("MUSEUM_LLM_MODEL", "").strip()
            allow_http = os.environ.get("MUSEUM_ALLOW_HTTP_GATEWAY", "").strip() == "1"
            endpoint = _remote_chat_endpoint(os.environ.get("MUSEUM_LLM_BASE_URL", ""), allow_http=allow_http)
            if key and model and endpoint:
                return cls("openai", model, endpoint, key)
            if preference == "openai":
                return None
        ollama_base = os.environ.get("MUSEUM_OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
        # The 12B local model fits the current demo workstation; a larger
        # installed model can be selected explicitly with MUSEUM_OLLAMA_MODEL.
        ollama_model = os.environ.get("MUSEUM_OLLAMA_MODEL", "mistral-nemo:12b").strip()
        if preference in {"auto", "ollama"}:
            try:
                with urllib.request.urlopen(f"{ollama_base}/api/tags", timeout=2) as response:
                    models = json.load(response).get("models", [])
                names = {item.get("name") for item in models if isinstance(item, dict)}
                if ollama_model in names:
                    return cls("ollama", ollama_model, f"{ollama_base}/api/chat")
            except (urllib.error.URLError, TimeoutError, ValueError, OSError):
                pass
            if preference == "ollama":
                return None
        return None

    def complete_json(
        self, system: str, user_payload: dict[str, Any], *, timeout_seconds: int = 75
    ) -> dict[str, Any]:
        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False, separators=(",", ":"))},
        ]
        if self.provider == "ollama":
            response = _post_json(
                self.endpoint,
                {
                    "model": self.model,
                    "messages": messages,
                    "stream": False,
                    "format": "json",
                    "think": False,
                    "options": {"temperature": 0, "num_predict": 2300},
                },
                {},
                timeout_seconds,
            )
            content = response.get("message", {}).get("content")
        else:
            response = _post_json(
                self.endpoint,
                {
                    "model": self.model,
                    "messages": messages,
                    "temperature": 0,
                    "response_format": {"type": "json_object"},
                },
                {"Authorization": f"Bearer {self.api_key}"},
                timeout_seconds,
            )
            choices = response.get("choices", [])
            content = choices[0].get("message", {}).get("content") if choices else None
        if not isinstance(content, str):
            raise RuntimeError("大模型没有返回文本JSON")
        return parse_json_object(content)
