"""Deterministic citation checks: a "computational sensor" in harness-engineering terms.

The generator is asked to cite evidence as [S1], [S2] ... where each id names a numbered context
passage. This module, with no LLM involved, verifies:
  * every cited id exists in the context given to the model (no invented citations),
  * which sentences carry at least one citation (citation coverage),
and maps citation ids back to source / page for clickable references in the UI.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

CITE_RE = re.compile(r"\[(S\d+(?:\s*,\s*S\d+)*)\]")
SENT_RE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"(\[])")


@dataclass
class CitationReport:
    cited_ids: list[str]
    invalid_ids: list[str]
    sentences: list[dict]  # [{"text": ..., "ids": [...]}]
    coverage: float  # fraction of substantive sentences with >= 1 valid citation

    @property
    def ok(self) -> bool:
        return not self.invalid_ids


def split_sentences(text: str) -> list[str]:
    parts: list[str] = []
    for para in re.split(r"\n{2,}|\n(?=[-*\d]+[.)]?\s)", text.strip()):
        parts.extend(s.strip() for s in SENT_RE.split(para.strip()) if s.strip())
    return parts


def ids_in(text: str) -> list[str]:
    out: list[str] = []
    for group in CITE_RE.findall(text):
        out.extend(x.strip() for x in group.split(","))
    return out


def check_citations(answer: str, valid_ids: set[str]) -> CitationReport:
    sentences = []
    substantive, covered = 0, 0
    for sent in split_sentences(answer):
        ids = ids_in(sent)
        sentences.append({"text": sent, "ids": ids})
        if len(CITE_RE.sub("", sent).strip()) > 25:  # ignore headings / fragments
            substantive += 1
            if any(i in valid_ids for i in ids):
                covered += 1
    cited = list(dict.fromkeys(ids_in(answer)))
    return CitationReport(
        cited_ids=cited,
        invalid_ids=[i for i in cited if i not in valid_ids],
        sentences=sentences,
        coverage=(covered / substantive) if substantive else 1.0,
    )


def strip_invalid(answer: str, invalid: list[str]) -> str:
    if not invalid:
        return answer

    def fix(m: re.Match) -> str:
        keep = [x.strip() for x in m.group(1).split(",") if x.strip() not in invalid]
        return f"[{', '.join(keep)}]" if keep else ""

    return CITE_RE.sub(fix, answer)
