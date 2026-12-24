import type { Layer, Source } from "./api";
import type { Tone } from "@/components/ui";

export const LAYER: Record<Layer, { label: string; tone: Tone; dot: string; text: string; soft: string; blurb: string }> = {
  guide: { label: "Guide", tone: "guide", dot: "bg-guide", text: "text-guide", soft: "bg-guide-soft", blurb: "Feedforward: shapes what the model sees before it acts" },
  tool: { label: "Tool", tone: "tool", dot: "bg-tool", text: "text-tool", soft: "bg-tool-soft", blurb: "A capability the harness calls (retrieval)" },
  model: { label: "Model", tone: "model", dot: "bg-model", text: "text-model", soft: "bg-model-soft", blurb: "The LLM call itself" },
  sensor: { label: "Sensor", tone: "sensor", dot: "bg-sensor", text: "text-sensor", soft: "bg-sensor-soft", blurb: "Feedback: checks the result and can trigger a correction" },
};

export const OUTCOME: Record<string, { label: string; tone: Tone; hint: string }> = {
  answered: { label: "Grounded answer", tone: "ok", hint: "Every checked sentence is supported by the cited passages." },
  answered_flagged: { label: "Partially supported", tone: "warn", hint: "Some sentences could not be verified against the passages; they are highlighted." },
  unverified: { label: "Unverified", tone: "warn", hint: "This preset skips the citation and grounding checks, so nothing confirmed the answer against the passages." },
  closed_book: { label: "From memory · no sources", tone: "warn", hint: "Closed book: the model answered from its training data alone. Nothing here is grounded or checkable." },
  abstained: { label: "Abstained", tone: "neutral", hint: "The sources did not contain a supported answer, so the harness said so instead of guessing." },
  blocked: { label: "Blocked by guardrail", tone: "danger", hint: "An input or output guardrail stopped this request." },
  error: { label: "Error", tone: "danger", hint: "Something failed while answering." },
};

export const PRESETS: { value: string; label: string; hint: string }[] = [
  { value: "full", label: "Full harness", hint: "Hybrid retrieval, rerank, guards, citation + grounding checks, bounded retry loops." },
  { value: "fast", label: "Fast", hint: "Full harness minus the slowest LLM steps (no query rewrite, no regeneration, no output moderation)." },
  { value: "retrieval", label: "Retrieval only", hint: "Hybrid + rerank, but a single unchecked generation." },
  { value: "naive", label: "Naive RAG", hint: "Dense search → generate. No checks. The baseline every component must beat." },
];

export const STAGE_LABEL: Record<string, string> = {
  queued: "Queued", parsing: "Parsing layout", chunking: "Chunking", scanning: "Security scan",
  embedding: "Embedding", indexing: "Indexing", guiding: "Writing guide", ready: "Ready", failed: "Failed", deleting: "Deleting",
};

export const isProcessing = (s: Source) => !["ready", "failed"].includes(s.status);

/** Flow diagram layout for the harness inspector (column, row on a small grid). */
export const FLOW_LAYOUT: { id: string; col: number; row: number }[] = [
  { id: "guard_input", col: 0, row: 0 },
  { id: "route", col: 1, row: 0 },
  { id: "condense", col: 2, row: 0 },
  { id: "rewrite", col: 2, row: 1 },
  { id: "retrieve", col: 3, row: 0 },
  { id: "rerank", col: 3, row: 1 },
  { id: "grade", col: 3, row: 2 },
  { id: "generate", col: 2, row: 2 },
  { id: "verify", col: 1, row: 2 },
  { id: "guard_output", col: 0, row: 2 },
  { id: "abstain", col: 1, row: 1 },
  { id: "finalize", col: 0, row: 1 },
];

export const NODE_SHORT: Record<string, string> = {
  guard_input: "Input guard", route: "Route", condense: "Condense", rewrite: "Rewrite", retrieve: "Retrieve",
  rerank: "Rerank", grade: "Grade", generate: "Generate", verify: "Verify", guard_output: "Output guard",
  abstain: "Abstain", finalize: "Finalize", chitchat: "Small talk", overview_context: "Overview",
};

export const NODE_LAYER: Record<string, Layer> = {
  guard_input: "guide", route: "guide", condense: "guide", rewrite: "guide", retrieve: "tool", rerank: "tool",
  grade: "sensor", overview_context: "guide", generate: "model", verify: "sensor", guard_output: "sensor",
  abstain: "guide", chitchat: "model", finalize: "guide",
};
