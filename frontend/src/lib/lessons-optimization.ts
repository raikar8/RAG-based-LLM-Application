import type { Lesson } from "./lessons";

// LLM Optimization course. Sources: reports/LLM engineering state of the art 2026.md (research to Dec 2026)
// plus this project's own measurements. Vendor and author claims are labelled as such in the text.

export const OPTIMIZATION_LESSONS: Lesson[] = [
  {
    slug: "inference-anatomy", n: 0, title: "Where the time goes: prefill, decode and the KV cache", tagline: "Measure before you optimise",
    layers: ["model"], minutes: 12, widget: "kv-memory", widgetTitle: "Memory and speed calculator: weights, KV cache and the decode ceiling",
    body: `
## Two phases with opposite bottlenecks

Every LLM request runs in two phases, and almost every optimisation in this course targets one of them.

- **Prefill** reads the whole prompt at once. All prompt tokens go through the network in parallel as big matrix–matrix multiplications, so the hardware's arithmetic units are busy. Prefill is **compute-bound**, and it decides **time to first token (TTFT)**.
- **Decode** produces the answer one token at a time. Each step must stream *every weight* (and the whole KV cache) from memory to produce a single token. Very little arithmetic happens per byte read, so decode is **memory-bandwidth-bound**, and it decides **inter-token latency** (ITL, also called time per output token, TPOT).

llama.cpp reports these separately as **pp** (prompt processing) and **tg** (text generation) for exactly this reason. End-to-end latency is roughly TTFT + (output tokens − 1) × ITL.

## The arithmetic every interviewer wants

At batch size 1, decoding does about 2 floating-point operations per parameter while reading 2 bytes per parameter (16-bit weights): roughly **1 FLOP per byte**. An H100 can do ~989 TFLOPS of dense BF16 but move only ~3.35 TB/s, so it needs ~295 FLOPs per byte to keep its arithmetic busy. Batch-1 decode therefore uses **well under 1% of peak compute**. Two consequences follow:

1. **Decode speed ceiling ≈ memory bandwidth ÷ bytes read per token.** An 8B model at 16 bits on an H100 tops out near 209 tokens/s; the same model at 4 bits (~4.9 GB) on a laptop with 60–100 GB/s of RAM tops out near 12–20 tokens/s. These are derived ceilings, not measurements, but they explain why 4-bit weights speed up CPU decoding roughly in proportion to the size cut.
2. **Batching is nearly free throughput.** Serving B sequences reuses each weight read B times, so throughput rises almost linearly with batch until compute or memory runs out. That is the whole idea behind continuous batching (see [Serving engines](/lab/serving-engines)).

## The KV cache: the memory nobody budgets for

During decode the model needs the keys and values of every previous token at every layer. Recomputing them each step would be wasteful, so they are cached. Size:

**KV bytes = 2 (K and V) × layers × KV heads × head dimension × tokens × bytes per element**

Llama 3.1 8B (32 layers, 8 KV heads, head dim 128) at 16-bit uses **128 KiB per token: 1 GiB at 8K tokens and 16 GiB at 128K**, more than its 15 GiB of weights. In RAG, prompts of 4–8K tokens mean 0.5–1 GiB of KV *per concurrent request*, and that, not the weights, caps how many users one GPU can serve. Unlike weights, KV reads don't amortise across a batch (each sequence has its own cache), so long contexts keep decode bandwidth-bound even at large batch. Every attention trick in the next lessons (GQA, MLA, sliding windows, KV quantization) is an attack on this formula.

## The metrics, precisely

| Metric | Meaning | What moves it |
|---|---|---|
| TTFT | Queueing + prefill + network until the first token | Prompt length, prefix caching, queue depth |
| ITL / TPOT | Time between output tokens | Bytes per token (model size, quantization), batch size |
| Throughput | Tokens/s or requests/s across all users | Batching, KV memory |
| **Goodput** | Requests/s that meet *both* TTFT and ITL targets | The metric to optimise: raw throughput can rise while goodput falls |

## What this laptop actually measured

This app's full harness measured (medians, CPU only): input guard 0.87 s, retrieval 0.47 s, rerank 2.07 s, **generation 31 s**, groundedness check 1.50 s, output guard 1.46 s; **44 s end to end, 29 s to first token**. A separate test put TTFT at ~3.4 s for a short prompt and **46.5 s for a 2,300-token prompt**: prefill here runs at roughly **50 tokens/s**, so every 100 tokens of retrieved context costs about **2 seconds** before the first word appears.

A rough decomposition (the medians don't add up exactly) suggests ~25 of the 29 s of TTFT is spent inside the model on prompt processing (or loading), with only ~5–6 s of decoding. That **inverts the usual "decode is the bottleneck" story**: on a CPU with a RAG prompt, prefill dominates. It's an estimate, so the first lever in the [tuning playbook](/lab/tuning-playbook) is to confirm it. Ollama returns \`load_duration\`, \`prompt_eval_duration\` and \`eval_duration\` for every request, and \`llama-bench\` measures pp and tg separately.

## The one-sentence summary

Almost every LLM optimisation works by cutting **bytes moved per token** (smaller weights, smaller KV, fewer active parameters) or **tokens processed per request** (shorter prompts, reused prefixes, fewer LLM calls, fewer sequential steps). Know which phase dominates *your* workload before choosing.
`,
    facts: [
      { value: "≈1 FLOP/byte", label: "Arithmetic intensity of batch-1 decode at FP16, vs ~295 needed to saturate an H100", source: "Derived; NVIDIA H100 spec", url: "https://www.nvidia.com/en-us/data-center/h100/" },
      { value: "128 KiB/token", label: "KV cache of Llama 3.1 8B at FP16: 16 GiB at 128K context, more than the weights", source: "HF config + KV formula", url: "https://huggingface.co/meta-llama/Llama-3.1-8B/blob/main/config.json" },
      { value: "~50 tok/s", label: "Prefill speed on this laptop: a 2,300-token prompt took 46.5 s to first token", source: "Measured in this project", url: "https://github.com/ollama/ollama/blob/main/docs/api.md", caveat: "derived" },
    ],
    code: [
      { path: "backend/src/groundwork/config.py", what: "llm_context_window 4096, context_token_budget 1700, llm_max_tokens 900: the prefill and decode budgets" },
      { path: "backend/src/groundwork/harness/nodes.py", what: "traced(): per-node timings that produced the stage medians above" },
      { path: "backend/src/groundwork/observability/metrics.py", what: "rag_ttft_seconds and rag_stage_seconds histograms" },
    ],
    interview: [
      { q: "Why is LLM decoding memory-bound?", a: "Each decode step produces one token but must read every weight (and the KV cache) from memory. That's about 1 FLOP per byte at batch 1, far below what GPUs need (~295 FLOPs/byte on an H100) to use their compute. So speed is set by bandwidth ÷ bytes per token, which is why quantization and batching help decode so much." },
      { q: "Estimate the KV cache for an 8B model serving 8K-token RAG prompts to 10 users.", a: "Use 2 × layers × KV heads × head_dim × tokens × bytes. For Llama 3.1 8B: 2 × 32 × 8 × 128 × 2 bytes = 128 KiB per token, so 1 GiB per 8K-token request and ~10 GiB for 10 users, on top of ~15 GiB of FP16 weights. That's why KV memory, not weights, usually caps concurrency." },
      { q: "What is goodput and why prefer it over throughput?", a: "Requests per second that meet both the TTFT and inter-token latency SLOs. Bigger batches raise throughput but also raise per-user latency and queueing, so throughput can go up while the number of users actually served well goes down." },
      { q: "Your RAG app is slow on CPU. Where do you start?", a: "Split each request into load, prefill and decode time (Ollama returns all three) and log prompt tokens. On our laptop prefill ran ~50 tokens/s and dominated TTFT, so cutting retrieved tokens and reusing a stable prompt prefix beat decode tricks like speculative decoding." },
    ],
    quiz: [
      { q: "Which phase sets time to first token?", options: ["Decode", "Prefill", "Tokenization", "Sampling"], answer: 1, why: "Prefill processes the entire prompt before the first output token can be produced." },
      { q: "Halving the bytes per weight (16-bit → 8-bit) mainly speeds up…", options: ["Batch-1 decode, which is bandwidth-bound", "Nothing; compute is unchanged", "Only tokenization", "Only network transfer"], answer: 0, why: "Decode reads every weight per token; fewer bytes per weight means proportionally less to read." },
      { q: "In the KV-cache formula, which change does NOT shrink the cache?", options: ["Fewer KV heads (GQA)", "Shorter context", "8-bit KV entries", "More query heads"], answer: 3, why: "Query heads aren't cached. KV size depends on layers, KV heads, head dimension, tokens and bytes per element." },
    ],
  },
  {
    slug: "compression", n: 0, title: "Making the model smaller: quantization, distillation, pruning", tagline: "Fewer bytes per token, same answers",
    layers: ["model"], minutes: 12, widget: "quantize", widgetTitle: "Quantization playground: bits, block size and outliers",
    body: `
## Four ways to shrink a model

| Technique | What it does | Speeds up | Typical cost |
|---|---|---|---|
| **Quantization** | Store numbers in fewer bits | Decode (always), prefill (if activations too) | Small quality loss; measure |
| **Distillation** | Train a small "student" to imitate a big "teacher" | Everything (it's a smaller model) | A training run |
| **Pruning** | Remove weights, heads, channels or layers | Only if the hardware can skip them | Needs retraining ("healing") |
| **Right-sizing** | Pick the smallest model that passes your evals | Everything | Evaluation time |

## Quantization: the knee of the curve is 4 bits

**Weight-only** quantization (GPTQ, AWQ, GGUF k-quants) shrinks the weights, usually to 4 bits, and dequantizes on the fly. Since decode is bandwidth-bound, fewer bytes means faster tokens, which makes it the default on CPUs and at small batch. **Weight + activation** quantization (SmoothQuant's W8A8, FP8, FP4) also speeds up compute-bound prefill and big-batch serving, but needs hardware support: FP8 tensor cores need Ada/Hopper GPUs; FP4 (NVFP4, MXFP4) needs Blackwell.

- **GPTQ** uses approximate second-order information to reach 3–4 bits. **AWQ** protects the ~1% of weights that matter most (found from activation sizes) with per-channel scaling.
- **GGUF k-quants** (Q4_K_M etc.) are llama.cpp's mixed-precision formats; an **importance matrix** ("imatrix") computed on calibration text makes them smarter about which weights to keep precise.
- **Rotation methods** (QuaRot, SpinQuant) rotate weights and activations to spread out outliers so 4-bit weights, activations *and* KV become feasible.

llama.cpp's own scoreboard for Llama 3 8B is the most useful single table for a local engineer:

| Format | Size | Perplexity (lower is better) |
|---|---|---|
| FP16 | 14.97 GiB | 6.233 |
| Q8_0 | 7.96 GiB | 6.234 |
| Q5_K_M | 5.33 GiB | 6.289 |
| **Q4_K_M + imatrix** | **4.58 GiB** | **6.383** |
| Q4_K_M, no imatrix | 4.58 GiB | 6.407 |
| Q2_K + imatrix | 2.96 GiB | 8.65 |

Read it as: 8-bit is lossless, 5–6-bit near-lossless, **4-bit with an imatrix is the knee** (about 3.3× smaller for ~2.4% worse perplexity), and below ~3.5 bits quality falls off a cliff. Models trained on more tokens pack more into each weight and lose more at low bits (Llama 3 suffers much more than Llama 2 at Q2_K). Perplexity is only a proxy, so re-check quantization on *your* evals: faithfulness and key-fact accuracy, not just perplexity.

**Quantization-aware training (QAT)** is the 2025–2026 trend: vendors train the model to expect low precision and ship the quantized checkpoint. Gemma 3 27B went from 54 GB to 14.1 GB this way; Gemma 4 QAT (June 2026) ships 4-bit checkpoints for every size; gpt-oss shipped natively in MXFP4. A vendor QAT checkpoint usually beats a community post-training quantization of the same weights.

**KV-cache quantization** is the second memory lever for long prompts: 8-bit KV (vLLM \`kv_cache_dtype="fp8"\`, llama.cpp \`--cache-type-k q8_0\`) roughly doubles how much context fits; research methods (KIVI, KVQuant) reach 2–3 bits.

## Distillation: borrow a big model's skill

A student model learns from a teacher's outputs rather than from raw data. Three generations:

1. **Soft labels** (Hinton, 2015): match the teacher's full probability distribution, not just the right answer.
2. **Sequence-level**: fine-tune the student on text the teacher wrote. Most "distilled reasoning" models are this: DeepSeek-R1's distills used ~800k R1 samples, and distilling R1 into a 32B model beat running RL on that 32B directly (72.6% vs ~47% on AIME 2024).
3. **On-policy distillation** (the 2025–2026 workhorse): the student generates, the teacher scores *every token*, and the loss is per-token reverse KL. Qwen3 builds its small models this way at about a tenth of the GPU-hours of the full pipeline (figures reported via Thinking Machines; not independently confirmed).

For an application engineer the practical form is **task-specific distillation**: label your routing, guard, relevance or citation decisions with a large model, then train a small classifier that answers in milliseconds instead of a full LLM call. This app already does a version of it: relevance is decided by a 0.15 GB reranker's score, not an LLM grader.

## Pruning: only structured pruning buys speed

Unstructured pruning (SparseGPT, Wanda) zeroes 50–60% of individual weights with little quality loss, but gives little real speedup because hardware needs regular memory patterns. **2:4 sparsity** (2 of every 4 weights zero) is hardware-accelerated but modest: ~30% lower latency alone, up to 2.5× combined with FP8 (vendor figures). Real speedups come from **structured pruning + distillation**, which produces a genuinely smaller dense model: NVIDIA's Minitron 4B (pruned from Llama 3.1 8B, distilled on 94B tokens) ran 2.7× faster depth-pruned or 1.8× width-pruned (more accurate). For a local app, pruning is something you *consume* by choosing a pruned model, not something you do.

## Right-sizing: small overtrained models win

Chinchilla's ~20 training tokens per parameter is optimal for *training* compute. Once you pay for inference forever, the optimum moves to smaller models trained much longer; quality kept improving up to 10,000 tokens per parameter in one 47-model study. That's why strong sub-10B open models exist. But small models know less: Qwen3.5's 4B and 9B small models were flagged with 80–82% hallucination rates on a knowledge benchmark, which is exactly the argument for RAG with small models: **retrieval carries the knowledge, the model reads and reasons**.

The sizing procedure: fix the memory budget (weights ≈ bits ÷ 8 × parameters, plus KV × concurrency × context), shortlist the largest model that fits with headroom, evaluate on your own task set, then step down in size or bits until quality drops below the bar.

## In this app

The generator is qwen3.5:4b at **Q4_K_M** (4.7B parameters, 3.1 GB loaded including a 4K-token cache, vs ~9.4 GB of FP16 weights); the embedder runs at Q8_0; the bge reranker experiment arm uses an int8 ONNX build. Each choice is an experiment arm: the eval suite, not intuition, decides whether a smaller or lower-bit model is acceptable.
`,
    facts: [
      { value: "+2.4%", label: "Perplexity cost of Q4_K_M + imatrix vs FP16 on Llama 3 8B, at 3.3× smaller", source: "llama.cpp perplexity README", url: "https://github.com/ggml-org/llama.cpp/tree/master/tools/perplexity" },
      { value: "54 → 14.1 GB", label: "Gemma 3 27B memory with quantization-aware training (int4)", source: "Google Developers Blog", url: "https://developers.googleblog.com/en/gemma-3-quantized-aware-trained-state-of-the-art-ai-to-consumer-gpus/", caveat: "vendor" },
      { value: "2.7×", label: "Minitron 4B (depth-pruned + distilled from 8B) speedup over Llama 3.1 8B", source: "arXiv 2408.11796", url: "https://arxiv.org/abs/2408.11796", caveat: "vendor" },
    ],
    code: [
      { path: "backend/src/groundwork/config.py", what: "llm_model (qwen3.5:4b, Q4_K_M via Ollama) and embedding model settings" },
      { path: "backend/src/groundwork/retrieval/rerank.py", what: "int8 ONNX reranker loading: quantization applied to a cross-encoder" },
      { path: "backend/src/groundwork/harness/nodes.py", what: "grade(): relevance decided by a small reranker's score, not an LLM call" },
    ],
    interview: [
      { q: "Weight-only vs weight-and-activation quantization: when do you use each?", a: "Weight-only (GPTQ, AWQ, GGUF 4-bit) shrinks memory and speeds bandwidth-bound decode, so it's the default on CPUs and at low batch. Weight+activation (W8A8, FP8, FP4) also speeds compute-bound prefill and large-batch serving, but needs hardware support: FP8 on Ada/Hopper, FP4 on Blackwell." },
      { q: "How do you decide how far to quantize?", a: "Use the curve as a prior (8-bit lossless, 4-bit with an imatrix is the knee, below ~3.5 bits falls off) and then measure on my own task evals, because perplexity doesn't capture faithfulness or tool-format failures. Prefer a vendor QAT checkpoint when one exists." },
      { q: "When does pruning actually make inference faster?", a: "When it's structured (whole layers, heads or channels) and followed by distillation, producing a smaller dense model like Minitron. Unstructured sparsity barely helps without special kernels; 2:4 sparsity gives modest gains on supporting GPUs." },
      { q: "How would you use distillation in an application, not a lab?", a: "Replace an LLM decision with a small model: label routing, relevance or guard decisions with a strong model, train a small classifier on them, and check it matches the teacher on a held-out labelled set. It turns a multi-second LLM call into milliseconds." },
    ],
    quiz: [
      { q: "On a CPU at batch 1, why does 4-bit quantization speed up generation?", options: ["CPUs compute faster in 4-bit", "Decode is bandwidth-bound, so reading ~4× fewer bytes per token is faster", "It skips layers", "It shortens the prompt"], answer: 1, why: "Weight-only quantization reduces bytes read per decode step, the binding constraint at small batch." },
      { q: "Which pruning method most reliably gives real speedups?", options: ["Unstructured magnitude pruning", "Structured pruning followed by distillation", "Random weight dropping", "Pruning embeddings only"], answer: 1, why: "Structured pruning yields a smaller dense model; distillation recovers quality." },
      { q: "Why does RAG pair well with small, heavily trained models?", options: ["Small models can't read", "Small models store less knowledge, so retrieval supplies it while the model reads and reasons", "RAG makes models bigger", "Small models don't need prompts"], answer: 1, why: "Knowledge capacity scales with parameters; RAG moves knowledge out of the weights." },
    ],
  },
  {
    slug: "efficient-attention", n: 0, title: "Efficient attention: GQA, MLA, FlashAttention, sparse and long context", tagline: "Four attacks on the KV cache",
    layers: ["model"], minutes: 11, widget: "attention-kv", widgetTitle: "KV cache per token: MHA vs GQA vs MQA vs MLA",
    body: `
## One sentence to organise the whole literature

**GQA and MLA shrink bytes per token. Sliding windows, sparse and compressed attention shrink the tokens attended. Linear attention and state-space models make the state constant-size. FlashAttention changes none of the maths, only the memory traffic.**

## Fewer bytes per cached token: MQA → GQA → MLA

Standard multi-head attention (MHA) caches a key and value vector per head per token. **Multi-query attention** (MQA, 2019) shares one K/V head across all query heads: tiny cache, some quality loss. **Grouped-query attention** (GQA, 2023) is the compromise everyone adopted: query heads are split into groups that share a K/V head. Llama 3.1 8B has 32 query heads but only 8 KV heads, so its cache is 4× smaller than MHA. An MHA checkpoint can even be converted ("uptrained") with ~5% of pre-training compute.

**Multi-head latent attention** (MLA, DeepSeek-V2, 2024) caches a small low-rank *latent* vector instead of per-head keys and values, and reconstructs them when needed. DeepSeek reported a **93.3% smaller KV cache and 5.76× higher maximum throughput**. Kimi K2 and GLM-5 adopted it.

## Fewer tokens attended: windows, sinks, sparse and compressed attention

- **Sliding-window attention** lets each token see only the last W tokens, bounding the cache at W per layer. Models interleave local and global layers: Gemma 3's 5-local : 1-global pattern cut KV overhead at 32K context from ~60% to under 15%.
- **Attention sinks** (StreamingLLM): models dump attention on the first few tokens; keeping ~4 of them lets windowed attention run stably over millions of tokens (stable, not *remembering*). Qwen's gated attention removes the sink phenomenon altogether.
- **Sparse attention** picks which past tokens to attend. DeepSeek's NSA combines compressed, top-k-selected and sliding branches; DeepSeek Sparse Attention (V3.2) uses a cheap "lightning indexer" to pick top-k tokens. Cheap indexing doesn't automatically mean wall-clock wins without engineered kernels.
- **Compressed attention**: DeepSeek-V4 (April 2026) compresses the cache along the sequence; at 1M context it reports ~27% of V3.2's per-token compute and ~10% of its KV cache (DeepSeek's own figures).

## Constant-size state: linear attention

Linear attention replaces the softmax over all past tokens with a running state that's updated each token, so memory doesn't grow with context. Gated DeltaNet (a forget gate plus an error-correcting "delta rule") is the 2025–2026 favourite, used in hybrids with a minority of full-attention layers (next lesson).

## FlashAttention: same maths, less memory traffic

Naive attention writes a huge tokens × tokens score matrix to slow GPU memory and reads it back. **FlashAttention** (2022; one of this app's eight papers) computes attention in tiles that stay in fast on-chip memory and never materialises the full matrix. It's *exact*, not an approximation, and it made long context practical. FlashAttention-2 and -3 improved parallelism and Hopper support; **FlashAttention-4** (March 2026) targets Blackwell, where the bottleneck moved to the exponential units in softmax, reaching up to 1,613 TFLOPs/s (speedup over Triton reported as 2.7× in one source, 2.4× in another).

## Long context: claimed is not effective

RoPE position encodings are stretched to longer contexts with methods like **YaRN** (frequency-dependent interpolation). But advertised context length isn't usable context: on the RULER benchmark many models fall well short of their claimed length, and "lost in the middle" shows evidence in the middle of a long prompt is under-used. Measure your model's effective context at your typical length.

## No consensus, and why that matters to you

As of February 2026 frontier open models disagreed: MiniMax-M2.5 used plain full attention, GLM-5 used MLA plus sparse attention, Qwen3.5 and Kimi Linear used 3:1 linear-to-full hybrids. As an application engineer you don't implement these, you **choose them when you pick a checkpoint**. Ask: how many KV heads (or is it MLA)? Is there sliding-window attention? Does my serving engine support its attention type efficiently? For long RAG prompts and many concurrent users, KV-efficient attention is worth more than a slightly better benchmark score.
`,
    facts: [
      { value: "93.3%", label: "KV-cache reduction from multi-head latent attention in DeepSeek-V2 (5.76× max throughput)", source: "arXiv 2405.04434", url: "https://arxiv.org/abs/2405.04434", caveat: "author" },
      { value: "4×", label: "Smaller KV cache from GQA in Llama 3.1 8B: 8 KV heads for 32 query heads", source: "GQA, arXiv 2305.13245", url: "https://arxiv.org/abs/2305.13245" },
      { value: "~10%", label: "DeepSeek-V4-Pro KV cache vs V3.2 at 1M context, via compressed sparse attention", source: "arXiv 2606.19348", url: "https://arxiv.org/abs/2606.19348", caveat: "author" },
    ],
    code: [
      { path: "backend/src/groundwork/config.py", what: "llm_context_window = 4096: a deliberate cap far below the model's maximum, to bound KV memory on the laptop" },
    ],
    interview: [
      { q: "Explain MHA vs MQA vs GQA vs MLA in one minute.", a: "MHA caches K and V per head. MQA shares one K/V head across all query heads: smallest cache, some quality loss. GQA shares one K/V head per group of query heads, the standard compromise (Llama 3.1 8B: 32 query, 8 KV heads). MLA caches a low-rank latent and reconstructs K/V, cutting the cache ~93% in DeepSeek-V2." },
      { q: "Does FlashAttention approximate attention?", a: "No. It computes exact attention but tiles the computation so the score matrix never leaves fast on-chip memory. The win is memory traffic, which is why it speeds up and enables long context without changing outputs." },
      { q: "A model claims a 1M-token context. Would you stuff your whole corpus into it?", a: "Not without measuring. Effective context is often far shorter than claimed (RULER), mid-context evidence is under-used, and cost and latency scale with every token on every request. RAG with a small reranked context is usually faster, cheaper and easier to cite and permission." },
    ],
    quiz: [
      { q: "Which technique reduces the KV cache by sharing K/V heads across groups of query heads?", options: ["FlashAttention", "GQA", "YaRN", "Speculative decoding"], answer: 1, why: "Grouped-query attention shares each K/V head across a group of query heads." },
      { q: "FlashAttention's speedup comes from…", options: ["Approximating softmax", "Dropping tokens", "Tiling so the score matrix stays in fast on-chip memory", "Quantizing weights"], answer: 2, why: "It's exact attention with far less memory traffic." },
      { q: "Attention sinks let windowed attention…", options: ["Remember the whole history", "Stay numerically stable over very long streams by keeping a few initial tokens", "Skip the KV cache", "Use fewer heads"], answer: 1, why: "Stable generation, not extended memory: tokens outside the window are still forgotten." },
    ],
  },
  {
    slug: "moe-ssm-hybrids", n: 0, title: "Mixture of experts, state-space and hybrid models", tagline: "Decoupling what a model knows from what each token costs",
    layers: ["model"], minutes: 11, widget: "moe-memory", widgetTitle: "Total vs active parameters: memory and decode speed for an MoE model",
    body: `
## Mixture of Experts: many parameters, few used per token

A **Mixture-of-Experts** (MoE) layer replaces one big feed-forward network with many smaller "experts" plus a tiny **router** that sends each token to the top-k experts. Total parameters (knowledge capacity) grow, but **active** parameters per token (compute) stay small.

- **Switch Transformer** (2021) routed each token to one expert, with an auxiliary loss and a "capacity factor" to keep experts evenly loaded. **Mixtral 8x7B** (2024) routed to 2 of 8.
- **Fine-grained experts with a shared expert** (DeepSeekMoE) is now the standard: many small experts, plus one expert every token always uses. **DeepSeek-V3** has 671B total / 37B active (1 shared + 256 routed experts, 8 active per token) and balanced load *without* an auxiliary loss, using a per-expert bias adjusted during training.
- Since DeepSeek-V3, essentially every frontier open model is a fine-grained MoE with ~3–6% of parameters active. DeepSeek-V4-Flash is 284B total / 13B active; Qwen3.5 is 397B / 17B.

**The serving consequence is the interview point: memory scales with *total* parameters; batch-1 decode speed scales with *active* parameters.** A "30B-A3B" model decodes roughly like a 3B dense model *if it fits in memory*. At large batch, nearly all experts are touched every step, so the advantage shrinks and multi-GPU communication (all-to-all) appears. On local hardware the common trick is to keep attention and shared layers on the GPU and offload routed experts to CPU RAM, quantizing experts harder than attention, as gpt-oss and DeepSeek-V4 do.

Load balancing is a classic interview topic: without it the router collapses onto a few experts that get all the training signal. Know the auxiliary-loss approach (Switch), the router z-loss, expert-choice routing, and DeepSeek's bias method.

## State-space models: constant memory, weaker recall

**Mamba** (2023; in this app's corpus) is a *selective state-space model*: a recurrent layer whose update depends on the input, trained in parallel but decoded with a fixed-size state, so memory doesn't grow with context and decode is fast (~5× throughput reported). **Mamba-2** showed SSMs and a form of linear attention are two views of the same thing.

The catch is provable: a fixed-size state can't remember everything, so pure SSMs are worse at **copying and exact in-context retrieval**, which is exactly what RAG needs ("quote the number from passage S3").

## Hybrids: mostly cheap layers, a few full-attention layers

The field settled on **hybrids**: mostly SSM or linear-attention layers for speed, plus a minority of full-attention layers for exact recall.

- An NVIDIA 8B hybrid with ~7% attention layers beat an equal-size Transformer by 2.65 points on average.
- **Nemotron-H** replaced ~92% of attention with Mamba-2 for up to 3× faster inference; **Nemotron Nano 2** reports up to 6× throughput on long reasoning outputs (vendor figures).
- **Qwen3-Next / Qwen3.5** use about three Gated DeltaNet layers per full-attention layer; Qwen reports 8.6× / 19× faster decoding than Qwen3-Max at 32K / 256K context. **Kimi Linear** reports 75% less KV and up to 6× decoding at 1M context. (All vendor claims; no independent matched-quality comparison was found.)

Two practical caveats: hybrid gains are largest for **long outputs and long contexts**, and small at short context and batch 1. And hybrids change serving: prefix caching must store recurrent-state checkpoints instead of per-token KV, and engine support arrived later (SGLang 1.0's "unified radix cache for hybrid models", December 2026).

## Choosing, as an application engineer

| If your workload is… | Consider | Why |
|---|---|---|
| Many concurrent users on a GPU, enough memory | Small-active MoE (e.g. 30B-A3B) | Big-model quality at small-model decode cost |
| Laptop, tight RAM | Small dense model | MoE still needs all experts in memory |
| Very long contexts or long reasoning outputs | Hybrid linear-attention model | Constant or small state, fast long decode |
| Exact quoting from retrieved text (RAG) | Make sure there is full attention somewhere | Pure SSMs are weak at copying |
`,
    facts: [
      { value: "671B / 37B", label: "DeepSeek-V3 total vs active parameters per token (1 shared + 8 of 256 routed experts)", source: "arXiv 2412.19437", url: "https://arxiv.org/abs/2412.19437" },
      { value: "~92%", label: "Attention layers replaced with Mamba-2 in Nemotron-H, for up to 3× faster inference", source: "arXiv 2504.03624", url: "https://arxiv.org/abs/2504.03624", caveat: "vendor" },
      { value: "3 : 1", label: "Gated DeltaNet (linear) to full-attention layer ratio in Qwen3.5", source: "Labonne, HF blog (Feb 2026)", url: "https://huggingface.co/blog/mlabonne/qwen35" },
    ],
    code: [
      { path: "data/corpus.yaml", what: "The Mamba paper (2312.00752) is one of the eight sources: ask the app about selective state spaces" },
    ],
    interview: [
      { q: "Why does an MoE model need lots of memory but decode fast?", a: "All experts must be resident, so memory follows total parameters; but each token only runs through the active experts, so batch-1 decode reads only the active weights. A 30B-A3B model decodes roughly like a 3B dense model if it fits in memory. At large batch most experts get touched and communication costs appear." },
      { q: "Why do modern models mix SSM or linear-attention layers with some full attention?", a: "Fixed-size recurrent state makes decode fast and memory constant, but provably limits exact copying and in-context retrieval. A minority of full-attention layers restores recall while most layers stay cheap." },
      { q: "What is load balancing in MoE and why does it matter?", a: "Keeping tokens spread across experts. Without it the router collapses onto a few experts that get all the gradient, wasting capacity and creating hot spots in serving. Methods: auxiliary balance loss and capacity factor (Switch), router z-loss, expert-choice routing, DeepSeek-V3's per-expert bias." },
    ],
    quiz: [
      { q: "For a MoE model at batch size 1, decode speed is closest to that of a dense model with…", options: ["Its total parameters", "Its active parameters", "Its number of experts", "Its embedding size"], answer: 1, why: "Only the active experts' weights are read per token." },
      { q: "Pure state-space models are weakest at…", options: ["Long outputs", "Exact copying and retrieval from the context", "Low memory use", "Fast decoding"], answer: 1, why: "A fixed-size state can't hold every detail, which is why hybrids keep some full attention." },
      { q: "Hybrid linear-attention models give the biggest speedups for…", options: ["Short prompts at batch 1", "Long contexts and long outputs", "Tokenization", "Embedding"], answer: 1, why: "Their constant-size state matters most when the sequence is long." },
    ],
  },
  {
    slug: "looped-transformers", n: 0, title: "Looped transformers: depth without parameters", tagline: "Reasoning per parameter, paid for in latency",
    layers: ["model"], minutes: 13, widget: "loop-depth", widgetTitle: "Depth without parameters: loops, compute and Huginn's measured trade-off",
    body: `
## The idea, from scratch

A normal transformer has, say, 24 different layers, each with its own weights, and every token passes through each once. A **looped** (or *recurrent-depth*) transformer has a smaller block of layers, say 6, and runs the token's representation **through the same block several times**. Six layers looped four times gives the effective depth of 24 layers with the parameters of 6.

Why would that help? Depth is roughly "how many steps of computation" the model can do per token. Parameters are roughly "how much it can store". Looping **decouples compute from parameter count**: you can buy more thinking steps without buying more memory, and even choose the number of loops at inference time.

## The lineage

| Year | Work | Key idea |
|---|---|---|
| 2018 | **Universal Transformers** | One shared block applied repeatedly, with Adaptive Computation Time deciding when to stop |
| 2023 | **Looped Transformers as Programmable Computers** | Proof that a shallow looped transformer with a scratchpad can emulate a general-purpose computer (expressivity, not a trained LM) |
| 2023 | **Looped transformers learn algorithms** | With "input injection" (feeding the input back at each loop), matched standard transformers on in-context learning using under 10% of the parameters |
| 2024 | **Relaxed Recursive Transformers** | Convert a pretrained model by tying its layers into a repeated block, relax the tying with small per-depth LoRA adapters; proposed continuous depth-wise batching |
| 2025 | **Huginn** (3.5B) | Prelude → recurrent core iterated R times from a random state → coda; trained on 800B tokens; more iterations at test time improve reasoning |
| 2025 | **Reasoning with Latent Thoughts** | A k-layer block looped L times nearly matches a kL-layer model on reasoning; T loops can simulate T steps of chain-of-thought |
| 2025 | **Mixture-of-Recursions** | A small router gives *each token* its own number of loops, with per-depth KV caching |
| 2025 | **Ouro / LoopLM** (ByteDance) | 1.4B and 2.6B looped models trained on 7.7T tokens with a learned exit; match dense models up to 12B |
| 2026 | **DeepLoop, LoopFold**, three surveys | Training stability and inference latency (below) |

## The central finding: better reasoning, not more knowledge

Results line up across studies: **looping improves how a model *uses* knowledge, not how much it *stores***.

- Saunshi et al.: a 2×12-layer looped model scored 34.3 vs 29.3 on math against an untied 24-layer model, but had *worse* perplexity (7.90 vs 7.40). Looping helps reasoning-heavy tasks more than memorisation-heavy ones.
- Ouro's controlled experiments attribute its gains to better knowledge *manipulation* (multi-hop, composition), not capacity, consistent with studies estimating about **2 bits of knowledge per parameter** whether looped or not.
- That suggests a division of labour some 2026 work explores: **MoE for knowledge, loops for reasoning**.

For a RAG engineer this is a neat fit: retrieval supplies knowledge, so a small model that reasons well over the evidence is exactly what you want.

## The catch: latency

A model with P parameters looped R times costs about **R× the compute** of a P-parameter model. It saves *weight memory*, not compute, and the loops are **sequential**: loop 2 needs loop 1's output.

- Huginn's HellaSwag score rose from 58.5% to 64.7% to 65.2% at 8, 16 and 32 iterations, while **throughput fell from 726 to 380 to 201 tokens/s**.
- Naively, the KV cache also multiplies by R (one per loop). The fixes (reuse the latest loop's K/V like Huginn, per-depth caches like Mixture-of-Recursions, or share the first loop's KV) each change what later tokens can attend to.
- Early exit doesn't automatically save time: a 2026 survey notes Ouro's released decoder still runs the remaining iterations after choosing an exit.

2026 brought systems answers: **continuous depth batching** (1.32–1.53× throughput on Ouro 1.4B), self-speculative decoding with shallow loops as the drafter, and **LoopFold** (October 2026), which runs several loop depths in parallel batches with a predictor and corrector, cutting decoding latency 46% against a 9-loop model while still improving with depth (abstract-level result). **DeepLoop** (July 2026) showed residual scaling must account for *unrolled* depth, since one shared weight receives gradients from every visit.

## Where looped models fit today

- **Good for:** memory-constrained deployment (phones, edge), reasoning per byte of weights, adjustable test-time compute *without* generating extra tokens (latent reasoning).
- **Bad for:** latency-critical serving, unless paired with adaptive depth, depth batching or parallel-loop methods.
- **Trade-off:** latent reasoning is less inspectable than a visible chain of thought, which matters for observability.
- **Reality check (Dec 2026):** no verified open looped model larger than Huginn's 3.5B, and no mainstream engine (vLLM, SGLang, llama.cpp) serves them as first-class models. Know them as a concept and research direction; don't plan a production deployment on them yet.
`,
    facts: [
      { value: "1.4B ≈ 12B", label: "Ouro looped models (1.4B/2.6B, 7.7T tokens) matching dense models up to 12B on benchmarks", source: "arXiv 2510.25741", url: "https://arxiv.org/abs/2510.25741", caveat: "author" },
      { value: "726 → 201 tok/s", label: "Huginn throughput at 8 vs 32 loop iterations: the latency price of depth", source: "Survey, arXiv 2611.35712", url: "https://arxiv.org/abs/2611.35712" },
      { value: "−46%", label: "LoopFold decoding latency vs a 9-loop vanilla looped model", source: "arXiv 2610.35556", url: "https://arxiv.org/abs/2610.35556", caveat: "abstract only" },
    ],
    code: [],
    interview: [
      { q: "What is a looped transformer and why would you want one?", a: "A transformer that runs the same block of layers several times per token, so effective depth (compute) is decoupled from parameter count (memory). It buys reasoning per parameter and lets you set the number of loops at inference, useful when memory is tight." },
      { q: "Do looped models store more knowledge?", a: "No. Studies consistently find looping improves knowledge manipulation (multi-hop, composition) but not storage, which stays around 2 bits per parameter. Saunshi et al. even saw worse perplexity with better math. That makes them a good fit with RAG, where retrieval supplies the knowledge." },
      { q: "What's the main drawback, and how is 2026 research addressing it?", a: "Latency: R loops cost about R× compute and run sequentially, and naive KV caching multiplies memory. Fixes include per-depth or shared KV caches, continuous depth batching, self-speculative decoding with shallow loops, and LoopFold's parallel loop depths (−46% decode latency vs 9 loops)." },
      { q: "Would you deploy a looped model for this RAG app today?", a: "Not yet: no verified open looped model above ~3.5B and no mainstream serving engine support. I'd track it, especially for edge deployment, and evaluate it like any other model arm once llama.cpp or vLLM serve it." },
    ],
    quiz: [
      { q: "Looping a 6-layer block 4 times gives…", options: ["24 layers' parameters and 6 layers' compute", "6 layers' parameters and roughly 24 layers' compute", "A smaller KV cache for free", "Faster decoding than a 6-layer model"], answer: 1, why: "Weights are shared across loops, so parameters stay small while compute grows with each pass." },
      { q: "Across studies, looping mainly improves…", options: ["Knowledge storage", "Reasoning and knowledge manipulation", "Tokenization", "Embedding quality"], answer: 1, why: "Capacity stays ~2 bits/parameter; multi-step reasoning improves." },
      { q: "Why don't more loops make a looped model faster?", options: ["They do", "Each loop is extra sequential computation, so latency grows", "Loops reduce memory bandwidth", "Loops skip the KV cache"], answer: 1, why: "Huginn's throughput fell from 726 to 201 tokens/s going from 8 to 32 loops." },
    ],
  },
  {
    slug: "reasoning-efficiency", n: 0, title: "Reasoning, test-time compute, multi-token prediction and diffusion", tagline: "Spending compute where it pays, and cutting sequential steps",
    layers: ["model"], minutes: 10,
    body: `
## Test-time compute: thinking costs tokens

**Reasoning models** generate (often hidden) reasoning tokens before answering. More thinking can beat a bigger model: compute-optimal test-time scaling was over 4× more efficient than best-of-N sampling, and a small model plus extra inference compute beat a 14× larger model on problems it could partly solve. But reasoning is **output-heavy**: it shifts the bottleneck from prefill to decode and KV growth, and it multiplies latency and cost.

The 2025–2026 efficiency agenda claws that back:

- **Budget forcing** (s1): end thinking by forcing the end-of-thinking token, or extend it by appending "Wait".
- **Overthinking** studies found reasoning models spending thousands of tokens on "2+3".
- **Hybrid thinking modes**: Qwen3 fused thinking and non-thinking modes in one model with a user-set budget.
- **Small distilled reasoners can fail to stop**: a 2026 study found small students distilled from Qwen3-8B often keep reasoning, so output length is both a cost and a failure mode to monitor.

**Application levers:** thinking on/off per request, a hard cap on thinking tokens, routing easy questions to non-thinking or smaller models, and monitoring output length. This app turns thinking **off** for answers: reasoning fine-tuning has been measured to degrade abstention (~24% on average in AbstentionBench), and on a CPU every hidden token costs real seconds.

## Latent reasoning

**Coconut** feeds the model's hidden state back in as the next input, reasoning in continuous "latent" space instead of words. [Looped transformers](/lab/looped-transformers) are the architectural version of the same idea. The trade-off: no token overhead or context growth, but nothing readable in your traces.

## Multi-token prediction (MTP)

Train extra output heads to predict tokens 2, 3, 4… ahead, not just the next one. Meta's 4-head MTP solved 12% more HumanEval problems at 13B and enabled up to 3× faster *self-speculative* inference. **DeepSeek-V3's MTP module is accepted 85–90% of the time for the second token, giving ~1.8× tokens/s**; V4 keeps it. MTP heads are free [speculative drafters](/lab/speculative-decoding). Check your engine actually loads them: default conversions often drop them.

## Diffusion language models

Instead of left-to-right, a diffusion LM starts from a fully masked answer and **un-masks many tokens per step**, refining in parallel.

- **LLaDA 8B** was competitive with LLaMA3 8B.
- **Mercury Coder Mini** ran at **1,109 tokens/s** on H100s, measured independently by Artificial Analysis. Later speed claims (Mercury versions, Gemini Diffusion's ~1,479 tokens/s) come from conflicting secondary sources.
- **Block diffusion** (left-to-right over blocks, diffusion within a block) restores KV caching and arbitrary length; Fast-dLLM adds approximate caching for up to 27.6× over vanilla LLaDA.

Diffusion's edge narrows at large batch and long context, since each step is a full bidirectional pass.

## The unifying view

Diffusion, MTP drafting and parallel looping all attack the same thing: **the number of sequential steps per answer**. Only speculative decoding guarantees *exactly* the same output distribution as the original model; the others change the model and need quality evals.
`,
    facts: [
      { value: ">4×", label: "Efficiency of compute-optimal test-time scaling vs best-of-N sampling", source: "arXiv 2408.03314", url: "https://arxiv.org/abs/2408.03314" },
      { value: "85–90%", label: "Acceptance rate of DeepSeek-V3's MTP draft for the second token (~1.8× tokens/s)", source: "arXiv 2412.19437", url: "https://arxiv.org/abs/2412.19437", caveat: "author" },
      { value: "1,109 tok/s", label: "Mercury Coder Mini (diffusion LM) on H100, measured by Artificial Analysis", source: "arXiv 2506.17298", url: "https://arxiv.org/abs/2506.17298" },
    ],
    code: [
      { path: "backend/src/groundwork/llm.py", what: "_thinking_kwargs(): turns thinking off per server (reasoning_effort on Ollama, enable_thinking on vLLM)" },
    ],
    interview: [
      { q: "When is a reasoning model worth it in a RAG product?", a: "For genuinely multi-step questions where accuracy matters more than latency. Otherwise thinking multiplies latency and cost, and reasoning fine-tuning has been measured to hurt abstention. I'd route: non-thinking by default, thinking with a token cap for questions a classifier or the grader flags as hard, and monitor output length." },
      { q: "What is multi-token prediction and how does it speed up inference?", a: "Extra heads trained to predict several future tokens. At inference they act as a built-in draft model for speculative decoding: DeepSeek-V3's second-token draft is accepted 85–90% of the time, giving about 1.8× tokens/s with identical outputs." },
      { q: "How do diffusion LMs differ from autoregressive ones?", a: "They un-mask many tokens per step in parallel instead of generating left to right, so they need fewer sequential steps (Mercury reached ~1,100 tokens/s on H100). The trade-offs are full bidirectional passes per step, weaker gains at large batch, and less mature tooling; block diffusion restores KV caching." },
    ],
    quiz: [
      { q: "Reasoning (thinking) models shift the bottleneck towards…", options: ["Prefill", "Decode and KV growth, because outputs get long", "Tokenization", "Retrieval"], answer: 1, why: "Thousands of generated tokens make decode the dominant cost." },
      { q: "Which approach keeps the exact output distribution of the original model?", options: ["Diffusion LMs", "Speculative decoding", "Looped models", "Budget forcing"], answer: 1, why: "Speculative decoding verifies drafts with the target model using rejection sampling." },
      { q: "Why does this app turn thinking off for answers?", options: ["Ollama can't think", "Latency on CPU and measured harm to abstention", "Thinking breaks citations", "It's required by LangGraph"], answer: 1, why: "Each hidden token costs seconds on a CPU, and reasoning fine-tuning has degraded abstention in benchmarks." },
    ],
  },
  {
    slug: "serving-engines", n: 0, title: "Serving engines: batching, paged KV and prefix caching", tagline: "How vLLM, SGLang and llama.cpp serve many users at once",
    layers: ["tool", "model"], minutes: 11, widget: "capacity", widgetTitle: "Capacity planner: users, tokens and replicas",
    body: `
## Five ideas every modern engine shares

1. **Continuous (in-flight) batching.** Old servers batched whole requests: everyone waited for the longest answer. Orca (2022) schedules at the level of single decode steps: finished sequences leave and new ones join *every step*. Reported 36.9× throughput over FasterTransformer. This is why one GPU can serve dozens of users: decode is bandwidth-bound, so extra sequences in a step are nearly free.
2. **Paged KV memory** (vLLM's PagedAttention, 2023). KV caches used to be reserved as big contiguous blocks sized for the maximum length, wasting 60–80% of memory. Paging stores KV in fixed-size blocks like an operating system's virtual memory: **waste under 4%, 2–4× throughput**.
3. **Prefix caching.** If two requests start with the same tokens (system prompt, tool list, the same document), their KV for that prefix is identical and can be reused, skipping that part of prefill. SGLang's **RadixAttention** keeps a radix tree of cached prefixes with LRU eviction: up to 6.4× on agent and multi-turn workloads. It's lossless, which makes a **byte-stable prompt prefix** one of the most valuable RAG habits.
4. **Chunked prefill.** One 30K-token prompt can stall every other user's decoding. Splitting prefill into chunks co-scheduled with ongoing decodes keeps latency smooth (Sarathi-Serve: 2.6–5.6× capacity).
5. **Prefill/decode disaggregation** (at scale). Prefill wants compute, decode wants bandwidth, so run them on different GPUs and ship the KV between them. DistServe served 7.4× more requests within SLO; Mooncake pools cluster RAM and SSD into a KV store.

Around these sit CUDA graphs (remove kernel-launch overhead at small batch) and parallelism: tensor, pipeline, expert, and data parallel attention for MoE models.

## The engines in December 2026

| Engine | Version | Notes |
|---|---|---|
| **vLLM** | v0.35.0 (8 Dec 2026) | The default GPU server. Recent: DFlash/DSpine speculative decoding, GPUDirect-Storage KV offload, several structured-output backends on one server; async scheduling on by default since early 2026 |
| **SGLang** | v1.0.0 (4 Dec 2026) | RadixAttention; HiCache (GPU → CPU → storage KV tiers), unified radix cache for hybrid models, Rust router |
| **llama.cpp** \`llama-server\` | rolling builds | CPU and consumer GPUs; parallel slots with continuous batching, speculative decoding, GBNF/JSON grammars, KV-type flags, \`--cache-reuse\` |
| **Ollama** | v0.40.26 (24 Dec 2026) | Wraps llama.cpp (bundles b13494); most new features (speculative decoding, conversation paging) are on the Apple-silicon MLX runner only |

Hugging Face archived TGI in March 2026 in favour of vLLM and SGLang. SGLang-vs-vLLM rankings flip with concurrency and model, so benchmark both on your workload.

## Sizing a deployment

1. Pick SLOs (e.g. p95 TTFT < 2 s, p95 ITL < 60 ms).
2. Load-test with realistic prompt and output lengths (\`vllm bench serve\`), sweeping concurrency.
3. Find the concurrency where goodput peaks, and set \`max_num_seqs\` and KV memory there.
4. Replicas = peak concurrent users ÷ per-replica concurrency at SLO, plus headroom.
5. Autoscale on **queue depth** (\`vllm:num_requests_waiting\`) or **KV usage** (\`vllm:kv_cache_usage_perc\`) with KEDA, never CPU; keep at least one replica warm because model loads take minutes.
6. Route with **KV/prefix-cache awareness** (llm-d, KServe, sgl-router): round-robin wastes cached prefixes and ignores wildly different request lengths.

KV offloading (LMCache, HiCache) pays only when the working set exceeds GPU memory; a third-party review found vLLM's built-in prefix cache faster when everything fits.

## In this app

On the laptop, Ollama serves one request at a time on CPU, so the eval suite's load test (1, 2 and 4 concurrent users) mostly measures *queueing*. That's the case for a GPU server with continuous batching, which the [deployment guide](/lab/scaling) sizes in Stage 2.
`,
    facts: [
      { value: "<4%", label: "KV memory waste with PagedAttention, down from 60–80%; 2–4× throughput", source: "vLLM, arXiv 2309.06180", url: "https://arxiv.org/abs/2309.06180" },
      { value: "6.4×", label: "SGLang RadixAttention speedup on agent and multi-turn workloads (prefix reuse)", source: "arXiv 2312.07104", url: "https://arxiv.org/abs/2312.07104", caveat: "author" },
      { value: "7.4×", label: "More requests served within SLO by prefill/decode disaggregation (DistServe)", source: "arXiv 2401.09670", url: "https://arxiv.org/abs/2401.09670", caveat: "author" },
    ],
    code: [
      { path: "compose.yaml", what: "The ollama profile and the OLLAMA_URL every service uses: swap it for a vLLM endpoint on a GPU host" },
      { path: "docs/SCALING.md", what: "vLLM settings, KEDA ScaledObject on queue depth, capacity formula" },
      { path: "backend/src/groundwork/evals/journeys.py", what: "run_load(): 1/2/4 concurrent users, latency and throughput per level" },
    ],
    interview: [
      { q: "What problem does PagedAttention solve?", a: "KV caches were allocated as contiguous blocks sized for the maximum sequence length, wasting 60–80% of GPU memory to fragmentation and over-reservation. Paging stores KV in fixed-size blocks allocated on demand, cutting waste below 4% and fitting 2–4× more sequences, which directly raises throughput." },
      { q: "Why is a stable prompt prefix important in a RAG app?", a: "Prefix caching reuses the KV of any identical leading tokens across requests, skipping that prefill losslessly. Put the fixed system prompt and instructions first, then retrieved chunks, then the question. Anything that varies at the start (timestamps, user names) destroys reuse." },
      { q: "How would you autoscale a vLLM deployment on Kubernetes?", a: "With KEDA on vLLM's Prometheus metrics, queue depth (num_requests_waiting) or KV-cache usage, not CPU. Keep minReplicas at 1 for interactive traffic because loading a model takes minutes, and use prefix-aware routing (llm-d, KServe) instead of round-robin." },
    ],
    quiz: [
      { q: "Continuous batching schedules work at the level of…", options: ["Whole requests", "Individual decode steps, so sequences join and leave every step", "Days", "Tokens in the prompt only"], answer: 1, why: "Iteration-level scheduling is what lets new requests join without waiting for others to finish." },
      { q: "Which change would destroy prefix-cache reuse?", options: ["Fixed system prompt first", "Putting the current timestamp at the start of every prompt", "Putting the question last", "Using the same tool list"], answer: 1, why: "Prefix caching needs identical leading tokens." },
      { q: "A GPU LLM server should autoscale on…", options: ["CPU usage", "Queue depth or KV-cache usage", "Disk usage", "Number of models"], answer: 1, why: "They directly measure waiting work and memory pressure." },
    ],
  },
  {
    slug: "speculative-decoding", n: 0, title: "Speculative and constrained decoding", tagline: "Guess cheaply, verify exactly; and never retry malformed JSON",
    layers: ["model", "tool"], minutes: 11, widget: "spec-decode", widgetTitle: "Speculative decoding calculator: acceptance rate, draft length and speedup",
    body: `
## The trick

Decode is bandwidth-bound: verifying 5 tokens in one forward pass costs about the same as generating 1. So:

1. A cheap **drafter** guesses the next γ tokens.
2. The real (**target**) model checks all γ in **one** forward pass.
3. A modified rejection-sampling rule accepts the longest correct prefix and fixes the first wrong token.

The output distribution is **exactly** the target model's: speculative decoding is lossless.

## The formula that decides everything

With acceptance rate α (probability each draft token is accepted) and draft length γ:

- **Expected tokens per target pass = (1 − α^(γ+1)) / (1 − α)**
- With draft cost ratio c (drafter time ÷ target time per token): **speedup = (1 − α^(γ+1)) / ((1 − α)(γc + 1))**

Worked example: α = 0.8, γ = 4, c = 0.05 → ~3.36 tokens per pass, **~2.8× faster**. Drop α to 0.5 and the same setup gives ~1.6×. **Acceptance rate is everything**, and it depends on how predictable your outputs are. Gains are largest at low batch (spare compute); at high concurrency the extra verification competes with batching and gains shrink or turn negative.

## Drafter families

| Drafter | How it drafts | Reported |
|---|---|---|
| Small draft model | A smaller model of the same family | Classic (Leviathan 2022, Chen 2023) |
| Medusa | Extra heads on the target + tree attention | 2.2–3.6× |
| EAGLE / EAGLE-3 | Drafts at the feature level, reusing target hidden states | up to 6.5× |
| MTP heads | The model's own multi-token-prediction heads | ~1.8× (DeepSeek-V3) |
| **DFlash** (ICML 2026) | Block-diffusion drafter drafts a whole block in parallel | up to 6.1× on Qwen3-8B (author claim) |
| **n-gram / prompt lookup** | Copies spans that already appear in the prompt; no model at all | 2–4× on document QA and summarisation |

**For RAG, n-gram drafting is the cheap win:** grounded answers copy phrases from the retrieved passages, so "guess that the next tokens continue a span from the context" is often right, at zero model cost. SuffixDecoding does similar for repetitive agent workloads.

## What actually runs on this laptop

- **Ollama:** speculative decoding exists only on its Apple-silicon (MLX) runner; the GitHub issue asking for it generally ("Enable speculative decoding", #5800) is still open as of December 2026. **No help on Windows/CPU.**
- **llama.cpp \`llama-server\`:** supports draft models (\`draft-simple\`, \`draft-eagle3\`, \`draft-mtp\`, DFlash variants for Qwen3 backbones) and draftless n-gram modes (\`ngram-cache\`, \`ngram-simple\`, \`ngram-map-k\`, \`ngram-mod\`); draft length defaults to 3. The docs publish no speedups.
- **The honest expectation here:** decode is only ~5–6 s of this app's ~44 s request (see [Where the time goes](/lab/inference-anatomy)), so even a 2× decode speedup saves a few seconds. One third-party test found draft models sped up JSON and tool calls up to 1.7× while uncached agent loops ran 6% *slower*. Measure, on your own answers.

## Constrained decoding: structure for (almost) free

Constrained decoding masks out every token that would break a format at each step: a finite-state machine for regex/JSON, a pushdown automaton for grammars. Outlines precomputes which tokens are allowed in each state; **XGrammar** prechecks most of the vocabulary at compile time and overlaps the rest with GPU work, for near-zero overhead; llguidance claims ~50 µs per mask. Ollama's \`format\` accepts a JSON schema; llama.cpp converts schemas to GBNF grammars.

Remaining costs: one-off grammar compilation (cache it), tokenisation quirks at boundaries, and a real quality effect: strict JSON output lowered reasoning accuracy in "Let Me Speak Freely?". Put a free-text reasoning field *before* the answer fields.

Constraint is also a **speed** lever: it removes retry loops caused by malformed JSON. This app's \`structured()\` helper asks for JSON mode, parses leniently (small models wrap JSON in prose), retries once, and returns \`None\` so the caller falls back to a deterministic default: the harness never crashes on bad output.
`,
    facts: [
      { value: "≈2.8×", label: "Speedup at acceptance 0.8, draft length 4, draft cost 5%; only ~1.6× at acceptance 0.5", source: "Leviathan et al., arXiv 2211.17192 (formula)", url: "https://arxiv.org/abs/2211.17192" },
      { value: "2–4×", label: "Prompt-lookup (n-gram) decoding on document QA and summarisation, no draft model", source: "prompt-lookup-decoding", url: "https://github.com/apoorvumang/prompt-lookup-decoding" },
      { value: "#5800 open", label: "Ollama's general speculative-decoding issue; support is MLX (Apple silicon) only", source: "Ollama GitHub, checked Dec 2026", url: "https://github.com/ollama/ollama/issues/5800" },
    ],
    code: [
      { path: "backend/src/groundwork/llm.py", what: "structured(): JSON mode → lenient parse → one retry → None, so callers fall back deterministically" },
      { path: "backend/src/groundwork/harness/nodes.py", what: "condense() and rewrite(): structured calls with fallbacks to the original question" },
    ],
    interview: [
      { q: "Explain speculative decoding and why it's lossless.", a: "A cheap drafter proposes several tokens; the target model scores them all in one forward pass (about the cost of one token, since decode is bandwidth-bound); modified rejection sampling accepts the longest valid prefix and corrects the first rejected token, so the output distribution is exactly the target's. Speedup depends on acceptance rate and draft cost." },
      { q: "Which speculative method would you try first for a RAG app?", a: "Draftless n-gram / prompt-lookup decoding: grounded answers copy spans from the retrieved context, so acceptance is high and there's no draft model to load. On our Windows laptop that means llama-server with an n-gram spec type, since Ollama only supports speculation on Apple silicon." },
      { q: "When does speculative decoding stop helping?", a: "When acceptance is low (unpredictable outputs), when the drafter is expensive relative to the target, or at high concurrency where verification FLOPs compete with batching. It also only speeds decode, so if prefill dominates your latency (as on our CPU), the end-to-end gain is small." },
      { q: "How do you get reliable JSON from a small local model?", a: "Constrain decoding with a JSON schema (Ollama format / GBNF / XGrammar), validate with Pydantic, re-prompt with the validation error at most twice, then fall back to a deterministic default and log the case. Put a reasoning field before answer fields to avoid the accuracy hit of strict formats." },
    ],
    quiz: [
      { q: "With α = 0.8 and γ = 4, expected tokens per target pass ≈", options: ["1", "3.4", "5", "0.8"], answer: 1, why: "(1 − 0.8⁵)/(1 − 0.8) ≈ (1 − 0.328)/0.2 ≈ 3.36." },
      { q: "Why does n-gram (prompt-lookup) drafting suit RAG?", options: ["It needs a GPU", "Grounded answers copy spans from the retrieved context, so guesses are often accepted", "It changes the model's output", "It speeds up prefill"], answer: 1, why: "High acceptance at zero draft-model cost." },
      { q: "Constrained decoding speeds up a pipeline mainly by…", options: ["Making each token faster", "Removing retries caused by malformed output", "Shortening prompts", "Batching"], answer: 1, why: "Valid structure on the first try means no regeneration loop." },
    ],
  },
  {
    slug: "rag-pipeline-speed", n: 0, title: "Making the RAG pipeline fast", tagline: "In RAG, prefill of retrieved context sets the clock",
    layers: ["tool", "guide", "model"], minutes: 11, widget: "latency-budget", widgetTitle: "RAG latency budget: where the seconds go, from top-k to first token",
    body: `
## Where a RAG request spends its time

Time to first token in RAG is dominated by **prefill over the retrieved context**. So the levers rank roughly: **send fewer and better tokens → reuse KV → parallelise and stream → make the reranker cheaper → tune the vector index**. Conveniently, the speed levers and the quality levers mostly point the same way.

## 1. Fewer, better tokens

More context is not more accuracy. Adding retrieved documents degraded accuracy by up to 20% with position held constant, and going from 1 to 5 documents raised recall of *misleading* content from 21.3% to 44.8% (earlier project research). **"Retrieve wide, rerank, pass few"** is both the speed lever and the robustness lever.

- Retrieve ~30 candidates (cheap), rerank, pass the top 3–5 (expensive tokens).
- Keep chunks at ~200–400 tokens, dedupe near-duplicates, cap the context with a token budget.
- Trim the system prompt and summarise long chat history instead of replaying it.
- When you shrink k, re-check Hit@k: recall is what you trade.

This app: 30 candidates → hybrid RRF → rerank → keep passages above a relevance threshold → top 5 → stop at a **1,700-token context budget**. At ~50 prefill tokens/s on this CPU, each 100 tokens cut saves ~2 s of TTFT.

## 2. Reuse KV instead of recomputing it

- **Prefix caching** (lossless): fixed system prompt first, then chunks, then the question. On llama.cpp, \`--cache-reuse\` reuses matching prefix chunks.
- **Chunk-KV reuse** (research frontier, changes the computation): RAGCache caches retrieved documents' KV (up to 4× lower TTFT); **CacheBlend** reuses each chunk's KV wherever it appears and recomputes a small fraction of tokens to restore cross-attention (2.2–3.3× lower TTFT, reported without quality loss); TurboRAG precomputes chunk KV offline and fine-tunes the model to accept it (up to 9.4×). Neither llama.cpp nor Ollama supports non-prefix blending, and all of these need faithfulness evals before production.

## 3. Compress the prompt

LongLLMLingua reported up to 17.1% higher accuracy with ~4× fewer tokens on NaturalQuestions; LLMLingua-2 compresses 2–5× for 1.6–2.9× end-to-end speedup; RECOMP compresses to as little as 6% and can return nothing when documents are irrelevant. On a CPU, the compressor's own cost must be smaller than the prefill it saves, so try this only if contexts stay long *after* reranking.

## 4. Remove LLM calls over the context

Every extra LLM call that reads the retrieved passages pays prefill again. This app already avoids the common one: relevance grading is a reranker score threshold, not an LLM grader. Remaining calls: condensing follow-ups (only when there's history), one rewrite (only on failure), generation, and at most one regeneration (only if verification fails). Distilling any remaining LLM decision into a small classifier is the next step (see [Compression](/lab/compression)).

## 5. Parallelise and stream

- Run the input guard in parallel with retrieval (they don't depend on each other); abort if the guard blocks.
- **Stream tokens** to the UI: zero compute saved, huge perceived gain. This app streams over Server-Sent Events.
- Batch guard and grounding checks over chunks instead of one call each.

## 6. Cheaper reranking

Cross-encoders are accurate but read every (question, passage) pair. Options: a smaller reranker (jina-turbo scores 30 passages in 0.66 s here vs 3.57 s for bge-v2-m3), fewer candidates, int8 ONNX builds, or **late interaction** (ColBERT) which is about two orders of magnitude faster than cross-encoders at competitive quality.

## 7. Vector search: rarely the bottleneck

HNSW's \`M\` and \`ef\` trade memory and latency against recall. Qdrant's scalar int8 quantization gives 4× compression with usually under 1% error; binary quantization gives 32× and up to 40× speed but needs oversampling plus rescoring and degrades badly on low-dimensional embeddings (512-d vectors reached only 53–55% accuracy without rescoring). Matryoshka embeddings allow "search with truncated vectors, rescore with full ones". At thousands to hundreds of thousands of chunks, defaults search in milliseconds. Here retrieval takes **0.47 s against ~29 s of TTFT**: tuning it is wasted effort.

## 8. Caching above the model

Four distinct caches: **response** (exact or semantic), **retrieval** (query → chunk IDs), **embedding**, and the engine's **KV/prefix cache** (lossless; always on). Semantic answer caches are risky: correct and wrong hits have overlapping similarity scores, and one banking-FAQ benchmark saw false-positive rates up to 99% at a 0.7 threshold. Use an **exact** cache keyed by user permissions *and* index version first; add a semantic cache only with a high threshold, negation and entity guards, and a tracked wrong-hit rate.
`,
    facts: [
      { value: "0.47 s vs 29 s", label: "This app: retrieval time vs time to first token. Optimise prefill, not the vector index", source: "Measured in this project", url: "https://qdrant.tech/documentation/guides/quantization/" },
      { value: "2.2–3.3×", label: "Lower TTFT from CacheBlend's chunk-KV reuse in RAG", source: "arXiv 2405.16444", url: "https://arxiv.org/abs/2405.16444", caveat: "author" },
      { value: "21% → 45%", label: "Recall of misleading content going from 1 to 5 retrieved documents", source: "Earlier project research", url: "https://arxiv.org/abs/2307.03172", caveat: "prior research" },
    ],
    code: [
      { path: "backend/src/groundwork/harness/nodes.py", what: "grade(): relevance threshold, top-k and the 1,700-token context budget" },
      { path: "backend/src/groundwork/harness/prompts.py", what: "ANSWER_SYSTEM then ANSWER_USER (sources, then question): fixed prefix first" },
      { path: "backend/src/groundwork/api/routes_chat.py", what: "Server-Sent Events streaming of tokens to the UI" },
      { path: "backend/src/groundwork/retrieval/store.py", what: "Hybrid dense + BM25 search with RRF in Qdrant" },
    ],
    interview: [
      { q: "Your RAG TTFT is 30 s on CPU. What do you do, in order?", a: "Measure the split (load vs prefill vs decode, prompt tokens). If prefill dominates: cut context tokens (rerank, smaller k, token budget, trim history), make the prefix byte-stable for caching, remove LLM calls that re-read the context, run guards in parallel with retrieval, and stream. Only then look at model size/quantization and decode tricks." },
      { q: "Why is semantic caching dangerous for a document assistant?", a: "Similar-looking questions can need different answers (negations, different entities, different permissions), and correct and incorrect hits have overlapping similarity scores. Start with an exact cache keyed by ACL scope and index version; add semantic caching only with a high threshold, entity/negation guards and a monitored wrong-hit rate." },
      { q: "Would you tune HNSW parameters to speed up this app?", a: "No: retrieval takes 0.47 s against ~29 s of time to first token. At this scale vector search isn't the bottleneck; prefill of retrieved context is." },
    ],
    quiz: [
      { q: "Which single lever usually speeds RAG most on a CPU?", options: ["HNSW ef tuning", "Passing fewer, better context tokens to the model", "Binary vector quantization", "A bigger embedding model"], answer: 1, why: "Prefill time grows with prompt tokens and dominates TTFT." },
      { q: "Which cache is lossless and should always be on?", options: ["Semantic answer cache", "The engine's prefix/KV cache", "Retrieval cache without version keys", "Browser cache"], answer: 1, why: "Identical prefixes produce identical KV; reuse changes nothing about the output." },
      { q: "Retrieving more documents than needed tends to…", options: ["Always improve accuracy", "Add latency and raise exposure to misleading content", "Reduce prompt size", "Speed up decode"], answer: 1, why: "More context means more prefill and more distractors." },
    ],
  },
  {
    slug: "tuning-playbook", n: 0, title: "The tuning playbook: which lever, in what order", tagline: "From model to architecture to tools, ranked by where the time actually goes",
    layers: ["model", "tool", "guide", "sensor"], minutes: 12,
    body: `
## The lever map

| Level | Levers | When you choose it |
|---|---|---|
| **Model** | Size, dense vs MoE, quantization level, thinking on/off, MTP heads | Picking a checkpoint |
| **Architecture** | GQA/MLA, sliding-window, sparse or hybrid attention | Picking a checkpoint (you don't build these) |
| **Engine** | Continuous batching, paged and prefix KV, chunked prefill, speculative and constrained decoding, KV quantization | Configuring the server |
| **System** | Routing and cascades, caching, autoscaling, disaggregation | Deploying |
| **Pipeline** | Chunking, top-k, reranker, compression, stage parallelism, streaming | Designing the RAG flow |
| **Harness** | Validation, bounded loops, retries, fallbacks, guards, checkpoints | Making it robust |

The right order depends on your hardware, so there are two rankings.

## Rule zero: measure, then change one thing

Every lever is an experiment: state the hypothesis, change one thing, run the same eval set, compare with a **paired** test, and check latency *and* quality. "It felt faster" and "MRR went up" are not results; "p50 TTFT fell from 29 s to 18 s with key-fact accuracy unchanged (paired CI includes 0)" is.

## On a CPU laptop (Ollama / llama.cpp)

Prefill of retrieved context dominates, so:

| # | Lever | Why |
|---|---|---|
| 1 | Split TTFT into load / prefill / decode per request; log prompt tokens | Tells you which levers below matter |
| 2 | Keep the model resident (keep-alive, one model loaded) | Removes multi-second reloads if they're happening |
| 3 | Cut prompt tokens: rerank, top 3–5, 200–400-token chunks, trim system prompt and history | Prefill is linear in tokens: the biggest lever |
| 4 | Byte-stable prefix (\`--cache-reuse\` on llama-server) | Lossless reuse of the repeated part |
| 5 | Remove LLM calls over the context; distil decisions into classifiers | Each avoided call saves seconds of prefill |
| 6 | Thinking off, hard max-tokens cap | Large if thinking was on |
| 7 | Model and quantization: Q4_K_M + imatrix or vendor QAT; compare sizes, or a small-active MoE that fits RAM | Speeds both phases; re-run quality evals |
| 8 | Constrained JSON output | Removes malformed-output retries |
| 9 | Input guard in parallel with retrieval; smaller guard model | 1–2 s off the critical path |
| 10 | Stream tokens | Perceived latency |
| 11 | n-gram speculation on llama-server (not Ollama) | Helps quote-heavy answers; decode is the small slice here |
| 12 | Exact response cache keyed by index version | Instant repeats |

**Skip on a CPU:** FP8/FP4, 2:4 sparsity, disaggregation, KV offload tiers, EAGLE-class drafters (they need GPU tensor cores or compete for the same cores), vector-index tuning, looped and diffusion models (no mainstream engine support).

## On GPU servers (vLLM / SGLang)

Prefill is fast; concurrency is the game:

| # | Lever |
|---|---|
| 1 | SLO-driven load testing to set \`max_num_seqs\`, KV memory and replicas by **goodput** |
| 2 | Prefix caching / RadixAttention with a byte-stable prefix, plus prefix-aware routing across replicas |
| 3 | Architecture-aware model choice: small-active MoE, GQA/MLA or hybrid attention for long context |
| 4 | Quantization by hardware: FP8 on Ada/Hopper, NVFP4 on Blackwell, AWQ/GPTQ (Marlin) on Ampere; calibrated FP8 KV cache |
| 5 | Speculative decoding: MTP heads if present, EAGLE-3 or DFlash, n-gram for RAG; tune or disable at high concurrency |
| 6 | Structured outputs via XGrammar |
| 7 | Keep async scheduling and CUDA graphs on; chunked prefill for mixed prompt lengths |
| 8 | Multi-LoRA serving for per-task adapters |
| 9 | Autoscale on queue depth with KEDA, minReplicas 1 |
| 10 | KV offload and P/D disaggregation only when the working set exceeds GPU memory or at multi-node scale |

## Robustness levers (both tiers)

Speed without robustness just produces wrong answers faster. Ranked by how much failure they remove:

1. **Abstention and citation validation as graph structure** (small models answered 41.6% of misleading-context questions even when told to abstain).
2. **Constrain → validate → repair (max 2) → fallback** for every structured call.
3. **Bound every loop**: recursion limit, per-node timeouts, no-progress detection, token budget.
4. **Retry only transient failures** with backoff and jitter; never retry a validation error unchanged.
5. **Durable state** where resumes matter (checkpointers).
6. **Cache deterministic nodes** keyed by query plus index version.
7. **Fallback chain**: primary model → smaller model → cached answer → "I don't know".
8. **Calibrated guards plus structural injection defences.**
9. **Typed human-in-the-loop** for side effects.
10. **Sensors in the loop**: trace IDs, config hash on every trace, validated judges, pass^k.

The [Harness Engineering](/lab/robustness) course covers these in depth.

## The interview close

"How do you make it faster?" is answered with **where the time goes**, a ranked list of levers for *that* hardware, and **how you'd prove each one worked**: paired evals for quality, goodput and cost per successful answer for efficiency. And every lever encodes an assumption about today's models, so re-test and remove levers as models improve.
`,
    facts: [
      { value: "~25 of 29 s", label: "Estimated share of this app's TTFT spent on prompt processing on CPU (decode ≈ 5–6 s)", source: "Derived from project stage medians", url: "https://github.com/ggml-org/llama.cpp/tree/master/tools/llama-bench", caveat: "estimate" },
      { value: "41.6%", label: "Misleading-context questions answered by 3.8–8B models despite explicit abstention prompts", source: "Earlier project research", url: "https://arxiv.org/abs/2307.03172", caveat: "prior research" },
      { value: "1 lever at a time", label: "Change one thing, rerun the same eval set, compare paired", source: "This project's eval harness", url: "https://arxiv.org/abs/2411.00640" },
    ],
    code: [
      { path: "backend/src/groundwork/harness/config.py", what: "Every lever as a per-request switch, with presets (closed_book, naive, retrieval, full, fast)" },
      { path: "backend/src/groundwork/evals/runner.py", what: "E2E_CONFIGS: each lever as a named experiment arm, compared with paired statistics" },
      { path: "docs/SCALING.md", what: "The GPU-tier settings: vLLM flags, KEDA, capacity formula" },
    ],
    interview: [
      { q: "Walk me through how you'd halve latency of this RAG system.", a: "First measure where time goes: here ~44 s end to end, ~29 s TTFT, mostly prefill of ~1.7k context tokens on CPU. So: keep the model warm, cut context tokens (top 3, tighter budget), make the prefix stable for caching, parallelise the input guard with retrieval, stream, and consider a smaller or better-quantized model, each checked with paired evals so quality doesn't silently drop." },
      { q: "Which optimisations would you NOT do on a laptop, and why?", a: "FP8/FP4 and 2:4 sparsity (need GPU tensor cores), EAGLE-style drafters (compete with the target for the same CPU cores), disaggregation and KV offload (multi-GPU techniques), vector-index tuning (retrieval is 0.47 s), and looped or diffusion models (no mainstream engine support yet)." },
      { q: "How do you prove an optimisation didn't hurt quality?", a: "Run the same frozen eval set before and after, compare per question with a paired bootstrap CI and McNemar on pass/fail, and report latency percentiles alongside. If the CI on the quality difference includes zero and latency improved, ship; if not, the trade-off is explicit." },
    ],
    quiz: [
      { q: "On this CPU laptop, which lever should come before speculative decoding?", options: ["FP8 quantization", "Cutting retrieved context tokens", "Disaggregated serving", "Binary vector quantization"], answer: 1, why: "Prefill dominates TTFT here; speculative decoding only attacks the smaller decode slice." },
      { q: "On a GPU server, the first step should be…", options: ["Writing custom kernels", "SLO-driven load testing to size batching and replicas by goodput", "Pruning the model", "Turning off prefix caching"], answer: 1, why: "Concurrency settings determine most of the efficiency on GPUs." },
      { q: "Which is a robustness lever rather than a speed lever?", options: ["Prefix caching", "Constrain → validate → repair → fallback for structured outputs", "Chunked prefill", "FP8 KV cache"], answer: 1, why: "It prevents malformed outputs from breaking the pipeline (and incidentally saves retries)." },
    ],
  },
];
