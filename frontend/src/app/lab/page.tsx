import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import { LESSONS } from "@/lib/lessons";
import { LAYER } from "@/lib/harness";

export const metadata = { title: "Harness Engineering Lab · Groundwork" };

const TRACKS = [
  { name: "Foundations", range: [1, 2], blurb: "What RAG is, when to use it, and what a harness is." },
  { name: "Retrieval: the tools", range: [3, 6], blurb: "Getting the right evidence: parsing, chunking, dense, hybrid, reranking." },
  { name: "Generation, control & verification", range: [7, 12], blurb: "The model, then the guides and sensors around it: context, the control loop, grounding, guardrails, index lifecycle." },
  { name: "Production", range: [13, 15], blurb: "Measuring it, watching it, and scaling it for many users." },
  { name: "Beyond the baseline: what we measured", range: [16, 99], blurb: "Graph-based retrieval, and the full log of every experiment run on this system, with numbers, charts and caveats." },
];

export default function LabIndex() {
  const total = LESSONS.reduce((a, l) => a + l.minutes, 0);
  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <div className="mb-10 max-w-3xl">
        <div className="mb-2 text-[13px] font-semibold text-accent">Harness Engineering Lab</div>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">Learn production RAG by taking a real harness apart.</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">
          {LESSONS.length} lessons, about {Math.round(total / 5) * 5} minutes of reading. Each one explains a technique from scratch,
          cites the evidence for and against it, points to the exact file in this codebase, and ends with a live widget that runs
          against the models on your machine, plus the interview questions you should be able to answer afterwards.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          {Object.entries(LAYER).map(([k, l]) => (
            <span key={k} className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12px]" title={l.blurb}>
              <span className={`size-2 rounded-full ${l.dot}`} />{l.label}<span className="text-muted">· {l.blurb.split(":")[0]}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-10">
        {TRACKS.map((t) => (
          <section key={t.name}>
            <div className="mb-3">
              <h2 className="text-lg font-semibold">{t.name}</h2>
              <p className="text-[13px] text-muted">{t.blurb}</p>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {LESSONS.filter((l) => l.n >= t.range[0] && l.n <= t.range[1]).map((l) => (
                <Link key={l.slug} href={`/lab/${l.slug}`} className="group rounded-xl border border-line bg-surface p-5 shadow-card transition-all hover:-translate-y-0.5 hover:shadow-pop">
                  <div className="flex items-center gap-2">
                    <span className="grid size-7 place-items-center rounded-lg bg-accent-soft font-mono text-[12px] font-semibold text-accent">{l.n}</span>
                    <div className="flex gap-1">{l.layers.map((ly) => <span key={ly} className={`size-2 rounded-full ${LAYER[ly].dot}`} title={LAYER[ly].label} />)}</div>
                    <span className="ml-auto flex items-center gap-1 text-[11.5px] text-muted"><Clock className="size-3" />{l.minutes} min</span>
                  </div>
                  <div className="mt-3 font-semibold leading-snug">{l.title}</div>
                  <div className="mt-0.5 text-[13px] text-muted">{l.tagline}</div>
                  <div className="mt-3 flex items-center gap-1 text-[12.5px] font-medium text-accent opacity-0 transition-opacity group-hover:opacity-100">
                    Open lesson <ArrowRight className="size-3.5" />
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>

      <section className="mt-14 rounded-xl border border-line p-5">
        <h2 className="text-[15px] font-semibold">Further learning</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">
          DeepLearning.AI&apos;s <a className="text-accent underline underline-offset-2" href="https://www.deeplearning.ai/courses/retrieval-augmented-generation" target="_blank" rel="noreferrer">Retrieval Augmented Generation (RAG)</a> course
          (Zain Hasan; 5 modules) covers the same ground in video form: RAG overview, retrieval and search foundations, vector databases,
          LLMs and text generation, and RAG in production. This lab was checked against its syllabus; every topic it covers has a lesson or section here,
          and the lab goes further on harness design, guardrail measurement, source lifecycle and evaluation statistics.
        </p>
      </section>
    </div>
  );
}
