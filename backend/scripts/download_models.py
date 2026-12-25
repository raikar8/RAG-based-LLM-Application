"""Pre-download every open model the backend uses, so the app can then run fully offline.

    uv run python scripts/download_models.py            # everything
    uv run python scripts/download_models.py --skip-optional

Ollama-served models (generator, embeddings, Llama Guard) are pulled with `ollama pull`
(see README); this script handles Hugging Face / fastembed / Docling artifacts.
After it finishes you can set HF_HUB_OFFLINE=1 to guarantee nothing is fetched at runtime.
"""

from __future__ import annotations

import argparse
import time

from groundwork.config import get_settings

HF_SNAPSHOTS = {
    # model id: allow_patterns (None = whole repo)
    "protectai/deberta-v3-base-prompt-injection-v2": [
        "config.json", "model.safetensors", "tokenizer*", "spm.model", "special_tokens_map.json", "added_tokens.json",
    ],
    "vectara/hallucination_evaluation_model": ["*.json", "*.py", "model.safetensors"],
    # HHEM reuses the flan-t5-base tokenizer; only tokenizer files are needed (not the 2 GB weights).
    "google/flan-t5-base": ["tokenizer*", "spiece.model", "special_tokens_map.json", "config.json"],
    # Tokenizer used to size chunks in embedding-model tokens.
    "Qwen/Qwen3-Embedding-0.6B": ["tokenizer*", "vocab.json", "merges.txt", "config.json"],
}


def step(name: str):
    print(f"\n==> {name}", flush=True)
    return time.time()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-optional", action="store_true")
    args = ap.parse_args()
    s = get_settings()

    from huggingface_hub import snapshot_download

    for repo, patterns in HF_SNAPSHOTS.items():
        t = step(f"Hugging Face: {repo}")
        snapshot_download(repo, allow_patterns=patterns)
        print(f"    ok ({time.time() - t:.0f}s)")

    from fastembed import SparseTextEmbedding
    from fastembed.rerank.cross_encoder import TextCrossEncoder

    t = step(f"fastembed sparse: {s.sparse_model}")
    SparseTextEmbedding(s.sparse_model)
    print(f"    ok ({time.time() - t:.0f}s)")

    rerankers = ["jinaai/jina-reranker-v1-turbo-en"]
    if not args.skip_optional:
        rerankers.append("BAAI/bge-reranker-v2-m3-int8")
    for m in rerankers:
        t = step(f"fastembed reranker: {m}")
        TextCrossEncoder(m)
        print(f"    ok ({time.time() - t:.0f}s)")

    from docling.utils.model_downloader import download_models

    t = step("Docling layout + table-structure models")
    out = s.data_dir / "models" / "docling"
    if out.exists() and any(out.iterdir()):
        # Already provisioned (downloaded earlier, or copied in by `groundwork migrate`).
        print(f"    already present -> {out}")
        print("\nAll models downloaded.")
        return
    download_models(
        output_dir=out,
        progress=False,
        with_layout=True,
        with_tableformer=True,
        with_form_field_classifier=False,
        with_code_formula=False,
        with_picture_classifier=False,
        with_rapidocr=False,
    )
    print(f"    ok -> {out} ({time.time() - t:.0f}s)")
    print("\nAll models downloaded.")


if __name__ == "__main__":
    main()
