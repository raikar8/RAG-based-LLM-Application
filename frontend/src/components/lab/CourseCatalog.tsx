"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle2, Clock, RotateCcw, Target, Terminal } from "lucide-react";
import { LABS } from "@/lib/labs";
import { COURSES, courseLessons } from "@/lib/courses";
import { LAYER } from "@/lib/harness";
import { resetProgress, useProgress } from "@/lib/progress";
import { Button, Progress, cn } from "@/components/ui";

export function CourseCatalog() {
  const progress = useProgress();
  const courses = COURSES.map((c) => ({ c, lessons: courseLessons(c) })).filter((x) => x.lessons.length > 0);
  const all = courses.flatMap((x) => x.lessons);
  const minutes = all.reduce((a, l) => a + l.minutes, 0);
  const doneCount = all.filter((l) => progress.done.includes(l.slug)).length;
  // Resume where the learner left off: the first unfinished lesson in course order.
  const resume = all.find((l) => !progress.done.includes(l.slug));
  const labsPassed = LABS.filter((l) => { const b = progress.labs?.[l.id]; return b && b.passed === b.total; }).length;

  return (
    <>
      <div className="mb-10 grid gap-6 md:grid-cols-[1fr_280px] md:items-end">
        <div className="max-w-3xl">
          <div className="mb-2 text-[13px] font-semibold text-accent">Learning Lab</div>
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">Learn LLM engineering by taking a real system apart.</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-muted">
            {courses.length} courses, {all.length} lessons, about {Math.round(minutes / 5) * 5} minutes of reading. Every lesson starts from scratch,
            cites its evidence, points to the exact file in this codebase that implements it, and ends with interview questions and a short quiz.
            Many have a live widget that runs against the models on your machine.
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4 shadow-card">
          <div className="flex items-baseline justify-between text-[13px]">
            <span className="font-semibold">Your progress</span>
            <span className="font-mono text-muted">{doneCount} / {all.length}</span>
          </div>
          <Progress value={all.length ? (doneCount / all.length) * 100 : 0} tone="ok" className="mt-2" />
          <div className="mt-3 flex items-center gap-2">
            {resume && (
              <Link href={`/lab/${resume.slug}`} className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent px-2.5 text-[13px] font-medium text-accent-text hover:bg-accent-hover">
                {doneCount ? "Continue" : "Start"} <ArrowRight className="size-3.5" />
              </Link>
            )}
            {doneCount > 0 && (
              <Button variant="ghost" size="sm" title="Clear progress stored in this browser" onClick={() => { if (confirm("Clear your course progress in this browser?")) resetProgress(); }}>
                <RotateCcw className="size-3.5" />Reset
              </Button>
            )}
          </div>
          <p className="mt-2 text-[11px] text-faint">Stored in this browser only.</p>
        </div>
      </div>

      <Link href="/lab/practice"
        className="group mb-8 flex items-center gap-4 rounded-xl border border-accent/40 bg-accent-soft/40 p-5 transition-colors hover:bg-accent-soft">
        <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-accent text-accent-text"><Terminal className="size-5" /></span>
        <div>
          <div className="font-semibold">Hands-on labs: {LABS.length} auto-graded coding exercises</div>
          <div className="mt-0.5 text-[13px] text-muted">
            Implement attention, BM25, RRF, a LangGraph loop, retries, quantization, eval statistics and more, in the browser, checked by pytest.
            {labsPassed > 0 && <span className="ml-1 font-medium text-ok">{labsPassed} passed.</span>}
          </div>
        </div>
        <ArrowRight className="ml-auto size-4 shrink-0 text-accent transition-transform group-hover:translate-x-0.5" />
      </Link>

      <div className="mb-8 flex flex-wrap gap-2">
        {Object.entries(LAYER).map(([k, l]) => (
          <span key={k} className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12px]" title={l.blurb}>
            <span className={`size-2 rounded-full ${l.dot}`} />{l.label}<span className="text-muted">· {l.blurb.split(":")[0]}</span>
          </span>
        ))}
      </div>

      <div className="space-y-12">
        {courses.map(({ c, lessons }, ci) => {
          const done = lessons.filter((l) => progress.done.includes(l.slug)).length;
          const mins = lessons.reduce((a, l) => a + l.minutes, 0);
          return (
            <section key={c.id} id={c.id} className="scroll-mt-20">
              <div className="mb-4 grid gap-4 md:grid-cols-[1fr_300px]">
                <div>
                  <div className="flex items-center gap-2 text-[12px] text-muted">
                    <span className="font-mono">Course {ci + 1}</span>
                    <span>·</span><span>{lessons.length} lessons</span>
                    <span>·</span><span className="flex items-center gap-1"><Clock className="size-3" />{mins} min</span>
                    {done > 0 && <><span>·</span><span className="text-ok">{done === lessons.length ? "Completed" : `${done} done`}</span></>}
                  </div>
                  <h2 className="mt-1 text-xl font-semibold tracking-tight">{c.title}</h2>
                  <div className="text-[13.5px] font-medium text-accent">{c.tagline}</div>
                  <p className="mt-1.5 max-w-2xl text-[13.5px] leading-relaxed text-muted">{c.blurb}</p>
                </div>
                <div className="rounded-xl border border-line p-3.5">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold"><Target className="size-3.5 text-accent" />You will be able to</div>
                  <ul className="space-y-1 text-[12.5px] leading-snug text-muted">
                    {c.outcomes.map((o) => <li key={o} className="flex gap-1.5"><span className="text-faint">–</span>{o}</li>)}
                  </ul>
                  <Progress value={(done / lessons.length) * 100} tone="ok" className="mt-3" />
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {lessons.map((l, i) => {
                  const isDone = progress.done.includes(l.slug);
                  const q = progress.quiz[l.slug];
                  return (
                    <Link key={l.slug} href={`/lab/${l.slug}`}
                      className={cn("group rounded-xl border bg-surface p-5 shadow-card transition-all hover:-translate-y-0.5 hover:shadow-pop", isDone ? "border-ok/40" : "border-line")}>
                      <div className="flex items-center gap-2">
                        {isDone
                          ? <CheckCircle2 className="size-7 text-ok" />
                          : <span className="grid size-7 place-items-center rounded-lg bg-accent-soft font-mono text-[12px] font-semibold text-accent">{i + 1}</span>}
                        <div className="flex gap-1">{l.layers.map((ly) => <span key={ly} className={`size-2 rounded-full ${LAYER[ly].dot}`} title={LAYER[ly].label} />)}</div>
                        {q && <span className="text-[11px] text-muted">Quiz {q.correct}/{q.total}</span>}
                        <span className="ml-auto flex items-center gap-1 text-[11.5px] text-muted"><Clock className="size-3" />{l.minutes} min</span>
                      </div>
                      <div className="mt-3 font-semibold leading-snug">{l.title}</div>
                      <div className="mt-0.5 text-[13px] text-muted">{l.tagline}</div>
                      <div className="mt-3 flex items-center gap-1 text-[12.5px] font-medium text-accent opacity-0 transition-opacity group-hover:opacity-100">
                        {isDone ? "Review lesson" : "Open lesson"} <ArrowRight className="size-3.5" />
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
