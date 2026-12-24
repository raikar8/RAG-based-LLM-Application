"use client";

import Link from "next/link";
import { notFound } from "next/navigation";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowLeft, ArrowRight, ChevronDown, Code2, ExternalLink, FlaskConical, MessagesSquare } from "lucide-react";
import { LESSONS, lessonBySlug } from "@/lib/lessons";
import { LAYER } from "@/lib/harness";
import { Badge, Card, cn } from "@/components/ui";
import { LessonWidget } from "@/components/lab/Widgets";

export function LessonView({ slug }: { slug: string }) {
  const lesson = lessonBySlug(slug);
  const [open, setOpen] = useState<number | null>(null);
  if (!lesson) notFound();
  const prev = LESSONS.find((l) => l.n === lesson.n - 1);
  const next = LESSONS.find((l) => l.n === lesson.n + 1);

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-6 py-8 lg:grid-cols-[200px_1fr]">
      <nav className="hidden lg:block">
        <div className="sticky top-20 space-y-0.5">
          <Link href="/lab" className="mb-3 flex items-center gap-1 text-[12.5px] text-muted hover:text-ink"><ArrowLeft className="size-3.5" />All lessons</Link>
          {LESSONS.map((l) => (
            <Link key={l.slug} href={`/lab/${l.slug}`}
              className={cn("flex items-start gap-2 rounded-md px-2 py-1.5 text-[12.5px] leading-snug", l.slug === slug ? "bg-accent-soft font-medium text-accent" : "text-muted hover:bg-surface-2 hover:text-ink")}>
              <span className="w-4 shrink-0 font-mono text-[11px]">{l.n}</span>{l.title}
            </Link>
          ))}
        </div>
      </nav>

      <article className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
          <span className="font-mono">Lesson {lesson.n} / {LESSONS.length}</span>
          {lesson.layers.map((ly) => <Badge key={ly} tone={LAYER[ly].tone}>{LAYER[ly].label}</Badge>)}
          <span>· {lesson.minutes} min</span>
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">{lesson.title}</h1>
        <p className="mt-1 text-[15px] text-muted">{lesson.tagline}</p>

        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          {lesson.facts.map((f) => (
            <a key={f.label} href={f.url} target="_blank" rel="noreferrer" className="group rounded-xl border border-line bg-surface p-4 transition-colors hover:border-accent">
              <div className="text-xl font-semibold tracking-tight">{f.value}</div>
              <div className="mt-1 text-[12px] leading-snug text-muted">{f.label}</div>
              <div className="mt-2 flex items-center gap-1 text-[11px] text-faint group-hover:text-accent">
                {f.source}{f.caveat && <span className="text-warn">· {f.caveat}</span>}<ExternalLink className="size-3" />
              </div>
            </a>
          ))}
        </div>

        <div className="prose-gw mt-8 max-w-3xl">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{lesson.body}</ReactMarkdown>
        </div>

        <Card className="mt-10 overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-5 py-3">
            <FlaskConical className="size-4 text-accent" />
            <span className="text-[13.5px] font-semibold">Try it: {lesson.widgetTitle}</span>
          </div>
          <div className="p-5"><LessonWidget widget={lesson.widget} /></div>
        </Card>

        <section className="mt-10 grid gap-6 md:grid-cols-2">
          <div>
            <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold"><Code2 className="size-4 text-accent" />Where it lives in the code</h2>
            <div className="space-y-2">
              {lesson.code.map((c) => (
                <div key={c.path} className="rounded-lg border border-line p-3">
                  <div className="break-all font-mono text-[12px] text-accent">{c.path}</div>
                  <div className="mt-0.5 text-[12.5px] text-muted">{c.what}</div>
                </div>
              ))}
            </div>
          </div>
          <div>
            <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold"><MessagesSquare className="size-4 text-accent" />Interview questions</h2>
            <div className="space-y-2">
              {lesson.interview.map((q, i) => (
                <div key={i} className="rounded-lg border border-line">
                  <button onClick={() => setOpen(open === i ? null : i)} className="flex w-full cursor-pointer items-start gap-2 p-3 text-left text-[13px] font-medium">
                    <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-faint transition-transform", open === i && "rotate-180")} />{q.q}
                  </button>
                  {open === i && <div className="gw-fade-in border-t border-line px-3 py-2.5 pl-9 text-[13px] leading-relaxed text-muted">{q.a}</div>}
                </div>
              ))}
            </div>
          </div>
        </section>

        <div className="mt-12 flex justify-between border-t border-line pt-6">
          {prev ? <Link href={`/lab/${prev.slug}`} className="group flex items-center gap-2 text-[13px]"><ArrowLeft className="size-4 text-muted" /><span><span className="block text-[11px] text-muted">Previous</span>{prev.title}</span></Link> : <span />}
          {next ? <Link href={`/lab/${next.slug}`} className="group flex items-center gap-2 text-right text-[13px]"><span><span className="block text-[11px] text-muted">Next</span>{next.title}</span><ArrowRight className="size-4 text-muted" /></Link> : <span />}
        </div>
      </article>
    </div>
  );
}
