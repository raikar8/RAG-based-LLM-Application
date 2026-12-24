"""LLM clients.

Everything speaks the OpenAI-compatible protocol, so the generator can be Ollama on a laptop or
vLLM/SGLang on a GPU cluster without code changes. This is the "model is a replaceable component"
principle of harness engineering: the harness never imports a model-specific SDK.
"""

from __future__ import annotations

import json
import re
from typing import Any, TypeVar

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import BaseMessage
from langchain_openai import ChatOpenAI
from pydantic import BaseModel, ValidationError

from groundwork.config import get_settings

T = TypeVar("T", bound=BaseModel)


def _thinking_kwargs(control: str) -> dict[str, Any]:
    if control == "reasoning_effort":
        return {"reasoning_effort": "none"}
    if control == "chat_template":
        return {"chat_template_kwargs": {"enable_thinking": False}}
    return {}


def chat_model(
    *,
    temperature: float | None = None,
    max_tokens: int | None = None,
    model: str | None = None,
    base_url: str | None = None,
    streaming: bool = True,
) -> BaseChatModel:
    s = get_settings()
    return ChatOpenAI(
        model=model or s.llm_model,
        base_url=base_url or s.llm_base_url,
        api_key=s.llm_api_key,
        temperature=s.llm_temperature if temperature is None else temperature,
        max_tokens=max_tokens or s.llm_max_tokens,
        timeout=s.llm_timeout_s,
        max_retries=1,
        streaming=streaming,
        stream_usage=True,
        extra_body=_thinking_kwargs(s.llm_thinking_control),
    )


def judge_model(temperature: float = 0.0) -> BaseChatModel:
    """The evaluation judge. Deliberately a different model family from the generator."""
    s = get_settings()
    return ChatOpenAI(
        model=s.judge_model,
        base_url=s.judge_base_url,
        api_key=s.llm_api_key,
        temperature=temperature,
        max_tokens=600,
        timeout=s.llm_timeout_s,
        max_retries=1,
    )


_JSON_RE = re.compile(r"\{.*\}", re.DOTALL)


def parse_json_model(text: str, schema: type[T]) -> T | None:
    """Lenient JSON extraction: small local models sometimes wrap JSON in prose or code fences."""
    m = _JSON_RE.search(text or "")
    if not m:
        return None
    try:
        return schema.model_validate(json.loads(m.group(0)))
    except (json.JSONDecodeError, ValidationError):
        return None


async def structured(
    llm: BaseChatModel, messages: list[BaseMessage], schema: type[T], *, retries: int = 1
) -> T | None:
    """Ask for JSON matching ``schema``; constrained decoding where the server supports it, else parse.

    Returns None instead of raising, so callers can fall back to a deterministic default: a harness
    must keep working when the model produces malformed output.
    """
    try:
        bound = llm.bind(response_format={"type": "json_object"})
    except Exception:  # pragma: no cover - non-OpenAI chat models
        bound = llm
    for _ in range(retries + 1):
        try:
            msg = await bound.ainvoke(messages)
        except Exception:
            continue
        parsed = parse_json_model(str(msg.content), schema)
        if parsed is not None:
            return parsed
    return None
