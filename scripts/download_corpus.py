"""Download the demo corpus listed in data/corpus.yaml into data/raw/.

Usage:  python scripts/download_corpus.py [--only-seed]

Only the Python standard library is used, so this runs before any install.
Files that already exist with the expected size are skipped.
"""

from __future__ import annotations

import argparse
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "data" / "corpus.yaml"
RAW = ROOT / "data" / "raw"


def parse_manifest(text: str) -> list[dict]:
    """Tiny parser for the flat `sources:` list (avoids a PyYAML dependency)."""
    items: list[dict] = []
    current: dict | None = None
    in_sources = False
    for line in text.splitlines():
        if line.startswith("sources:"):
            in_sources = True
            continue
        if not in_sources or line.lstrip().startswith("#") or not line.strip():
            continue
        m = re.match(r"\s*-\s+(\w+):\s*(.*)", line)
        if m:
            current = {}
            items.append(current)
        else:
            m = re.match(r"\s+(\w+):\s*(.*)", line)
        if m and current is not None:
            key, value = m.group(1), m.group(2).strip().strip('"')
            current[key] = value
    return items


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only-seed", action="store_true", help="skip non-seed papers")
    args = ap.parse_args()

    RAW.mkdir(parents=True, exist_ok=True)
    sources = parse_manifest(MANIFEST.read_text(encoding="utf-8"))
    for s in sources:
        if args.only_seed and s.get("seed") != "true":
            continue
        dest = RAW / f"{s['arxiv_id']}.pdf"
        expected = int(s.get("bytes", 0))
        if dest.exists() and (not expected or dest.stat().st_size == expected):
            print(f"skip  {dest.name} (already present)")
            continue
        url = f"https://arxiv.org/pdf/{s['arxiv_id']}"
        req = urllib.request.Request(url, headers={"User-Agent": "groundwork-corpus-download"})
        with urllib.request.urlopen(req, timeout=60) as r:  # noqa: S310 (fixed https host)
            data = r.read()
        if not data.startswith(b"%PDF"):
            print(f"FAIL  {url} did not return a PDF", file=sys.stderr)
            return 1
        dest.write_bytes(data)
        note = "" if not expected or len(data) == expected else f" (size {len(data)} != manifest {expected}: a newer arXiv version?)"
        print(f"saved {dest.name} {len(data):,} bytes{note}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
