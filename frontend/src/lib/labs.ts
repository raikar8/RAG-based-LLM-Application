/**
 * Hands-on labs: small, auto-graded Python exercises. The files live in /labs at the repo root:
 *   labs/starters/<id>.py   the stub you edit (copied to labs/workspace/<id>.py on first save)
 *   labs/tests/test_<id>.py the checks the "Run checks" button runs (pytest, in a subprocess)
 *   labs/solutions/<id>.py  the reference solution (revealed only on request)
 * Every lab mirrors real code in this app, linked under "Compare with production".
 */

export type LabLevel = "Core" | "Intermediate" | "Advanced";

export interface Lab {
  id: string;
  title: string;
  course: string; // course id from courses.ts
  lessons: string[]; // lesson slugs to read first
  minutes: number;
  level: LabLevel;
  goal: string;
  build: string[]; // what you implement, in order
  hints: string[]; // revealed one at a time
  production?: { file: string; note: string };
  interview: string; // how this shows up in an interview
  extend: string; // a stretch task once the checks pass
}

export const LABS: Lab[] = [
  {
    id: "01_attention",
    title: "Attention and RoPE from scratch",
    course: "foundations",
    lessons: ["transformer-foundations", "positional-encodings"],
    minutes: 35,
    level: "Core",
    goal: "Implement the three operations inside every modern LLM layer with nothing but NumPy, and prove RoPE's key property: the attention score depends only on the distance between tokens.",
    build: [
      "softmax: numerically stable (subtract the row max before exp)",
      "attention: softmax(QKᵀ/√d)·V, with an optional causal mask",
      "rope: rotate each pair of dimensions by position × frequency",
    ],
    hints: [
      "For the causal mask, np.triu(np.ones((n, n), dtype=bool), k=1) is True exactly at the future positions. Put -inf there before the softmax: exp(-inf) is 0.",
      "For RoPE, theta has d/2 values: base ** (-2 * np.arange(d // 2) / d). Angles are positions[:, None] * theta[None, :], giving shape (n, d/2).",
      "Even columns are x[:, 0::2] and odd columns are x[:, 1::2]. Write the rotated values back into the same slices of a new array.",
    ],
    production: { file: "transformers · modeling_llama.py · apply_rotary_pos_emb", note: "Hugging Face rotates halves (x[:d/2], x[d/2:]) instead of interleaved pairs. It's the same maths on a permuted dimension order, which is why checkpoints must match the convention they were trained with." },
    interview: "\"Why does RoPE generalise better than learned absolute positions?\" Your test proves the answer: q·k after rotation depends on m − n only. Also expect: why divide by √d (it keeps the softmax out of saturation as d grows).",
    extend: "Add grouped-query attention: 8 query heads sharing 2 K/V heads. Check the output matches full multi-head attention when the shared heads are copied.",
  },
  {
    id: "02_embeddings",
    title: "Vector search by hand",
    course: "foundations",
    lessons: ["vector-embeddings", "dense-retrieval"],
    minutes: 30,
    level: "Core",
    goal: "Build exact cosine top-k search, then measure what Matryoshka truncation and int8 quantization cost in recall: the same trade-off a vector database makes for you.",
    build: [
      "normalize: unit-length rows, safe for zero vectors",
      "top_k: cosine ranking with deterministic tie-breaking",
      "truncate: keep the first N dims and re-normalise",
      "quantize_int8 / dequantize_int8: per-row absmax scales",
      "recall_at_k: overlap between exact and approximate results",
    ],
    hints: [
      "Cosine similarity is a dot product of unit vectors, so normalise first and then matrix-multiply: normalize(docs) @ normalize(query).",
      "Avoid dividing by zero with np.where(norms == 0, 1.0, norms) as the divisor, then put zeros back where the norm was zero.",
      "For int8: scale = max|row| / 127, codes = np.clip(np.round(x / scale[:, None]), -127, 127).astype(np.int8).",
    ],
    production: { file: "backend/src/groundwork/retrieval/store.py", note: "Qdrant does this at scale with an HNSW graph (approximate search) and optional scalar int8 quantization, rescoring the top candidates with full-precision vectors." },
    interview: "\"How would you cut vector storage by 4× without hurting quality?\" int8 scalar quantization plus full-precision rescoring of the top 100. Your recall@10 measurement is the evidence.",
    extend: "Add binary quantization (sign bits, Hamming distance). Measure recall@10 with and without rescoring the top 50 by exact cosine.",
  },
  {
    id: "03_bm25",
    title: "BM25 from scratch",
    course: "rag",
    lessons: ["hybrid-rrf"],
    minutes: 25,
    level: "Core",
    goal: "Implement the keyword scorer behind Elasticsearch, OpenSearch and this app's sparse vectors, and see term saturation (k1) and length normalisation (b) work in your own tests.",
    build: [
      "idf: the Lucene variant, which is never negative",
      "bm25_scores: tf saturation and document-length normalisation",
      "rank: only documents that actually match, best first",
    ],
    hints: [
      "Compute avgdl and each query term's idf once, outside the per-document loop.",
      "collections.Counter(doc) gives term frequencies in one line.",
      "The length factor is (1 − b + b·|D|/avgdl). With b = 0 it's always 1, so length is ignored.",
    ],
    production: { file: "backend/src/groundwork/retrieval/embeddings.py", note: "The app stores BM25 term weights as Qdrant sparse vectors (fastembed Qdrant/bm25). Qdrant applies the IDF at query time, so adding a document never requires re-scoring the others." },
    interview: "\"Why does hybrid search beat dense-only on technical corpora?\" Exact tokens such as model names, error codes and 'LoRA' are where BM25 wins. Know what k1 and b do.",
    extend: "Add a stemmer or lowercase-and-strip-punctuation tokenizer, and show one query that only matches after normalisation.",
  },
  {
    id: "04_rrf",
    title: "Reciprocal rank fusion",
    course: "rag",
    lessons: ["hybrid-rrf"],
    minutes: 20,
    level: "Core",
    goal: "Fuse dense and keyword rankings the way this app does, and see why RRF uses ranks instead of raw scores.",
    build: [
      "rrf: sum of 1/(k + rank) across lists, with duplicates counted once",
      "weighted_rrf: trust the stronger retriever more",
    ],
    hints: [
      "Use enumerate(lst, start=1) so ranks start at 1.",
      "Keep a per-list set of seen ids so a duplicate only counts at its best position.",
      "sorted(scores.items(), key=lambda kv: (-kv[1], kv[0])) sorts by score, highest first, then alphabetically.",
    ],
    production: { file: "backend/src/groundwork/retrieval/store.py · hybrid_search, and harness/search.py · rrf_fuse", note: "hybrid_search fuses the dense and BM25 lists with k = 60 (GW_RRF_K). rrf_fuse merges the lists from multi-query rewriting the same way. The top 30 then go to the reranker, which keeps 5." },
    interview: "\"Cosine scores are 0–1 and BM25 scores are 0–30. How do you combine them?\" Don't: fuse ranks. Also be ready to explain what k does (your test shows it).",
    extend: "Implement convex combination fusion (min-max normalised scores, α·dense + (1−α)·sparse) and find one example where it disagrees with RRF.",
  },
  {
    id: "05_context_citations",
    title: "Context packing and citation checks",
    course: "harness",
    lessons: ["context-engineering", "verification"],
    minutes: 30,
    level: "Intermediate",
    goal: "Write the guide that runs before generation (which passages go in the prompt, within a token budget) and the sensor that runs after it (is every sentence cited, and does every citation exist).",
    build: [
      "pack_context: threshold, then top-k, then token budget (skip a passage that doesn't fit and keep going)",
      "label_passages: S1, S2, … labels for the prompt",
      "check_citations: flag uncited sentences and invented sources; accept the abstention sentence",
    ],
    hints: [
      "Sort first, then filter by threshold, then walk only the first top_k survivors.",
      "Always keep the first passage: the budget check is 'if selected and used + tokens > budget'.",
      "_CITE.findall(sentence) returns groups like 'S1, S2'. Split each group on commas and strip the spaces.",
    ],
    production: { file: "backend/src/groundwork/harness/nodes.py · grade, and guardrails/citations.py", note: "Your pack_context is the app's grade node, line for line. An empty selection is what routes the graph to abstain." },
    interview: "\"How do you stop a RAG system from inventing sources?\" Give passages stable labels, require citations, and check them in code after generation. Don't just ask the model to cite.",
    extend: "Add a 'lost in the middle' reorder: put the best passage first and the second-best last, and explain when that helps.",
  },
  {
    id: "06_structured_output",
    title: "Structured output that never crashes",
    course: "harness",
    lessons: ["prompting-structured-output", "robustness"],
    minutes: 25,
    level: "Intermediate",
    goal: "Get valid, typed JSON out of a small local model that sometimes wraps it in prose, gets types wrong or returns nothing: parse, validate, repair with the error message, then fall back.",
    build: [
      "extract_json: find and parse the first JSON object in a reply",
      "call_structured: validate with Pydantic, re-prompt with the validation error, then return a deterministic fallback",
    ],
    hints: [
      "Catch json.JSONDecodeError in extract_json and return None. Also return None when the parsed value isn't a dict.",
      "Wrap schema.model_validate(obj) in try/except ValidationError; e.errors() lists each failing field and why.",
      "Always build the repair prompt from the ORIGINAL prompt plus the error, not from the last repair prompt, or prompts grow on every retry.",
    ],
    production: { file: "backend/src/groundwork/llm.py · structured()", note: "The app uses JSON mode, a lenient parse and one retry, then returns None. Every caller has a deterministic fallback (e.g. the rewrite node keeps the original question)." },
    interview: "\"Constrained decoding or validate-and-retry?\" Constrained decoding (grammars, JSON schema in vLLM/llama.cpp) guarantees syntax. Validation still catches wrong values, so production uses both, plus a fallback.",
    extend: "Count calls across 100 simulated replies with a 30% failure rate, and plot the success rate as a function of max_repairs.",
  },
  {
    id: "07_bounded_loop",
    title: "A bounded corrective-RAG loop in LangGraph",
    course: "harness",
    lessons: ["langgraph", "control-loop"],
    minutes: 35,
    level: "Intermediate",
    goal: "Build a real StateGraph: retrieve, and if nothing is relevant rewrite the query and try again, at most N times, then abstain. The bound is enforced in code by a router, with recursion_limit as the backstop.",
    build: [
      "four nodes that return partial state updates",
      "a conditional router: generate, rewrite or abstain",
      "graph wiring: START → retrieve, rewrite → retrieve, both exits → END",
    ],
    hints: [
      "Nodes return only the keys they change, e.g. {'query': ..., 'passages': ..., 'attempts': ...}. LangGraph merges them into the state.",
      "The first retrieval has no query yet: use state.get('query') or state['question'].",
      "g.add_conditional_edges('retrieve', after_retrieve, ['generate', 'rewrite', 'abstain']): the list declares the possible targets, so the graph can be drawn.",
    ],
    production: { file: "backend/src/groundwork/harness/graph.py", note: "The app's 14-node graph has the same pattern twice: max 2 retrieval attempts (grade → rewrite) and max 2 generation attempts (verify → generate), with recursion_limit 40." },
    interview: "\"How do you stop an agent loop from running forever and burning money?\" Use an explicit counter in state, a router that checks it, a framework recursion limit, and a timeout. Never rely on the model deciding to stop.",
    extend: "Add a checkpointer (MemorySaver) and interrupt_before=['generate'] for a human-approval step, then resume with Command(resume=...).",
  },
  {
    id: "08_retries",
    title: "Retries, circuit breakers and fallbacks",
    course: "harness",
    lessons: ["robustness"],
    minutes: 35,
    level: "Intermediate",
    goal: "Implement the three classic reliability patterns for calling an LLM server that sometimes rate-limits, times out or goes down, with time injected so every behaviour is testable.",
    build: [
      "call_with_retries: exponential backoff with a cap; never retry permanent errors",
      "CircuitBreaker: closed → open → half-open → closed",
      "with_fallback: primary model, then smaller model, then cached answer",
    ],
    hints: [
      "Loop for i in range(retries + 1). On TransientError, re-raise if i == retries, otherwise sleep(min(max_delay, base_delay * 2 ** i)).",
      "In call(): if open and the cooldown has passed, become half_open and let this one call through. On success always reset to closed with zero failures.",
      "In _fail(): a failure while half_open re-opens immediately, whatever the count.",
    ],
    production: { file: "backend/src/groundwork/llm.py", note: "The app sets a request timeout (llm_timeout_s) and max_retries=1 on the OpenAI-compatible client. A circuit breaker and fallback model are on the 'next steps' list in the robustness lesson." },
    interview: "\"Your LLM provider starts returning 429s at peak. What happens to your service?\" Without jittered backoff, retries amplify the outage (a retry storm). A circuit breaker fails fast and a fallback keeps users served.",
    extend: "Add full jitter (sleep a random amount between 0 and the backoff) and simulate 100 clients to show it spreads out the retry spikes.",
  },
  {
    id: "09_quantization",
    title: "Block-wise weight quantization",
    course: "optimization",
    lessons: ["compression"],
    minutes: 30,
    level: "Intermediate",
    goal: "Quantize weights to 2, 3, 4 and 8 bits with one scale per block. Measure the error, show why small blocks protect against outliers, and compute what a Q4 model really costs in memory.",
    build: [
      "quantize / dequantize: symmetric absmax per block",
      "relative_error: RMS error relative to RMS weight",
      "bits_per_weight and model_size_gb: storage arithmetic including the scales",
    ],
    hints: [
      "qmax = 2 ** (bits - 1) - 1, so 7 for 4-bit. Reshape to (-1, block) and take the max along axis 1.",
      "A zero block would divide by zero: replace a zero scale with 1.0.",
      "A 16-bit scale shared by 32 weights adds 16/32 = 0.5 bits per weight.",
    ],
    production: { file: "Ollama · qwen3.5:4b Q4_K_M", note: "The generator runs as a GGUF Q4_K_M: 4-bit k-quants with nested block scales, about 4.8 bits per weight in practice. GPTQ and AWQ add error-aware rounding on top of this basic scheme." },
    interview: "\"Why is 4-bit quantization nearly free for an 8B model on a laptop?\" Decode is memory-bandwidth bound: a quarter of the bytes means about 3–4× the tokens/s. Know what outliers do and why AWQ protects salient channels.",
    extend: "Implement a simple AWQ-style trick: scale the 1% largest-activation input channels up before quantizing and down after, then compare the error.",
  },
  {
    id: "10_inference_math",
    title: "Inference maths on a whiteboard",
    course: "optimization",
    lessons: ["inference-anatomy", "speculative-decoding"],
    minutes: 25,
    level: "Core",
    goal: "Code the back-of-envelope formulas interviewers ask for: KV-cache size, the decode speed ceiling, prefill time, and the speedup from speculative decoding (and when it backfires).",
    build: [
      "kv_bytes_per_token and kv_cache_bytes",
      "decode_ceiling_tps and prefill_seconds",
      "spec_expected_tokens, spec_speedup and best_gamma",
    ],
    hints: [
      "KV per token = 2 (K and V) × layers × kv_heads × head_dim × bytes. Llama 3.1 8B: 2 × 32 × 8 × 128 × 2 = 131,072 bytes.",
      "Decode ceiling = bandwidth (bytes/s) ÷ bytes read per token (weights + KV).",
      "The expected tokens formula has a special case at alpha = 1 (division by zero): return gamma + 1.",
    ],
    production: { file: "Learning Lab · KV-cache and speculative-decoding calculators", note: "The widgets in the Optimization course use exactly these formulas. This laptop measured about 50 prompt tokens/s of prefill, which is why first-token latency is about 29 s." },
    interview: "\"How many concurrent 8K-token users fit on one 80 GB GPU serving a 70B FP8 model?\" That's weights + KV per sequence × users ≤ memory. Practise doing it out loud.",
    extend: "Add a function for the maximum batch size given GPU memory, weights and context length, and plot tokens/s against batch size.",
  },
  {
    id: "11_retrieval_metrics",
    title: "Retrieval metrics: Hit@k, MRR, nDCG",
    course: "llmops",
    lessons: ["evaluation"],
    minutes: 20,
    level: "Core",
    goal: "Implement the judge-free metrics that tell you whether retrieval found the right passages. They're the cheapest, most reliable signal in a RAG eval.",
    build: [
      "hit_at_k and reciprocal_rank",
      "dcg_at_k and ndcg_at_k with graded relevance",
      "mean_metrics over a set of questions",
    ],
    hints: [
      "Positions start at 1, so the discount is log2(position + 1) and position 1 gets log2(2) = 1.",
      "The ideal DCG comes from ALL labelled gains sorted descending, not from what was retrieved.",
      "Define nDCG as 0 when there are no relevant documents, rather than dividing by zero.",
    ],
    production: { file: "backend/src/groundwork/evals/metrics.py", note: "The app's retrieval suite reports Hit@k, MRR and nDCG with bootstrap confidence intervals for every retrieval config (dense, hybrid, ± reranker)." },
    interview: "\"Your answers got worse. Is it retrieval or generation?\" Check retrieval metrics on the same questions first. If Hit@5 held steady, the regression is in the prompt or model.",
    extend: "Add Recall@k (the fraction of all relevant ids retrieved) and show a case where Hit@5 = 1 but Recall@5 = 0.33.",
  },
  {
    id: "12_eval_stats",
    title: "Is config B really better? Eval statistics",
    course: "llmops",
    lessons: ["judges-agent-evals", "evaluation"],
    minutes: 35,
    level: "Advanced",
    goal: "Implement the statistics that stop you shipping noise: bootstrap confidence intervals, a paired bootstrap, the exact McNemar test, and Cohen's κ for judge-versus-human agreement.",
    build: [
      "bootstrap_ci: percentile bootstrap, seeded",
      "paired_bootstrap_p: resample questions, not scores",
      "mcnemar_exact: only the questions where the two configs disagree count",
      "cohens_kappa and min_detectable_effect",
    ],
    hints: [
      "Resample with idx = rng.integers(0, n, size=(n_boot, n)); then x[idx].mean(axis=1) gives all n_boot means at once.",
      "For McNemar, math.comb(n, i) / 2**n is the binomial probability with p = 0.5.",
      "κ's chance agreement p_e sums, over labels, rater 1's share × rater 2's share.",
    ],
    production: { file: "backend/src/groundwork/evals/metrics.py", note: "The app measured κ = 0.09 between its llama3.2 judge and human key-fact labels, so that judge was demoted to a secondary signal. Your κ function reproduces that check." },
    interview: "\"Config B scored 71% vs A's 67% on 24 questions. Ship it?\" No: the 95% CI half-width at n = 24 is about ±20 points. Use paired tests, report CIs, and validate any LLM judge with κ before trusting it.",
    extend: "Simulate: two configs with a true 5-point difference. How many questions do you need before McNemar finds it (p < 0.05) 80% of the time?",
  },
  {
    id: "13_lora_drift",
    title: "LoRA maths and drift detection",
    course: "adaptation",
    lessons: ["peft-lora", "observability"],
    minutes: 30,
    level: "Intermediate",
    goal: "Two production staples in one lab: implement a LoRA adapter (forward pass, merge, parameter count), then detect data drift with PSI and the KS statistic, as the app's monitoring does.",
    build: [
      "lora_init, lora_forward, lora_merge, lora_params",
      "psi with quantile bins from the reference window",
      "ks_statistic and drift_alert",
    ],
    hints: [
      "Keep the low-rank path low-rank: (x @ A.T) @ B.T, never x @ (B @ A).T. That's the whole point of LoRA.",
      "For PSI, set edges[0] = -inf and edges[-1] = +inf so current values outside the reference range still count.",
      "For KS, evaluate both empirical CDFs on the union of the sorted samples with np.searchsorted(side='right').",
    ],
    production: { file: "backend/src/groundwork/drift.py", note: "The app runs Evidently KS and Z tests on question length, rerank scores, grounding, latency and route, comparing the last 7 days with the 30 before, and exports a rag_drift_score gauge." },
    interview: "\"Why does LoRA add zero inference latency?\" Merge B·A into W after training. Also: \"How would you notice retrieval silently degrading?\" Watch for drift in the top rerank score distribution.",
    extend: "Train a rank-4 LoRA by gradient descent on a synthetic regression task where the true update is rank 4. Compare against r = 1 and r = 16.",
  },
];

export const labById = (id: string) => LABS.find((l) => l.id === id);
export const labsForLesson = (slug: string) => LABS.filter((l) => l.lessons.includes(slug));
export const labsForCourse = (course: string) => LABS.filter((l) => l.course === course);
