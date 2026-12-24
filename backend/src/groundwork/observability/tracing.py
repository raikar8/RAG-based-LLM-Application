"""Langfuse tracing (self-hosted, MIT core). Optional: enabled when GW_LANGFUSE_* are set.

Each harness run becomes one Langfuse trace whose id is derived from the assistant message id
(``create_trace_id(seed=message_id)``). That deterministic link lets user feedback on a message be
attached to the exact trace later, without storing Langfuse ids anywhere.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Any

from groundwork.config import get_settings
from groundwork.logging import get_logger

log = get_logger(__name__)


@lru_cache
def client():
    s = get_settings()
    if not s.langfuse_enabled:
        return None
    try:
        from langfuse import Langfuse

        return Langfuse(
            public_key=s.langfuse_public_key,
            secret_key=s.langfuse_secret_key,
            base_url=s.langfuse_host,
            environment=s.env,
        )
    except Exception as e:  # tracing must never take the app down
        log.warning("langfuse.init_failed", error=str(e))
        return None


def trace_id_for(message_id: str) -> str | None:
    if client() is None:
        return None
    from langfuse import Langfuse

    return Langfuse.create_trace_id(seed=message_id)


def callbacks_for(message_id: str | None) -> list[Any]:
    """LangChain callbacks to pass into the LangGraph run (empty when tracing is off)."""
    if client() is None or not message_id:
        return []
    from langfuse.langchain import CallbackHandler

    return [CallbackHandler(trace_context={"trace_id": trace_id_for(message_id)})]


def score(message_id: str, name: str, value: float, comment: str = "") -> None:
    c = client()
    if c is None:
        return
    try:
        c.create_score(name=name, value=value, trace_id=trace_id_for(message_id), comment=comment or None)
    except Exception as e:
        log.warning("langfuse.score_failed", error=str(e))


def flush() -> None:
    c = client()
    if c is not None:
        c.flush()
