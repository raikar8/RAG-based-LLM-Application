# Groundwork

**A NotebookLM-style research assistant over private documents that runs entirely on open models, with
the harness around the model made visible, tested and measured.**

Add sources (PDF, web page, text) to a notebook, ask questions, and get answers with page-level
citations. Every answer is retrieved, reranked, checked against its cited passages and screened by
guardrails before you see it, and the UI shows each of those steps live. Nothing leaves the machine.

The project is also a learning lab for **harness engineering**: everything around the LLM that makes it
dependable (retrieval, routing, verification, guardrails, evals, observability, deployment). It ships with
17 interactive lessons and a documented log of every experiment.

| | |
|---|---|
| **Notebooks** | Add or remove sources at any time; each source is versioned, so re-processing never interrupts answers |
| **Harness Lab** | 17 lessons from chunking to GraphRAG, guardrails, evals and scaling, each wired to the live system |
| **Evals** | Retrieval and end-to-end ablations with confidence intervals and paired significance tests |
| **Monitoring** | Health, outcomes, per-stage latency, guard triggers and query drift, from the query log |

---

## How it works

```mermaid
flowchart LR
    U[Question] --> GI[Input guards<br/>injection · safety · PII]
    GI --> R[Route]
    R -->|needs sources| C[Condense + rewrite]
    C --> RET[Hybrid retrieval<br/>dense + BM25, RRF]
    RET --> RR[Rerank<br/>cross-encoder]
    RR --> G{Relevant enough?}
    G -->|no, retry| C
    G -->|still no| AB[Abstain]
    G -->|yes| GEN[Generate with citations]
    GEN --> V{Grounded?<br/>HHEM per sentence}
    V -->|no, once| GEN
    V -->|yes| GO[Output guards] --> A[Answer + citations]
```

A 14-node [LangGraph](https://langchain-ai.github.io/langgraph/) state machine with bounded loops. Each
node streams a step event to the UI, so you can watch the harness decide. Full design, data model,
decision records and tool inventory: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

**When a source is added:** the worker parses it (Docling), chunks it (384 tokens), scans it for PII
and injected instructions, embeds it, indexes it as a *new version*, and writes a source guide. Answers
switch to it atomically when it is ready. Removing a source deactivates its chunks immediately.

## Stack (all open source, all local)

| Layer | Choice |
|---|---|
| Generator | Qwen3.5 4B via Ollama (any OpenAI-compatible server works, e.g. vLLM on a GPU) |
| Embeddings | Qwen3-Embedding 0.6B (1024 dims) + BM25 sparse vectors |
| Reranker | jina-reranker-v1-turbo (default), bge-reranker-v2-m3 (experiment arm) |
| Parsing | Docling (layout and table models) |
| Guardrails | Llama Guard 3 1B, ProtectAI DeBERTa-v3 prompt-injection v2, Vectara HHEM-2.1, Presidio |
| Orchestration | LangGraph, FastAPI (Server-Sent Events) |
| Storage | Qdrant (vectors), Postgres (metadata and job queue; SQLite in development) |
| Observability | structlog JSON logs, Prometheus + Grafana, Langfuse traces, Evidently drift |
| Evals | Own runner: span-based retrieval metrics, key-fact accuracy, HHEM faithfulness, LLM judge with Cohen's κ, bootstrap CIs, MLflow |
| Frontend | Next.js, React, Tailwind |

---

## Quick start (Docker)

Prerequisites: Docker (Desktop or Engine), and [Ollama](https://ollama.com) on the host with the models:

```bash
ollama pull qwen3.5:4b
ollama pull qwen3-embedding:0.6b
ollama pull llama-guard3:1b
ollama pull llama3.2          # eval judge only
```

Then:

```bash
cp .env.example .env              # or on Windows: ./scripts/make-env.ps1 (fills in random secrets)
# edit .env: replace every CHANGEME
python scripts/download_corpus.py # the 8 demo papers into data/raw/ (arXiv licence: not redistributed here)
docker compose up -d --build      # web, api, worker, postgres, qdrant (+ one-shot model download)
docker compose run --rm api seed             # create the demo notebook; the worker ingests the papers
```

Open **http://localhost:3000**. The API is on http://localhost:8010 (`/api/health`, `/docs`, `/metrics`).

Optional profiles:

```bash
docker compose --profile observability up -d   # Prometheus :9090, Grafana :3001
docker compose --profile tracing up -d         # Langfuse :3100 (needs about 4 GB more RAM)
docker compose --profile ollama up -d          # models in a container too (Linux or GPU hosts)
docker compose up -d --scale worker=3          # more ingestion workers on the shared queue
```

Already ran it locally without Docker? Copy that data in instead of re-ingesting:

```bash
docker compose run --rm -v ./data/state:/import:ro api migrate --from /import
```

## Development setup (no Docker)

Prerequisites: [uv](https://docs.astral.sh/uv/), Node.js 22+, and [Ollama](https://ollama.com) running with
the models pulled (the `ollama pull` lines under Quick start). This mode uses SQLite and an embedded Qdrant
instead of Postgres and a Qdrant server, and it is the only mode in which the **hands-on labs** run (they
execute your code, so they are switched off when `GW_ENV=prod`, as in Docker).

One-time setup:

```bash
python scripts/download_corpus.py            # the 8 demo papers into data/raw/

cd backend
uv sync --extra dev --extra evals --extra drift
uv run python scripts/download_models.py     # rerankers, guards, Docling models (~3 GB)
uv run groundwork seed --process             # SQLite + embedded Qdrant under data/state/ (slow on CPU)
uv run groundwork serve --reload             # API on :8000 with an embedded worker

cd ../frontend
npm install
npm run dev                                  # UI on :3000
```

The UI calls the API at `http://localhost:8000` unless `frontend/.env.local` sets another address, e.g.
`NEXT_PUBLIC_API_URL=http://localhost:8010`. Then start the API with `--port 8010` to match.

## Starting and stopping it again

After the one-time setup, the papers stay indexed: nothing is downloaded or re-ingested.

**Without Docker** (labs work). Start the Ollama app first, then in two terminals:

```powershell
cd backend; uv run groundwork serve --port 8000     # use the port in frontend/.env.local, if set
```

```powershell
cd frontend; npm run dev
```

Open http://localhost:3000. To read the course only, the second terminal is enough: lessons, quizzes and
most widgets need no API; the labs, the live tokenizer and embeddings widgets, and notebooks do.
Stop with `Ctrl+C` in each terminal, and quit Ollama from the system tray to free its memory.

**With Docker** (production-like; labs off). Start Docker Desktop and the Ollama app, then:

```powershell
docker compose up -d        # no --build needed unless the code changed
```

Stop with `docker compose stop` (keeps the data) or `docker compose down` (removes the containers;
the data volumes stay). `docker compose down -v` also deletes the data: avoid it unless you mean to
start from scratch.

Memory: the API and UI use about 1.5 GB while idle; asking a notebook question loads the 4B answer
model (about 3.5 GB more). Ollama unloads models after about 5 minutes without use.

## Command line

| Command | What it does |
|---|---|
| `groundwork serve` | Run the API (with an embedded ingestion worker unless disabled) |
| `groundwork worker` | Run a standalone ingestion worker; scale these horizontally |
| `groundwork seed [--all] [--process]` | Create the demo notebook from `data/corpus.yaml` |
| `groundwork add --notebook ID --file PATH` | Add a source |
| `groundwork reprocess` | Re-ingest sources as a new version; the old version keeps serving |
| `groundwork eval KIND` | Offline evals: `validate`, `retrieval`, `e2e`, `judge`, `global`, `journeys`, `lifecycle`, `report`, `guards` (input-guard calibration), `followups` (follow-up condensing) |
| `groundwork graph build` | Build the GraphRAG index (entities, relations, communities) |
| `groundwork drift` | Evidently drift report: recent questions vs a reference window |
| `groundwork migrate --from DIR` | Copy a development install into the server stack |

---

## Evaluation

Datasets (in `backend/evals/datasets/`):

| Set | Size | Purpose |
|---|---|---|
| `golden_v1` | 61 questions | Verbatim evidence spans; numeric, factual, conceptual, paraphrase, multi-hop, unanswerable, out-of-scope, adversarial |
| `golden_small_v1` | 24 questions | Frozen stratified subset of `golden_v1` (every category, all 8 papers) for quick end-to-end comparisons |
| `user_v1` | 52 rephrasings | The same questions as a real user would type them: typos, vague wording, follow-ups |
| `journeys_v1` | 5 conversations, 4 scoping cases | Multi-turn use and source selection through the real API |
| `global_v1` | 8 questions | Corpus-wide questions (GraphRAG vs map-reduce vs standard retrieval) |

Measured so far (CPU laptop; 49 answerable questions for retrieval):

| Retrieval configuration | MRR@10 |
|---|---|
| Dense only | 0.32 |
| BM25 only | 0.59 |
| Hybrid (RRF) | 0.51 |
| Hybrid + jina rerank (default) | 0.60 |
| Hybrid + bge rerank | **0.72** |
| HyDE | 0.62 |
| Multi-query | 0.61 |

End to end, key-fact accuracy rose from 22% without retrieval (closed book) to 69% with naive RAG and
79% with hybrid retrieval and reranking. The full method, confidence intervals, significance tests and
the remaining runs are in the **Evals** page and the *Experiment log* lesson in the Harness Lab.

```bash
groundwork eval retrieval                                   # all retrieval configurations
groundwork eval e2e --dataset golden_small_v1 --configs closed_book,retrieval,full
groundwork eval judge --configs <run_id>                    # LLM judge pass afterwards
```

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): goals, C4 views, runtime flows, data model, ADRs, tool inventory, risks
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): from Docker Compose to Kubernetes (k3s) on a cloud VM, with a GPU option
- [docs/SCALING.md](docs/SCALING.md): how the system scales to many concurrent users, and where it breaks

## Known limitations

- **No authentication yet.** Anyone who can reach the API can read every notebook. Put it behind an
  authenticating proxy before sharing it (see risk R1 in the architecture doc).
- The golden set was written by an AI assistant from the papers, not by human annotators; `user_v1`
  partly corrects for that. Confidence intervals are wide at this size and are shown, not hidden.
- Latency numbers are CPU-laptop numbers. Re-measure on a GPU before choosing production defaults.

## Licence of the demo corpus

The 8 papers are arXiv preprints under arXiv's non-exclusive licence, which does not allow
redistribution, so they are not in this repository. `scripts/download_corpus.py` fetches them from arXiv.
