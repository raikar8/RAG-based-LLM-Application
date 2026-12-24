"""Check every golden-set evidence span against the live parsed text of its source.

    python -m groundwork.evals.validate [dataset]

Fails loudly if a span is missing (typo, parser change, wrong paper) so a broken dataset can never
silently score as "retrieval failure".
"""

from __future__ import annotations

import sqlite3
import sys

from groundwork.config import get_settings
from groundwork.evals.dataset import load, norm


def source_texts() -> dict[str, str]:
    """arXiv id -> normalised markdown of the source's active version."""
    s = get_settings()
    db = sqlite3.connect(s.data_dir / "groundwork.db")
    out = {}
    for sid, fn, ver in db.execute("select id, filename, active_version from sources where active_version > 0"):
        arxiv = fn.rsplit(".", 1)[0]
        md = s.parsed_dir / sid / f"v{ver}.md"
        if md.exists():
            out[arxiv] = norm(md.read_text(encoding="utf-8"))
    return out


def main(name: str = "golden_v1") -> int:
    texts = source_texts()
    items = load(name)
    bad = 0
    for it in items:
        for group in it.groups:
            found = [src for span in group for src in it.sources if norm(span) in texts.get(src, "")]
            if not found:
                bad += 1
                print(f"MISSING  {it.id}: none of {group} found in {it.sources}")
    cats: dict[str, int] = {}
    for it in items:
        cats[it.category] = cats.get(it.category, 0) + 1
    print(f"{len(items)} items, {bad} evidence problems; by category: {cats}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
