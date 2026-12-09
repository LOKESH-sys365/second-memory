"""Tiny Ollama client (stdlib only — nopip install needed).

Local AI at http://127.0.0.1:11434. If Ollama is not running, callers
fall back to showing the exact retrieved passages — the citations
never depend on the AI being up.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

DEFAULT_HOST = "http://127.0.0.1:11434"
DEFAULT_MODEL = "llama3.2:3b"


class OllamaError(RuntimeError):
    pass


def host() -> str:
    return os.environ.get("OLLAMA_HOST", DEFAULT_HOST).rstrip("/")


def default_model() -> str:
    return os.environ.get("SECOND_BRAIN_MODEL", DEFAULT_MODEL)


def is_available(timeout: float = 3.0) -> bool:
    try:
        with urllib.request.urlopen(f"{host()}/api/tags", timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


def generate(prompt: str, model: str | None = None, timeout: float = 180.0) -> str:
    payload = {
        "model": model or default_model(),
        "prompt": prompt,
        "stream": False,
        "options": {"temperature": 0.2},
    }
    req = urllib.request.Request(
        f"{host()}/api/generate",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        raise OllamaError(
            f"Ollama HTTP {exc.code} at {host()} model={payload['model']}. {detail}".strip()
        ) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise OllamaError(
            f"Cannot reach Ollama at {host()} ({exc}). "
            "Start it with `ollama serve` or use --no-llm."
        ) from exc
    text = (data.get("response") or "").strip()
    if not text:
        raise OllamaError("Ollama returned an empty response.")
    return text
