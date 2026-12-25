# Hands-on labs

Thirteen small, auto-graded Python exercises that go with the Learning Lab courses. Each one has you
implement a piece of a production LLM system, then compare your version with the real code in this repo.

| Lab | You implement | Course |
|---|---|---|
| 01 | softmax, scaled dot-product attention with a causal mask, RoPE | LLM Foundations |
| 02 | cosine top-k, Matryoshka truncation, int8 quantization, recall@k | LLM Foundations |
| 03 | BM25 (Lucene idf, k1 saturation, b length normalisation) | RAG |
| 04 | reciprocal rank fusion, weighted RRF | RAG |
| 05 | context packing under a token budget, citation checking | Harness Engineering |
| 06 | JSON extraction, Pydantic validation, repair prompts, fallbacks | Harness Engineering |
| 07 | a bounded corrective-RAG loop as a LangGraph `StateGraph` | Harness Engineering |
| 08 | exponential backoff, a circuit breaker, a fallback chain | Harness Engineering |
| 09 | block-wise absmax quantization, bits per weight, model size | LLM Optimization |
| 10 | KV-cache size, decode ceiling, prefill time, speculative-decoding speedup | LLM Optimization |
| 11 | Hit@k, MRR, nDCG@k | LLMOps |
| 12 | bootstrap CIs, paired bootstrap, exact McNemar, Cohen's kappa | LLMOps |
| 13 | LoRA forward/merge/param count, PSI and KS drift detection | Adaptation |

## Layout

```
labs/
  starters/<id>.py     the stubs (raise NotImplementedError)
  tests/test_<id>.py   the checks
  solutions/<id>.py    reference solutions
  workspace/<id>.py    YOUR code (git-ignored; created when you first save or run)
```

## Two ways to do them

**In the app.** Start the API in dev mode (`cd backend; uv run groundwork serve`) and the web UI, then open
Learning Lab → Hands-on labs. The editor saves to `labs/workspace/` and **Run checks** runs pytest on the server.
Labs execute your code, so the API refuses them when `GW_ENV=prod` (as in `compose.yaml`). Never expose them publicly.

**In your own editor.** Copy a starter into `labs/workspace/` and run its checks from the repo root:

```powershell
Copy-Item labs/starters/04_rrf.py labs/workspace/
backend/.venv/Scripts/python -m pytest -c labs/pytest.ini labs/tests/test_04_rrf.py
```

`LAB_TARGET` picks which copy is tested: `workspace` (default), `solutions` or `starters`.
CI runs the checks against the solutions (they must all pass) and the starters (they must all fail),
so the checks themselves stay correct.
