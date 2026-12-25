import { LESSONS, type Lesson } from "./lessons";

export interface Course {
  id: string;
  title: string;
  tagline: string;
  blurb: string;
  /** What a learner can do after finishing: phrased as interview-ready abilities. */
  outcomes: string[];
  /** Lesson slugs in teaching order. A slug with no lesson yet is skipped, so courses can grow lesson by lesson. */
  lessons: string[];
}

export const COURSES: Course[] = [
  {
    id: "foundations",
    title: "LLM Foundations",
    tagline: "What's inside the model, from tokens to vectors",
    blurb: "Tokenization, the transformer block, attention, positional encodings, how text is generated, and how embedding models turn text into vectors you can search.",
    outcomes: [
      "Walk through a forward pass from text to the next token, and count where the parameters are",
      "Explain sinusoidal, learned, RoPE and ALiBi positions, and how context windows are extended",
      "Explain how embedders are trained, compared and compressed, and when to distrust them",
    ],
    lessons: ["transformer-foundations", "positional-encodings", "llm-generation", "vector-embeddings"],
  },
  {
    id: "rag",
    title: "RAG Foundations",
    tagline: "From a question to grounded evidence",
    blurb: "What retrieval-augmented generation is, and every retrieval stage from parsing a PDF to hybrid search, reranking and graph-based retrieval.",
    outcomes: [
      "Explain why RAG exists and when it is the wrong tool",
      "Choose chunking, embedding, hybrid search and reranking settings, and defend them with numbers",
      "Explain dense, sparse and graph retrieval, and where each one fails",
    ],
    lessons: ["rag-from-zero", "parsing-chunking", "dense-retrieval", "hybrid-rrf", "reranking", "graph-rag"],
  },
  {
    id: "harness",
    title: "Harness Engineering",
    tagline: "Agent = Model + Harness",
    blurb: "Everything around the model that makes it reliable: context and prompts, the control loop, LangGraph, tools and agents, verification, guardrails, the index lifecycle and failure handling.",
    outcomes: [
      "Design a bounded control loop with guides (before the model) and sensors (after it)",
      "Build it in LangGraph and explain state, edges, checkpoints and interrupts",
      "Make it survive timeouts, crashes, bad inputs and overload",
    ],
    lessons: [
      "harness-engineering", "context-engineering", "prompting-structured-output", "control-loop", "langgraph",
      "agents-tools-mcp", "agent-harness-runtime", "verification", "guardrails", "adding-sources", "robustness",
    ],
  },
  {
    id: "optimization",
    title: "LLM Optimization",
    tagline: "Faster, cheaper, same quality: from the model to the pipeline",
    blurb: "Where inference time and memory go, and every lever to cut them: compression, efficient architectures (including looped transformers), serving engines, speculative decoding, and RAG pipeline speed.",
    outcomes: [
      "Explain prefill vs decode, the KV cache and why decoding is memory-bound",
      "Pick between quantization, distillation, architecture and serving changes for a latency or cost target",
      "Profile a RAG pipeline and say which knob to turn first, and how to prove it worked",
    ],
    lessons: [
      "inference-anatomy", "compression", "efficient-attention", "moe-ssm-hybrids", "looped-transformers",
      "reasoning-efficiency", "serving-engines", "speculative-decoding", "rag-pipeline-speed", "scaling", "tuning-playbook",
    ],
  },
  {
    id: "llmops",
    title: "LLMOps: Evaluation & Operations",
    tagline: "Measure it, watch it, ship it safely",
    blurb: "Offline and online evaluation, judges you can trust, tracing with OpenTelemetry, monitoring and drift, prompt and model management, cost, and release practices like shadow traffic and canaries.",
    outcomes: [
      "Build an eval suite with statistics that can tell two configurations apart",
      "Instrument an LLM app end to end and alert on what matters",
      "Release a model or prompt change safely and roll it back",
    ],
    lessons: ["evaluation", "judges-agent-evals", "observability", "tracing-otel", "release-engineering", "prompt-model-cost", "experiment-log"],
  },
  {
    id: "adaptation",
    title: "Fine-tuning & Adaptation",
    tagline: "When to change the model instead of the prompt",
    blurb: "How open models are post-trained, parameter-efficient fine-tuning, preference and RL methods, and the fine-tune vs RAG vs long-context decision.",
    outcomes: [
      "Explain SFT, LoRA/QLoRA, DPO and GRPO from scratch",
      "Decide between prompting, RAG, long context and fine-tuning for a given problem",
      "Plan a fine-tune that fits the hardware, and evaluate it without fooling yourself",
    ],
    lessons: ["post-training", "peft-lora", "preference-rl", "finetune-vs-rag"],
  },
  {
    id: "interview",
    title: "Interview Prep",
    tagline: "Put it together under pressure",
    blurb: "LLM system-design interviews worked end to end, and a playbook for turning this project into crisp answers.",
    outcomes: [
      "Run a system-design interview for an LLM product from requirements to scaling",
      "Answer with measured numbers from your own system rather than slogans",
    ],
    lessons: ["system-design", "interview-playbook"],
  },
];

const BY_SLUG = new Map(LESSONS.map((l) => [l.slug, l]));

/** The course's lessons that exist, in teaching order. */
export function courseLessons(c: Course): Lesson[] {
  return c.lessons.map((s) => BY_SLUG.get(s)).filter((l): l is Lesson => !!l);
}

export function courseOf(slug: string): Course | undefined {
  return COURSES.find((c) => c.lessons.includes(slug));
}

export const courseById = (id: string) => COURSES.find((c) => c.id === id);
