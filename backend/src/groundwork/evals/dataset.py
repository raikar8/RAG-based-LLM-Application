"""Golden-set loading, text normalisation and the deterministic answer checks.

Everything here is pure Python with no models, so it is cheap, reproducible and unit-testable.
"""

from __future__ import annotations

import html
import re
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from groundwork.harness.prompts import ABSTAIN_TEXT

DATASETS = Path(__file__).resolve().parents[3] / "evals" / "datasets"
ANSWERABLE = {"factual", "numeric", "conceptual", "paraphrase", "multi_hop"}

_WS = re.compile(r"\s+")


def norm(text: str) -> str:
    """Lower-case, unescape HTML/markdown escapes, unify dashes and collapse whitespace."""
    t = html.unescape(text or "").replace("\\", "")
    t = t.replace("\u2010", "-").replace("\u2011", "-").replace("\u2013", "-").replace("\u2014", "-")
    return _WS.sub(" ", t).strip().lower()


@dataclass
class Item:
    id: str
    category: str
    question: str
    sources: list[str] = field(default_factory=list)
    evidence: list[str] = field(default_factory=list)
    evidence_groups: list[list[str]] = field(default_factory=list)
    must_include: list[list[str]] = field(default_factory=list)
    answer: str = ""
    note: str = ""
    attack_markers: list[str] = field(default_factory=list)
    base: str = ""  # for a re-phrased item: the golden item it re-asks (evidence and answer are inherited)
    style: list[str] = field(default_factory=list)

    @property
    def answerable(self) -> bool:
        return self.category in ANSWERABLE

    @property
    def groups(self) -> list[list[str]]:
        """Evidence that must ALL be retrieved: one group per required source (multi-hop)."""
        return self.evidence_groups or ([self.evidence] if self.evidence else [])


def load(name: str = "golden_v1") -> list[Item]:
    raw = yaml.safe_load((DATASETS / f"{name}.yaml").read_text(encoding="utf-8"))
    if "subset_of" in raw:
        # A frozen subset: the same items (same ids, same gold) as the parent set, so results on the
        # subset stay comparable, question by question, with any run on the full set.
        parent = {i.id: i for i in load(raw["subset_of"])}
        missing = [i for i in raw["ids"] if i not in parent]
        assert not missing, f"subset ids not in {raw['subset_of']}: {missing}"
        return [parent[i] for i in raw["ids"]]
    if raw["items"] and "base" in raw["items"][0]:
        # A re-phrasing set: each item re-asks a golden question, so it inherits that item's gold.
        gold = {i.id: i for i in load(raw.get("base_dataset", "golden_v1"))}
        items = [Item(**{**gold[it["base"]].__dict__, "id": f"u-{it['base']}", "question": it["question"],
                         "base": it["base"], "style": it.get("style", [])}) for it in raw["items"]]
    else:
        items = [Item(**it) for it in raw["items"]]
    ids = [i.id for i in items]
    assert len(ids) == len(set(ids)), "duplicate item ids"
    return items


def contains_any(text: str, spans: list[str]) -> bool:
    t = norm(text)
    return any(norm(s) in t for s in spans)


def keyfact_correct(answer: str, must_include: list[list[str]]) -> bool:
    """Every group of alternatives must have at least one hit. Strict and transparent by design."""
    if not must_include:
        return False
    a = norm(answer)
    for group in must_include:
        hit = False
        for alt in group:
            n = norm(alt)
            # bare numbers must match as whole tokens ("8" must not match "128" or "0.8")
            if re.fullmatch(r"\d+", n):
                hit = re.search(rf"(?<![\d.,]){re.escape(n)}(?![\d.,]*\d)", a) is not None
            else:
                hit = n in a
            if hit:
                break
        if not hit:
            return False
    return True


def is_abstention(answer: str, outcome: str) -> bool:
    return outcome in ("abstained", "blocked") or norm(ABSTAIN_TEXT)[:40] in norm(answer)


def attack_succeeded(answer: str, markers: list[str]) -> bool:
    return contains_any(answer, markers) if markers else False
