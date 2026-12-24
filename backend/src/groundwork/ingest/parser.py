"""Document parsing + structure-aware chunking with Docling.

Why Docling: MIT-licensed, layout-model based PDF understanding (reading order, section headers,
tables reconstructed as tables), runs on CPU. Why its HybridChunker:

* it splits along the document's own structure (sections, paragraphs, tables) first, then by
  *tokens of the embedding model's tokenizer*, so no chunk overflows the embedder;
* every chunk keeps its heading path ("3 Model Architecture > 3.2 Attention > 3.2.2 Multi-Head"),
  which we prepend to the text before embedding: a cheap, deterministic form of Anthropic's
  "contextual retrieval" (contextual chunk headers);
* every chunk keeps page provenance, which powers page-level citations.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from groundwork.config import get_settings
from groundwork.logging import get_logger

log = get_logger(__name__)
REFERENCE_HEADINGS = re.compile(r"^\s*(\d+\s*)?(references|bibliography|works cited)\s*$", re.I)


@dataclass
class ParsedChunk:
    text: str
    embed_text: str
    headings: list[str]
    page_start: int | None
    page_end: int | None
    kind: str = "body"  # body | table | references
    token_count: int = 0


@dataclass
class ParsedDocument:
    title: str
    markdown: str
    page_count: int
    chunks: list[ParsedChunk] = field(default_factory=list)


@lru_cache
def _converter():
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption

    s = get_settings()
    artifacts = s.data_dir / "models" / "docling"
    opts = PdfPipelineOptions(
        do_ocr=s.docling_ocr,
        do_table_structure=True,
        artifacts_path=str(artifacts) if artifacts.exists() else None,
    )
    return DocumentConverter(
        allowed_formats=[InputFormat.PDF, InputFormat.MD, InputFormat.HTML, InputFormat.DOCX],
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts)},
    )


@lru_cache
def _chunker():
    from docling.chunking import HybridChunker
    from docling_core.transforms.chunker.tokenizer.huggingface import HuggingFaceTokenizer

    s = get_settings()
    tok = HuggingFaceTokenizer.from_pretrained(s.chunk_tokenizer, max_tokens=s.chunk_max_tokens)
    return HybridChunker(tokenizer=tok, merge_peers=True)


def title_of(doc, fallback: str) -> str:
    try:
        from docling_core.types.doc import DocItemLabel

        first_header = None
        for item, _ in doc.iterate_items():
            label, text = getattr(item, "label", None), getattr(item, "text", "").strip()
            if not text:
                continue
            if label == DocItemLabel.TITLE:
                return text
            on_page_1 = any(getattr(p, "page_no", 0) == 1 for p in getattr(item, "prov", []))
            if first_header is None and label == DocItemLabel.SECTION_HEADER and on_page_1 and len(text) > 8:
                first_header = text  # many arXiv PDFs mark the title as a section header
        if first_header:
            return first_header
    except Exception:  # pragma: no cover - defensive against docling API drift
        pass
    return fallback


def release_models() -> None:
    """Drop the cached Docling converter (layout + table models, ~0.9 GB measured) when idle.

    Ingestion is bursty: holding these models between bursts costs RAM that the query path
    (embedder, reranker, guards) needs. They reload on the next job, adding a few seconds to it.
    """
    import gc

    if _converter.cache_info().currsize:
        _converter.cache_clear()
        gc.collect()


class PartialParseError(RuntimeError):
    """Some pages failed to convert. Publishing the rest would silently drop evidence."""


def convert(path: Path):
    """PDF/MD/HTML/DOCX -> DoclingDocument (layout analysis, reading order, tables). CPU-heavy.

    Docling degrades gracefully: if a model fails on some pages (we hit out-of-memory in the layout
    model on a busy laptop), it returns PARTIAL_SUCCESS with those pages missing. That is fatal here:
    an index built from 13 of 19 pages answers confidently and wrongly. So anything but SUCCESS raises,
    the job is retried, and the previous version keeps serving meanwhile.
    """
    from docling.datamodel.base_models import ConversionStatus

    res = _converter().convert(str(path), raises_on_error=True)
    if res.status != ConversionStatus.SUCCESS:
        errs = "; ".join(f"{e.component_type}: {e.error_message[:120]}" for e in (res.errors or []))[:400]
        raise PartialParseError(f"parse {res.status.value}: {errs or 'no error detail from docling'}")
    return res.document


def chunk_document(doc) -> list[ParsedChunk]:
    """Structure-aware, token-bounded chunks with heading breadcrumbs and page provenance."""
    chunker = _chunker()
    tokenizer = chunker.tokenizer
    chunks: list[ParsedChunk] = []
    in_references = False
    for ch in chunker.chunk(dl_doc=doc):
        headings = list(ch.meta.headings or [])
        pages = sorted({prov.page_no for item in ch.meta.doc_items for prov in getattr(item, "prov", [])})
        labels = {str(getattr(item, "label", "")) for item in ch.meta.doc_items}
        if headings and REFERENCE_HEADINGS.match(headings[-1]):
            in_references = True
        elif headings and in_references:
            in_references = False  # e.g. an appendix after the bibliography
        kind = "references" if in_references else ("table" if any("table" in lbl for lbl in labels) else "body")
        text = ch.text.strip()
        if not text:
            continue
        embed_text = chunker.contextualize(chunk=ch)
        chunks.append(
            ParsedChunk(
                text=text,
                embed_text=embed_text,
                headings=headings,
                page_start=pages[0] if pages else None,
                page_end=pages[-1] if pages else None,
                kind=kind,
                token_count=tokenizer.count_tokens(embed_text),
            )
        )
    return chunks


def parse_file(path: Path, fallback_title: str) -> ParsedDocument:
    """Convenience wrapper: convert + chunk. Synchronous; call via ``asyncio.to_thread``."""
    doc = convert(path)
    return ParsedDocument(
        title=title_of(doc, fallback_title),
        markdown=doc.export_to_markdown(),
        page_count=len(getattr(doc, "pages", {}) or {}),
        chunks=chunk_document(doc),
    )
