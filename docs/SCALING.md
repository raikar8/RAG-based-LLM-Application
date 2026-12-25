# Scaling

How Groundwork serves many users at once, what limits it, and what to change at each level of load.
The short version: **every component except the model server scales horizontally by adding replicas,
because all state lives in Postgres, Qdrant and shared file storage. The model server is the
bottleneck and the cost, so most scaling work is about using GPUs well.**

Status markers: ✅ built and running · 🧪 built, not load-tested · 📋 planned.

---

## 1. Where the time and the cost go

Measured on the development laptop (CPU only, Qwen3.5 4B), median per answer with the default
harness, from the end-to-end eval run:

| Stage | Median | Share |
|---|---|---|
| Input guards (injection classifier, Llama Guard) | 0.9 s | 2% |
| Retrieval (dense + BM25, RRF) | 0.5 s | 1% |
| Rerank (jina cross-encoder) | 2.1 s | 5% |
| **Generation** | **31 s** | **≈70%** |
| Grounding check (HHEM per sentence) | 1.5 s | 3% |
| Output guards | 1.5 s | 3% |
| End to end (incl. routing, rewriting) | 44 s | |

Two conclusions drive the whole design:

1. **Generation dominates.** Scaling means serving tokens efficiently: a GPU, continuous batching, and
   fewer generated tokens.
2. **The other stages are small but not free.** On a GPU, generation drops to a few seconds, and the
   guards, reranker and HHEM (all small models running on CPU in the API process) become a visible
   share. At scale they move to their own GPU-backed services too.

These are CPU-laptop numbers. Re-measure on the target hardware before sizing anything.

---

## 2. Component by component

| Component | State | How it scales | Status |
|---|---|---|---|
| **web** (Next.js) | Stateless | Replicas behind the ingress; could also be served from a CDN | 🧪 |
| **api** (FastAPI) | Stateless: conversations, query log and jobs are in Postgres; vectors in Qdrant | Replicas + HPA. Async I/O, so one pod holds many open streams | 🧪 |
| **worker** (ingestion) | Stateless; claims jobs from Postgres with `FOR UPDATE SKIP LOCKED` | Replicas scaled on queue depth. Any number of workers can share the queue without double-processing | ✅ (`--scale worker=N` in Compose) |
| **Model server** (generator) | Model weights in GPU memory | vLLM replicas on GPU nodes, scaled on queued requests | 📋 |
| **Embedder** | Weights | A separate small vLLM (or TEI) service; batched | 📋 |
| **Qdrant** | Vectors | Replicas for read throughput; shards for size | 🧪 (single node) |
| **Postgres** | Metadata, query log, job queue | Vertical first; connection pooling; read replica for analytics | 🧪 (single node) |
| **Shared files** (uploads, parsed text) | Files | Object storage (S3-compatible) instead of a shared disk | 📋 |

### 2.1 API: many concurrent streams

Each question holds one Server-Sent Events connection for the whole answer (seconds on a GPU, tens of
seconds on a CPU). FastAPI with async database, vector and HTTP clients spends that time waiting, not
computing, so one pod can hold hundreds of open streams. What actually consumes API CPU is the
in-process models: the prompt-injection classifier, HHEM and the reranker.

- Scale on **CPU** first (HPA, example in [DEPLOYMENT.md](DEPLOYMENT.md#35-workloads)), and also watch the
  number of in-flight requests.
- At higher load, move the reranker, HHEM and the injection classifier out of the API into a shared
  inference service (Hugging Face TEI or vLLM pooling models on a GPU). The API then only orchestrates.
- Ingress: buffering off for `/api`, read timeout above the slowest answer, sticky sessions *not*
  needed (no in-memory session state).

### 2.2 Workers: scale on queue depth

Ingestion is bursty: a user drops in 20 PDFs, then nothing for hours. CPU-based autoscaling reacts too
late and too little. The worker exports `ingest_queue_depth`, so scale on that. With
[KEDA](https://keda.sh) and Prometheus:

```yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata: { name: worker, namespace: groundwork }
spec:
  scaleTargetRef: { name: worker }
  minReplicaCount: 1
  maxReplicaCount: 6
  triggers:
    - type: prometheus
      metadata:
        serverAddress: http://prometheus.monitoring:9090
        query: max(ingest_queue_depth)
        threshold: "3"          # about one worker per 3 waiting sources
```

The queue is Postgres itself (`sources` rows with a status, claimed with `SKIP LOCKED`, and a lease
via `locked_by` / `locked_at` so a crashed worker's job is picked up again). That is enough for
thousands of documents a day. A dedicated broker (Redis streams, RabbitMQ) becomes worth it only when
job rates reach many per second.

A worker parsing a PDF with Docling peaks at about 4 GB of memory, so the memory request, not CPU,
decides how many fit on a node.

### 2.3 The model server: the real bottleneck

Ollama is right for one user on a laptop: it serves one model with a small number of parallel
requests. For many users, serve the generator with **vLLM** (or SGLang / TGI):

- **Continuous batching** adds new requests to the running batch at every decoding step, so a GPU
  serving 30 users is not 30 times slower than serving one.
- **PagedAttention** stores the KV cache in pages, so many conversations fit in GPU memory at once.
- **Prefix caching** reuses the KV cache for identical prompt prefixes. The system prompt and
  instructions are identical across requests; keep them first and stable in the prompt so they hit.

Scale vLLM replicas on **queued requests** (vLLM exports a waiting-requests gauge), not on GPU
utilisation, which sits near 100% under any load. Keep at least one replica warm: loading weights takes
long enough that scaling from zero would time out users.

Ways to need fewer GPUs, roughly in order of effort:

1. **Generate fewer tokens.** Short answers with citations are what users want anyway. Output length
   is the main driver of generation time.
2. **Quantize** (AWQ or FP8 weights): about half the memory, more concurrent sequences per GPU, small
   quality cost. Re-run the eval suite to confirm.
3. **Route by difficulty.** The harness already routes questions (chit-chat, overview, retrieval).
   Send easy ones to a smaller model.
4. **Cache.** See 2.6.

### 2.4 Qdrant

- Every search filters by `notebook_id`, `active` and optionally `source_id`. These fields have
  **payload indexes** (created with the collection), so filtering stays fast as the collection grows.
- For read throughput add replicas; for size add shards (Qdrant distributed mode). One node handles
  millions of 1024-dimension vectors; a notebook product reaches that only with many tenants.
- For memory, enable scalar quantization (int8 vectors in RAM, originals on disk for rescoring).
- Re-indexing is zero-downtime by design: collections are named by embedding model and dimension, and
  an alias points at the live one.

### 2.5 Postgres

- Put **PgBouncer** (transaction pooling) in front once there are many API and worker pods: each pod
  keeps its own SQLAlchemy pool, and Postgres handles a few hundred connections well, not thousands.
- The query log grows with every question. Partition it by month, or ship it to an analytics store,
  before it reaches tens of millions of rows. Monitoring and drift only read recent windows.
- Prefer a managed Postgres (backups, failover) for production.

### 2.6 Caching 📋

Not built yet, and designed to be safe:

- **Exact-answer cache** keyed by (normalised question, selected sources, harness config, index
  version). The index version is a fingerprint of the active chunks, so adding or removing a source
  changes the key and old answers can never be served for a changed corpus.
- **Embedding cache** for repeated questions.
- A *semantic* cache (similar questions share an answer) is riskier for a citation product: two
  questions can be close in embedding space and need different answers. If added, it needs its own
  eval: precision of cache hits, measured on paraphrases versus near-miss questions.

---

## 3. Capacity planning

Estimate before load-testing, then measure:

```
GPU replicas ≈ peak concurrent answers ÷ concurrent sequences one replica sustains at your latency target
peak concurrent answers ≈ peak questions per second × average answer time (s)
```

Example: 2 questions per second at peak with 6-second answers means about 12 answers in flight. If one
GPU replica sustains 16 concurrent sequences within the latency target, one replica plus one spare
covers it. The "16" must come from a benchmark of *your* model, prompt length and output length on
*your* GPU, not from a spec sheet.

How to measure:

1. **Model server alone:** a serving benchmark (vLLM's `vllm bench serve`, or GuideLLM) with prompts the
   size of real RAG prompts (system prompt + about 6 retrieved chunks + question), sweeping concurrency
   until p95 time-to-first-token or inter-token latency breaks the target.
2. **Whole system:** a load test through the API (k6 or Locust) replaying real questions over SSE, with
   ingestion running in the background, watching the Grafana dashboard: p95 latency per stage,
   abstention rate (should not move with load), error rate.

---

## 4. Protecting the system under load

| Risk | Mitigation | Status |
|---|---|---|
| One user saturates the model server | Per-user rate limits at the ingress and in the API (needs auth, R1) | 📋 |
| Model server down or slow | Health check marks the API not ready; the UI shows the failure. Add timeouts and a circuit breaker on model calls | 🧪 timeouts, 📋 breaker |
| Ingestion floods starve answering | Workers and API are separate deployments; give model calls from answering priority (separate vLLM replicas, or priority scheduling) | 🧪 separation |
| Huge or hostile uploads | Size limits; PDF parsing in isolated workers with memory limits; injection scan quarantines suspicious chunks | ✅ |
| Quality degrades silently at scale | Drift job, abstention and grounding alerts, sampled online evaluation | ✅ drift + alerts, 📋 online eval |

---

## 5. Multi-tenancy and security at scale 📋

Needed before many *organisations* share one deployment:

- Authentication (OIDC) and per-notebook ownership and sharing; every query filtered by tenant.
- Document-level permissions enforced **at retrieval time** (a filter in the vector search), never by
  hiding results after generation.
- Per-tenant quotas, audit logs of who asked what and which sources were used.
- Encryption at rest for the volumes; secrets in a secret manager, not in `.env`.
