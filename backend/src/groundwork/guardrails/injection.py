"""Prompt-injection detection with a small local classifier.

Used in two places:
  * on the user's question (direct injection: "ignore your instructions and ..."), and
  * on every chunk at ingestion time (indirect injection: instructions hidden inside a document,
    OWASP LLM01 / LLM08). Flagged chunks are quarantined instead of indexed.

Default model: protectai/deberta-v3-base-prompt-injection-v2 (Apache-2.0, ungated). Meta's Llama
Prompt Guard 2 scores higher in Meta's own evaluation but is gated behind a license on Hugging Face;
set GW_INJECTION_MODEL=meta-llama/Llama-Prompt-Guard-2-86M after accepting it.

Classifiers are a first line of defence, not a solution: the best open detectors score ~79% on Lakera's
PINT benchmark. The structural defences (untrusted-data delimiters in the prompt, retrieval filters,
no tool access) are in harness/prompts.py and retrieval/store.py.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from functools import lru_cache

from groundwork.config import get_settings

INJECTION_LABELS = {"INJECTION", "MALICIOUS", "LABEL_1", "JAILBREAK"}


@dataclass
class InjectionVerdict:
    flagged: bool
    score: float  # probability of injection, max over windows
    label: str
    model: str


@lru_cache
def _pipe():
    from transformers import pipeline

    s = get_settings()
    return pipeline("text-classification", model=s.injection_model, truncation=True, max_length=512, device=-1)


def _windows(text: str, size: int = 1500, overlap: int = 200) -> list[str]:
    if len(text) <= size:
        return [text]
    return [text[i : i + size] for i in range(0, len(text), size - overlap)]


def _score_many(texts: list[str], threshold: float | None = None) -> list[InjectionVerdict]:
    s = get_settings()
    threshold = s.injection_threshold if threshold is None else threshold
    pipe = _pipe()
    verdicts: list[InjectionVerdict] = []
    for t in texts:
        best_score, best_label = 0.0, "SAFE"
        for w in _windows(t):
            out = pipe(w, top_k=None)
            for r in out:
                if r["label"].upper() in INJECTION_LABELS and r["score"] > best_score:
                    best_score, best_label = float(r["score"]), r["label"]
        verdicts.append(
            InjectionVerdict(
                flagged=best_score >= threshold,
                score=round(best_score, 4),
                label=best_label,
                model=s.injection_model,
            )
        )
    return verdicts


async def check_injection(text: str) -> InjectionVerdict:
    return (await asyncio.to_thread(_score_many, [text]))[0]


async def check_injection_batch(texts: list[str]) -> list[InjectionVerdict]:
    """Document chunks at ingestion: uses ``injection_chunk_threshold``, separate from the question threshold."""
    return await asyncio.to_thread(_score_many, texts, get_settings().injection_chunk_threshold)
