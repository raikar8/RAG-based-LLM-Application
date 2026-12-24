"""PII detection and redaction with Microsoft Presidio (+ spaCy NER), fully local.

Applied at three points, each with its own policy:
  * ingestion  -> redact contact / financial identifiers before anything is embedded or stored
  * query log  -> mask PII in questions before they are written to logs and drift datasets
  * output     -> mask identifiers that might leak from sources into answers

Names (PERSON) are *not* redacted by default: in a research-paper corpus, author names are the
content. That is a policy decision, which is exactly why it lives in config and not in a prompt.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from functools import lru_cache

from groundwork.config import get_settings

HIGH_RISK_ENTITIES = [
    "EMAIL_ADDRESS",
    "PHONE_NUMBER",
    "CREDIT_CARD",
    "IBAN_CODE",
    "US_SSN",
    "US_BANK_NUMBER",
    "IP_ADDRESS",
    "CRYPTO",
]


@dataclass
class PiiResult:
    text: str
    found: list[dict]  # [{"type": "EMAIL_ADDRESS", "score": 1.0}]

    @property
    def count(self) -> int:
        return len(self.found)


@lru_cache
def _engines():
    from presidio_analyzer import AnalyzerEngine
    from presidio_analyzer.nlp_engine import NlpEngineProvider
    from presidio_anonymizer import AnonymizerEngine

    s = get_settings()
    provider = NlpEngineProvider(
        nlp_configuration={
            "nlp_engine_name": "spacy",
            "models": [{"lang_code": "en", "model_name": s.pii_spacy_model}],
        }
    )
    analyzer = AnalyzerEngine(nlp_engine=provider.create_engine(), supported_languages=["en"])
    return analyzer, AnonymizerEngine()


def _redact(text: str, entities: list[str], min_score: float = 0.5) -> PiiResult:
    if not text.strip():
        return PiiResult(text=text, found=[])
    analyzer, anonymizer = _engines()
    results = [r for r in analyzer.analyze(text=text, language="en", entities=entities) if r.score >= min_score]
    if not results:
        return PiiResult(text=text, found=[])
    redacted = anonymizer.anonymize(text=text, analyzer_results=results).text
    return PiiResult(text=redacted, found=[{"type": r.entity_type, "score": round(r.score, 2)} for r in results])


async def redact(text: str, entities: list[str] | None = None) -> PiiResult:
    if not get_settings().pii_enabled:
        return PiiResult(text=text, found=[])
    return await asyncio.to_thread(_redact, text, entities or HIGH_RISK_ENTITIES)


async def redact_batch(texts: list[str], entities: list[str] | None = None) -> list[PiiResult]:
    if not get_settings().pii_enabled:
        return [PiiResult(text=t, found=[]) for t in texts]
    ents = entities or HIGH_RISK_ENTITIES
    return await asyncio.to_thread(lambda: [_redact(t, ents) for t in texts])
