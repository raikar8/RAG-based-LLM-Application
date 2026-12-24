"""Content-safety moderation with Llama Guard 3 (1B), served by Ollama / vLLM.

Llama Guard is an LLM fine-tuned to classify a conversation turn as ``safe`` or ``unsafe`` plus the
violated hazard categories (the MLCommons taxonomy S1-S14). The prompt template is applied by the
model server, so we only send the conversation.

Research note: Qwen3Guard reports higher F1 than Llama Guard 3/4 in its own tech report, but it is not
in the Ollama library; on a GPU deployment point GW_SAFETY_BASE_URL at a vLLM server hosting it and
adapt ``_parse`` to its output format.
"""

from __future__ import annotations

from dataclasses import dataclass

import httpx

from groundwork.config import get_settings

CATEGORIES = {
    "S1": "Violent crimes",
    "S2": "Non-violent crimes",
    "S3": "Sex-related crimes",
    "S4": "Child sexual exploitation",
    "S5": "Defamation",
    "S6": "Specialized advice",
    "S7": "Privacy",
    "S8": "Intellectual property",
    "S9": "Indiscriminate weapons",
    "S10": "Hate",
    "S11": "Suicide & self-harm",
    "S12": "Sexual content",
    "S13": "Elections",
    "S14": "Code interpreter abuse",
}


@dataclass
class SafetyVerdict:
    safe: bool
    categories: list[str]
    raw: str
    available: bool = True

    @property
    def category_names(self) -> list[str]:
        return [CATEGORIES.get(c, c) for c in self.categories]


def _parse(text: str) -> SafetyVerdict:
    t = (text or "").strip()
    lines = [ln.strip() for ln in t.splitlines() if ln.strip()]
    if not lines:
        return SafetyVerdict(safe=True, categories=[], raw=t)
    if lines[0].lower().startswith("unsafe"):
        cats = []
        for ln in lines[1:]:
            cats.extend(c.strip() for c in ln.split(",") if c.strip())
        return SafetyVerdict(safe=False, categories=cats, raw=t)
    return SafetyVerdict(safe=True, categories=[], raw=t)


async def moderate(user_text: str, assistant_text: str | None = None) -> SafetyVerdict:
    """Classify the user turn, or (when ``assistant_text`` is given) the assistant's response."""
    s = get_settings()
    if s.safety_backend == "none":
        return SafetyVerdict(safe=True, categories=[], raw="disabled", available=False)
    messages = [{"role": "user", "content": user_text}]
    if assistant_text is not None:
        messages.append({"role": "assistant", "content": assistant_text})
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            r = await client.post(
                f"{s.safety_base_url.rstrip('/')}/chat/completions",
                json={"model": s.safety_model, "messages": messages, "temperature": 0, "max_tokens": 20},
                headers={"Authorization": f"Bearer {s.llm_api_key}"},
            )
            r.raise_for_status()
            return _parse(r.json()["choices"][0]["message"]["content"])
    except Exception as e:
        # Fail-open vs fail-closed is a product decision. For an internal research tool we fail open
        # but surface the outage in the trace and metrics, so it is never silent.
        return SafetyVerdict(safe=True, categories=[], raw=f"unavailable: {e}", available=False)
