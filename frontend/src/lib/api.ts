// Typed client for the Groundwork API.
// The browser talks to the FastAPI backend directly (CORS-enabled) so Server-Sent Events stream
// without any proxy buffering. Set NEXT_PUBLIC_API_URL to point at another backend.

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

/**
 * Server JSON whose shape varies by harness step, eval kind or lab widget. These payloads are read
 * defensively at the point of use; giving each one a full static type is tracked as follow-up work.
 * This is the single deliberate `any` in the client.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

/** Message of a thrown value, whatever was thrown. */
export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export type SourceStatus =
  | "queued" | "parsing" | "chunking" | "scanning" | "embedding" | "indexing" | "guiding"
  | "ready" | "failed" | "deleting";

export interface Guide { summary: string; topics: string[]; questions: string[] }

export interface Source {
  id: string; notebook_id: string; title: string; kind: string; filename: string;
  version: number; active_version: number; status: SourceStatus; progress: number; error: string;
  page_count: number; chunk_count: number;
  quarantined: { page: number | null; score: number; preview: string; section: string }[];
  pii_redactions: number; guide: Guide | null;
  meta: { timings?: Record<string, number>; arxiv_id?: string; year?: number; license?: string; embed_model?: string; [k: string]: unknown };
  stages: string[]; searchable: boolean; created_at: string; updated_at: string;
}

export interface Notebook {
  id: string; name: string; description: string; emoji: string;
  source_count: number; ready_count: number; created_at: string; updated_at: string;
  sources?: Source[];
}

export interface Citation {
  label: string; cited: boolean; chunk_id: string; source_id: string; title: string;
  headings: string[]; page_start: number | null; page_end: number | null; text: string;
  rerank_score: number | null;
}

export interface CandidateBrief {
  id: string; source_id: string; title: string; headings: string[]; page_start: number | null;
  page_end: number | null; preview: string;
  dense_rank: number | null; dense_score: number | null; sparse_rank: number | null; sparse_score: number | null;
  rrf_score: number | null; rerank_score: number | null; rank_before?: number; rank_after?: number;
}

export type Layer = "guide" | "sensor" | "tool" | "model";

export interface StepEvent {
  node: string; status: "start" | "end"; layer: Layer; method: "computational" | "inferential";
  label: string; explain: string; ms?: number; details?: Record<string, Json>;
}

export interface GroundingSentence { text: string; score: number; supported: boolean }

export interface RunResult {
  answer: string; outcome: string; citations: Citation[]; route: string; standalone_question: string;
  grounding: { score_min: number; score_mean: number; sentences: GroundingSentence[]; available: boolean } | null;
  citation_report: { coverage: number; invalid_ids: string[]; cited: string[] } | null;
  guard_flags: { guard: string; stage: string; [k: string]: unknown }[];
  stage_ms: Record<string, number>; latency_ms: number; ttft_ms: number | null;
  retrieval_attempts: number; generation_attempts: number;
  message_id?: string; index_version?: string; trace?: StepEvent[]; preset?: string;
}

export interface Message {
  id: string; role: "user" | "assistant"; content: string; citations: Citation[]; trace: StepEvent[];
  harness_config: Record<string, unknown>; outcome: string; index_version: string; source_ids: string[];
  latency_ms: number; created_at: string; stale: boolean;
}

export interface Conversation { id: string; notebook_id: string; title: string; created_at: string; messages?: Message[] }

export interface HarnessConfig {
  retrieval_mode: "hybrid" | "dense" | "sparse"; candidates: number; rrf_k: number; rerank: boolean;
  rerank_model: string | null; top_k: number; include_references: boolean; input_guards: boolean;
  condense_history: boolean; query_rewrite: "off" | "on_fail" | "always"; context_token_budget: number;
  relevance_threshold: number; citation_check: boolean; grounding_check: boolean; output_guards: boolean;
  max_retrieval_attempts: number; max_generation_attempts: number;
}

class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// Every request has a deadline: a request lost on a dead connection (e.g. the API restarted mid-flight)
// must fail visibly, not leave a spinner forever. Reads are idempotent, so they get one quick retry.
const READ_TIMEOUT_MS = 20_000;
const WRITE_TIMEOUT_MS = 300_000; // writes may run a model on a CPU (overview, lab widgets, uploads)

async function send(path: string, init: RequestInit | undefined, timeoutMs: number): Promise<Response> {
  const deadline = AbortSignal.timeout(timeoutMs);
  return fetch(`${API_URL}${path}`, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
    headers: init?.body instanceof FormData ? init?.headers : { "Content-Type": "application/json", ...init?.headers },
  });
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const isRead = !init?.method || init.method === "GET";
  let res: Response;
  try {
    res = await send(path, init, isRead ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
  } catch (e) {
    if (!isRead || init?.signal?.aborted) throw e;
    res = await send(path, init, READ_TIMEOUT_MS); // one retry, on a fresh connection
  }
  if (!res.ok) {
    let msg = res.statusText;
    try { const j = await res.json(); msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new ApiError(res.status, msg);
  }
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get("content-type") || "";
  return (ct.includes("json") ? res.json() : res.text()) as Promise<T>;
}

export interface LabTest { name: string; status: "passed" | "failed" | "error" | "skipped"; message: string; ms: number }
export interface LabRun { status: "passed" | "failed" | "error" | "timeout"; passed: number; total: number; tests: LabTest[]; output: string; ms: number }

export const api = {
  notebooks: () => req<Notebook[]>("/api/notebooks"),
  notebook: (id: string) => req<Notebook>(`/api/notebooks/${id}`),
  createNotebook: (body: { name: string; description?: string; emoji?: string }) =>
    req<Notebook>("/api/notebooks", { method: "POST", body: JSON.stringify(body) }),
  deleteNotebook: (id: string) => req<void>(`/api/notebooks/${id}`, { method: "DELETE" }),
  overview: (id: string) => req<{ overview: string | null; stale: boolean; index_version: string }>(`/api/notebooks/${id}/overview`),
  refreshOverview: (id: string) => req<{ overview: string; stale: boolean }>(`/api/notebooks/${id}/overview`, { method: "POST" }),

  sources: (nb: string) => req<Source[]>(`/api/notebooks/${nb}/sources`),
  source: (id: string) => req<Source>(`/api/sources/${id}`),
  uploadSource: (nb: string, file: File, title?: string) => {
    const fd = new FormData(); fd.append("file", file); if (title) fd.append("title", title);
    return req<{ source: Source; created: boolean; message: string | null }>(`/api/notebooks/${nb}/sources`, { method: "POST", body: fd });
  },
  addText: (nb: string, title: string, content: string) =>
    req<{ source: Source; created: boolean; message: string | null }>(`/api/notebooks/${nb}/sources/text`, { method: "POST", body: JSON.stringify({ title, content }) }),
  addArxiv: (nb: string, arxiv_id: string) =>
    req<{ source: Source; created: boolean; message: string | null }>(`/api/notebooks/${nb}/sources/arxiv`, { method: "POST", body: JSON.stringify({ arxiv_id }) }),
  replaceSource: (id: string, file: File) => {
    const fd = new FormData(); fd.append("file", file);
    return req<Source>(`/api/sources/${id}/replace`, { method: "POST", body: fd });
  },
  retrySource: (id: string) => req<Source>(`/api/sources/${id}/retry`, { method: "POST" }),
  reprocessSource: (id: string) => req<Source>(`/api/sources/${id}/reprocess`, { method: "POST" }),
  deleteSource: (id: string) => req<void>(`/api/sources/${id}`, { method: "DELETE" }),
  sourceChunks: (id: string) => req<{ id: string; chunk_index: number; text: string; headings: string[]; page_start: number | null; page_end: number | null; section_kind: string; token_count: number }[]>(`/api/sources/${id}/chunks`),
  sourceFileUrl: (id: string, page?: number | null) => `${API_URL}/api/sources/${id}/file${page ? `#page=${page}` : ""}`,

  conversations: (nb: string) => req<Conversation[]>(`/api/notebooks/${nb}/conversations`),
  createConversation: (nb: string) => req<Conversation>(`/api/notebooks/${nb}/conversations`, { method: "POST" }),
  conversation: (id: string) => req<Conversation>(`/api/conversations/${id}`),
  deleteConversation: (id: string) => req<void>(`/api/conversations/${id}`, { method: "DELETE" }),
  feedback: (messageId: string, rating: 1 | -1, comment = "") =>
    req<{ ok: boolean }>(`/api/messages/${messageId}/feedback`, { method: "POST", body: JSON.stringify({ rating, comment }) }),

  labGraph: () => req<{ mermaid: string; nodes: (StepEvent & { id: string })[]; presets: Record<string, Partial<HarnessConfig>>; defaults: HarnessConfig }>("/api/lab/graph"),
  labRetrieval: (nb: string, body: { query: string; candidates?: number; rrf_k?: number; rerank_model?: string | null; source_ids?: string[] | null }) =>
    req<{ query: string; query_terms: number; timings_ms: Record<string, number>; reranker: string; dense: CandidateBrief[]; sparse: CandidateBrief[]; fused: CandidateBrief[]; reranked: CandidateBrief[] }>(`/api/lab/${nb}/retrieval`, { method: "POST", body: JSON.stringify(body) }),
  labGuard: (text: string) => req<{ injection: { flagged: boolean; score: number; model: string; threshold: number }; safety: { safe: boolean; categories: string[]; raw: string; available: boolean; model: string }; pii: { redacted: string; found: { type: string; score: number }[] }; ms: number }>("/api/lab/guard", { method: "POST", body: JSON.stringify({ text }) }),
  labGrounding: (answer: string, evidence: string) => req<{ score_min: number; score_mean: number; sentences: GroundingSentence[]; threshold: number; model: string; available: boolean; ms: number }>("/api/lab/grounding", { method: "POST", body: JSON.stringify({ answer, evidence }) }),
  labChunking: (source_id: string, chunk_tokens: number, overlap_tokens: number) => req<{ structured: { stats: ChunkStats; chunks: { index: number; tokens: number; headings: string[]; page: number; kind: string; text: string }[] }; fixed: { stats: ChunkStats; chunks: { index: number; tokens: number; text: string }[]; chunk_tokens: number; overlap_tokens: number } }>("/api/lab/chunking", { method: "POST", body: JSON.stringify({ source_id, chunk_tokens, overlap_tokens }) }),

  labTokenize: (text: string) =>
    req<{ tokenizer: string; vocab_size: number; ids: number[]; pieces: string[]; chars: number; words: number; ms: number }>("/api/lab/tokenize", { method: "POST", body: JSON.stringify({ text }) }),
  labEmbed: (texts: string[]) =>
    req<{ model: string; dim: number; vectors: number[][]; ms: number }>("/api/lab/embed", { method: "POST", body: JSON.stringify({ texts }) }),

  labs: () => req<{ enabled: boolean; labs: { id: string; started: boolean; modified: number | null }[] }>("/api/labs"),
  lab: (id: string) => req<{ id: string; code: string; starter: string; tests: string; started: boolean }>(`/api/labs/${id}`),
  saveLab: (id: string, code: string) => req<{ saved: boolean }>(`/api/labs/${id}`, { method: "PUT", body: JSON.stringify({ code }) }),
  runLab: (id: string, code: string) => req<LabRun>(`/api/labs/${id}/run`, { method: "POST", body: JSON.stringify({ code }) }),
  resetLab: (id: string) => req<{ code: string }>(`/api/labs/${id}/reset`, { method: "POST" }),
  labSolution: (id: string) => req<{ code: string }>(`/api/labs/${id}/solution`),
  health: () => req<{ ok: boolean; checks: { name: string; ok: boolean; ms: number; detail: string }[] }>("/api/health"),
  config: () => req<Json>("/api/config"),
  monitoring: (nb?: string, hours = 168) => req<Json>(`/api/monitoring/summary?hours=${hours}${nb ? `&notebook_id=${nb}` : ""}`),
  evalRuns: () => req<Json[]>("/api/evals/runs"),
  evalRun: (id: string) => req<Json>(`/api/evals/runs/${id}`),
  graph: (q?: string) => req<Json>(`/api/graphrag${q ? `?q=${encodeURIComponent(q)}` : ""}`),
};

export interface ChunkStats { count: number; min?: number; median?: number; max?: number; total?: number }

export type StreamHandlers = {
  onMeta?: (d: { conversation_id: string; user_message_id: string; assistant_message_id: string }) => void;
  onStep?: (d: StepEvent) => void;
  onToken?: (text: string) => void;
  onReset?: (attempt: number) => void;
  onFinal?: (d: RunResult) => void;
  onError?: (message: string) => void;
};

/** POST + read a Server-Sent Events stream (EventSource only supports GET). */
export async function streamSSE(path: string, body: unknown, h: StreamHandlers, signal?: AbortSignal) {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    let msg = res.statusText;
    try { msg = (await res.json()).detail; } catch {}
    h.onError?.(msg || `HTTP ${res.status}`);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of raw.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (!data.length) continue;
      let payload: Json;
      try { payload = JSON.parse(data.join("\n")); } catch { continue; }
      switch (event) {
        case "meta": h.onMeta?.(payload); break;
        case "step": h.onStep?.(payload); break;
        case "token": h.onToken?.(payload.text); break;
        case "answer_reset": h.onReset?.(payload.attempt); break;
        case "final": h.onFinal?.(payload); break;
        case "error": h.onError?.(payload.message); break;
      }
    }
  }
}
