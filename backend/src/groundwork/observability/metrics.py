"""Prometheus metrics: the RAG-specific signals that generic HTTP metrics miss.

Scraped from ``/metrics`` by Prometheus; dashboards and alert rules live in deploy/monitoring/.
vLLM exposes its own serving metrics (queue depth, KV-cache usage, TTFT) on its own /metrics,
which is what the GPU tier autoscales on (KEDA on ``vllm:num_requests_waiting``).
"""

from __future__ import annotations

from prometheus_client import Counter, Gauge, Histogram

LATENCY_BUCKETS = (0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8, 15, 30, 60, 120, 240)

RAG_REQUESTS = Counter("rag_requests_total", "Questions answered, by outcome", ["outcome", "route"])
RAG_LATENCY = Histogram("rag_request_seconds", "End-to-end harness latency", buckets=LATENCY_BUCKETS)
RAG_TTFT = Histogram("rag_ttft_seconds", "Time to first answer token", buckets=LATENCY_BUCKETS)
RAG_STAGE = Histogram("rag_stage_seconds", "Latency per harness stage", ["stage"], buckets=LATENCY_BUCKETS)
RAG_TOP_SCORE = Histogram(
    "rag_top_rerank_score", "Best reranker score per question (low = retrieval miss)",
    buckets=(0.01, 0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 0.9, 1.0),
)
RAG_GROUNDING = Histogram(
    "rag_grounding_score", "Minimum per-sentence groundedness (HHEM)",
    buckets=(0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0),
)
RAG_GUARD = Counter("rag_guard_flags_total", "Guardrail triggers", ["guard", "stage"])
RAG_RETRIEVAL_ATTEMPTS = Histogram("rag_retrieval_attempts", "Retrieval loop iterations", buckets=(1, 2, 3, 4))
RAG_REGENERATIONS = Counter("rag_regenerations_total", "Answers regenerated after a failed grounding check")
RAG_FEEDBACK = Counter("rag_feedback_total", "User feedback", ["rating"])

INGEST_JOBS = Counter("ingest_jobs_total", "Ingestion jobs finished", ["status"])
INGEST_STAGE = Histogram("ingest_stage_seconds", "Ingestion latency per stage", ["stage"], buckets=LATENCY_BUCKETS)
INGEST_QUARANTINED = Counter("ingest_quarantined_chunks_total", "Chunks quarantined by ingestion guardrails")
INGEST_QUEUE = Gauge("ingest_queue_depth", "Sources waiting to be ingested")

DRIFT_SCORE = Gauge("rag_drift_score", "Latest drift statistic from the Evidently job", ["signal"])
