"""Derived artifacts: per-source study guides and the notebook overview.

The guide is generated once per source version, from a bounded excerpt (opening + closing body
chunks, i.e. abstract/introduction and conclusion) so cost does not grow with document length.
The notebook overview depends on *all* sources, so it is keyed by the notebook's index version and
regenerated lazily the next time it is requested after the source set changes.
"""

from __future__ import annotations

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from groundwork.harness import prompts as P
from groundwork.llm import chat_model, structured


class Guide(BaseModel):
    summary: str
    topics: list[str] = Field(default_factory=list)
    questions: list[str] = Field(default_factory=list)


def _excerpt(chunks: list[dict], budget_chars: int = 5000) -> str:
    body = [c for c in chunks if c.get("section_kind", c.get("kind")) == "body"]
    picked = body[:4] + body[-2:] if len(body) > 6 else body
    out, used = [], 0
    for c in picked:
        heading = " > ".join(c.get("headings") or [])
        block = f"[{heading}]\n{c['text']}" if heading else c["text"]
        if used + len(block) > budget_chars:
            break
        out.append(block)
        used += len(block)
    return "\n\n".join(out)


async def make_guide(title: str, chunks: list[dict]) -> Guide:
    excerpt = _excerpt(chunks)
    out = await structured(
        chat_model(temperature=0.2, max_tokens=500, streaming=False),
        [SystemMessage(P.GUIDE_SYSTEM), HumanMessage(f"Document title: {title}\n\nExcerpts:\n{excerpt}")],
        Guide,
    )
    if out is None:  # deterministic fallback: never block ingestion on a flaky JSON reply
        first = next((c["text"] for c in chunks if c.get("section_kind", "body") == "body"), "")
        return Guide(summary=first[:600], topics=[], questions=[])
    out.questions = out.questions[:3]
    out.topics = out.topics[:6]
    return out


async def make_overview(guides: dict[str, tuple[str, str]]) -> str:
    """guides: source_id -> (title, summary)."""
    listing = "\n\n".join(f"- {title}: {summary}" for title, summary in guides.values())
    llm = chat_model(temperature=0.3, max_tokens=350, streaming=False)
    msg = await llm.ainvoke([SystemMessage(P.OVERVIEW_SYSTEM), HumanMessage(listing)])
    return str(msg.content).strip()
