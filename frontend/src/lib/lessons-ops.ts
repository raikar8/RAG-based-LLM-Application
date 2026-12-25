import type { Lesson } from "./lessons";

// LLMOps, Fine-tuning & Adaptation and Interview Prep lessons.
// Sources: reports/LLM engineering state of the art 2026.md and this project's code and measurements.

export const OPS_LESSONS: Lesson[] = [
  {
    slug: "judges-agent-evals", n: 0, title: "Judging the judges, and evaluating agents", tagline: "A reliable judge can still be an invalid judge",
    layers: ["sensor"], minutes: 12, widget: "eval-stats", widgetTitle: "Judge agreement and agent consistency calculators",
    body: `
## The eval lifecycle, 2026 edition

Anthropic's January 2026 guide made the vocabulary standard. A **task** is run as several **trials** (outputs vary). A **grader** scores a **transcript** (the full record, tool calls included). The **outcome** is the final state of the world (does the booking exist?), not what the agent *said*. And you evaluate **model plus harness** together.

Its prescriptions:

- **Start with 20–50 tasks drawn from real failures.** Early fixes have large effects, so you don't need thousands.
- A 0% pass rate across many trials usually means a **broken task**, not an incapable model.
- Keep **capability suites** (low pass rate, where you're improving) separate from **regression suites** (near 100%, must not break); graduate tasks from the first to the second.
- Test both sides: when a behaviour *should* occur and when it *shouldn't* (abstention vs over-refusal).
- The best anecdote: Claude Opus 4.5 scored **42% on CORE-Bench, then 95%** after grading and specification bugs were fixed. **The eval is a product with its own bugs.**

**Error analysis** (Husain and Shankar) finds what to grade: read ~100 traces, write free-text notes on what went wrong (*open coding*), cluster them into a failure taxonomy (*axial coding*), and build **one binary pass/fail grader per frequent failure mode** instead of generic 1–5 "helpfulness" scores. Rubrics drift as people grade, so re-validate them.

## Judge validity: the 2026 study you should cite

Berkeley's "Reliability without Validity" (June 2026) ran 21 judges from 9 providers over ~541k judgments:

- **Exact-match agreement overstated Cohen's κ by 33.8–41.3 points.** Report κ or Krippendorff's α, never raw agreement.
- Judge rankings **flipped across benchmarks**; only two judges stayed top-3 on all three.
- **Qwen 3 8B had 0.192 position bias while scoring 0.992 test-retest consistency**: perfectly reliable, systematically wrong. Small open judges were the most position-biased.
- Harder data made every judge worse.

Their minimum protocol: headline κ or α; measure position bias with AB/BA swaps; ≥3 replicates at temperature 0 with caching off; validate on ≥2 benchmarks; don't claim reliability from test-retest > 0.95 unless position bias < 0.10. Anthropic adds two cheap fixes: give the judge an **"Unknown"** option, and grade each dimension with a **separate, isolated judge**.

**In this app:** the Llama 3.2 3B judge agreed with human key-fact labels at **κ = 0.09**, barely above chance, so it was demoted: key-fact matching against human labels is the primary correctness metric, and the judge is a secondary signal. Reference-free metrics have the same problem at scale: RAGAS faithfulness correlated 0.01 with human win rate in MTRAG. "I measured my judge and demoted it" is a strong interview line.

## Agent evals

- Grade **outcomes first, trajectories second**: rigid step-order checks punish valid alternative paths.
- Report **pass@k** (≥1 success in k trials, rises with k) and **pass^k** (all k succeed, falls with k). At 75% per-trial success, **pass^3 ≈ 42%**, which is what a customer-facing agent's consistency really looks like. τ-bench found pass^8 below 25% in retail.
- Count **cost and steps per solved task**, and success under a latency SLO, because extra trials and steps buy accuracy.

## Benchmark decay

**OpenAI stopped reporting SWE-bench Verified on 23 February 2026**: of 138 problems o3 didn't reliably solve, 59.4% had flawed tests or descriptions, and frontier models could reproduce some gold patches (contamination). Terminal-Bench 2.0 (89 tasks) has frontier agents under 65%. Lesson: **public leaderboards are for shortlisting; freshly written private sets are for decisions.**

## RAG-specific evals in 2026

- **Abstention scored jointly** with knowledge: DeclineCraft uses facts added after a model's cutoff so unanswerable questions can't be passed by memory.
- **Citation faithfulness read with abstention**: in LongEval 2026 the most relevant system scored only 0.417 on citation faithfulness.
- **Small grounding verifiers improved**: HalluGuard-4B reached 84.0% balanced accuracy on RAGTruth, on par with MiniCheck-7B. Two independent cheap verifiers agreeing beats one big judge.

## How this app's suite maps onto that

| Principle | Here |
|---|---|
| Small set from real failures | golden_small_v1: 24 questions; real-user phrasings and multi-turn journeys |
| Judge-free primary metrics | Span-labelled Hit@k / MRR for retrieval; key-fact match for answers |
| Both sides of abstention | Unanswerable and out-of-scope items alongside answerable ones |
| Faithfulness on answered items only | Abstentions are vacuously faithful, so they're excluded |
| Paired statistics | Paired bootstrap CIs and McNemar between configs on the same questions |
| Judge validated before use | κ against human labels (0.09 → demoted) |
`,
    facts: [
      { value: "33.8–41.3 pts", label: "How much exact-match agreement overstated Cohen's κ for LLM judges on MT-Bench", source: "arXiv 2606.19544", url: "https://arxiv.org/html/2606.19544v1" },
      { value: "κ = 0.09", label: "Agreement of this app's Llama 3.2 3B judge with human key-fact labels: demoted", source: "Measured in this project", url: "https://en.wikipedia.org/wiki/Cohen%27s_kappa" },
      { value: "42% → 95%", label: "CORE-Bench score after fixing grading and spec bugs: the eval had bugs", source: "Anthropic, Demystifying evals", url: "https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents" },
    ],
    code: [
      { path: "backend/src/groundwork/evals/metrics.py", what: "Key-fact matching, bootstrap CIs, paired bootstrap, McNemar, Cohen's κ" },
      { path: "backend/src/groundwork/evals/runner.py", what: "Configs as experiment arms; judge pass with agreement statistics" },
      { path: "backend/evals/datasets/golden_small_v1.yaml", what: "The 24-question decision set, including unanswerable items" },
    ],
    interview: [
      { q: "How do you validate an LLM-as-judge?", a: "Against a human-labelled sample: report Cohen's κ (not raw agreement), measure position bias with AB/BA swaps, run ≥3 replicates, and check it on a second dataset. Our 3B judge scored κ 0.09 against key-fact labels, so it became a secondary signal behind judge-free metrics." },
      { q: "pass@k vs pass^k?", a: "pass@k: at least one of k trials succeeds, the right metric when a human picks the best. pass^k: all k succeed, the right metric for consistency in production. At 75% per-trial success, pass^3 is about 42%." },
      { q: "How big does an eval set need to be?", a: "Big enough to separate the arms you're comparing. Start with 20–50 tasks from real failures, compare configs paired on the same items, and read confidence intervals. Expand where CIs overlap and the decision matters, and keep a near-100% regression suite as a CI gate." },
    ],
    quiz: [
      { q: "Why report Cohen's κ instead of exact-match agreement?", options: ["It's bigger", "It corrects for agreement expected by chance", "It needs no labels", "It measures latency"], answer: 1, why: "Exact match overstated κ by 34–41 points in the 2026 Berkeley study." },
      { q: "A judge with 0.99 test-retest consistency and strong position bias is…", options: ["Valid", "Reliable but invalid", "Unreliable", "Unbiased"], answer: 1, why: "Consistency doesn't imply correctness: it can be consistently wrong." },
      { q: "At 75% per-trial success, pass^3 is about…", options: ["75%", "98%", "42%", "25%"], answer: 2, why: "0.75³ ≈ 0.42." },
    ],
  },
  {
    slug: "tracing-otel", n: 0, title: "Tracing, OpenTelemetry and monitoring", tagline: "Instrument once, keep the backend swappable",
    layers: ["sensor"], minutes: 11, widget: "monitoring", widgetTitle: "This app's live monitoring summary",
    body: `
## Three kinds of telemetry, three stores

| Signal | Question it answers | Store | In this app |
|---|---|---|---|
| **Metrics** | How is the system doing overall? (rates, percentiles) | Prometheus → Grafana | \`rag_request_seconds\`, \`rag_ttft_seconds\`, \`rag_stage_seconds\`, \`rag_guard_flags_total\`… |
| **Traces** | What happened in *this* request, step by step? | Langfuse (or Phoenix, MLflow) | One trace per question via LangChain callbacks |
| **Logs** | What exactly did the code do and why? | JSON logs (structlog) | Event logs with request and message ids |

Correlate them: put the trace id in every log line, use exemplars on Prometheus histograms, and **never** put user ids or prompt text in Prometheus labels (cardinality and privacy).

## OpenTelemetry GenAI semantic conventions

OpenTelemetry is the vendor-neutral standard for telemetry. Its **GenAI semantic conventions** define span and metric names for model calls, embeddings, tools, agents, retrieval and evaluation results. December 2026 facts that trip people up:

- They're **still "Status: Development"**, and moved to a dedicated \`semantic-conventions-genai\` repository.
- Release **v0.1.0 renamed things**: token usage became separate input and output histograms, inference duration became \`gen_ai.client.inference.duration\`, retrieval got \`gen_ai.retrieval.duration\` and \`gen_ai.retrieval.top_k\`, cache-creation tokens became \`cache_write\`.
- Content capture is **privacy by default**: \`OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT\` defaults to \`NO_CONTENT\`.
- Instrumentation libraries (OpenLLMetry, OpenLIT, OpenInference) differ; OpenInference uses its own \`llm.*\` names, so mixing them creates mismatched spans.

The interview line: **pin a semconv version, rename attributes in the OpenTelemetry Collector, and expect breakage.** For private data, keep \`NO_CONTENT\` on the general pipeline and store redacted content only in the self-hosted trace store.

## The tracing market consolidated in 2026

- **ClickHouse acquired Langfuse** (16 Jan 2026); the core stays MIT and self-hostable; v4 moved to an OTel-native, one-row-per-observation model.
- **Dynatrace acquired Arize** (~$915M, closed 1 Oct 2026); Phoenix is Elastic License 2.0 (self-host yes, resell as a service no).
- **Mintlify acquired Helicone** and put it in maintenance mode.
- **MLflow 3** is the lean Apache-licensed option: traces, eval metrics and prompts grouped per app version.

**Vendor-risk lesson: instrument once with OpenTelemetry and fan out through the Collector**, so changing backend is a config change.

## What to monitor: three layers

1. **Serving**: p50/p95/p99 TTFT, inter-token latency, end-to-end latency, queue time, KV-cache usage, prefix-cache hit rate, tokens/s, errors. (vLLM: \`vllm:num_requests_waiting\`, \`vllm:kv_cache_usage_perc\`.)
2. **RAG**: retrieval latency, empty-retrieval rate, top-1 relevance score distribution, context tokens, citation rate, **abstention rate**, guard blocks by reason, sampled groundedness.
3. **Outcome**: thumbs-up rate, regenerations, abandonment, **cost per successful answer**.

**A sudden jump in abstentions or empty retrievals is the classic silent failure**, usually a broken index or filter. Alert with **multi-window, multi-burn-rate SLO alerts** (Google SRE), not raw thresholds; use tail-based sampling to keep errors, slow requests and low-score traces.

## Drift: five kinds, and drift isn't degradation

Query, embedding, retrieval/corpus, output and model/provider drift. Tests: PSI, KS, Jensen–Shannon, Wasserstein on derived features; domain-classifier AUC or MMD for embeddings. PSI < 0.1 stable, > 0.25 significant, by convention. KS is over-sensitive at large samples. The most actionable RAG check is a **daily canary query set** comparing retrieved document ids (overlap@k): it catches index rebuilds, chunker changes and embedding swaps. Always pair a drift alert with a quality proxy before acting. For local models, "model drift" means a changed quantization, engine version, sampling parameters or chat template, so log them all.

This app's drift job (Evidently 0.7.23) compares the last 7 days of the query log with the previous 30: Kolmogorov–Smirnov tests for numerical signals (question length, top and mean rerank score, grounding score, retrieval attempts, candidates, latency) and Z-tests for categorical ones (outcome, route); a signal counts as drifted at p < 0.05, exported as the \`rag_drift_score\` gauge.
`,
    facts: [
      { value: "Development", label: "Status of the OpenTelemetry GenAI semantic conventions in Dec 2026; v0.1.0 renamed metrics", source: "semantic-conventions-genai", url: "https://github.com/open-telemetry/semantic-conventions-genai" },
      { value: "NO_CONTENT", label: "Default for GenAI content capture: prompts and outputs are not recorded unless you opt in", source: "OTel GenAI docs", url: "https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/README.md" },
      { value: "3 acquisitions", label: "Langfuse → ClickHouse, Arize → Dynatrace, Helicone → Mintlify, all in 2026", source: "Vendor announcements", url: "https://clickhouse.com/blog/clickhouse-acquires-langfuse-open-source-llm-observability" },
    ],
    code: [
      { path: "backend/src/groundwork/observability/metrics.py", what: "Prometheus counters, histograms and the drift gauge" },
      { path: "backend/src/groundwork/observability/tracing.py", what: "Langfuse client and per-message LangChain callbacks" },
      { path: "backend/src/groundwork/drift.py", what: "Evidently drift job: KS and Z-tests on the query log" },
      { path: "compose.yaml", what: "Prometheus, Grafana and Langfuse services" },
    ],
    interview: [
      { q: "What would you put on a RAG dashboard?", a: "Serving (TTFT and latency percentiles, errors, queue depth), RAG health (empty-retrieval rate, top-1 relevance distribution, abstention rate, guard blocks by reason, sampled groundedness), and outcomes (feedback rate, regenerations, cost per successful answer), with burn-rate alerts on the SLOs." },
      { q: "Why OpenTelemetry rather than a vendor SDK?", a: "Vendor-neutral: instrument once and route through the Collector to any backend. 2026 showed why: Langfuse, Arize and Helicone were all acquired. The GenAI conventions are still in Development, so pin a version and rename in the Collector." },
      { q: "Your drift detector fires. What do you do?", a: "Check whether quality moved (abstention rate, feedback, canary-set overlap@k, sampled groundedness) before acting, since drift isn't degradation. Then find the kind: new query intents, a corpus change, an index or embedding change, or a model/engine/template change." },
    ],
    quiz: [
      { q: "Which should never be a Prometheus label?", options: ["Outcome", "Route", "User prompt text", "Stage name"], answer: 2, why: "Unbounded cardinality and a privacy leak; prompts belong in a self-hosted trace store, redacted." },
      { q: "A sudden rise in abstentions most often means…", options: ["Users got smarter", "A broken index or filter", "The model improved", "Lower latency"], answer: 1, why: "It's the classic silent failure in RAG." },
      { q: "The OTel GenAI conventions in Dec 2026 are…", options: ["Stable and frozen", "Still in Development, with breaking renames in v0.1.0", "Deprecated", "Vendor-specific"], answer: 1, why: "Pin a version and expect changes." },
    ],
  },
  {
    slug: "release-engineering", n: 0, title: "Versioning and releasing LLM apps", tagline: "The app version is a tuple, and every release is staged",
    layers: ["sensor", "guide"], minutes: 10,
    body: `
## What "version" means for a RAG app

Changing any of these changes the product's behaviour, so the app version is the **tuple**:

- prompt version
- LLM id, quantization, engine version, sampling parameters, chat template
- embedding model
- chunker configuration
- index build / corpus hash
- reranker
- guardrail configuration and thresholds

Keep it in git, hash it, and stamp the hash on every trace, log line and eval run. Then "quality dropped on Tuesday" becomes "quality dropped when the chunker config changed".

**Prompt registries** (Langfuse labels like \`production\`; MLflow aliases like \`@champion\`) let a CI job move the production pointer only after evals pass, with no redeploy. **An embedding change forces a full re-index**, so build the new index alongside the old one and swap an alias (blue/green). This app's Qdrant collection is already served through the alias \`gw_chunks\` for exactly this reason.

## The release pipeline

1. **Offline eval gate in CI**: retrieval metrics, faithfulness, citation validity, a safety set, latency and cost budgets. Block on any must-pass failure, or on a paired regression whose confidence interval excludes zero, **never on a raw drop in the mean**.
2. **Shadow traffic**: run the new version on real queries without showing users. Cheap for read-only RAG; agents need stubbed side effects.
3. **Canary** at 1–5% with automatic rollback on TTFT p95, error rate, refusal rate, judge-score drop or guard-trigger rate.
4. **A/B test**, or **interleaving** for retrieval changes, which needs far less traffic.

Model swaps need re-tuned prompts and re-checked chat templates, tokenizers and tool-call formats; keep the old model warm for rollback.

## Supply chain is release practice now

**LiteLLM's PyPI releases 1.82.7 and 1.82.8 were malicious for about three hours on 24 March 2026**, published after a maintainer token was stolen through a compromised dependency in CI. Pin exact versions with hashes (this app uses a \`uv.lock\`), scan dependencies, and isolate gateway secrets. Model weights are supply chain too: pull from trusted sources and record checksums.

## Governance, briefly

- **EU AI Act**: prohibitions (Feb 2025) and general-purpose model obligations (Aug 2025) apply; the Digital Omnibus deal of 7 May 2026 **delayed high-risk obligations to 2 Dec 2027** (stand-alone) and **2 Aug 2028** (embedded). An internal document QA tool usually isn't high-risk unless used in Annex III areas like hiring or credit; Article 50 transparency still applies.
- **NIST AI 600-1** (Generative AI Profile) lists 12 GenAI risks, including confabulation, data privacy and information security; ISO/IEC 42001 is the management-system standard.
- **Controls for a private RAG app**: redact PII before telemetry export; separate retention for raw prompts; RBAC and audit logs on the observability stack; document-level ACLs enforced *at retrieval*; right to erasure means deleting from the index, the trace store and every cache.

## In this app

CI runs lint, unit tests, eval-dataset validation, type checks, a Next.js build, and both Docker image builds with a smoke test on every push. Eval suites run against a frozen git tag (v0.2.0 for the current suite). Not yet: a config hash stamped on every trace, and an automated eval gate in CI (the full suite needs more memory than a CI runner).
`,
    facts: [
      { value: "1.82.7 / 1.82.8", label: "LiteLLM PyPI releases that were malicious for ~3 hours on 24 March 2026", source: "BleepingComputer / oss-security", url: "https://openwall.com/lists/oss-security/2026/03/25/5" },
      { value: "2 Dec 2027", label: "New date for EU AI Act stand-alone high-risk obligations after the Digital Omnibus deal", source: "Hogan Lovells", url: "https://www.hoganlovells.com/en/publications/eu-legislators-agree-to-delay-for-highrisk-ai-rules" },
      { value: "1–5%", label: "Typical canary share, with automatic rollback on latency, errors, refusals or score drops", source: "Google SRE Workbook", url: "https://sre.google/workbook/canarying-releases/" },
    ],
    code: [
      { path: ".github/workflows/ci.yml", what: "Lint, tests, dataset validation, type checks, builds and image smoke tests" },
      { path: "backend/src/groundwork/retrieval/store.py", what: "Qdrant alias gw_chunks: blue/green index swaps" },
      { path: "backend/uv.lock", what: "Exact, hash-pinned dependency versions" },
    ],
    interview: [
      { q: "What's in the 'version' of a RAG system?", a: "Prompt version; model id, quantization, engine version, sampling parameters and chat template; embedding model; chunker config; index or corpus hash; reranker; guardrail config. Hash it and stamp it on every trace and eval run." },
      { q: "How do you ship a new embedding model safely?", a: "Build a new index alongside the old one, run offline retrieval evals (span-labelled Hit@k/MRR) paired against the current index, shadow real queries and compare overlap@k, then swap the alias with the old index kept for instant rollback." },
      { q: "What should a CI eval gate block on?", a: "Any must-pass failure (safety, abstention on known unanswerables), or a paired regression whose confidence interval excludes zero on key metrics, plus latency and cost budgets. Never on a raw mean drop, which is noise on small sets." },
    ],
    quiz: [
      { q: "Which change forces a full re-index?", options: ["A new prompt", "A new embedding model", "A new guard threshold", "A UI change"], answer: 1, why: "Stored vectors come from the old embedder and aren't comparable." },
      { q: "A CI eval gate should block on…", options: ["Any drop in the mean", "A paired regression whose CI excludes zero, or a must-pass failure", "Nothing", "Latency only"], answer: 1, why: "Raw mean changes on small sets are mostly noise." },
      { q: "Interleaving is especially useful for…", options: ["Retrieval/ranking changes, needing far less traffic", "Database migrations", "Prompt typos", "CSS"], answer: 0, why: "Users see a merged ranking and their clicks attribute preference efficiently." },
    ],
  },
  {
    slug: "prompt-model-cost", n: 0, title: "Cost, capacity and choosing a model", tagline: "Price the successful answer, not the token",
    layers: ["model", "sensor"], minutes: 9,
    body: `
## Cost for self-hosted models

With your own hardware, cost is GPU-hours amortised over useful tokens:

**Cost per 1M output tokens = $/hour ÷ (output tokens/s × 3600) × 1,000,000**

A $2/hour GPU producing 1,000 output tokens/s across all users costs about $0.56 per million output tokens. At 100 tokens/s it's ten times that. **Throughput, and so batching, is the cost lever.**

## Cost per successful answer

The business metric counts waste:

**Cost per successful answer = total cost ÷ answers that were correct and useful**

Retries, regenerations, abstentions on answerable questions and wrong answers all inflate it. A cheaper model with a higher regeneration rate can cost more per success. On a laptop, report **CPU-seconds and energy per request** instead of dollars.

## Choosing a model: a procedure

1. **Fix the constraints**: memory (weights ≈ bits ÷ 8 × parameters, plus KV × concurrency × context), latency SLO, licence, privacy.
2. **Shortlist** from leaderboards and model cards (shortlisting only: leaderboards decay and leak).
3. **Evaluate on your own set** with your own harness: correctness, abstention on unanswerables, citation validity, latency percentiles.
4. **Step down** in size or bits until quality drops below the bar, and **check the licence** (including for distilling from a teacher's outputs).
5. **Re-run** whenever the model, quantization, engine or chat template changes.

**Routing and cascades** cut cost further: FrugalGPT's cascades and RouteLLM's learned routers send easy questions to small models and escalate hard ones. In RAG, a router can also skip retrieval for greetings or handle summary requests from precomputed guides, as this app's \`route\` node does.

## Capacity, in one formula

**Replicas = peak concurrent users ÷ concurrent requests one replica serves within SLO**, plus headroom. Measure the denominator with a load test, not a spec sheet. This app's load test (1, 2 and 4 concurrent users) on one CPU mostly measures queueing, which is the argument for a GPU server with continuous batching in production. The [capacity planner](/lab/serving-engines) lets you try the numbers.

## In this app

| Choice | Value | Reason |
|---|---|---|
| Generator | qwen3.5:4b, Q4_K_M, thinking off | Fits a 16 GB laptop alongside everything else; thinking hurts latency and abstention |
| Embedder | qwen3-embedding:0.6b | Small (0.6B) and open; quality checked on our own span-labelled retrieval set |
| Reranker | jina-reranker-v1-turbo-en (default) | 0.66 s for 30 passages vs 3.57 s for bge-v2-m3; bge is an experiment arm |
| Judge | llama3.2 (3B) | A *different* model family from the generator, but κ 0.09, so secondary only |
| Context window | 4,096 tokens | Bounds KV memory and prefill time |
`,
    facts: [
      { value: "≈ $0.56", label: "Per 1M output tokens for a $2/hour GPU sustaining 1,000 output tokens/s", source: "Derived from the cost formula", url: "https://langfuse.com/docs/observability/features/token-and-cost-tracking", caveat: "derived" },
      { value: "5.4×", label: "Reranker speed difference on this laptop: jina-turbo 0.66 s vs bge-v2-m3 3.57 s for 30 passages", source: "Measured in this project", url: "https://huggingface.co/jinaai/jina-reranker-v1-turbo-en" },
      { value: "per success", label: "Count retries, regenerations and wrong answers as waste", source: "2026 LLMOps practice (report)", url: "https://arxiv.org/abs/2305.05176" },
    ],
    code: [
      { path: "backend/src/groundwork/config.py", what: "Model ids, context window and token budgets" },
      { path: "backend/src/groundwork/harness/nodes.py", what: "route(): greetings and overview requests skip retrieval" },
      { path: "backend/src/groundwork/evals/journeys.py", what: "run_load(): concurrency sweep for capacity" },
    ],
    interview: [
      { q: "How do you compute the cost of a self-hosted model?", a: "GPU $/hour divided by useful output tokens per hour: $/h ÷ (tok/s × 3600) × 1e6 per million tokens. Throughput dominates, so batching and caching are cost levers. Then divide total cost by successful answers, since retries and wrong answers are waste." },
      { q: "How would you pick between two open models for this app?", a: "Check they fit memory with KV headroom and licence terms, then run both through the same harness on our eval set: key-fact accuracy, abstention on unanswerables, citation validity, latency percentiles, paired against each other. Pick the smallest that clears the bar." },
    ],
    quiz: [
      { q: "Doubling a GPU's sustained output tokens/s at the same hourly price…", options: ["Doubles cost per token", "Halves cost per token", "Has no effect", "Only affects latency"], answer: 1, why: "Cost per token = price per hour ÷ tokens per hour." },
      { q: "Which metric best reflects business cost?", options: ["Cost per token", "Cost per successful answer", "GPU utilisation", "Model size"], answer: 1, why: "It counts retries, regenerations and wrong answers as waste." },
    ],
  },
  {
    slug: "post-training", n: 0, title: "How open models are post-trained", tagline: "SFT → preference optimisation → RL with verifiable rewards",
    layers: ["model"], minutes: 10,
    body: `
## From base model to assistant

A **base model** is pre-trained to predict the next token on trillions of tokens. It knows a lot but doesn't follow instructions. **Post-training** turns it into an assistant. The 2025–2026 open-model recipe has three stages:

| Stage | Data | Teaches |
|---|---|---|
| **SFT** (supervised fine-tuning) | Prompt → ideal response pairs | Format, behaviour, following instructions |
| **Preference optimisation** (usually DPO) | Prompt → (better, worse) response pairs | Which of two acceptable answers is better |
| **RLVR** (RL with verifiable rewards, usually GRPO) | Prompts with an automatic checker (math answer, unit tests) | Verifiable skills, by exploration |

Reasoning models add a **long chain-of-thought "cold start"** SFT before RL. AllenAI's fully open **Olmo 3** follows SFT → DPO → RLVR, like Tülu 3 (which coined RLVR: reward 1 if a checker verifies the answer, else 0).

## Landmark recipes

- **DeepSeek-R1**: reasoning "incentivised through pure reinforcement learning". R1-Zero applied GRPO with rule-based accuracy and format rewards directly to the base model.
- **GRPO** (from DeepSeekMath) drops PPO's separate value model (critic) and estimates advantage from rewards *within a group* of sampled answers: much cheaper.
- **Qwen3** flagships use four stages: long-CoT cold start, reasoning RL, thinking-mode fusion, general RL. Its **small models are distilled** from the big ones (off-policy, then on-policy) at about **1/10 of the GPU-hours**.
- Distillation beats RL for small models: R1 distilled into a 32B model beat RL directly on that 32B (72.6% vs ~47% on AIME 2024).

## Why an application engineer should care

1. **It explains model behaviour.** Reasoning-RL'd models think at length; preference-tuned models are verbose and agreeable; reasoning fine-tuning degraded abstention by ~24% on average in AbstentionBench.
2. **It tells you what fine-tuning can and can't do** (next lessons): SFT changes behaviour and format well; it's a poor way to add knowledge.
3. **Caveat:** on-policy reverse-KL distillation reduces output diversity, which can hurt later RL.
`,
    facts: [
      { value: "SFT → DPO → RLVR", label: "The fully open Olmo 3 post-training recipe, following Tülu 3", source: "arXiv 2512.13961", url: "https://arxiv.org/pdf/2512.13961" },
      { value: "~1/10 GPU-hours", label: "Qwen3 small models built by strong-to-weak distillation instead of the full pipeline", source: "Qwen3 report, arXiv 2505.09388", url: "https://arxiv.org/pdf/2505.09388", caveat: "author" },
      { value: "72.6% vs ~47%", label: "AIME 2024: R1 distilled into 32B vs RL applied directly to that 32B", source: "arXiv 2501.12948", url: "https://arxiv.org/abs/2501.12948" },
    ],
    code: [],
    interview: [
      { q: "SFT vs DPO vs RLVR in one sentence each?", a: "SFT imitates ideal responses (format and behaviour). DPO learns from pairs which of two acceptable answers is better, without a separate reward model. RLVR optimises against an automatic checker (math answers, unit tests), learning verifiable skills by exploration, usually with GRPO." },
      { q: "What makes GRPO cheaper than PPO?", a: "It drops the learned value model: advantage is each sample's reward relative to the mean and standard deviation of a group of samples for the same prompt, so you need fewer models in memory." },
    ],
    quiz: [
      { q: "Which stage teaches 'which of two acceptable answers is better'?", options: ["Pre-training", "SFT", "Preference optimisation (DPO)", "Tokenization"], answer: 2, why: "DPO learns from chosen/rejected pairs." },
      { q: "RLVR rewards come from…", options: ["Human ratings of each answer", "An automatic checker that verifies the answer", "Perplexity", "Random sampling"], answer: 1, why: "Verifiable rewards: tests pass or the math answer matches." },
    ],
  },
  {
    slug: "peft-lora", n: 0, title: "LoRA, QLoRA and parameter-efficient fine-tuning", tagline: "Fine-tune a sliver of the weights, match the whole",
    layers: ["model"], minutes: 10, widget: "lora", widgetTitle: "LoRA calculator: rank, target modules, trainable parameters and memory",
    body: `
## Why full fine-tuning is expensive

Full fine-tuning with mixed-precision Adam costs about **16 bytes per parameter** (weights, gradients, optimiser states) before activations: ~112 GB for a 7B model. Most teams can't, and don't need to.

## LoRA from scratch

Freeze the pretrained weight matrix **W** (d × d). Learn a low-rank update **ΔW = B·A**, where A is r × d and B is d × r with rank r ≪ d (e.g. 16). Only A and B are trained. On GPT-3 175B that cut trainable parameters ~10,000× and GPU memory ~3×, and **once merged into W it adds no inference latency**. Many adapters can share one base model.

- **QLoRA**: backpropagate through a frozen **4-bit NF4** base with double quantization and paged optimisers: 65B fine-tuning on one 48 GB GPU.
- **DoRA**: applies LoRA to the direction component of weights; beats LoRA at equal rank. rsLoRA, LoRA+ and PiSSA tune scaling, learning rates and initialisation.

## 2026 defaults: "LoRA Without Regret"

Thinking Machines (September 2025) set the practical defaults:

- High-rank LoRA **matches full fine-tuning** until the dataset exceeds adapter capacity.
- Best LoRA learning rate ≈ **10× the full fine-tuning rate**, nearly independent of rank.
- **Apply LoRA to all layers, especially the MLP**: attention-only rank 256 underperformed MLP-only rank 128 on Llama 3.1 8B.
- LoRA tolerates very large batches worse than full fine-tuning.
- **For RL, LoRA matches full fine-tuning even at rank 1**, because RL conveys about O(1) bits per episode.
- LoRA "learns less and forgets less" than full fine-tuning.

## What fits where

| Hardware | Feasible |
|---|---|
| CPU laptop (this one) | Fine-tune small embedders and rerankers (20–150M params) in minutes to hours; generate synthetic data; run evals. LLM LoRA on CPU is impractically slow |
| 16 GB GPU | QLoRA up to ~14B |
| 24 GB GPU | QLoRA up to ~32B with short sequences |
| 80 GB GPU | QLoRA 70B, or small-scale GRPO on 7B |

Unsloth publishes *minimum* VRAM of 5 GB for 7B QLoRA vs 19 GB for 16-bit LoRA; third-party estimates run higher (9–14 GB), so treat vendor numbers as lower bounds. (The laptop and GPU rows are derived from memory maths, not measured.)

**Tooling**: Hugging Face **TRL + PEFT** (SFT, DPO, GRPO, KTO, ORPO trainers), **Unsloth** for single-GPU efficiency, **Axolotl** or **LLaMA-Factory** as config-driven wrappers. torchtune development wound down in 2025.

**Serving adapters**: multi-LoRA serving lets one base model serve per-task adapters (S-LoRA served thousands with up to 4× throughput over vLLM's then-naive support). A November 2026 review found multi-LoRA papers' gains aren't comparable to each other, so benchmark your own.
`,
    facts: [
      { value: "~10,000×", label: "Fewer trainable parameters with LoRA on GPT-3 175B, no added inference latency once merged", source: "arXiv 2106.09685", url: "https://arxiv.org/abs/2106.09685" },
      { value: "10× LR", label: "Optimal LoRA learning rate vs full fine-tuning; apply to all layers incl. MLP", source: "Thinking Machines, LoRA Without Regret", url: "https://thinkingmachines.ai/blog/lora/" },
      { value: "rank 1", label: "Enough for LoRA to match full fine-tuning in policy-gradient RL", source: "Thinking Machines", url: "https://thinkingmachines.ai/blog/lora/" },
    ],
    code: [],
    interview: [
      { q: "Explain LoRA.", a: "Freeze W and learn a low-rank update ΔW = BA with rank r much smaller than d, so only A and B train. It cuts trainable parameters by orders of magnitude, many adapters share one base, and merging BA into W adds no inference latency. QLoRA does the same over a 4-bit frozen base." },
      { q: "What are 2026's LoRA defaults?", a: "Apply to all layers including MLP, learning rate about 10× the full fine-tuning rate, high enough rank for the dataset size, moderate batch sizes. For RL even rank 1 matches full fine-tuning." },
    ],
    quiz: [
      { q: "LoRA trains…", options: ["All weights", "A low-rank update BA while W stays frozen", "Only embeddings", "Only the tokenizer"], answer: 1, why: "W is frozen; ΔW = BA is learned." },
      { q: "Which layers should LoRA target by 2026 defaults?", options: ["Attention only", "All layers, especially the MLP", "Embeddings only", "The last layer only"], answer: 1, why: "Attention-only LoRA underperformed MLP-only at half the rank." },
    ],
  },
  {
    slug: "preference-rl", n: 0, title: "Preference optimisation and RL: DPO, GRPO and friends", tagline: "What each method assumes, and how it fails",
    layers: ["model"], minutes: 9,
    body: `
## From RLHF to DPO

Classic **RLHF** (InstructGPT) trains a reward model on human preference pairs, then optimises the policy with **PPO**, needing four models in memory (policy, reference, reward, value). **DPO** (2023) showed the same objective can be optimised directly on preference pairs with an implicit reward, needing only the policy and a frozen reference. It replaced PPO-RLHF for most open-model preference tuning.

| Variant | What it changes |
|---|---|
| **IPO** | Avoids overfitting to deterministic preferences |
| **KTO** | Needs only unpaired thumbs-up/down labels, not pairs |
| **ORPO** | Folds preference into SFT: one stage |
| **SimPO** | Reference-free, length-normalised |

## GRPO and its fixes

GRPO's group-relative advantages made reasoning RL cheap, and its biases drove a wave of fixes:

- **DAPO**: "clip-higher" keeps entropy (exploration) alive; token-level loss; dynamic sampling drops all-right or all-wrong groups (which give zero gradient).
- **Dr. GRPO**: removes length and standard-deviation normalisation that favoured long wrong answers.
- **GSPO** (Qwen): sequence-level importance ratios for MoE stability. A 2026 paper finds GRPO lengthens responses while GSPO shortens them.

## Rewards beyond verifiable answers

For domains without a checker, ICLR 2026's **"Rubrics as Rewards"** generalises RLVR: a judge scores answers against a checklist. Scale's POW3R reweights criteria toward those still improvable. But **rubric graders can be gamed**: answers grow longer and look more complete while factual correctness falls.

## Failure modes to name in an interview

| Method | Failure modes |
|---|---|
| DPO | Likelihood displacement (both chosen and rejected probabilities fall), length exploitation |
| PPO | Instability, reward hacking |
| GRPO | Length bias, entropy collapse, zero-gradient groups |
| Rubric rewards | Judge noise, gaming through verbosity |

## A RAG task made verifiable

Reward = **answer matches the key facts** + **every citation points to a passage that supports its sentence** + **correct format** (including the exact abstention sentence when the passages don't answer). That's the same checks this app's eval suite and verify node already compute, which is why a well-built eval harness doubles as a reward function.
`,
    facts: [
      { value: "4 → 2 models", label: "PPO-RLHF needs policy, reference, reward and value models; DPO needs policy and reference", source: "arXiv 2305.18290", url: "https://arxiv.org/abs/2305.18290" },
      { value: "GRPO ↑ length", label: "GRPO lengthens responses while GSPO shortens them (2026 analysis)", source: "arXiv 2602.05261", url: "https://arxiv.org/pdf/2602.05261" },
      { value: "Gameable", label: "Rubric rewards: answers get longer and look complete while correctness falls", source: "HXALL research (secondary)", url: "https://www.hxallai.com/en/research/rubric-rl/", caveat: "secondary" },
    ],
    code: [
      { path: "backend/src/groundwork/evals/metrics.py", what: "Key-fact and citation checks: the same signals a RAG reward function would use" },
    ],
    interview: [
      { q: "Why did DPO replace PPO for preference tuning?", a: "It optimises the preference objective directly on pairs with an implicit reward, so there's no separate reward model or value model and no unstable RL loop: two models in memory instead of four, and simpler tuning." },
      { q: "What is entropy collapse in GRPO and how is it addressed?", a: "The policy becomes overconfident and stops exploring, so learning stalls. DAPO's clip-higher lets low-probability tokens grow, and dynamic sampling drops groups where every answer is right or wrong (zero gradient)." },
    ],
    quiz: [
      { q: "KTO's advantage is that it needs…", options: ["No data", "Only unpaired thumbs-up/down labels", "A value model", "Four models"], answer: 1, why: "It doesn't require chosen/rejected pairs." },
      { q: "A risk of rubric-based rewards is…", options: ["They're too strict", "Gaming through longer, complete-looking but less correct answers", "They need GPUs", "They reduce length"], answer: 1, why: "Judges reward the look of completeness." },
    ],
  },
  {
    slug: "finetune-vs-rag", n: 0, title: "Fine-tune or RAG? The decision table", tagline: "Tune behaviour, retrieve knowledge",
    layers: ["model", "tool"], minutes: 10, widget: "decision", widgetTitle: "Fine-tune, RAG or both? Tick what's true for your project",
    body: `
## The evidence, in two findings

1. **RAG beat unsupervised fine-tuning** for both known and entirely new knowledge (Ovadia et al.).
2. Fine-tuning examples that carry **new knowledge are learned slowly and, once learned, linearly increase hallucination** (Gekhman et al., EMNLP 2024). Fine-tuning mainly helps a model *use* knowledge it already has.

So: **fine-tune for behaviour, retrieve for knowledge.**

## The decision table

| Need | First choice | Why |
|---|---|---|
| Answers from private or changing documents, with citations | **RAG** | Freshness by re-index, per-document ACLs, citations, deletable data |
| Small fixed corpus, few queries | Long context + prefix caching | No retrieval errors; cost scales with tokens per query |
| Output schema, tone, jargon, tool-call syntax | Prompting, then SFT/LoRA | Behaviour is what fine-tuning teaches well |
| Robustness to noisy retrieval, citation style, abstention | RAFT-style LoRA on the generator | Teaches *use* of context |
| Retrieval misses domain terms | **Fine-tune the embedder or reranker** | Cheapest, highest return |
| Replace a big-model call with a small one | Distillation | Order of magnitude cheaper than RL |
| Verifiable skill (SQL, math, code) | RLVR/GRPO with LoRA | Rank-1 LoRA suffices for RL |

**Privacy settles many cases on its own.** Weights can memorise and regurgitate training data, and unlearning one record is hard; an index can delete, permission and audit documents. Keep sensitive facts in retrieval; fine-tune only on behaviour or synthetic data.

## The highest-return fine-tune in RAG is the embedder

- Synthetic queries generated by an LLM gave "comparable utility to human-written queries" for fine-tuning BGE, GTE and Arctic embedders.
- NVIDIA's recipe mines **hard negatives** with the base model; good runs gain **15%+ nDCG@10** (vendor rule of thumb). Filter mined negatives relative to the positive's similarity, because some are actually relevant (false negatives).
- **Loss choice matters**: in one run TripletLoss collapsed BGE-small's SciFact nDCG@10 from 0.646 to 0.055 while MultipleNegativesRankingLoss (MNRL) worked.

## RAFT: teaching the generator to use context

RAFT trains on a question with one golden document plus four distractors, drops the golden document in a fraction of examples (so the model learns to ignore noise), and writes chain-of-thought answers quoting the evidence. It beat domain fine-tuning + RAG on all five datasets (e.g. 74.00 vs 42.59), yet GPT-3.5 + RAG still beat it on HotpotQA, and removing chain-of-thought dropped HotpotQA from 35.28 to 25.62.

## A plan for this app, in order

1. Gold chunk labels (already built: span-labelled golden set).
2. Fine-tune a small embedder with MNRL on synthetic queries + filtered hard negatives. Feasible on this CPU laptop.
3. Optionally fine-tune the reranker.
4. Only then consider a RAFT-style LoRA on the generator (needs a GPU), with distractor-only examples as abstention targets.

**Evaluate a fine-tune on three axes**: the target task on a never-trained, human-checked held-out set; general-ability regression (forgetting); hallucination and refusal rates across checkpoints. Split train/test **by document**, check synthetic-to-test overlap, select checkpoints on dev, never test. Baselines: base + same RAG, base + better prompt, fine-tuned + RAG.
`,
    facts: [
      { value: "Linear ↑", label: "Hallucination rises linearly once fine-tuning examples with new knowledge are learned", source: "Gekhman et al., arXiv 2405.05904", url: "https://arxiv.org/abs/2405.05904" },
      { value: "+15% nDCG@10", label: "Typical gain from fine-tuning an embedder with mined hard negatives", source: "NVIDIA Nemotron embed recipe", url: "https://docs.nvidia.com/nemotron/nightly/nemotron/embed/README.html", caveat: "vendor" },
      { value: "74.00 vs 42.59", label: "RAFT vs domain fine-tuning + RAG on the HuggingFace dataset", source: "arXiv 2403.10131", url: "https://arxiv.org/html/2403.10131" },
    ],
    code: [
      { path: "backend/evals/datasets/golden_v1.yaml", what: "Span-labelled gold chunks: the starting point for an embedder fine-tune" },
      { path: "backend/src/groundwork/retrieval/embeddings.py", what: "Where a fine-tuned embedder would plug in (with a re-index)" },
    ],
    interview: [
      { q: "A client wants to fine-tune their model on their documents so it 'knows' them. What do you say?", a: "That's what RAG is for: fine-tuning on new facts is learned slowly and increases hallucination, can't cite, can't respect per-user access, and can't forget a document on request. Use RAG for knowledge; fine-tune for behaviour (format, tone, citation style, abstention), and fine-tune the embedder if retrieval misses their jargon." },
      { q: "What's the cheapest fine-tune that improves a RAG system?", a: "The embedder: generate synthetic queries for chunks with an LLM, mine and filter hard negatives, train with MultipleNegativesRankingLoss, and evaluate with span-labelled Hit@k/MRR. Small embedders train on a laptop, and good runs gain 15%+ nDCG@10." },
    ],
    quiz: [
      { q: "Fine-tuning on new facts tends to…", options: ["Reduce hallucination", "Increase hallucination once learned", "Have no effect", "Improve citations"], answer: 1, why: "Gekhman et al. found a linear increase." },
      { q: "Which loss collapsed an embedder in one reported run?", options: ["MNRL", "TripletLoss", "Cross-entropy", "MSE"], answer: 1, why: "nDCG@10 fell from 0.646 to 0.055 with TripletLoss; MNRL worked." },
      { q: "Why does privacy favour RAG over fine-tuning?", options: ["RAG is encrypted", "An index can delete, permission and audit documents; weights can memorise and are hard to unlearn", "Fine-tuning is illegal", "RAG is faster"], answer: 1, why: "Right to erasure and ACLs are index operations." },
    ],
  },
  {
    slug: "system-design", n: 0, title: "System design: a private RAG platform", tagline: "The 45-minute interview, worked end to end",
    layers: ["tool", "model", "sensor", "guide"], minutes: 13,
    body: `
## The prompt

*"Design an internal assistant that answers employees' questions from company documents, with citations, for 5,000 employees. Data must stay on-premises."*

## 1. Clarify (5 minutes)

- **Users and load**: 5,000 employees, say 10% daily active, peak ~50 concurrent questions.
- **Corpus**: how many documents (say 200k), formats (PDF, Word, wiki), how often they change.
- **Access control**: do permissions differ per document? (Almost always yes.)
- **Quality bar**: citations required; "I don't know" preferred over guessing.
- **Latency SLO**: e.g. p95 time to first token < 3 s, streaming.
- **Constraints**: open models only, on-prem GPUs, compliance (PII, retention, audit).

## 2. High-level architecture

**Offline (ingestion):** connectors → queue → parse (layout-aware) → chunk (~300–400 tokens, headings kept) → PII and injection screening → embed (dense + sparse) → vector DB with ACL metadata. Incremental by document hash; deletes propagate.

**Online (answering):** API gateway (auth, rate limits) → harness: input guard ∥ retrieval (hybrid + ACL pre-filter) → rerank → relevance threshold and token budget → generate (stream) → verify citations and grounding → output guard → response with citations.

**Platform:** LLM server (vLLM on GPUs, continuous batching, prefix caching), embedder and reranker services, Postgres (users, chats, jobs), Qdrant (vectors), Prometheus/Grafana, Langfuse (traces), eval runner in CI.

This app is a small-scale implementation of exactly this design: Docker Compose runs the API, ingestion worker, Qdrant, Postgres and web UI, with optional profiles for Ollama, Prometheus + Grafana, and Langfuse.

## 3. Deep dives interviewers pick

**Access control.** Enforce ACLs as a **metadata pre-filter inside the vector search**, never by filtering results after generation: the model must never see an unauthorised chunk. Cache keys include the permission scope.

**Adding and changing documents.** Idempotent ingestion keyed by content hash; versioned chunks; re-embed only changed documents; an embedding model change means a new index built alongside and an alias swap.

**Quality.** Hybrid retrieval (dense + BM25 with RRF), cross-encoder reranking, relevance threshold → abstain, citation validation and grounding checks, bounded regenerate loop. Measured with span-labelled retrieval metrics and key-fact correctness on a golden set, paired comparisons per change.

**Scaling.** Size by goodput: load-test one vLLM replica to find concurrency within SLO, replicas = peak ÷ that, plus headroom. Autoscale on queue depth with KEDA; minReplicas ≥ 1; prefix-aware routing. Embedding and reranking scale horizontally on CPU or small GPUs. Ingestion workers scale on queue depth independently of answering.

**Safety.** Spotlighted untrusted context, input/output guards calibrated on in-domain benign traffic, no write tools, sanitised rendering, audit logs.

**Observability.** Three monitoring layers (serving, RAG, outcome); abstention-rate and empty-retrieval alerts; drift via canary queries; config hash on every trace.

## 4. Trade-offs to say out loud

| Decision | Option A | Option B | Lean |
|---|---|---|---|
| Long context vs RAG | Simple, no retrieval errors | Cheaper, citable, permissionable | RAG at this corpus size |
| Agent vs workflow | Flexible | Predictable, testable | Workflow with bounded agentic loops |
| Bigger model vs better retrieval | Fewer reasoning errors | Fewer knowledge errors, cheaper | Fix retrieval first; measure |
| Semantic cache | Fast repeats | Wrong-hit risk | Exact cache keyed by ACL + index version first |
| Fine-tune | Behaviour, domain terms | n/a | Embedder fine-tune first; generator later if needed |

## 5. Close with evaluation and rollout

Golden set from real questions → offline gate in CI → shadow → 5% canary with auto-rollback → full rollout, with weekly error analysis feeding new eval cases.
`,
    facts: [
      { value: "Pre-filter", label: "Enforce document ACLs inside vector search so the model never sees unauthorised chunks", source: "OWASP LLM Top 10 / report", url: "https://genai.owasp.org/llm-top-10/" },
      { value: "Queue depth", label: "Autoscaling signal for GPU LLM servers (KEDA on vllm:num_requests_waiting)", source: "vLLM production-stack", url: "https://docs.vllm.ai/projects/production-stack/en/latest/use_cases/autoscaling-keda.html" },
      { value: "5 + 3 profiles", label: "This app's Compose stack: API, worker, Qdrant, Postgres, web; profiles for Ollama, observability, tracing", source: "compose.yaml", url: "https://docs.docker.com/compose/" },
    ],
    code: [
      { path: "docs/ARCHITECTURE.md", what: "The full architecture of this app, with every tool and why" },
      { path: "docs/SCALING.md", what: "Stage-by-stage scaling: GPU serving, KEDA, capacity formula" },
      { path: "compose.yaml", what: "The services that make up the platform" },
      { path: "backend/src/groundwork/retrieval/store.py", what: "scope_filter(): access scope applied inside Qdrant" },
    ],
    interview: [
      { q: "Where do you enforce document permissions?", a: "As a metadata pre-filter inside the vector search, built from the user's groups at query time, so unauthorised chunks never reach the reranker or the model. Response caches are keyed by permission scope, and deletions propagate to the index and every cache." },
      { q: "How do you scale this to 5,000 users?", a: "Load-test one vLLM replica to find the concurrency that meets the TTFT/ITL SLO, size replicas from peak concurrency, autoscale on queue depth with KEDA, keep one warm, and route with prefix awareness. Embedding, reranking and ingestion scale independently." },
    ],
    quiz: [
      { q: "The safest place to enforce document ACLs is…", options: ["In the prompt", "As a pre-filter inside vector search", "After the answer is generated", "In the browser"], answer: 1, why: "The model must never see unauthorised chunks." },
      { q: "Which should autoscale GPU LLM replicas?", options: ["CPU usage", "Queue depth / KV usage", "Disk usage", "Time of day only"], answer: 1, why: "They measure waiting work and memory pressure." },
    ],
  },
  {
    slug: "interview-playbook", n: 0, title: "The interview playbook", tagline: "How to talk about this project, with numbers",
    layers: ["guide", "sensor"], minutes: 10,
    body: `
## The 60-second project pitch

"I built Groundwork, a NotebookLM-style assistant over private documents that runs entirely on open models on a laptop. The interesting part is the **harness**: a 14-node LangGraph state machine with guards, hybrid retrieval, reranking, a relevance threshold, citation and grounding checks and bounded retry loops, each switchable per request so I can ablate it. I evaluate it with a golden set labelled at the span level, real-user phrasings and multi-turn journeys, using paired statistics, and I validated my LLM judge before trusting it (κ 0.09, so I demoted it). It ships as a Docker Compose stack with Prometheus, Grafana, Langfuse and drift detection, and CI builds and smoke-tests the images."

## Stories to have ready (situation → action → measured result)

1. **The judge I didn't trust.** Built an LLM judge, measured κ = 0.09 against human key-fact labels, demoted it to secondary, made key-fact matching primary.
2. **Where the latency actually was.** 44 s end to end, 29 s to first token, generation 31 s; prefill ~50 tokens/s on CPU, so cutting context tokens beat decode tricks.
3. **Reranker trade-off.** bge-v2-m3 scored higher on retrieval but was several times slower than jina-turbo. End to end, both got 13 of 16 correct and bge cost +3.8 s per question, so jina stayed the default: better MRR didn't turn into better answers.
4. **Guard over-refusal.** Input guards blocked 16% of held-out real-user questions. Ran a calibration with a dev/test split, found that some harmless questions score 1.000 like attacks (so no threshold fixes them), moved Llama Guard from the question to the answer: over-refusal 1.5%, and 0 of 15 attacks that now pass the input succeeded end to end. Also owned a flaw in my own pre-registered decision rule.
5. **Adding a source.** Idempotent, incremental ingestion keyed by content hash, versioned chunks, an index alias for blue/green rebuilds.
6. **Memory on a 16 GB laptop.** The eval suite froze the machine once; built a memory watchdog that pauses and then aborts heavy steps.

## Questions you will be asked (and where the answer lives)

| Topic | Likely question | Lesson |
|---|---|---|
| RAG basics | Two pipelines? Why not long context? | [RAG from zero](/lab/rag-from-zero) |
| Retrieval | Dense vs sparse vs hybrid; why rerank? | [Hybrid search](/lab/hybrid-rrf), [Reranking](/lab/reranking) |
| Harness | What is harness engineering? Guides vs sensors? | [Harness engineering](/lab/harness-engineering) |
| Control flow | How do you bound loops? Agent or workflow? | [LangGraph](/lab/langgraph), [Agents & MCP](/lab/agents-tools-mcp) |
| Reliability | Retries, fallbacks, structured output | [Robustness](/lab/robustness), [Structured output](/lab/prompting-structured-output) |
| Evals | How do you know it works? Validate a judge? | [Evaluation](/lab/evaluation), [Judges](/lab/judges-agent-evals) |
| Latency | Why is decode memory-bound? Make it faster? | [Inference anatomy](/lab/inference-anatomy), [Playbook](/lab/tuning-playbook) |
| Serving | PagedAttention, batching, autoscaling | [Serving engines](/lab/serving-engines), [Scaling](/lab/scaling) |
| Models | Quantization, MoE, GQA, looped transformers | [Compression](/lab/compression), [MoE](/lab/moe-ssm-hybrids), [Looped](/lab/looped-transformers) |
| Ops | Monitoring, drift, releases | [Tracing](/lab/tracing-otel), [Releases](/lab/release-engineering) |
| Adaptation | Fine-tune or RAG? LoRA? | [Fine-tune vs RAG](/lab/finetune-vs-rag), [LoRA](/lab/peft-lora) |

## How to answer well

- **Start from where the time or the error actually goes**, with a number.
- **Name the trade-off** and what you'd measure to decide.
- **Say what you'd do next** and what you deliberately didn't do (and why).
- **Distinguish claims by evidence**: "measured here", "paper reports", "vendor claims". Interviewers notice.
- **Admit the gaps**: no circuit breaker yet, guards not calibrated, small eval set. Gaps with a plan beat pretended completeness.

## Last-minute checklist

KV-cache formula · decode ceiling = bandwidth ÷ bytes per token · speculative speedup formula · RRF formula · Hit@k vs MRR vs nDCG · κ vs exact agreement · pass@k vs pass^k · LoRA's ΔW = BA · DPO vs PPO · the app version tuple · why queue depth, not CPU, for autoscaling.
`,
    facts: [
      { value: "14 nodes", label: "The LangGraph harness: guards, routing, retrieval, rerank, grade, generate, verify, abstain", source: "This project", url: "https://github.com/raikar8/RAG-based-LLM-Application" },
      { value: "6 stories", label: "Situation → action → measured result, each backed by a number from this project", source: "This project", url: "https://github.com/raikar8/RAG-based-LLM-Application" },
      { value: "Evidence labels", label: "Say 'measured', 'paper reports' or 'vendor claims' for every number", source: "This course", url: "https://github.com/raikar8/RAG-based-LLM-Application" },
    ],
    code: [
      { path: "README.md", what: "The project overview to walk an interviewer through" },
      { path: "docs/ARCHITECTURE.md", what: "Architecture and tool choices, with reasons" },
    ],
    interview: [
      { q: "What would you do differently next time?", a: "Build the eval set and per-request timing (load/prefill/decode) on day one, stamp a config hash on every trace from the start, and calibrate guards on in-domain benign traffic before enabling them. Those three would have made every later decision faster." },
      { q: "What's the weakest part of your system?", a: "Latency on CPU (prefill-bound, ~29 s to first token) and the small eval set's wide confidence intervals. The plan: a GPU server with prefix caching for latency, and growing the golden set from real failures where CIs overlap on decisions that matter." },
    ],
    quiz: [
      { q: "The strongest way to open a latency answer is…", options: ["Name a fancy technique", "State where the time actually goes, with a number", "Blame the hardware", "Promise a rewrite"], answer: 1, why: "Measurement first; then levers ranked for that bottleneck." },
      { q: "When citing a number in an interview you should…", options: ["Round it up", "Say whether it was measured, reported in a paper, or a vendor claim", "Avoid numbers", "Use only vendor numbers"], answer: 1, why: "Evidence quality is part of engineering judgement." },
    ],
  },
];
