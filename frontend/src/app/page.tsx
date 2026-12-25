"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, BookOpen, GraduationCap, Layers, Plus, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { api, errMsg, Notebook } from "@/lib/api";
import { Button, Card, EmptyState, Modal, Spinner } from "@/components/ui";

const EMOJIS = ["📓", "🧠", "🔬", "📚", "⚖️", "🏥", "💼", "🛰️", "🧪", "🗂️"];

export default function Home() {
  const router = useRouter();
  const [notebooks, setNotebooks] = useState<Notebook[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [emoji, setEmoji] = useState("📓");
  const [busy, setBusy] = useState(false);

  const load = () => api.notebooks().then(setNotebooks).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const create = async () => {
    setBusy(true);
    try {
      const nb = await api.createNotebook({ name: name.trim(), description: desc.trim(), emoji });
      router.push(`/notebooks/${nb.id}`);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  const remove = async (nb: Notebook) => {
    if (!confirm(`Delete "${nb.name}" and all of its sources? This cannot be undone.`)) return;
    await api.deleteNotebook(nb.id);
    load();
  };

  return (
    <div className="mx-auto max-w-6xl px-6 py-10">
      <section className="mb-10 grid gap-6 md:grid-cols-[1.4fr_1fr] md:items-end">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">Research notebooks that show their work.</h1>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-muted">
            Add sources, ask questions, get answers with page-level citations. Everything runs on open models on your
            machine, and every answer comes with a live view of the <span className="font-medium text-ink">harness</span>:
            the retrieval, checks and guardrails that make it trustworthy.
          </p>
        </div>
        <Link href="/lab" className="group">
          <Card className="relative overflow-hidden p-5 transition-shadow group-hover:shadow-pop">
            <div className="absolute -right-6 -top-6 size-28 rounded-full bg-gradient-to-br from-accent/20 to-model/20 blur-xl" />
            <div className="flex items-center gap-2 text-sm font-semibold"><GraduationCap className="size-4 text-accent" /> Harness Engineering Lab</div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
              17 hands-on lessons, from chunking and hybrid search to GraphRAG, guardrails, evals and scaling, each wired to the live system, plus a log of every experiment.
            </p>
            <div className="mt-3 flex items-center gap-1 text-[13px] font-medium text-accent">Start learning <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" /></div>
          </Card>
        </Link>
      </section>

      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Your notebooks</h2>
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New notebook</Button>
      </div>

      {error && <Card className="mb-4 border-danger/40 bg-danger-soft p-4 text-sm text-danger">Could not reach the backend: {error}. Is it running on port 8000?</Card>}

      {notebooks === null && !error ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="gw-shimmer h-40 rounded-xl" />)}</div>
      ) : notebooks && notebooks.length === 0 ? (
        <Card><EmptyState icon={<BookOpen className="size-5" />} title="No notebooks yet"
          action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>Create your first notebook</Button>}>
          Create a notebook, add PDFs or arXiv papers, and start asking questions. Or run <code className="font-mono text-[12px]">groundwork seed</code> to load the demo corpus.
        </EmptyState></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {notebooks?.map((nb) => (
            <Link key={nb.id} href={`/notebooks/${nb.id}`} className="group">
              <Card className="flex h-full flex-col p-5 transition-all group-hover:-translate-y-0.5 group-hover:shadow-pop">
                <div className="flex items-start justify-between">
                  <span className="text-3xl">{nb.emoji}</span>
                  <button onClick={(e) => { e.preventDefault(); remove(nb); }} aria-label="Delete notebook"
                    className="rounded-md p-1 text-faint opacity-0 transition-opacity hover:bg-danger-soft hover:text-danger group-hover:opacity-100">
                    <Trash2 className="size-4" />
                  </button>
                </div>
                <div className="mt-3 font-semibold leading-snug">{nb.name}</div>
                {nb.description && <div className="mt-1 line-clamp-2 text-[13px] text-muted">{nb.description}</div>}
                <div className="mt-auto flex items-center gap-3 pt-4 text-[12px] text-muted">
                  <span>{nb.source_count} source{nb.source_count === 1 ? "" : "s"}</span>
                  {nb.ready_count < nb.source_count && <span className="flex items-center gap-1"><Spinner className="size-3" />{nb.source_count - nb.ready_count} processing</span>}
                  <span className="ml-auto">{new Date(nb.updated_at).toLocaleDateString()}</span>
                </div>
              </Card>
            </Link>
          ))}
          <button onClick={() => setCreating(true)}
            className="flex min-h-40 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line text-muted transition-colors hover:border-accent hover:text-accent">
            <Plus className="size-6" /><span className="text-sm font-medium">New notebook</span>
          </button>
        </div>
      )}

      <section className="mt-14 grid gap-4 md:grid-cols-3">
        {[
          { icon: Layers, title: "Hybrid retrieval + reranking", text: "Semantic and keyword search fused with RRF, re-ordered by a cross-encoder. Every rank is inspectable." },
          { icon: ShieldCheck, title: "Checked, cited, or it abstains", text: "Each sentence is verified against its cited passage. Unsupported answers are regenerated or refused." },
          { icon: Sparkles, title: "100% open & local", text: "Qwen, Llama Guard, HHEM, Docling and Qdrant. No document ever leaves your machine." },
        ].map(({ icon: Icon, title, text }) => (
          <div key={title} className="rounded-xl border border-line p-5">
            <Icon className="size-5 text-accent" />
            <div className="mt-2 font-medium">{title}</div>
            <div className="mt-1 text-[13px] leading-relaxed text-muted">{text}</div>
          </div>
        ))}
      </section>

      <Modal open={creating} onClose={() => setCreating(false)} title="New notebook"
        footer={<><Button variant="ghost" onClick={() => setCreating(false)}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={create}>Create</Button></>}>
        <div className="space-y-4">
          <div>
            <label className="text-[13px] font-medium">Icon</label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {EMOJIS.map((e) => (
                <button key={e} onClick={() => setEmoji(e)}
                  className={`grid size-9 cursor-pointer place-items-center rounded-lg border text-lg ${emoji === e ? "border-accent bg-accent-soft" : "border-line hover:bg-surface-2"}`}>{e}</button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-[13px] font-medium" htmlFor="nb-name">Name</label>
            <input id="nb-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && create()}
              placeholder="e.g. Contract review, Q3 research"
              className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-accent" />
          </div>
          <div>
            <label className="text-[13px] font-medium" htmlFor="nb-desc">Description <span className="font-normal text-muted">(optional)</span></label>
            <textarea id="nb-desc" value={desc} onChange={(e) => setDesc(e.target.value)} rows={2}
              className="mt-1.5 w-full resize-none rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-accent" />
          </div>
        </div>
      </Modal>
    </div>
  );
}
