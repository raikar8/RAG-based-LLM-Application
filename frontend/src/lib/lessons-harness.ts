import type { Lesson } from "./lessons";

// Harness Engineering course: new lessons. Sources: reports/LLM engineering state of the art 2026.md
// (LangGraph 1.3.6 features checked against the installed package) and this project's code.

export const HARNESS_LESSONS: Lesson[] = [
  {
    slug: "prompting-structured-output", n: 0, title: "Prompts as code and structured output", tagline: "Constrain, validate, repair, fall back",
    layers: ["guide", "sensor"], minutes: 10,
    body: `
## A prompt is a versioned program

In 2026 practice a prompt is treated like code: it lives in a file, is reviewed in diffs, has a version that is stamped on every trace, and is changed only when an eval says the change helps. A production prompt has four parts:

1. **Role**: who the model is and what it's for ("You are Groundwork, a research assistant").
2. **Constraints**: numbered, testable rules ("use only the passages", "cite every factual sentence").
3. **Output contract**: the exact shape of the answer, including the *failure* shape ("if the passages don't contain the answer, reply with exactly: …").
4. **Data, delimited**: untrusted content inside clear tags, declared as data, not instructions.

This app's answer prompt (\`harness/prompts.py\`) follows that shape. Rule 3 gives a **fixed abstention sentence**, so "I don't know" can be detected with a string match instead of a judge. Rule 4 is **spotlighting**: passages sit inside \`<sources>\` tags and are declared untrusted, a cheap structural defence against instructions planted in documents.

## What the evidence says about prompting techniques

- **Few-shot examples** help formats and edge cases, but cost tokens on every request and can over-anchor the model. Use a few, chosen from real failures.
- **Chain-of-thought** helps multi-step reasoning, but hurt accuracy by up to ~36% on tasks where deliberation also hurts humans, and is largely redundant with reasoning models, whose vendors advise against "think step by step".
- **Automatic prompt optimisation** (DSPy's MIPROv2, GEPA) searches prompt variants against an eval set. GEPA reports beating both GRPO and MIPROv2 with far fewer rollouts. It's only as good as your eval set.
- **Prompts are probabilistic guides.** Böckeler's point: a rule in a prompt is a request, not a guarantee. Anything that must hold needs a computational sensor that checks it.

This app tested one prompt change as a proper experiment: the "identify" rule (match papers by their common names) was run against the default prompt on the same questions, not adopted because one answer looked better. See the [Experiment log](/lab/experiment-log).

## Structured output: the five-step pipeline

Whenever code (not a human) reads the model's output (a rewritten query, a JSON verdict, a tool call), the output must parse. OpenAI reported 100% schema adherence with strict structured outputs versus under 40% for prompting alone. Small local models are worse at free-form JSON. The robust pipeline:

1. **Constrain** decoding with a schema (Ollama's \`format\`, llama.cpp GBNF, XGrammar on vLLM), so invalid tokens can't be sampled at all.
2. **Validate** with Pydantic: the schema guarantees shape, not sense.
3. **Repair**: on failure, re-prompt *with the validation error*, at most twice.
4. **Fall back** to a larger model or a deterministic default.
5. **Log** the failure as a future eval case.

Two details matter. Put a free-text \`reasoning\` field **before** the answer fields: strict formats lowered reasoning accuracy in "Let Me Speak Freely?", and generating the reasoning first lets the answer condition on it. And never retry the *identical* prompt after a validation error; change the input (add the error) or move on.

## In this app

\`llm.structured()\` asks for JSON mode, extracts JSON leniently (small models wrap it in prose or code fences), retries once, and **returns \`None\` instead of raising**. Every caller has a deterministic default:

| Caller | Structured output | Fallback when it's \`None\` |
|---|---|---|
| \`condense\` | Standalone question | Use the user's original question |
| \`rewrite\` | Search query | Keep the current query |
| Multi-query expansion | 3 search queries | Search with the original question only |
| Source guide (ingestion) | Summary, topics, questions | First 600 characters of the first body chunk; ingestion never blocks |

That's the core harness idea in miniature: the model is allowed to fail, the harness isn't.
`,
    facts: [
      { value: "100% vs <40%", label: "Schema adherence with strict structured outputs vs prompting alone", source: "OpenAI (2024)", url: "https://openai.com/index/introducing-structured-outputs-in-the-api/" },
      { value: "up to −36%", label: "Accuracy drop from chain-of-thought on tasks where deliberation also hurts humans", source: "arXiv 2410.21333", url: "https://arxiv.org/abs/2410.21333" },
      { value: "≤ 2 repairs", label: "Re-prompt with the validation error at most twice, then fall back", source: "2026 practice (report)", url: "https://docs.langchain.com/oss/python/releases/langchain-v1" },
    ],
    code: [
      { path: "backend/src/groundwork/harness/prompts.py", what: "Role, numbered rules, fixed abstention sentence, spotlighted <sources>, the 'identify' variant" },
      { path: "backend/src/groundwork/llm.py", what: "structured(): JSON mode → lenient parse → one retry → None" },
      { path: "backend/src/groundwork/ingest/guide.py", what: "Deterministic fallback so a flaky JSON reply never blocks ingestion" },
    ],
    interview: [
      { q: "How do you get reliable JSON out of a small local model?", a: "Constrain decoding with a JSON schema (Ollama format, GBNF, XGrammar), validate with Pydantic, re-prompt with the validation error at most twice, then fall back to a deterministic default or bigger model and log the case for the eval set. Put a reasoning field before answer fields." },
      { q: "How do you manage prompts in production?", a: "As versioned code: in git or a prompt registry (Langfuse labels, MLflow aliases), with the version hash on every trace. A change ships only after the eval suite passes on a paired comparison, and the production pointer moves without a redeploy." },
      { q: "Would you add 'think step by step' to your RAG prompt?", a: "Not by default. It costs output tokens and latency, is redundant with reasoning models, and has hurt accuracy on some tasks. I'd test it as an experiment arm on our eval set; for grounded extraction-style answers, clear rules and citations matter more." },
    ],
    quiz: [
      { q: "Why does this app use a fixed abstention sentence?", options: ["It sounds polite", "So 'I don't know' can be detected with a string match, without a judge", "Ollama requires it", "It reduces tokens"], answer: 1, why: "A deterministic output contract enables a deterministic sensor." },
      { q: "After a JSON validation error you should…", options: ["Retry the identical prompt forever", "Re-prompt with the validation error, at most twice, then fall back", "Crash", "Ignore the output"], answer: 1, why: "Change the input when retrying, bound the attempts and keep a deterministic fallback." },
      { q: "Where should a 'reasoning' field go in a structured schema?", options: ["After the answer", "Before the answer fields", "Nowhere", "In a separate request"], answer: 1, why: "Generating reasoning first lets the answer condition on it and avoids the accuracy hit of strict formats." },
    ],
  },
  {
    slug: "langgraph", n: 0, title: "LangGraph and LangChain in depth", tagline: "A durable state machine, and middleware on top",
    layers: ["guide", "tool"], minutes: 13, widget: "harness-map", widgetTitle: "This app's LangGraph state machine, live from the backend",
    body: `
## Where each library fits

- **LangChain** started as a library of chains and integrations. **LangChain 1.x** (October 2025 onwards) is a high-level agent layer: \`create_agent(model, tools, system_prompt, middleware, response_format, context_schema)\` builds a standard tool-calling loop, and old chains and retrievers moved to \`langchain-classic\`.
- **LangGraph** is the low-level runtime underneath: a **state machine** with typed state, nodes, edges, persistence, streaming and human-in-the-loop. \`create_agent\` is built on it.

The decision rule: **plain code or the provider SDK for a single call; \`create_agent\` for a standard tool loop with guardrails; a custom \`StateGraph\` for deterministic control flow** like retrieve → grade → rewrite → generate, plus persistence and approvals. This app uses a custom \`StateGraph\`, because a RAG harness is a fixed workflow with bounded loops, not an open-ended agent.

## The core concepts

| Concept | What it is | In this app |
|---|---|---|
| **State** | A typed dict every node reads and partially updates | \`RagState\`: question, candidates, passages, answer, outcome, attempt counters |
| **Reducer** | How a partial update merges into state (\`add_messages\`, custom merges); required when parallel branches write the same key | \`_merge_ms\` merges per-node timings |
| **Node** | An async function: state in, partial update out | 14 nodes, from \`guard_input\` to \`finalize\` |
| **Edge / conditional edge** | Fixed transition, or a router function that picks the next node | \`after_grade\`: generate, rewrite or abstain |
| **Runtime context** | Immutable per-run dependencies, not checkpointed | \`HarnessContext\`: config, notebook scope, source guides |
| **Recursion limit** | Maximum super-steps per run: a hard stop for runaway loops | \`recursion_limit: 40\` |
| **Streaming** | Eight modes: \`values\`, \`updates\`, \`checkpoints\`, \`tasks\`, \`debug\`, \`messages\`, \`custom\`, \`tools\` | \`custom\` (step events), \`messages\` (tokens), \`values\` (final state) → SSE to the UI |

A minimal graph in the same style as this app's:

\`\`\`python
g = StateGraph(RagState, context_schema=HarnessContext)
g.add_node("retrieve", retrieve)
g.add_node("grade", grade)
g.add_edge(START, "retrieve")
g.add_edge("retrieve", "grade")
g.add_conditional_edges("grade", after_grade, ["generate", "rewrite", "abstain"])
graph = g.compile()
async for mode, data in graph.astream({"question": q}, context=ctx,
                                       stream_mode=["custom", "messages", "values"]):
    ...
\`\`\`

## Persistence, durability and time travel

Compile with a **checkpointer** (\`SqliteSaver\`, \`PostgresSaver\`; \`InMemorySaver\` loses everything on restart) and LangGraph saves a checkpoint after every super-step, keyed by \`thread_id\`. That gives:

- **Fault tolerance**: a crashed run resumes from its last checkpoint.
- **Multi-turn memory** per thread, and a separate **Store** for memory across threads.
- **Time travel**: \`get_state_history\` lists past checkpoints; you can replay or fork from one.
- **Durability modes** (\`"sync"\`, \`"async"\`, \`"exit"\`) trade checkpoint safety for speed.
- **Side effects belong in \`@task\`**, so a replay doesn't repeat them (no double emails).

This app doesn't checkpoint the answering graph: a RAG answer is short, read-only and cheap to recompute, and chat history lives in its own database table. Durability matters in the *ingestion* worker instead, which uses a database-backed job queue with stale-job recovery. The rule: **add durable state where resuming is worth more than recomputing.**

## Human-in-the-loop

\`interrupt(value)\` pauses the graph and persists it; \`Command(resume=...)\` continues it. The installed version (langgraph 1.3.6) adds \`response_schema\` to type what the human sends back. One trap: **the interrupted node re-runs from its start on resume**, so code before \`interrupt()\` must be idempotent. \`Command(update=..., goto=...)\` combines a state update with routing; \`Send\` fans out dynamically for map-reduce (e.g. summarise each document in parallel).

## What 2026 added

| Version | Added |
|---|---|
| LangGraph 1.1 (Mar 2026) | Opt-in v2 streaming output; Pydantic/dataclass state coercion |
| **LangGraph 1.2** (May 2026) | **Per-node timeouts, node error handlers, graceful shutdown**; beta streaming v3 |
| LangGraph 1.3 (Dec 2026) | Dropped Python 3.10; deterministic input-message IDs |
| LangChain 1.1–1.2 | Model retry and moderation middleware; strict \`response_format\` schemas |
| LangChain 1.4 | MCP support in \`langchain.mcp\`; per-call HITL interrupts with typed responses |
| **LangChain 1.6** | **\`ToolSearchMiddleware\`**, selective model fallback, MCP timeouts |
| LangChain 1.7 (15 Dec 2026) | PII redaction on streamed output |

**Middleware** is how LangChain 1.x absorbed harness features. Hooks run \`before_agent\`, \`before_model\`, \`wrap_model_call\`, \`wrap_tool_call\`, \`after_model\` and \`after_agent\`: the guides and sensors of a harness, as plug-ins.

## Alternatives, one line each

LlamaIndex Workflows (retrieval-heavy event flows), Pydantic AI (type-safe agents), DSPy (a prompt and program *optimiser*, not a runtime), OpenAI Agents SDK and Google ADK (minimal or A2A-native multi-agent), Microsoft Agent Framework (successor to AutoGen and Semantic Kernel), Temporal (durable execution for long-running workflows outside the LLM world).
`,
    facts: [
      { value: "1.3.6", label: "LangGraph version this app runs (langchain-core 1.9.6, langgraph-checkpoint 4.4.2)", source: "Installed package", url: "https://docs.langchain.com/oss/python/releases/changelog" },
      { value: "8", label: "LangGraph stream modes, incl. the newer 'tools' mode; this app uses custom + messages + values", source: "langgraph/types.py", url: "https://docs.langchain.com/oss/python/langgraph/streaming" },
      { value: "1.2", label: "LangGraph release (May 2026) that added per-node timeouts and node error handlers", source: "LangChain changelog", url: "https://docs.langchain.com/oss/python/releases/changelog" },
    ],
    code: [
      { path: "backend/src/groundwork/harness/graph.py", what: "StateGraph with context_schema, conditional edges, bounded loops" },
      { path: "backend/src/groundwork/harness/nodes.py", what: "RagState, the _merge_ms reducer, 14 async nodes, traced() step events" },
      { path: "backend/src/groundwork/harness/runner.py", what: "astream with stream_mode=[custom, messages, values] and recursion_limit 40" },
      { path: "backend/src/groundwork/ingest/worker.py", what: "Durable job queue with stale-job recovery: durability where it pays" },
    ],
    interview: [
      { q: "When do you use create_agent vs a custom StateGraph?", a: "create_agent for a standard tool-calling loop where middleware covers the guardrails I need. A custom StateGraph when control flow must be deterministic and inspectable (retrieve → grade → rewrite → generate with bounded loops), or when I need custom persistence, routing or approvals. A RAG harness is the second case." },
      { q: "What does a checkpointer give you, and what's the resume gotcha?", a: "A checkpoint per super-step keyed by thread_id: fault-tolerant resume, per-thread memory, time travel and human-in-the-loop pauses. On resume the interrupted node re-runs from its start, so anything before interrupt() must be idempotent, and side effects should go in @task so replays don't repeat them." },
      { q: "How does your graph avoid infinite loops?", a: "Three layers: loop counters in state (max 2 retrieval and 2 generation attempts) checked by the routers, LangGraph's recursion_limit of 40 super-steps as a backstop, and timeouts on every model call. A run that exhausts its budget routes to abstain rather than spinning." },
    ],
    quiz: [
      { q: "What is a reducer in LangGraph?", options: ["A model that shortens text", "A function that merges a node's partial update into state", "A retry policy", "A stream mode"], answer: 1, why: "Reducers define how updates merge, and are required when parallel branches write the same key." },
      { q: "On resume after interrupt(), the interrupted node…", options: ["Continues from the exact line", "Re-runs from its start", "Is skipped", "Restarts the whole graph"], answer: 1, why: "So code before interrupt() must be idempotent." },
      { q: "Why doesn't this app checkpoint its answering graph?", options: ["LangGraph can't", "Answers are short, read-only and cheap to recompute; durability lives in the ingestion queue", "Checkpoints are insecure", "SSE prevents it"], answer: 1, why: "Add durable state where resuming is worth more than recomputing." },
    ],
  },
  {
    slug: "agents-tools-mcp", n: 0, title: "Agents, tools, MCP and A2A", tagline: "Simple workflows beat autonomous agents until breadth pays",
    layers: ["tool", "guide"], minutes: 11,
    body: `
## The pattern ladder

From least to most autonomous:

1. **A single LLM call.**
2. **Workflows**, where code decides the path: prompt chaining, routing, parallelisation, orchestrator–workers, evaluator–optimiser.
3. **An agent**: the model decides which tool to call next, in a loop, until it decides it's done.
4. **Multi-agent systems**: several agents with their own contexts, coordinated.

Climb only as far as the task needs. Each step up adds capability and adds cost, latency and new ways to fail.

## When multi-agent pays, and when it doesn't

Anthropic's multi-agent research system beat a single agent by **90.2%** on its internal research eval, but agents use about 4× the tokens of chat and multi-agent systems about **15×**. It wins on **breadth-first, parallelisable, high-value** work (research across many sources). Cognition's "Don't Build Multi-Agents" argues that agents sharing state make conflicting implicit decisions. Both are right: it depends on **task coupling**. MAST catalogues 14 multi-agent failure modes, including failure to terminate and failure to verify.

## Agentic RAG

Agentic RAG descends from **Self-RAG** (the model critiques its own retrieval and output), **Corrective RAG** (grade retrieval, fall back when it's bad) and **Adaptive-RAG** (route by query complexity). This app is agentic RAG built as a **workflow**: the grader decides whether to rewrite, and the verifier decides whether to regenerate, but code holds the steering wheel and every loop is bounded. That's deliberate. Single-step query rewriting *cut* nDCG@10 by 9% on FiQA in earlier research, so rewriting fires only after the grader rejects retrieval. And **small 4–14B local models are weak at multi-step tool selection**, so explicit graphs beat open-ended ReAct loops.

## Tool design is agent UX

The model reads tool names, descriptions and outputs the way a user reads a UI:

- **Fewer, workflow-shaped tools** ("search_papers(query, source_ids)") beat many thin API wrappers.
- **Namespaced, unambiguous names**, and descriptions that say when *not* to use the tool.
- **High-signal outputs**: return the fields the model needs, paginate and truncate long results, and give **actionable errors** ("no source with that id; call list_sources").
- **Tool search** for large catalogues: \`ToolSearchMiddleware\` (LangChain 1.6) and Anthropic's deferred tool loading fetch definitions on demand instead of stuffing hundreds into the prompt.

## Bounding the loop

Every agent loop needs hard limits: a **recursion limit**, **per-node or per-call timeouts**, a **token and cost budget**, a **no-progress detector** (same tool, same arguments, twice), a **fallback answer path**, and a **human approval gate** before irreversible actions.

## MCP: the agent-to-tool protocol

The **Model Context Protocol** standardises how agents discover and call tools and read resources. Revisions: 2024-11-05, 2025-03-26 (Streamable HTTP, OAuth 2.1), 2025-06-18 (structured tool output, elicitation), 2025-11-25 (experimental Tasks), and **2026-07-28, which made the core stateless**:

- The \`initialize\` handshake and \`Mcp-Session-Id\` are gone; every request carries version, identity and capabilities in \`_meta\`, so **any server instance behind a load balancer can serve any request**.
- \`Mcp-Method\` and \`Mcp-Name\` headers let gateways route and meter.
- Multi Round-Trip Requests replace server-initiated sampling and elicitation; list and read responses carry cache hints (\`ttlMs\`, \`cacheScope\`).
- Clients must validate the authorisation server's issuer (RFC 9207); Client ID Metadata Documents replace Dynamic Client Registration.
- Releases now follow a March/September cadence.

For local apps, **stdio** servers remain simplest.

## A2A: agent-to-agent

**A2A** reached v1.0 in March 2026 with 150+ organisations. The split: **MCP is vertical** (agent ↔ tools and data); **A2A is horizontal** (agent ↔ agent, via Agent Cards and Tasks).

## Tool security

Tool poisoning (hidden instructions in a tool description), rug pulls (a definition changed after approval), cross-server shadowing, token passthrough and confused-deputy proxies. Mitigations: **pin and hash tool definitions, allow-list servers, treat every tool result as untrusted input**, and gate write actions behind human approval. Never combine untrusted input, sensitive data and the ability to act externally in one agent ("lethal trifecta", "Rule of Two"); see [Robustness](/lab/robustness).

## Could this app expose an MCP server?

Yes, naturally: \`search_notebook(question, source_ids)\` and \`list_sources(notebook_id)\` as read-only tools would let any MCP client query the private corpus, with the same retrieval filters and guardrails enforced server-side.
`,
    facts: [
      { value: "+90.2% at ~15× tokens", label: "Anthropic's multi-agent research system vs a single agent, and its token cost", source: "Anthropic Engineering", url: "https://www.anthropic.com/engineering/multi-agent-research-system", caveat: "vendor" },
      { value: "2026-07-28", label: "MCP revision that made the core stateless: no initialize handshake, no session id", source: "MCP blog", url: "https://blog.modelcontextprotocol.io/posts/2026-07-28/" },
      { value: "−9.0%", label: "nDCG@10 change from single-step query rewriting on FiQA: rewrite only after a failed grade", source: "Earlier project research", url: "https://arxiv.org/abs/2401.15884", caveat: "prior research" },
    ],
    code: [
      { path: "backend/src/groundwork/harness/graph.py", what: "Agentic RAG as a workflow: routers decide, loops are bounded" },
      { path: "backend/src/groundwork/harness/config.py", what: "query_rewrite='on_fail' and max_retrieval_attempts: rewriting only after a failed grade" },
    ],
    interview: [
      { q: "Agent or workflow for an enterprise document assistant?", a: "A workflow with agentic decision points: route, retrieve, grade, rewrite on failure, generate, verify, all as an explicit graph with bounded loops. Small local models are weak at multi-step tool selection, and a fixed graph is easier to evaluate, trace and secure. I'd add an agent loop only for tasks with genuine breadth." },
      { q: "What changed in MCP in 2026?", a: "The 2026-07-28 revision made the core stateless: no initialize handshake or session id, each request carries version and capabilities in _meta, so any instance behind a load balancer can serve it. It added routing headers, cache hints, issuer validation and moved Tasks to an extensions framework." },
      { q: "MCP vs A2A?", a: "MCP connects an agent to tools and data (vertical); A2A connects agents to other agents through Agent Cards and Tasks (horizontal). They're complementary." },
      { q: "How do you secure third-party MCP servers?", a: "Allow-list servers, pin and hash tool definitions to catch rug pulls, treat tool descriptions and results as untrusted (they can carry injected instructions), scope tokens per server instead of passing them through, and require human approval for write actions." },
    ],
    quiz: [
      { q: "Multi-agent systems pay off most on…", options: ["Tightly coupled shared-state tasks", "Breadth-first, parallelisable, high-value tasks", "Single-question lookups", "Formatting tasks"], answer: 1, why: "They cost ~15× tokens; parallel breadth is where that buys results." },
      { q: "What did the MCP 2026-07-28 revision remove?", options: ["Tools", "The initialize handshake and session id", "JSON-RPC", "stdio"], answer: 1, why: "Statelessness lets any instance serve any request." },
      { q: "Why does this app rewrite queries only after a failed grade?", options: ["Rewriting is free", "Rewriting every query hurt retrieval in earlier research", "LangGraph requires it", "To save disk space"], answer: 1, why: "Single-step rewriting cut nDCG@10 by 9% on FiQA." },
    ],
  },
  {
    slug: "robustness", n: 0, title: "Robustness: making the pipeline survive failure", tagline: "Every model call is a slow, flaky remote dependency",
    layers: ["sensor", "guide", "tool"], minutes: 12, widget: "reliability", widgetTitle: "Retries, fallbacks and correlated failures: availability vs tail latency",
    body: `
## Treat the model like any unreliable network service

LLM calls are slow, rate-limited, non-deterministic remote dependencies. Decades of distributed-systems practice apply directly. What makes an interview answer strong is knowing the LLM-specific details.

| Pattern | Generic idea | LLM-specific detail |
|---|---|---|
| **Timeouts** | Never wait forever | Separate first-token and total-generation timeouts; streaming can look alive while stalled |
| **Retries** | Retry transient failures with exponential backoff and full jitter, under a retry budget | Retry 429, 5xx and timeouts; honour \`Retry-After\`; **never retry a 400 without changing the input** |
| **Semantic retries** | n/a | Malformed structured output is retryable *with a repair prompt*, at most twice |
| **Circuit breaker** | Stop calling a failing dependency for a while | Trip on error rate or latency; route to the fallback chain meanwhile |
| **Fallback chain** | Degrade instead of failing | Primary model → smaller model → cached answer → "I don't know" |
| **Bulkhead** | Isolate resources | On local serving, the GPU or CPU *is* the bulkhead: cap concurrency (\`max_num_seqs\`, Ollama parallel slots) |
| **Load shedding** | Reject early under overload | Queue inference; shed rather than let the queue explode |
| **Budgets** | Bound resource use | Per-user token buckets and per-run cost budgets (OWASP LLM10: Unbounded Consumption) |
| **Idempotency** | Safe to repeat | Idempotency keys on side-effecting tools; LangGraph \`@task\` so replays don't repeat effects |
| **Durable execution** | Resume after a crash | Checkpointers (LangGraph), or Temporal for long workflows |

LangGraph 1.2 added **per-node timeouts, node error handlers and graceful shutdown**; LangChain 1.6 added **selective model fallback**.

## Robustness levers ranked for this pipeline

| # | Lever | Why it's high on the list |
|---|---|---|
| 1 | **Abstention and citation validation as graph structure** | 3.8–8B models still answered 41.6% of misleading-context questions when told to abstain; a prompt rule isn't enough |
| 2 | **Constrain → validate → repair (≤2) → fall back** on every structured call | Malformed output must never crash the pipeline |
| 3 | **Bound every loop**: counters, recursion limit, timeouts, no-progress detection, token budget | Runaway loops are the costliest failure |
| 4 | **Retry only transient failures**, with backoff and jitter | Blind retries amplify outages |
| 5 | **Durable state** where resuming matters | Crashes shouldn't lose long work |
| 6 | **Cache deterministic nodes**, keyed by query + index version | Fewer calls, fewer failure points |
| 7 | **Fallback chain** to a safe answer | Degrade, don't die |
| 8 | **Calibrated guards plus structural injection defences** | Guards alone are bypassable |
| 9 | **Typed human-in-the-loop** for side effects | The last gate before irreversible actions |
| 10 | **Sensors in the loop**: trace IDs, config hash on every trace, validated judges, pass^k | You can't fix what you can't see |

## Security is part of robustness

Prompt injection is unsolved at the model level, so defences are **architectural**:

- **OWASP Top 10 for LLM Applications (2025)** and the new **OWASP Top 10 for Agentic Applications** (ASI01 Agent Goal Hijack … ASI10 Rogue Agents; ASI09 warns approval prompts are themselves an attack surface).
- **Isolation patterns** (Beurer-Kellner et al.): action-selector, plan-then-execute, LLM map-reduce, dual LLM, code-then-execute, context minimisation.
- **CaMeL** (Google DeepMind) extracts control and data flow from the trusted query and runs the plan in an interpreter with capability tracking, without changing the model.
- **Rule of Two / lethal trifecta**: never combine untrusted input, sensitive data and the ability to act or communicate externally in one agent.
- "The Attacker Moves Second" bypassed 12 published defences, most at over 90% success: assume guards will be beaten and limit the blast radius.

For a RAG app the concrete threats are indirect injection via ingested documents, cross-tenant leakage through retrieval, and exfiltration through rendered markdown images or links. Mitigations: per-user metadata filters **inside** the vector store, spotlighted retrieved text, sanitised output, no write tools without approval, and an audit log.

## What this app does, honestly

| Done | Where |
|---|---|
| Bounded loops (2 retrieval, 2 generation attempts) + recursion limit 40 | \`harness/graph.py\`, \`runner.py\` |
| Model timeout (180 s) and one client retry | \`llm.py\` |
| Structured calls return \`None\` → deterministic fallbacks | \`llm.py\`, nodes |
| Abstention, citation and grounding checks as graph nodes | \`verify\`, \`abstain\` |
| Spotlighted sources, input and output guards | \`prompts.py\`, \`guardrails/\` |
| Scope filter applied inside Qdrant | \`retrieval/store.py\` |
| Idempotent ingestion with stale-job recovery and attempt limits | \`ingest/worker.py\` |
| Reranker retries once on a transient ONNX error | \`retrieval/rerank.py\` |
| Memory watchdog pauses heavy eval jobs before the laptop freezes | \`evals/memguard.py\` |

**Not yet:** a circuit breaker and fallback model, per-user rate limits, and separate first-token timeouts. Guard calibration *was* done as an experiment (E9b in the experiment log). The input guards had blocked 16% of held-out real-user questions. A threshold sweep with a dev/test split, plus moving Llama Guard from the question to the answer, brought that to 1.5%, and none of the attacks that now pass the input succeeded end to end. Swapping in Prompt Guard 2 or Qwen3Guard is queued the same way: as an *experiment*, not a config change. Knowing your harness's gaps, with numbers, is a strong interview position.
`,
    facts: [
      { value: "41.6%", label: "Misleading-context questions answered by 3.8–8B models despite explicit abstention prompts", source: "Earlier project research", url: "https://arxiv.org/abs/2307.03172", caveat: "prior research" },
      { value: "11 → 1 of 68", label: "Held-out harmless questions blocked by the input guards, before and after recalibration (E9b)", source: "Measured in this project", url: "https://huggingface.co/protectai/deberta-v3-base-prompt-injection-v2" },
      { value: ">90%", label: "Success rate of adaptive attacks against most of 12 published injection defences", source: "arXiv 2510.09023", url: "https://arxiv.org/abs/2510.09023" },
    ],
    code: [
      { path: "backend/src/groundwork/harness/graph.py", what: "Bounded loops and abstain routes as graph structure" },
      { path: "backend/src/groundwork/llm.py", what: "timeout, max_retries=1, structured() fallbacks" },
      { path: "backend/src/groundwork/ingest/worker.py", what: "Stale-job recovery, attempt limits, idempotent re-ingestion" },
      { path: "backend/src/groundwork/guardrails/injection.py", what: "Injection classifier plus notes on the structural defences" },
    ],
    interview: [
      { q: "Which errors do you retry on an LLM call?", a: "Transient ones: 429 (honouring Retry-After), 5xx and timeouts, with exponential backoff, full jitter and a retry budget. Never a 400 with the same input. Malformed structured output is a semantic error: retry with a repair prompt containing the validation error, at most twice, then fall back." },
      { q: "Design a fallback chain for a RAG answer.", a: "Primary model → smaller or faster model when the circuit breaker is open or the budget is exceeded → cached answer for an exact-match query at the same index version → a clear 'I couldn't answer right now' with the retrieved sources listed. Each step is logged so the eval set learns from it." },
      { q: "How do you defend a RAG app against indirect prompt injection?", a: "Architecturally: spotlight retrieved text as untrusted data, enforce access filters inside the vector store, sanitise rendered links and images, give the answering model no write tools, require approval for any side effect, and audit-log tool calls. Classifier guards help but are bypassable, so they're one layer, calibrated on in-domain benign traffic." },
    ],
    quiz: [
      { q: "Which error should NOT be retried unchanged?", options: ["429 rate limit", "503", "A timeout", "A 400 bad request"], answer: 3, why: "A 400 will fail again with the same input." },
      { q: "On a single-GPU local deployment, the bulkhead is…", options: ["The load balancer", "The GPU itself: cap concurrency and shed load", "The vector database", "The browser"], answer: 1, why: "The accelerator is the shared resource; cap it rather than let queues explode." },
      { q: "The 'Rule of Two' says an agent should not combine…", options: ["Two models", "Untrusted input, sensitive data access and external actions", "Two tools", "Two prompts"], answer: 1, why: "Any two can be made safe; all three together give an attacker a path to exfiltrate or act." },
    ],
  },
];
