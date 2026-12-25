import type { Lesson } from "./lessons";

// Foundations lessons (tokens, transformer block, positions, embeddings) and the agent-harness runtime lesson.
// Claims cite the original papers; architecture numbers come from published model configs.

export const FOUNDATION_LESSONS: Lesson[] = [
  {
    slug: "transformer-foundations", n: 0, title: "Transformers from scratch: tokens, embeddings, attention", tagline: "What actually happens between your text and the next token",
    layers: ["model"], minutes: 14, widget: "tokenizer", widgetTitle: "The app's real tokenizer: see how text becomes token ids",
    body: `
## Step 1: text becomes tokens

A model never sees characters or words. A **tokenizer** splits text into **tokens** (subword pieces) and maps each one to an integer **id** from a fixed **vocabulary**. Modern LLMs use **byte-pair encoding (BPE)** or close relatives: start from bytes or characters, then repeatedly merge the most frequent adjacent pair into a new symbol until the vocabulary reaches its target size (Sennrich et al., 2016). Common words become one token; rare words split into pieces ("unbelievably" → "un", "believ", "ably"); byte-level BPE (GPT-2 onwards) can encode *any* string, so nothing is ever "unknown".

Why an engineer cares:

- **Everything is priced and limited in tokens**: context windows, latency (prefill time grows with prompt tokens), cost, chunk sizes. English averages roughly 4 characters per token; code, numbers and many non-English languages fragment more. Try them in the widget.
- **Token boundaries cause odd failures**: counting letters, arithmetic on long numbers, and leading spaces (" The" and "The" are different tokens).
- **Tokenizers are model-specific.** This app counts chunk sizes with the Qwen3 tokenizer, the same family as its models; counting with a different tokenizer would make every token budget wrong.

## Step 2: ids become vectors (the embedding table)

The model holds an **embedding matrix** of shape vocabulary × d_model (e.g. 128,256 × 4,096 for Llama 3.1 8B). Each token id simply **looks up its row**: a learned vector of d_model numbers. Similar tokens end up with similar vectors because training pushes them that way. These are *token* embeddings; sentence embeddings for retrieval are a different thing built on top (see [Vector embeddings](/lab/vector-embeddings)).

## Step 3: the transformer block, repeated N times

The sequence of vectors flows through a stack of identical **blocks** (32 in Llama 3.1 8B). Each block has two sub-layers, each wrapped in a **residual connection** (add the input back) and preceded by a **normalisation** (RMSNorm in modern models; "pre-norm"):

**Self-attention: tokens exchange information.** Each position produces three vectors by multiplying its input by learned matrices: a **query** (what am I looking for?), a **key** (what do I contain?) and a **value** (what do I pass on?). Attention scores are query · key for every pair of positions, scaled and turned into weights with softmax; each position's output is the weighted sum of values:

**Attention(Q, K, V) = softmax(Q·Kᵀ / √d_k) · V**

- **Multi-head**: run this in parallel with several smaller heads (32 in Llama 3.1 8B), each free to track a different relationship, then concatenate.
- **Causal mask**: in a decoder-only LLM, a token may attend only to itself and earlier tokens, which is what makes next-token prediction (and the KV cache) work.
- Cost grows with the **square** of sequence length, which is why long context is expensive and why [FlashAttention and its successors](/lab/efficient-attention) matter.

**MLP (feed-forward): each token is transformed on its own.** Two or three large matrices with a nonlinearity (SwiGLU in Llama and Qwen), usually 3–4× wider than d_model. Most parameters live here, and it's where much "knowledge" is thought to be stored.

## Step 4: vectors become the next token

After the last block, a final norm and the **unembedding** (output) matrix turn the last position's vector into one score (**logit**) per vocabulary entry. Softmax makes them probabilities; a **sampling** rule (greedy, temperature, top-p) picks the next token ([LLMs & generation](/lab/llm-generation)). The token is appended and the loop repeats, reusing cached keys and values for earlier positions.

## Where the parameters are: a worked example

Llama 3.1 8B (from its config.json: d_model 4,096, 32 layers, 32 query heads and 8 key/value heads of size 128, MLP width 14,336, vocabulary 128,256):

| Part | Formula | Parameters |
|---|---|---|
| Attention per layer | Q and O: 2 × 4096²; K and V: 2 × 4096 × 1024 | ~41.9M |
| MLP per layer | 3 × 4096 × 14336 (gate, up, down) | ~176.2M |
| All 32 layers | 32 × ~218M | ~6.98B |
| Input embedding + output matrix | 2 × 128,256 × 4,096 (untied) | ~1.05B |
| **Total** | | **≈ 8.03B** |

So the MLPs hold about 81% of each layer's weights (about 70% of the whole model), which is also why [LoRA](/lab/peft-lora) works best when it targets the MLP layers too.

## One thing attention lacks: order

Self-attention treats its inputs as a *set*: shuffle the tokens and each one computes the same scores. "Dog bites man" and "man bites dog" would look identical. Position information has to be injected, which is the next lesson.

## Ask the app

"Attention Is All You Need" is one of this notebook's eight papers. Ask it why the dot products are scaled by √d_k, or how many layers and heads the base model used, and check the citations.
`,
    facts: [
      { value: "≈ 8.03B", label: "Llama 3.1 8B parameter count rebuilt from its config: ~70% of it in the MLP layers", source: "Llama 3.1 8B config.json", url: "https://huggingface.co/meta-llama/Llama-3.1-8B/blob/main/config.json" },
      { value: "softmax(QKᵀ/√dₖ)V", label: "Scaled dot-product attention, from the original Transformer paper (in this notebook)", source: "arXiv 1706.03762", url: "https://arxiv.org/abs/1706.03762" },
      { value: "BPE", label: "Byte-pair encoding: merge frequent symbol pairs into subword tokens", source: "Sennrich et al., arXiv 1508.07909", url: "https://arxiv.org/abs/1508.07909" },
    ],
    code: [
      { path: "backend/src/groundwork/api/routes_lab.py", what: "/api/lab/tokenize: the widget's live tokenizer endpoint" },
      { path: "backend/src/groundwork/config.py", what: "chunk_tokenizer: the tokenizer used to count chunk and budget tokens" },
    ],
    interview: [
      { q: "Walk me through what happens to a prompt inside an LLM.", a: "Tokenize into subword ids; look up each id in the embedding table; pass the vectors through N blocks of (norm → causal multi-head self-attention → residual) and (norm → MLP → residual), with position information applied (RoPE on queries and keys in modern models); project the last position through the unembedding matrix to logits; sample the next token; append and repeat with a KV cache." },
      { q: "Why scale attention scores by √d_k?", a: "Dot products of random d_k-dimensional vectors grow in magnitude with √d_k; large logits push softmax into saturated regions with tiny gradients. Scaling keeps the scores' variance around 1." },
      { q: "Where do most of a transformer's parameters live?", a: "In the MLP (feed-forward) layers: for Llama 3.1 8B about 176M of ≈218M per layer (≈70% of the whole model), with attention most of the rest and ~1B in the embedding and output matrices." },
    ],
    quiz: [
      { q: "What does the model actually receive as input?", options: ["Characters", "Words", "Integer token ids looked up in an embedding table", "Sentences"], answer: 2, why: "The tokenizer produces ids; the embedding table turns each id into a vector." },
      { q: "The causal mask in a decoder LLM ensures…", options: ["Tokens only attend to earlier positions (and themselves)", "Attention is faster", "Tokens attend to future positions", "No softmax is needed"], answer: 0, why: "It's what makes next-token prediction and KV caching valid." },
      { q: "Without positional information, self-attention treats the input as…", options: ["A sequence", "A set: order is invisible", "A tree", "A graph of sentences"], answer: 1, why: "Attention scores don't depend on order, so positions must be injected." },
    ],
  },
  {
    slug: "positional-encodings", n: 0, title: "Positional encodings: sinusoidal, learned, RoPE, ALiBi and long context", tagline: "Teaching a set-based model about order",
    layers: ["model"], minutes: 12, widget: "positional", widgetTitle: "RoPE rotations and sinusoidal encodings, interactive",
    body: `
## The problem

[Self-attention](/lab/transformer-foundations) can't tell token order. Every positional method answers one question: **how do we tell attention where each token is, so it generalises to positions and lengths it wasn't trained on?**

## Absolute positions (2017–2020)

- **Sinusoidal** (the original Transformer): add to each token embedding a fixed vector of sines and cosines at geometrically spaced frequencies. Fast dimensions change every token, slow ones over thousands, so each position gets a unique pattern (the widget's heat map). Relative offsets are linear functions of these vectors, which the authors hoped would extrapolate.
- **Learned absolute** (BERT, GPT-2): a trainable vector per position, up to a fixed maximum (512 or 1,024). Simple, but there is literally no vector for position 1,025.

Both add position once, at the input, and both extrapolate poorly past the training length.

## Relative positions

What usually matters is *how far apart* two tokens are, not their absolute indices. Shaw et al. (2018) added learned relative-distance terms inside attention; **T5** adds a learned bias per (bucketed) distance to the attention scores.

## RoPE: rotary position embedding (the modern default)

RoPE (Su et al., RoFormer) is used by Llama, Qwen, Mistral and DeepSeek. Instead of adding a vector, it **rotates** the query and key inside every attention layer:

1. Split the head's dimensions into pairs; give pair i a frequency θᵢ = 10000^(−2i/d).
2. At position m, rotate each query pair by angle m·θᵢ; at position n, rotate each key pair by n·θᵢ.
3. Because rotating both and taking a dot product only sees the *difference* of angles, **the attention score depends on m − n only**: relative position for free, with no extra parameters.

Two properties fall out, both in the widget: **shift invariance** (move both tokens by 10 and the score is unchanged), and a **long-term decay** (the score between similar vectors tends to shrink as distance grows). Values are never rotated, only queries and keys. DeepSeek's MLA keeps a small "decoupled" set of RoPE dimensions because rotation doesn't commute with its compression.

## ALiBi: a distance penalty

ALiBi (Press et al., "Train Short, Test Long") uses no position vectors at all: it subtracts **slope × distance** from each attention score, with a different fixed slope per head. Nearby tokens are favoured. Its paper reports a 1.3B model trained on 1,024-token sequences matching, at 2,048 tokens, a sinusoidal model trained on 2,048, while training 11% faster and using 11% less memory.

## Extending context: stretching RoPE

A RoPE model trained on 8K tokens sees unfamiliar rotation angles beyond 8K. Fixes, roughly in historical order:

| Method | Idea |
|---|---|
| **Position Interpolation** (Chen et al., 2023) | Squeeze positions so 32K maps into the trained range; fine-tune briefly (LLaMA reached 32,768 tokens within ~1,000 steps) |
| **NTK-aware scaling** (community, 2023) | Change the RoPE base so high frequencies (local order) are preserved while low ones stretch |
| **YaRN** (Peng et al., 2023) | Frequency-dependent interpolation plus an attention temperature; reported ~10× fewer tokens and 2.5× fewer steps than earlier methods, extending Llama 2 to 128K |
| **LongRoPE** (2024) | Searched, non-uniform rescaling; reported 2M+ token windows |

You meet these as \`rope_scaling\` in a model's config.json: Llama 3.1 ships with a "llama3" scaling (factor 8 over an 8,192-token original), and Qwen model cards describe enabling YaRN to go beyond their native window. **The serving engine must apply exactly the scaling the model was trained with**; a mismatch silently degrades long inputs.

## NoPE and interleaving

Decoder-only models can learn order from the causal mask alone ("NoPE"; Kazemnejad et al., 2023), and some recent designs interleave layers with and without RoPE (Meta described Llama 4's "iRoPE" this way) to improve length generalisation.

## What it means for a RAG engineer

- **Claimed context isn't effective context.** Stretched positions and "lost in the middle" mean long prompts are used unevenly. Measure at your length (RULER-style), and prefer short, reranked context.
- **Check \`max_position_embeddings\` and \`rope_scaling\`** before raising a context window, and re-run evals after.
- This app caps the window at 4,096 tokens, inside every model's native range, so no scaling is involved.
`,
    facts: [
      { value: "m − n", label: "RoPE: rotated query·key depends only on the relative position, with no extra parameters", source: "RoFormer, arXiv 2104.09864", url: "https://arxiv.org/abs/2104.09864" },
      { value: "1,024 → 2,048", label: "ALiBi model trained on 1,024 tokens matched a sinusoidal model trained on 2,048, at 2,048", source: "Press et al., arXiv 2108.12409", url: "https://arxiv.org/abs/2108.12409" },
      { value: "128K", label: "Llama 2 extended to 128K context with YaRN's frequency-dependent RoPE scaling", source: "arXiv 2309.00071", url: "https://arxiv.org/abs/2309.00071" },
    ],
    code: [
      { path: "backend/src/groundwork/config.py", what: "llm_context_window = 4096: inside the native range, so no RoPE scaling is needed" },
    ],
    interview: [
      { q: "Explain RoPE.", a: "Split query and key dimensions into pairs and rotate each pair by an angle proportional to position, with a different frequency per pair. The dot product of a rotated query and key depends only on their position difference, so attention gets relative position for free, applied in every layer, with no learned parameters." },
      { q: "How do models extend context beyond training length?", a: "By rescaling RoPE so longer positions map onto familiar angles: position interpolation, NTK-aware base changes, YaRN's frequency-dependent scaling, LongRoPE's searched factors, usually plus brief fine-tuning. It appears as rope_scaling in config.json, and the serving engine must match it." },
      { q: "RoPE vs ALiBi?", a: "RoPE rotates queries and keys so scores depend on relative position; ALiBi adds a fixed per-head linear penalty on distance to attention scores, with no position vectors. ALiBi was designed for train-short-test-long extrapolation; RoPE became the default and is extended with scaling methods." },
    ],
    quiz: [
      { q: "Where is RoPE applied?", options: ["Added to token embeddings once", "As rotations of queries and keys in every attention layer", "To the values only", "In the tokenizer"], answer: 1, why: "Values are not rotated; rotation of q and k makes scores relative." },
      { q: "What is a weakness of learned absolute position embeddings?", options: ["Too slow", "No vector exists beyond the maximum trained position", "They need GPUs", "They're relative"], answer: 1, why: "There's no row for position max+1." },
      { q: "If you serve a model with a different rope_scaling than it was trained with…", options: ["Nothing happens", "Long inputs silently degrade", "It refuses to load", "It becomes faster"], answer: 1, why: "Angles no longer match training, so attention patterns break at length." },
    ],
  },
  {
    slug: "vector-embeddings", n: 0, title: "Vector embeddings in depth", tagline: "How a sentence becomes a point in space, and how to trust that space",
    layers: ["tool", "model"], minutes: 13, widget: "embed-lab", widgetTitle: "Embeddings lab: the app's embedder, similarity metrics, truncation and quantization",
    body: `
## From token vectors to one vector per text

A transformer outputs one contextual vector per token. An **embedding model** turns a whole text into **one fixed-size vector** so texts can be compared by geometry. It pools the token vectors:

- **Mean pooling**: average all token vectors (Sentence-BERT style encoders).
- **[CLS] pooling**: use a special first token's vector (BERT-style).
- **Last-token pooling**: decoder-based embedders (E5-Mistral, Qwen3-Embedding) use the final token's vector, since in a causal model only the last position has seen the whole text.

Then the vector is usually **L2-normalised** to length 1.

## How embedders learn "similar"

**Contrastive learning**: show the model a query and a passage that answers it (a *positive*), plus many that don't (*negatives*), and train it so the positive scores higher. The standard loss is **InfoNCE**, softmax over similarities with a temperature; the sentence-transformers name for the in-batch version is **MultipleNegativesRankingLoss**: every other passage in the batch serves as a negative, so bigger batches give more negatives for free.

The recipe that produced today's strong embedders (DPR, E5, GTE, BGE, Qwen3-Embedding):

1. **Weakly supervised pre-training** on huge numbers of naturally paired texts (title–body, question–answer).
2. **Fine-tuning** on curated retrieval data with **hard negatives**: passages that look relevant but aren't, mined with an earlier model. Filter them, since some "negatives" are actually relevant (false negatives).
3. **Instructions**: modern embedders take a task instruction on the *query* side ("Given a question, retrieve passages that answer it"), because queries and documents are different kinds of text. This app prepends such an instruction to queries only.

## Measuring closeness

| Metric | Formula | Notes |
|---|---|---|
| Cosine similarity | a·b ÷ (‖a‖‖b‖) | Angle only; the default |
| Dot product | a·b | Equals cosine when vectors are unit length |
| Euclidean (L2) | ‖a − b‖ | For unit vectors, ‖a−b‖² = 2 − 2·cos, so same ranking |

Use the metric the model was trained with (its card says), and normalise consistently. Absolute scores aren't comparable across models: 0.6 can be "very similar" for one model and "unrelated" for another. That's why this app thresholds on the *reranker's* score, not raw cosine.

## Dimensions, storage and Matryoshka

A 1,024-dimension float32 vector takes 4 KB: one million chunks is ~4 GB of vectors before index overhead. Three levers:

- **Matryoshka Representation Learning** (Kusupati et al.) trains the embedding so its *first* 64, 128, 256… dimensions are themselves good embeddings: truncate and re-normalise. The paper reports up to 14× smaller embeddings at the same accuracy and up to 14× real-world retrieval speed-ups. Truncating an embedder **not** trained this way degrades quickly.
- **Scalar (int8) quantization**: 4× smaller, usually under 1% retrieval loss (Qdrant's figures).
- **Binary quantization**: keep only each dimension's sign, 32× smaller with very fast Hamming distance. It needs oversampling plus rescoring with full vectors, and works poorly for low-dimensional models.

The common production pattern: **search with small or quantized vectors, rescore the top candidates with full ones.** Try all three in the widget and watch whether nearest neighbours change.

## Beyond one vector per text

- **Sparse retrieval**: BM25 (exact terms, IDs, numbers) and learned sparse models like SPLADE. This app fuses BM25 with dense search ([Hybrid search](/lab/hybrid-rrf)).
- **Multi-vector / late interaction**: ColBERT keeps one vector per token and scores with MaxSim: more precise, more storage. ColPali applies it to page *images*, skipping OCR for visually rich documents.
- **Cross-encoders** read query and passage *together*: far more accurate, too slow for a whole corpus, so they rerank a shortlist ([Reranking](/lab/reranking)).

## Choosing and trusting an embedder

- **Shortlist from MTEB/MMTEB, decide on your own data**: leaderboard rank often fails to transfer, and benchmark overlap with training data inflates scores. Measure Hit@k, MRR and nDCG on span-labelled questions from your corpus, as this app's eval suite does.
- **Max input length**: text beyond it is truncated silently. Keep chunks well inside it.
- **Known weaknesses**: negation ("does *not* support"), exact numbers and identifiers, rare jargon: the reasons for hybrid search and for [fine-tuning the embedder](/lab/finetune-vs-rag).
- **Changing the embedder means re-indexing everything**: vectors from different models live in different spaces. Build the new index alongside the old one and swap an alias.
- **Privacy: embeddings are not anonymised.** Vec2Text reconstructed 92% of 32-token inputs exactly from their embeddings, so protect a vector store like the documents themselves.
`,
    facts: [
      { value: "up to 14×", label: "Smaller embeddings at equal accuracy with Matryoshka Representation Learning", source: "Kusupati et al., arXiv 2205.13147", url: "https://arxiv.org/abs/2205.13147" },
      { value: "92%", label: "Of 32-token texts reconstructed exactly from their embeddings (Vec2Text): treat vectors as sensitive", source: "Morris et al., arXiv 2310.06816", url: "https://arxiv.org/abs/2310.06816" },
      { value: "4× / 32×", label: "Storage saving from int8 / binary vector quantization (binary needs oversampling + rescoring)", source: "Qdrant quantization docs", url: "https://qdrant.tech/documentation/guides/quantization/" },
    ],
    code: [
      { path: "backend/src/groundwork/retrieval/embeddings.py", what: "Dense embedder (instruction on queries only) and the BM25 sparse embedder" },
      { path: "backend/src/groundwork/api/routes_lab.py", what: "/api/lab/embed: raw vectors for the widget" },
      { path: "backend/src/groundwork/retrieval/store.py", what: "Named dense and sparse vectors in Qdrant, fused with RRF" },
    ],
    interview: [
      { q: "How are embedding models trained?", a: "Contrastively: pull a query and its relevant passage together and push negatives apart with an InfoNCE / MultipleNegativesRanking loss, using in-batch negatives plus mined hard negatives. Strong embedders add weakly supervised pre-training on large paired data, fine-tuning on curated retrieval sets, and task instructions on the query side." },
      { q: "Cosine vs dot product vs L2?", a: "Cosine compares angle; dot also includes magnitude; L2 is distance. For L2-normalised vectors all three give the same ranking (‖a−b‖² = 2 − 2cos). Use what the model was trained with, and don't compare raw scores across models." },
      { q: "How would you cut vector storage 10× without losing recall?", a: "Matryoshka truncation if the embedder supports it, and/or int8 or binary quantization, searching with the compact vectors and rescoring the top candidates with full-precision vectors. Verify with Hit@k/nDCG on our labelled set before and after." },
    ],
    quiz: [
      { q: "Why do decoder-based embedders use the last token's vector?", options: ["It's shortest", "In a causal model only the last position has seen the whole text", "It's the CLS token", "Randomly chosen"], answer: 1, why: "Earlier positions can't attend to later tokens." },
      { q: "For unit-length vectors, ranking by cosine and by dot product…", options: ["Differ wildly", "Are identical", "Are reversed", "Can't be computed"], answer: 1, why: "Dot product equals cosine when norms are 1." },
      { q: "Truncating an embedding to fewer dimensions works well when…", options: ["Always", "The model was trained with Matryoshka representation learning", "The vectors are binary", "Never"], answer: 1, why: "MRL front-loads information into the first dimensions." },
    ],
  },
  {
    slug: "agent-harness-runtime", n: 0, title: "The agent harness runtime: memory, sandboxes, compaction, subagents, hooks", tagline: "Everything around the model that lets an agent work for hours",
    layers: ["guide", "tool", "sensor"], minutes: 12,
    body: `
## What a full agent harness contains

LangChain's "Anatomy of an Agent Harness" (2026) lists what turns a model into a long-running agent: a **system prompt**; **tools, skills and MCP servers**; a **filesystem with git**; **sandboxes** for code execution; **memory files** such as AGENTS.md; **compaction**; **tool-output offloading**; **progressive-disclosure skills**; **subagents**; and **hooks**. Coding agents (Codex, Claude Code and others) are where these were worked out, but the same parts appear in any agent that runs for more than a few steps.

The evidence that this layer matters: LangChain reports moving its coding agent from about Top 30 to Top 5 on Terminal-Bench 2.0 **by changing only the harness** (vendor claim), with a companion post reporting 52.8% → 66.5% with the model held fixed (self-reported). An observational SWE-bench analysis found scaffold-only spreads of up to 29.8 points within one model.

## Memory: three horizons

| Horizon | What | Mechanism |
|---|---|---|
| **Working memory** | The current context window | The prompt itself; curated by context engineering |
| **Short-term (per thread)** | This conversation or task | LangGraph checkpoints keyed by thread_id |
| **Long-term (across threads)** | User preferences, learned facts, past episodes, procedures | A memory store (LangGraph Store), memory files (AGENTS.md, notes), retrieval by namespace |

Long-term memory is often split into **semantic** (facts), **episodic** (past experiences and examples) and **procedural** (how to act: instructions and rules) memory. Writing memory is a **trust boundary**: OWASP's agentic list names *Memory & Context Poisoning* (ASI06), where planted content persists across sessions. Validate what gets written, scope it per user, and make it inspectable and deletable.

## Keeping the context small over long runs

Context rot is real: recall declines as context grows, in every model. The long-horizon toolkit ("write, select, compress, isolate"):

- **Compaction**: near the limit, summarise the history into a compact state (decisions made, open tasks, key facts) and continue from that.
- **Tool-output offloading**: a 50,000-line log doesn't belong in context. Keep the head and tail, write the rest to a file, and give the agent a way to read or grep it.
- **Structured notes**: the agent maintains a TODO or notes file and re-reads it, which also **recites the goal** at the end of context where attention is strong (a Manus lesson).
- **Just-in-time retrieval**: hold identifiers (paths, URLs, ids) and load content only when needed.
- **Tool search**: with hundreds of tools, load definitions on demand (LangChain 1.6's ToolSearchMiddleware, Anthropic's deferred tool loading).
- **Cache-friendliness**: keep the prefix stable and the context append-only, mask tools rather than removing them mid-run, and keep errors in context so the model doesn't repeat them. Manus calls **KV-cache hit rate** the single most important production metric.

## Sandboxed execution

Agents that run code need a **sandbox**: an isolated container or micro-VM with no network by default, CPU, memory and time limits, a scratch filesystem, and nothing secret mounted. It's the computational answer to *Unexpected Code Execution* (ASI05). The sandbox doubles as a **sensor**: tests, linters and type checkers run there and feed results back.

## Subagents: isolate to scale

A **subagent** gets a focused task and a fresh context, does its exploration (dozens of tool calls, thousands of tokens), and returns a **condensed summary**. The parent's context stays clean, and independent subtasks run in parallel. The cost is real (multi-agent research used ~15× chat tokens) and shared-state work fragments easily, so use subagents for breadth (search, read, review) and keep tightly coupled edits in one agent.

## Hooks, skills and instruction files

- **Hooks** run deterministic code at fixed points: before a tool call (block a dangerous command, enforce a policy), after it (run a formatter or tests), at session start or stop. They're **computational guides and sensors**: rules the model can't talk its way around. Claude Code, for example, exposes pre- and post-tool-use hooks.
- **Skills** package instructions, scripts and reference files for a task type and load them only when relevant (**progressive disclosure**), so the base prompt stays small.
- **AGENTS.md / instruction files** carry project conventions. They're inferential guides, read and usually followed but never guaranteed, so anything that must hold also gets a hook, test or linter.

## The steering loop

Böckeler's framing ties it together: the human's job becomes improving the harness. When an agent fails, ask what was missing. **A missing instruction calls for a guide**; **a failure visible only in output calls for a sensor**; **anything that must never reach the next stage calls for a gate.** Keep quality left (cheap checks on every step, expensive ones later), and remember every component encodes an assumption about what the model can't do: re-test and prune as models improve.

## Evaluating harness changes

Hold the model fixed and change one harness component; run multiple trials; report pass^k and **cost and steps per solved task**, not just accuracy. That's the same ablation discipline this app applies to its RAG harness, where every component is a per-request switch.

## How this maps onto Groundwork

Groundwork is a *workflow* harness, so most of this isn't needed, deliberately. The pieces it does have: per-thread history condensed into a standalone question (a small compaction), a context token budget (selection), structured fallbacks, and guards. If it grew a "deep research" mode, the next steps would be subagents per source, notes files, a checkpointer, and a sandbox for running analysis code.
`,
    facts: [
      { value: "52.8% → 66.5%", label: "Terminal-Bench 2.0 with the model held fixed and only the harness changed", source: "LangChain (self-reported)", url: "https://www.langchain.com/blog/the-anatomy-of-an-agent-harness", caveat: "vendor" },
      { value: "29.8 pts", label: "Largest within-model score spread from scaffolds alone in an SWE-bench analysis", source: "Earlier project research", url: "https://www.martinfowler.com/articles/harness-engineering.html", caveat: "prior research" },
      { value: "KV-cache hit rate", label: "Named by Manus as the single most important metric for production agents", source: "Manus, context engineering lessons", url: "https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus" },
    ],
    code: [
      { path: "backend/src/groundwork/harness/nodes.py", what: "condense(): turns history into a standalone question, a small form of compaction" },
      { path: "backend/src/groundwork/harness/config.py", what: "Every component as a switch: the basis for harness ablations" },
    ],
    interview: [
      { q: "How do you keep a long-running agent's context under control?", a: "Compaction near the limit, offloading large tool outputs to files (keep head and tail), a notes/TODO file the agent re-reads, just-in-time retrieval by identifier, tool search instead of loading every tool, and subagents that return condensed summaries. Keep the prefix stable and append-only for KV-cache hits." },
      { q: "What's the difference between a hook and an instruction in AGENTS.md?", a: "A hook is deterministic code that runs at a fixed point (e.g. before a tool call) and can enforce a rule; an instruction is a probabilistic guide the model usually follows. Anything that must hold gets a hook, test or linter." },
      { q: "When would you use subagents?", a: "For breadth-first, parallelisable work like searching or reviewing many sources, where isolating each exploration keeps the parent's context clean. Not for tightly coupled edits, where agents make conflicting implicit decisions, and only when the ~15× token cost is worth it." },
    ],
    quiz: [
      { q: "Offloading a huge tool output means…", options: ["Deleting it", "Keeping head and tail in context and writing the rest to a file the agent can read", "Sending it to the user", "Retrying the tool"], answer: 1, why: "The agent keeps access without flooding its context." },
      { q: "Memory & Context Poisoning (OWASP ASI06) is a risk because…", options: ["Memory is slow", "Planted content written to memory persists across sessions", "Memory costs tokens", "Memory is encrypted"], answer: 1, why: "Writing to memory is a trust boundary." },
      { q: "In the steering loop, a failure visible only in the output calls for…", options: ["A guide", "A sensor", "A bigger model", "Nothing"], answer: 1, why: "Sensors observe outputs so the agent (or harness) can self-correct." },
    ],
  },
];
