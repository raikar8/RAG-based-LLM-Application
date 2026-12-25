"""Central configuration.

Every model and service is reached through a URL + model name, so the same code runs on:
  * a laptop  (Ollama on CPU, Qdrant in embedded/local mode, SQLite), and
  * production (vLLM / TEI on GPUs, Qdrant cluster, Postgres)
by changing environment variables only. All variables use the ``GW_`` prefix.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="GW_", env_file=".env", extra="ignore")

    env: Literal["dev", "prod", "test"] = "dev"
    log_level: str = "INFO"
    log_json: bool = False

    # ---- storage -----------------------------------------------------------------
    data_dir: Path = REPO_ROOT / "data" / "state"
    corpus_dir: Path = REPO_ROOT / "data"  # holds corpus.yaml and raw/ (the demo papers) for `seed`
    database_url: str = ""  # default: SQLite file in data_dir
    qdrant_url: str = ""  # empty -> embedded local Qdrant at data_dir/qdrant (single process only)
    qdrant_api_key: str = ""
    qdrant_collection: str = "gw_chunks"  # an alias; physical collections are versioned per embedder

    # ---- generator LLM (any OpenAI-compatible server: Ollama, vLLM, SGLang) -----------
    llm_base_url: str = "http://127.0.0.1:11434/v1"
    llm_model: str = "qwen3.5:4b"
    llm_api_key: str = "local"
    llm_temperature: float = 0.1
    llm_max_tokens: int = 900
    llm_timeout_s: float = 180.0
    # Qwen3-family models "think" before answering; for grounded RAG answers we switch it off to cut
    # latency. How to switch it off depends on the server:
    #   reasoning_effort -> Ollama's OpenAI-compatible API ({"reasoning_effort": "none"}), verified on 0.40
    #   chat_template    -> vLLM / SGLang ({"chat_template_kwargs": {"enable_thinking": false}})
    llm_thinking_control: Literal["reasoning_effort", "chat_template", "none"] = "reasoning_effort"
    # Ollama defaults to a 4096-token context window and silently truncates longer prompts, so the
    # harness enforces a token budget for retrieved context (see harness/context.py).
    llm_context_window: int = 4096
    context_token_budget: int = 1700

    # ---- embeddings ---------------------------------------------------------------------
    embed_backend: Literal["openai", "fastembed"] = "openai"
    embed_base_url: str = "http://127.0.0.1:11434/v1"
    embed_model: str = "qwen3-embedding:0.6b"
    embed_api_key: str = "local"
    embed_batch_size: int = 16
    # Qwen3-Embedding is instruction-aware: queries get an instruction prefix, documents do not.
    embed_query_instruction: str = (
        "Instruct: Given a question about research papers, retrieve passages that answer it\nQuery: "
    )
    sparse_model: str = "Qdrant/bm25"

    # ---- reranker -------------------------------------------------------------------------
    rerank_backend: Literal["fastembed", "tei", "none"] = "fastembed"
    rerank_model: str = "jinaai/jina-reranker-v1-turbo-en"
    rerank_url: str = ""  # TEI /rerank endpoint when rerank_backend=tei

    # ---- chunking -------------------------------------------------------------------------
    chunk_max_tokens: int = 384
    chunk_tokenizer: str = "Qwen/Qwen3-Embedding-0.6B"
    parser: Literal["docling", "pypdf"] = "docling"
    docling_ocr: bool = False  # arXiv PDFs have a text layer; OCR is only needed for scans

    # ---- guardrails -------------------------------------------------------------------------
    injection_model: str = "protectai/deberta-v3-base-prompt-injection-v2"
    # Calibrated in experiment E9b (evals/guards.py, run guards-20261225-085755): 0.999 on questions;
    # document chunks keep their own threshold, since ingestion-time quarantine was not re-measured.
    injection_threshold: float = 0.999
    injection_chunk_threshold: float = 0.95
    safety_backend: Literal["llamaguard", "none"] = "llamaguard"
    # Llama Guard 3 1B on the QUESTION blocked 8 of 68 benign held-out questions (mostly terse keyword
    # queries, labelled "violent crimes"); E9b moved it to the answer only. Set true to restore it.
    safety_on_input: bool = False
    safety_base_url: str = "http://127.0.0.1:11434/v1"
    safety_model: str = "llama-guard3:1b"
    grounding_model: str = "vectara/hallucination_evaluation_model"
    grounding_threshold: float = 0.5
    pii_enabled: bool = True
    pii_spacy_model: str = "en_core_web_sm"

    # ---- harness defaults (each can be overridden per request from the UI / lab) --------------
    retrieve_candidates: int = 30
    rrf_k: int = 60
    rerank_top_k: int = 5
    relevance_threshold: float = 0.05
    max_retrieval_attempts: int = 2
    max_generation_attempts: int = 2

    # ---- evals / judges ---------------------------------------------------------------------------
    judge_base_url: str = "http://127.0.0.1:11434/v1"
    judge_model: str = "llama3.2:latest"  # a different model family from the generator, to limit self-preference
    mlflow_tracking_uri: str = ""  # empty -> file store at backend/mlruns

    # ---- observability -----------------------------------------------------------------------------
    langfuse_host: str = ""
    langfuse_public_key: str = ""
    langfuse_secret_key: str = ""

    # ---- runtime ----------------------------------------------------------------------------------
    worker_embedded: bool = True  # run the ingestion worker inside the API process (dev)
    worker_poll_s: float = 1.0
    worker_metrics_port: int = 0  # >0: a standalone worker exposes Prometheus metrics on this port
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3000"])
    max_upload_mb: int = 50
    # Hands-on labs run the learner's own Python code with pytest, so they are a local-learning feature only:
    # on by default in dev and test, off in prod (compose sets GW_ENV=prod). Never expose them publicly.
    labs_dir: Path = REPO_ROOT / "labs"
    labs_enabled: bool | None = None  # None -> enabled unless env == "prod"
    labs_timeout_s: float = 60.0

    # ------------------------------------------------------------------------------------------------
    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        return f"sqlite+aiosqlite:///{(self.data_dir / 'groundwork.db').as_posix()}"

    @property
    def labs_on(self) -> bool:
        return self.env != "prod" if self.labs_enabled is None else self.labs_enabled

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def parsed_dir(self) -> Path:
        return self.data_dir / "parsed"

    @property
    def langfuse_enabled(self) -> bool:
        return bool(self.langfuse_host and self.langfuse_public_key and self.langfuse_secret_key)


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    for d in (s.data_dir, s.uploads_dir, s.parsed_dir):
        d.mkdir(parents=True, exist_ok=True)
    return s
