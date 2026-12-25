# Groundwork: Architecture

> A NotebookLM-style research notebook over private documents, built entirely on open models that run
> locally, with a visible, measured harness around the model.

| | |
|---|---|
| **Document type** | Software architecture description (structure follows [arc42](https://arc42.org); diagrams follow the [C4 model](https://c4model.com): context → containers → components) |
| **Status** | Living document. Describes the system as built; anything not yet built or not yet verified is marked **Planned** or **Untested** |
| **Last updated** | 2026-12-25 |
| **Scope** | Backend (`backend/`), web UI (`frontend/`), container deployment (`compose.yaml`, `deploy/`), evaluation harness (`backend/evals/`, `backend/src/groundwork/evals/`) |

Status legend used throughout: ✅ built and exercised · 🧪 built, not yet run end to end · 📋 planned · ⚠️ known gap

---

## Contents

1. [Goals and quality attributes](#1-goals-and-quality-attributes)
2. [Constraints](#2-constraints)
3. [System context (C4 level 1)](#3-system-context-c4-level-1)
4. [Containers (C4 level 2)](#4-containers-c4-level-2)
5. [Components (C4 level 3)](#5-components-c4-level-3)
6. [Runtime views](#6-runtime-views)
7. [Data model](#7-data-model)
8. [Deployment views](#8-deployment-views)
9. [Cross-cutting concerns](#9-cross-cutting-concerns)
10. [Architecture decisions](#10-architecture-decisions)
11. [Tool inventory: what, why, how, when](#11-tool-inventory-what-why-how-when)
12. [Risks and technical debt](#12-risks-and-technical-debt)
13. [Glossary](#13-glossary)

---

## 1. Goals and quality attributes

**What the system does.** A user creates a *notebook*, adds *sources* (PDFs, arXiv papers), and asks
questions. Answers are generated only from the sources the user selected, cite the passages they use,
and decline ("abstain") when the sources do not contain the answer. Adding, replacing or removing a
source changes what can be answered immediately and safely, without downtime. A *Harness Lab* of 17
lessons explains every technique in the system, and an *Evals* page shows how each one was measured.

**Quality goals, in priority order:**

| # | Quality | Concrete scenario | How the architecture meets it |
|---|---|---|---|
| Q1 | **Privacy / data residency** | No document text, question or answer ever leaves the machine | Open-weight models only, served locally (Ollama, or vLLM on own GPUs); no hosted APIs; containers have no outbound dependency at runtime (`HF_HUB_OFFLINE=1`) |
| Q2 | **Groundedness** | An answer contains no claim the cited passages do not support | Retrieval → rerank → relevance grade → generate → per-sentence grounding check (HHEM) → regenerate or abstain; citations validated against passage ids |
| Q3 | **Measurability** | Any change (prompt, model, retriever) can be shown to help or hurt | Offline eval harness with confidence intervals and paired tests; every run logged to MLflow; online metrics, traces and drift in production |
| Q4 | **Safe source lifecycle** | Re-indexing a source never leaves users with a half-built index | Versioned chunks + atomic "active version" switch; Qdrant collection alias for blue/green re-embedding; `index_version` fingerprint invalidates anything derived from the old source set |
| Q5 | **Scalability** | Many concurrent users; bursts of uploads | Stateless API replicas; ingestion workers scale horizontally on a DB-backed queue; model serving scales separately (vLLM on GPUs) |
| Q6 | **Learnability** | A reader can trace any concept to the code that implements it | Each harness step is a named LangGraph node, streamed to the UI's trace view; lessons link to source files |

---

## 2. Constraints

| Constraint | Consequence |
|---|---|
| Open-source / open-weight models only | No OpenAI/Anthropic APIs. Every model call goes through an **OpenAI-compatible HTTP endpoint** (Ollama locally, vLLM/SGLang in production), so the model is swappable by configuration |
| Development machine: CPU-only laptop, 15 GB RAM, no NVIDIA GPU | Small models (4B generator, 0.6B embedder, 1B safety model); memory watchdog on long eval runs; Ollama on the host rather than inside Docker's VM |
| Corpus licences | 8 arXiv papers; 6 use arXiv's default licence (no redistribution), so the repository ships a **download script and manifest** (`data/corpus.yaml`), never the PDFs |
| "Don't assume": every claim must be verifiable | Eval evidence spans are copied verbatim from the papers and checked by `groundwork eval validate`; lesson figures cite sources |

---

## 3. System context (C4 level 1)

```mermaid
flowchart LR
    user["👤 Notebook user<br/><i>adds sources, asks questions</i>"]
    learner["👤 Learner / reviewer<br/><i>reads lessons, eval results</i>"]
    operator["👤 Operator<br/><i>deploys, watches dashboards</i>"]

    subgraph boundary["Organisation boundary (everything runs here)"]
        gw["<b>Groundwork</b><br/>notebook + harness + evals"]
        models["Model server<br/><i>Ollama (laptop) / vLLM (GPU)</i>"]
    end

    arxiv["arXiv<br/><i>(optional, only when a user<br/>adds a paper by id)</i>"]

    user -->|browser| gw
    learner -->|browser| gw
    operator -->|Grafana, Langfuse| gw
    gw -->|OpenAI-compatible HTTP| models
    gw -.->|download PDF| arxiv
```

The only external network call the application can make is fetching a PDF from arXiv when a user adds a
paper by its id. Uploading a file needs no network at all.

---

## 4. Containers (C4 level 2)

```mermaid
flowchart TB
    browser["Browser"]

    subgraph app["Application"]
        web["<b>web</b><br/>Next.js 16 / React 19<br/>:3000"]
        api["<b>api</b><br/>FastAPI + LangGraph harness<br/>:8010 → 8000"]
        worker["<b>worker</b> ×N<br/>ingestion pipeline<br/>metrics :9101"]
        drift["<b>drift job</b><br/>Evidently (scheduled)"]
        evals["<b>eval runner</b><br/>offline, CLI"]
    end

    subgraph data["Data stores"]
        pg[("<b>Postgres 17</b><br/>notebooks, sources = job queue,<br/>conversations, query log")]
        qd[("<b>Qdrant 1.21</b><br/>dense + sparse vectors,<br/>alias → versioned collection")]
        vol[("<b>data volume</b><br/>uploads, parsed text,<br/>graph, drift reports")]
    end

    subgraph models["Model serving"]
        ollama["<b>Ollama</b> (host) / <b>vLLM</b><br/>generator, embedder,<br/>safety, judge"]
        local["In-process models<br/>reranker, injection guard,<br/>HHEM, Presidio, Docling"]
    end

    subgraph obs["Observability (optional profiles)"]
        prom["Prometheus"] --> graf["Grafana"]
        lf["Langfuse v4<br/>(+ ClickHouse, Redis, MinIO)"]
        mlf["MLflow file store"]
    end

    browser --> web
    browser -->|"REST + SSE (NEXT_PUBLIC_API_URL)"| api
    api --> pg & qd & vol & ollama & local
    worker --> pg & qd & vol & ollama & local
    drift --> pg & vol
    evals --> qd & ollama & local & mlf
    prom -->|scrape /metrics| api & worker & qd
    api -->|traces| lf
```

| Container | Technology | Responsibility | Scales by | Status |
|---|---|---|---|---|
| **web** | Next.js 16.5 (standalone server), React 19.3, Tailwind 4.3 | Notebook UI (sources, chat, live harness trace), Harness Lab lessons, Evals page | Replicas behind a load balancer (stateless) | ✅ dev · ✅ container |
| **api** | Python 3.12, FastAPI 0.168, LangGraph 1.3, Uvicorn | REST API, server-sent-event streaming of answers and harness steps, runs the harness | Replicas (stateless; state is in Postgres/Qdrant) | ✅ dev · ✅ container |
| **worker** | Same image as api (`groundwork worker`) | Claims queued sources and runs the ingestion pipeline | Replicas: `--scale worker=N` (row-level locking on the queue) | ✅ embedded · ✅ standalone (container) |
| **Postgres** | PostgreSQL 17 (SQLite in dev) | Relational state and the ingestion job queue | Vertical; read replicas if needed | ✅ SQLite · ✅ Postgres |
| **Qdrant** | Qdrant 1.21 (embedded file mode in dev) | Vector search: dense (meaning) + sparse (BM25) in one collection | Shards/replicas in a Qdrant cluster | ✅ embedded · ✅ server |
| **Model server** | Ollama 0.40 (dev), vLLM (production) | Generator, embeddings, Llama Guard, judge, behind one API shape | GPU replicas, independent of the app | ✅ Ollama · 📋 vLLM |
| **drift job** | Evidently 0.7.23 (`groundwork drift`) | Compares recent questions with a reference window | One scheduled run (cron / Kubernetes CronJob) | ✅ tested on synthetic data · 📋 schedule |
| **eval runner** | `groundwork eval …`, SciPy, MLflow 3.19 | Offline ablations, judge pass, real-user journeys, lifecycle test | Runs on demand / in CI | ✅ partially run (see experiment log) |
| **Prometheus / Grafana** | Prometheus 3.5, Grafana 12.1 | Metrics, alert rules, dashboards | Single instance | 🧪 |
| **Langfuse** | Langfuse v4, self-hosted | Per-request traces, feedback scores | Single instance (heavy: ~4 GB RAM) | ✅ SDK wired · 🧪 server |

---

## 5. Components (C4 level 3)

Backend package `backend/src/groundwork/`:

```mermaid
flowchart LR
    subgraph api_layer["api/"]
        rn["routes_notebooks<br/>notebooks, sources, upload"]
        rc["routes_chat<br/>ask (SSE), conversations, feedback"]
        rl["routes_lab<br/>interactive lesson widgets"]
        ro["routes_ops<br/>health, evals, graphrag, drift"]
    end
    subgraph harness["harness/"]
        graph["graph.py<br/>LangGraph state machine"]
        nodes["nodes.py<br/>14 nodes"]
        cfg["config.py<br/>presets & per-request overrides"]
        prompts["prompts.py"]
        search["search.py<br/>hybrid search + rerank"]
    end
    subgraph retrieval["retrieval/"]
        store["store.py<br/>Qdrant: alias, versions, filters"]
        emb["embeddings.py<br/>dense (OpenAI API) + sparse (BM25)"]
        rr["rerank.py<br/>cross-encoder"]
    end
    subgraph ingest["ingest/"]
        worker["worker.py<br/>claim → process → release"]
        pipe["pipeline.py<br/>stages + atomic version switch"]
        parser["parser.py<br/>Docling + HybridChunker"]
        guide["guide.py<br/>per-source study guide"]
    end
    subgraph guard["guardrails/"]
        inj["injection.py"]
        saf["safety.py"]
        grd["grounding.py"]
        cit["citations.py"]
        pii["pii.py"]
    end
    subgraph ops["cross-cutting"]
        db["db.py"]
        llm["llm.py"]
        obsm["observability/<br/>metrics, tracing"]
        drift["drift.py"]
        mig["migrate.py"]
        gr["graphrag.py"]
        ev["evals/"]
    end
    rc --> graph --> nodes --> search --> store & emb & rr
    nodes --> guard & llm & prompts
    rn --> db
    worker --> pipe --> parser & emb & store & inj & guide
    ro --> ev & gr & drift
```

| Module | Responsibility | Key design point |
|---|---|---|
| `api/` | HTTP surface; four routers | Request-id middleware binds a correlation id into every log line; `/metrics` exposed by the Prometheus instrumentator |
| `harness/graph.py` | Wires the 14 nodes into a state machine with conditional edges | All loops are bounded by `max_retrieval_attempts` / `max_generation_attempts`, enforced in code, not trusted to the model |
| `harness/nodes.py` | The steps: `guard_input`, `route`, `condense`, `rewrite`, `retrieve`, `rerank`, `grade`, `overview_context`, `generate`, `verify`, `guard_output`, `abstain`, `chitchat`, `finalize` | Each node records its latency and a trace entry streamed to the UI |
| `harness/config.py` | Named presets (`naive`, `retrieval`, `full`, `closed_book` …) plus per-request overrides | The same code path serves production and every eval configuration |
| `retrieval/store.py` | Qdrant access | App always queries the alias `gw_chunks`; physical collections are named per embedder (`gw_chunks__<model>__d<dim>`); every query filters on `active=true` and the selected source ids |
| `ingest/pipeline.py` | `queued → parsing → chunking → scanning → embedding → indexing → guiding → ready` | New version's chunks are written inactive, then switched active and the old version deleted, so readers never see a mix |
| `ingest/worker.py` | Job loop | Claims rows atomically (`FOR UPDATE SKIP LOCKED` on Postgres); recovers jobs from dead workers; releases parser memory when idle |
| `guardrails/` | Five independent checks | Each returns a flag with a score; the harness decides (block / warn / regenerate / abstain) |
| `evals/` | Datasets, runners, statistics, reports, memory watchdog | Results are JSON files keyed by run id, also logged to MLflow |
| `drift.py` | Evidently drift report over `query_log` | Writes `latest.json`; the API republishes it as the `rag_drift_score` gauge every 60 s |
| `migrate.py` | Copies a dev install (SQLite + embedded Qdrant + files) into Postgres + Qdrant server | Reads a read-only mount; refuses to write into a non-empty target without `--force` |
| `graphrag.py` | Entity/relation extraction, Louvain communities, community reports, local + global search | Experimental arm; fused with hybrid search through RRF |

---

## 6. Runtime views

### 6.1 Ingestion: adding a source

```mermaid
sequenceDiagram
    actor U as User
    participant W as web
    participant A as api
    participant DB as Postgres
    participant K as worker
    participant M as models
    participant Q as Qdrant

    U->>W: upload PDF / arXiv id
    W->>A: POST /api/notebooks/{id}/sources
    A->>A: save file to uploads/, sha256
    A->>DB: INSERT source (status=queued, version=n)
    A-->>W: 201 + source id
    loop every poll interval
        K->>DB: claim next queued row (SKIP LOCKED)
    end
    K->>K: parse (Docling) → chunk (384 tokens)
    K->>M: injection scan (heading + chunk)
    Note over K: flagged chunks are quarantined, not indexed
    K->>M: embed chunks (dense) + BM25 (sparse)
    K->>Q: upsert points (version=n, active=false)
    K->>Q: activate version n, delete version n-1
    K->>M: write study guide (summary, key terms)
    K->>DB: status=ready, active_version=n
    W->>A: poll status → UI shows ready
```

Replacing a source is the same flow with `version = n+1`: the old version keeps answering until the new
one is ready. Removing a source deletes every point with its id and the row. Each of these changes the
notebook's `index_version` fingerprint, which invalidates the notebook overview and marks eval baselines
as stale.

### 6.2 Answering a question: the harness

```mermaid
flowchart TB
    S((start)) --> gi[guard_input<br/><i>injection check</i>]
    gi -->|blocked| fin
    gi --> route{route}
    route -->|chit-chat| cc[chitchat] --> fin
    route -->|"overview ('what is this notebook about?')"| ov[overview_context<br/><i>study guides</i>] --> gen
    route -->|question| cond[condense<br/><i>history → standalone question</i>]
    cond --> ret[retrieve<br/><i>dense + BM25, RRF fusion,<br/>selected sources only</i>]
    cond -.->|rewrite=always| rw
    rw[rewrite] --> ret
    ret --> rr[rerank<br/><i>cross-encoder, top 5</i>] --> grade{grade<br/><i>relevance ≥ threshold?</i>}
    grade -->|hits| gen[generate<br/><i>cited answer, streamed</i>]
    grade -->|"no hits, attempts left"| rw
    grade -->|no hits| ab[abstain]
    gen --> ver{verify<br/><i>citations valid?<br/>HHEM per sentence</i>}
    ver -->|regenerate, attempts left| gen
    ver -->|unsupported| ab
    ver -->|supported| go[guard_output<br/><i>Llama Guard + PII mask on answer</i>]
    go --> fin[finalize<br/><i>persist message, query log,<br/>metrics, trace</i>]
    ab --> fin
    fin --> E((end))
```

What the client receives, as server-sent events: `meta` (conversation and message ids), `step` (one per
node, with timing), `token` (answer text), `answer_reset` (a draft was rejected and is being regenerated),
`final` (answer, citations, outcome, trace), or `error`.

### 6.3 Evaluation

```mermaid
flowchart LR
    ds["datasets/*.yaml<br/>golden_v1, user_v1,<br/>journeys_v1, global_v1"] --> val["eval validate<br/><i>evidence spans exist in<br/>the parsed papers</i>"]
    val --> r["eval retrieval<br/><i>Hit@k, MRR, nDCG, recall</i>"]
    val --> e["eval e2e<br/><i>presets × questions,<br/>key-fact correctness</i>"]
    e --> j["eval judge<br/><i>separate pass,<br/>LLM judge</i>"]
    val --> jn["eval journeys<br/><i>through the HTTP API</i>"]
    val --> lc["eval lifecycle<br/><i>add / remove a source</i>"]
    r & j & jn & lc --> runs["results/runs/*.json<br/>+ MLflow"]
    runs --> ui["Evals page,<br/>lesson widgets,<br/>eval report (Markdown)"]
```

---

## 7. Data model

| Table | Purpose | Notable columns |
|---|---|---|
| `notebooks` | A collection of sources | `id`, `title` |
| `sources` | A document **and** its ingestion job | `status` (pipeline stage), `progress`, `version`, `active_version`, `sha256`, `locked_by` / `locked_at` (worker lease), `attempts`, `error`, `chunk_count`, `quarantined`, `guide` (study guide) |
| `conversations`, `messages` | Chat history | `messages.trace` (harness steps), `citations`, `outcome`, `index_version`, `harness_config`, `latency_ms` |
| `feedback` | Thumbs up/down per answer | `rating`, `comment`, `exported` (copied into the regression set) |
| `query_log` | One row per question, for drift and online evals | `top_rerank_score`, `grounding_score`, `retrieval_attempts`, `stage_ms`, `guard_flags`, `ttft_ms` |

Vector point payload (Qdrant): `source_id`, `notebook_id`, `version`, `active`, `chunk_index`, `text`,
`title`, `headings`, `page_start` / `page_end`, `section_kind`, `token_count`, plus a dense vector (1,024
dims) and a sparse BM25 vector.

---

## 8. Deployment views

### 8.1 Laptop, development (✅)

One process: `groundwork serve` runs the API with an embedded worker, SQLite and embedded Qdrant files
under `data/state/`. Ollama runs natively on Windows. Simplest to debug; single process only (embedded
Qdrant takes an exclusive lock, so offline evals need the API stopped).

### 8.2 Docker Compose, single host (✅ core services; 🧪 observability and tracing profiles)

```mermaid
flowchart TB
    subgraph host["Windows laptop"]
        ol["Ollama (native)<br/>:11434"]
        subgraph vm["Docker Desktop VM (WSL 2, capped at 6 GB)"]
            web[web] --- api[api]
            api --- worker["worker ×N"]
            api --- pg[(postgres)]
            api --- qd[(qdrant)]
            prom["prometheus*"] --- graf["grafana*"]
            lf["langfuse stack**"]
        end
    end
    api -->|host.docker.internal| ol
    worker -->|host.docker.internal| ol
```

`*` profile `observability` · `**` profile `tracing`. A one-shot `models` service fills the model caches
(or reuses the host's caches through bind mounts). `groundwork migrate` copies a development install
into the containers without re-ingesting. Commands: see the header of `compose.yaml`.

### 8.3 Production, Kubernetes (📋)

Planned guide: k3s on a cloud VM; api and web as Deployments behind an Ingress with a
HorizontalPodAutoscaler; workers as a Deployment scaled on queue depth; vLLM on GPU nodes; Qdrant and
Postgres as StatefulSets (or managed equivalents); the drift job as a CronJob. Detailed in
`docs/DEPLOYMENT.md` and `docs/SCALING.md`.

---

## 9. Cross-cutting concerns

**Security and privacy**
- All models local; containers run with `HF_HUB_OFFLINE=1`, so nothing is fetched at runtime.
- Input guardrails: DeBERTa prompt-injection classifier on questions (threshold 0.999) *and* on every
  ingested chunk (threshold 0.95, with quarantine). Llama Guard 3 on questions is off by default
  (`GW_SAFETY_ON_INPUT`): experiment E9b measured it blocking 8 of 68 benign held-out questions, mostly
  terse keyword queries, so content safety runs on the answer instead. Presidio masks personal data in questions before they
  are written to the query log, and in answers before they are shown.
- Output guardrails: grounding check, citation validation, Llama Guard on the answer.
- Containers run as non-root users; data stores bind to `127.0.0.1` only; secrets live in a git-ignored
  `.env` generated with cryptographic randomness (`scripts/make-env.ps1`).
- ⚠️ **No user authentication or per-user authorisation yet** (see risks).

**Observability: the three signals plus drift**

| Signal | Tool | What you get |
|---|---|---|
| Logs | structlog (JSON in containers) | Every line carries `request_id` and path |
| Metrics | Prometheus client → Prometheus → Grafana | 15 application metrics (latency per stage, outcomes, grounding, guard triggers, queue depth…), 6 alert rules, a 24-panel dashboard |
| Traces | Langfuse (LangChain callback handler) | Full per-request trace: every node, prompt and model output; user feedback attached as scores |
| Drift | Evidently | Reference vs current window on question length, retrieval scores, grounding, retries, latency, outcomes |

**Configuration.** Every setting is a `GW_*` environment variable (`config.py`, pydantic-settings). The
same image runs as laptop, compose or Kubernetes by configuration alone.

**Resilience.**
- Bounded loops in the harness.
- Ingestion: per-job attempt limit, stale-job recovery from dead workers, a failed job is marked with its reason and can be retried.
- Evals: preflight check that the model server answers, stop after 3 consecutive errors, checkpoints every 5 questions, and a memory watchdog that pauses or stops a run before the machine starts swapping.

**Testing.** Unit tests (`pytest`, 11), lint (`ruff`, ESLint), type check (`tsc`); eval datasets validated
against the source text. CI (`.github/workflows/ci.yml`, 🧪 written and run locally step by step, not yet on
GitHub) runs all of these on every push, builds both images, and smoke-tests the backend image by importing
its heavy dependencies on Linux (this catches mismatches such as a `+cpu` torch with a PyPI torchvision).

**Failures are observable.** Errored and abandoned (client disconnected) questions are written to the
query log with outcome `error` / `cancelled` and counted in `rag_requests_total`, so monitoring never
sees only the successes. The browser client puts a deadline on every request and retries reads once.

---

## 10. Architecture decisions

Short records; each states the decision, the main alternative, and why.

| ID | Decision | Alternative considered | Why |
|---|---|---|---|
| ADR-01 | Reach every model through an OpenAI-compatible HTTP API | Load models in-process with `transformers` | Swap Ollama ↔ vLLM ↔ SGLang by config; scale model serving separately from the app |
| ADR-02 | Hybrid retrieval (dense + BM25) fused with RRF, then a cross-encoder reranker | Dense only | Measured: BM25 beat dense by +0.27 MRR (p < 0.001) on our set; reranking added the most of any step |
| ADR-03 | Qdrant with one collection holding dense and sparse vectors | pgvector; Elasticsearch + a vector DB | One query does hybrid search; aliases give blue/green re-indexing; embedded mode for the laptop |
| ADR-04 | The `sources` table is the ingestion queue (`SKIP LOCKED`) | Celery/RabbitMQ, Redis queue | Fewer moving parts; transactional with the source row; horizontal workers for free |
| ADR-05 | Versioned chunks + atomic active-version switch + `index_version` fingerprint | Overwrite in place | A replace never exposes a half-built index; caches and eval baselines know when to invalidate |
| ADR-06 | LangGraph for the harness | A hand-written loop; LangChain LCEL chain | Explicit state machine with loops and branches; per-node streaming; each step is inspectable |
| ADR-07 | Own retrieval metrics on verbatim evidence spans (not RAGAS) | RAGAS LLM-judged metrics | Deterministic and judge-free; RAGAS depends on an LLM judge, and a 3B local judge is too weak to trust. Evidence: in MTRAG, RAGAS faithfulness correlated 0.01 with human preference, while claim-level and key-fact metrics tracked humans far better (see the eval-coverage research report). RAGAS was removed from the dependencies |
| ADR-08 | Judge from a different model family (Llama 3.2) than the generator (Qwen) | Same model judges itself | Limits self-preference bias; agreement with the deterministic key-fact check reported as Cohen's κ |
| ADR-09 | On the laptop, Ollama runs on the host, not in Docker | Ollama container | Avoids a second 7 GB model copy inside a 6 GB VM; the `ollama` profile exists for Linux/GPU hosts |
| ADR-10 | Default reranker jina-v1-turbo on CPU; bge-reranker-v2-m3 on GPU | One reranker everywhere | bge scored +0.12 MRR (p = 0.006) but took 10.7 s vs 1.7 s per query on CPU |
| ADR-11 | Drift summary republished by the API as a gauge | Prometheus Pushgateway | No extra service; the job writes a file, the API exposes it |

---

## 11. Tool inventory: what, why, how, when

**When** refers to the lifecycle stage: *build* (packaging), *ingest* (adding a source), *query*
(answering), *eval* (offline measurement), *ops* (running and watching production).

### 11.1 Models

| Tool / model | Version | Why | How (where) | When | Status |
|---|---|---|---|---|---|
| **Qwen3.5 4B** (generator) | Ollama `qwen3.5:4b` | Fits a CPU laptop at 4-bit; thinking switched off for latency; swappable for a larger model on GPU | `llm.py`, `GW_LLM_MODEL` | query, eval | ✅ |
| **Qwen3-Embedding 0.6B** | Ollama `qwen3-embedding:0.6b`, 1,024 dims | Strong small embedder; instruction prefix on queries | `retrieval/embeddings.py` | ingest, query | ✅ |
| **BM25** sparse vectors | fastembed `Qdrant/bm25` | Exact terms, numbers, names; beat dense on our set | `retrieval/embeddings.py` | ingest, query | ✅ |
| **jina-reranker-v1-turbo-en** | fastembed (ONNX) | Fast cross-encoder on CPU (1.7 s/query) | `retrieval/rerank.py` | query | ✅ default |
| **bge-reranker-v2-m3** (int8) | fastembed (ONNX) | +0.12 MRR, for GPU deployments | `GW_RERANK_MODEL` | query, eval | ✅ tested |
| **Llama Guard 3 1B** | Ollama `llama-guard3:1b` | Harmful-content classification of answers (questions too if `GW_SAFETY_ON_INPUT=true`) | `guardrails/safety.py` | query | ✅ |
| **ProtectAI DeBERTa-v3 prompt-injection v2** | Hugging Face | Detects injected instructions in questions and in documents | `guardrails/injection.py` | ingest, query | ✅ |
| **Vectara HHEM** | Hugging Face `hallucination_evaluation_model` | Per-sentence groundedness score against the passages | `guardrails/grounding.py` | query, eval | ✅ |
| **Llama 3.2 3B** (judge) | Ollama `llama3.2` | Grades answers in evals; different family from the generator | `evals/runner.py` | eval | ✅ |

### 11.2 Document processing

| Tool | Version | Why | How | When | Status |
|---|---|---|---|---|---|
| **Docling** | 2.159 | Layout-aware PDF parsing: tables, headings, reading order | `ingest/parser.py` | ingest | ✅ |
| **Docling HybridChunker** | (Docling) | Section-aware chunks, sized with the embedder's own tokenizer (384 tokens) | `ingest/parser.py` | ingest | ✅ |
| **pypdf** | | Fallback parser (`GW_PARSER=pypdf`) | `ingest/parser.py` | ingest | ✅ |

### 11.3 Orchestration and application

| Tool | Version | Why | How | When | Status |
|---|---|---|---|---|---|
| **LangGraph** | 1.3.6 | Harness as a state machine with bounded loops and per-node streaming | `harness/graph.py` | query | ✅ |
| **LangChain core / langchain-openai** | 1.9.6 | Uniform chat-model interface over OpenAI-compatible servers; callback hooks for tracing | `llm.py` | query, eval | ✅ |
| **FastAPI** + **Uvicorn** | 0.168.4 / 0.58 | Async API, SSE streaming, OpenAPI docs at `/docs` | `api/` | query, ingest | ✅ |
| **SQLAlchemy** (async) | 2.1.10 | One data layer for SQLite (dev) and Postgres (prod) | `db.py` | all | ✅ |
| **Next.js / React / Tailwind** | 16.5.3 / 19.3.1 / 4.3.3 | UI, lessons, Evals page; standalone server output for small images | `frontend/` | all | ✅ |
| **react-markdown, KaTeX** | | Lesson content and math | `frontend/src/components` | — | ✅ |
| **networkx** (Louvain) | 3.6 | GraphRAG communities | `graphrag.py` | eval (experiment) | 🧪 |

### 11.4 Storage

| Tool | Version | Why | How | When | Status |
|---|---|---|---|---|---|
| **Qdrant** | 1.21 (server and client) | Hybrid vector search, payload filters, aliases | `retrieval/store.py` | ingest, query, eval | ✅ embedded · ✅ server |
| **PostgreSQL** | 17 | Relational state + job queue with row locking | `db.py`, compose | all | ✅ |
| **SQLite** | (stdlib) | Zero-setup development database | `db.py` | dev | ✅ |

### 11.5 Evaluation

| Tool | Version | Why | How | When | Status |
|---|---|---|---|---|---|
| **Own eval harness** | — | Span-based retrieval metrics, end-to-end ablations, real-user journeys, lifecycle test | `src/groundwork/evals/`, `backend/evals/datasets/` | eval | ✅ partially run |
| **SciPy / NumPy** | 1.17 / 2.x | Bootstrap CIs, paired bootstrap, exact McNemar, Cohen's κ | `evals/metrics.py` | eval | ✅ |
| **MLflow** | 3.19 | Experiment tracking: parameters, metrics and artefacts per run | `evals/runner.py` | eval | ✅ |

### 11.6 Observability and operations

| Tool | Version | Why | How | When | Status |
|---|---|---|---|---|---|
| **structlog** | 26.1 | Structured JSON logs with correlation ids | `logging.py`, `api/app.py` | ops | ✅ |
| **prometheus-client** + **prometheus-fastapi-instrumentator** | 0.27 | Application and HTTP metrics at `/metrics` | `observability/metrics.py` | ops | ✅ |
| **Prometheus** | 3.5.0 | Scrapes api, workers (DNS discovery) and Qdrant; evaluates alert rules | `deploy/prometheus/` | ops | 🧪 |
| **Grafana** | 12.1.0 | Provisioned dashboard (24 panels) | `deploy/grafana/` | ops | 🧪 |
| **Langfuse** (SDK + self-hosted server) | SDK 5.3 / server v4 | Request traces and feedback scores | `observability/tracing.py`, compose `tracing` profile | ops | ✅ SDK · 🧪 server |
| **Evidently** | 0.7.23 | Distribution drift on the query log | `drift.py`, `groundwork drift` | ops | ✅ synthetic test · 📋 schedule |

### 11.7 Build, packaging and delivery

| Tool | Version | Why | How | When | Status |
|---|---|---|---|---|---|
| **uv** | 0.11.16 | Fast, locked, reproducible Python environments (`uv.lock`) | `backend/pyproject.toml`, Dockerfile | build | ✅ |
| **Ruff**, **pytest**, **tsc**, **ESLint** | | Lint, tests, type checks | `backend/`, `frontend/` | build | ✅ |
| **Docker** (multi-stage builds) + **Compose** | Engine 29.10 / Compose 5.8 | One image per role, non-root, healthchecks; whole stack on one host | `*/Dockerfile`, `compose.yaml` | build, ops | 🧪 |
| **Docker Desktop on WSL 2** | 4.103 | Runs Linux containers on Windows Home | host setup | dev | ✅ |
| **GitHub Actions** | — | CI: lint, tests, type checks, small eval gate | `.github/workflows/` | build | 📋 |
| **k3s** (Kubernetes) | — | Production deployment and autoscaling | `docs/DEPLOYMENT.md` | ops | 📋 |

---

## 12. Risks and technical debt

| # | Item | Impact | Mitigation / plan |
|---|---|---|---|
| R1 | ⚠️ **No authentication or per-user access control** | Anyone who can reach the API can read every notebook | Put the app behind an authenticating reverse proxy (e.g. OAuth2 Proxy) and add per-notebook ownership before any shared deployment |
| R2 | ⚠️ No rate limiting | One client can saturate the model server | Ingress-level rate limits; per-user quotas with R1 |
| R3 | Schema managed by `create_all`, not migrations | Schema changes need manual care | Adopt Alembic before the first production schema change |
| R4 | Synthetic eval questions (written from the evidence) | Likely favours keyword search | `user_v1` re-phrasings measure it; grow the set from PII-masked real queries |
| R5 | CPU-only development | Latency numbers are laptop numbers; the bge reranker is too slow on CPU | Re-measure on GPU before choosing production defaults |
| R6 | Langfuse stack is heavy (~4 GB) | Does not fit the laptop alongside everything else | Optional profile; run on a larger host |
| R7 | ~~RAGAS dependency unused~~ | — | Resolved: removed (ADR-07) |
| R8 | Embedded Qdrant allows one process | Offline evals require stopping the dev API | Use the Qdrant server (compose) for evals |

---

## 13. Glossary

| Term | Meaning here |
|---|---|
| **Harness** | Everything around the model that makes the system reliable: control flow, context assembly, guardrails, verification, evals, telemetry |
| **Abstain** | Decline to answer because the sources do not support an answer |
| **Hybrid search / RRF** | Combining dense and keyword result lists by Reciprocal Rank Fusion: each result scores Σ 1/(k + rank) |
| **Reranker (cross-encoder)** | A model that reads question and passage together and scores relevance; slower but more accurate than embeddings |
| **HHEM** | Vectara's Hughes Hallucination Evaluation Model: scores whether a premise supports a hypothesis |
| **index_version** | Fingerprint of a notebook's searchable source set (ids + active versions) |
| **Golden set** | Hand-checked questions with verbatim evidence spans and expected key facts |
| **MRR / nDCG / Hit@k** | Ranking metrics: reciprocal rank of the first relevant result; graded ranking quality; evidence anywhere in the top k |
| **Drift** | A change in the distribution of production inputs or signals relative to a reference period |
