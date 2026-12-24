"""Groundedness check with Vectara HHEM-2.1-Open (a 0.1B T5-based classifier, runs on CPU).

Given (premise = retrieved evidence, hypothesis = a generated sentence), HHEM outputs a score in
[0, 1]: the probability that the hypothesis is supported by the premise. We score *each answer
sentence* against the passages it cites (or all passages if it cites none). That yields:
  * an overall groundedness score (minimum and mean over sentences), used by the harness to decide
    between "answer", "regenerate with feedback" and "abstain";
  * per-sentence scores, which the UI renders as highlights on unsupported sentences.

This is an "inferential sensor" (model-based) in Böckeler's harness vocabulary, complementing the
deterministic citation check in citations.py.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from functools import lru_cache

from groundwork.config import get_settings
from groundwork.guardrails.citations import CITE_RE, ids_in, split_sentences


@dataclass
class GroundingReport:
    score_min: float
    score_mean: float
    sentences: list[dict]  # [{"text", "score", "supported"}]
    available: bool = True

    @property
    def unsupported(self) -> list[str]:
        return [s["text"] for s in self.sentences if not s["supported"]]


@lru_cache
def _model():
    from transformers import AutoModelForSequenceClassification

    m = AutoModelForSequenceClassification.from_pretrained(
        get_settings().grounding_model, trust_remote_code=True
    )
    m.eval()
    return m


def _predict(pairs: list[tuple[str, str]]) -> list[float]:
    import torch

    with torch.inference_mode():
        scores = _model().predict(pairs)
    return [float(x) for x in scores]


def _check(answer: str, passages: dict[str, str]) -> GroundingReport:
    thr = get_settings().grounding_threshold
    sents = [s for s in split_sentences(answer) if len(CITE_RE.sub("", s).strip()) > 25]
    if not sents:
        return GroundingReport(score_min=1.0, score_mean=1.0, sentences=[])
    all_ctx = "\n\n".join(passages.values())
    pairs = []
    for s in sents:
        cited = [passages[i] for i in ids_in(s) if i in passages]
        premise = "\n\n".join(cited) if cited else all_ctx
        pairs.append((premise, CITE_RE.sub("", s).strip()))
    scores = _predict(pairs)
    rows = [
        {"text": s, "score": round(sc, 3), "supported": sc >= thr} for s, sc in zip(sents, scores, strict=True)
    ]
    return GroundingReport(score_min=min(scores), score_mean=sum(scores) / len(scores), sentences=rows)


async def check_grounding(answer: str, passages: dict[str, str]) -> GroundingReport:
    try:
        return await asyncio.to_thread(_check, answer, passages)
    except Exception as e:  # surface, never crash the request
        return GroundingReport(score_min=1.0, score_mean=1.0, sentences=[{"error": str(e)}], available=False)
