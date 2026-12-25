"use client";

import Link from "next/link";
import { notFound } from "next/navigation";
import { useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronDown, Circle, Code2, ExternalLink, FlaskConical, ListChecks, MessagesSquare, Terminal } from "lucide-react";
import { lessonBySlug } from "@/lib/lessons";
import { COURSES, courseLessons, courseOf } from "@/lib/courses";
import { setDone, useProgress } from "@/lib/progress";
import { LAYER } from "@/lib/harness";
import { Badge, Button, Card, cn } from "@/components/ui";
import { LessonWidget } from "@/components/lab/Widgets";
import { Quiz } from "@/components/lab/Quiz";
import { labsForLesson } from "@/lib/labs";

// Links inside lesson text: in-app paths navigate client-side, everything else opens in a new tab.
const MD: Components = {
  a: ({ href = "", children }) =>
    href.startsWith("/")
      ? <Link href={href}>{children}</Link>
      : <a href={href} target="_blank" rel="noreferrer">{children}</a>,
};

export function LessonView({ slug }: { slug: string }) {
  const lesson = lessonBySlug(slug);
  const [open, setOpen] = useState<number | null>(null);
  const progress = useProgress();
  if (!lesson) notFound();

  const course = courseOf(slug);
  const siblings = course ? courseLessons(course) : [lesson];
  const pos = siblings.findIndex((l) => l.slug === slug);
  const prev = siblings[pos - 1];
  let next = siblings[pos + 1];
  // At the end of a course, continue with the first lesson of the next course that has one.
  let nextCourseTitle: string | undefined;
  if (!next && course) {
    for (const c of COURSES.slice(COURSES.indexOf(course) + 1)) {
      const first = courseLessons(c)[0];
      if (first) { next = first; nextCourseTitle = c.title; break; }
    }
  }
  const done = progress.done.includes(slug);

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-6 py-8 lg:grid-cols-[220px_1fr]">
      <nav className="hidden lg:block">
        <div className="sticky top-20 space-y-0.5">
          <Link href="/lab" className="mb-3 flex items-center gap-1 text-[12.5px] text-muted hover:text-ink"><ArrowLeft className="size-3.5" />All courses</Link>
          {course && <div className="mb-2 px-2 text-[11.5px] font-semibold uppercase tracking-wide text-faint">{course.title}</div>}
          {siblings.map((l, i) => {
            const isDone = progress.done.includes(l.slug);
            return (
              <Link key={l.slug} href={`/lab/${l.slug}`}
                className={cn("flex items-start gap-2 rounded-md px-2 py-1.5 text-[12.5px] leading-snug", l.slug === slug ? "bg-accent-soft font-medium text-accent" : "text-muted hover:bg-surface-2 hover:text-ink")}>
                {isDone ? <CheckCircle2 className="mt-px size-3.5 shrink-0 text-ok" /> : <span className="w-3.5 shrink-0 text-center font-mono text-[11px]">{i + 1}</span>}
                {l.title}
              </Link>
            );
          })}
        </div>
      </nav>

      <article className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
          {course && <Link href={`/lab#${course.id}`} className="font-medium text-accent hover:underline">{course.title}</Link>}
          <span className="font-mono">Lesson {pos + 1} / {siblings.length}</span>
          {lesson.layers.map((ly) => <Badge key={ly} tone={LAYER[ly].tone}>{LAYER[ly].label}</Badge>)}
          <span>· {lesson.minutes} min</span>
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">{lesson.title}</h1>
        <p className="mt-1 text-[15px] text-muted">{lesson.tagline}</p>

        {lesson.facts.length > 0 && (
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
        )}

        <div className="prose-gw mt-8 max-w-3xl">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={MD}>{lesson.body}</ReactMarkdown>
        </div>

        {lesson.widget && (
          <Card className="mt-10 overflow-hidden">
            <div className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-5 py-3">
              <FlaskConical className="size-4 text-accent" />
              <span className="text-[13.5px] font-semibold">Try it: {lesson.widgetTitle}</span>
            </div>
            <div className="p-5"><LessonWidget widget={lesson.widget} /></div>
          </Card>
        )}

        {labsForLesson(slug).map((lab) => (
          <Link key={lab.id} href={`/lab/practice/${lab.id}`}
            className="group mt-10 flex items-center gap-4 rounded-xl border border-accent/40 bg-accent-soft/40 p-5 transition-colors hover:bg-accent-soft">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent text-accent-text"><Terminal className="size-5" /></span>
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-accent">Hands-on lab · {lab.minutes} min · auto-graded</div>
              <div className="font-semibold">{lab.title}</div>
              <div className="mt-0.5 line-clamp-2 text-[13px] text-muted">{lab.goal}</div>
            </div>
            <ArrowRight className="ml-auto size-4 shrink-0 text-accent transition-transform group-hover:translate-x-0.5" />
          </Link>
        ))}

        {lesson.quiz && lesson.quiz.length > 0 && (
          <Card className="mt-10 overflow-hidden">
            <div className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-5 py-3">
              <ListChecks className="size-4 text-accent" />
              <span className="text-[13.5px] font-semibold">Check yourself</span>
              <span className="text-[12px] text-muted">· {lesson.quiz.length} questions</span>
            </div>
            <div className="p-5"><Quiz slug={slug} items={lesson.quiz} /></div>
          </Card>
        )}

        <section className="mt-10 grid gap-6 md:grid-cols-2">
          {lesson.code.length > 0 && (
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
          )}
          <div className={cn(lesson.code.length === 0 && "md:col-span-2")}>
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

        <div className="mt-10 flex justify-center">
          <Button variant={done ? "secondary" : "primary"} onClick={() => setDone(slug, !done)}>
            {done ? <CheckCircle2 className="size-4 text-ok" /> : <Circle className="size-4" />}
            {done ? "Completed" : "Mark lesson complete"}
          </Button>
        </div>

        <div className="mt-8 flex justify-between gap-4 border-t border-line pt-6">
          {prev ? <Link href={`/lab/${prev.slug}`} className="group flex items-center gap-2 text-[13px]"><ArrowLeft className="size-4 text-muted" /><span><span className="block text-[11px] text-muted">Previous</span>{prev.title}</span></Link> : <span />}
          {next ? (
            <Link href={`/lab/${next.slug}`} className="group flex items-center gap-2 text-right text-[13px]">
              <span><span className="block text-[11px] text-muted">{nextCourseTitle ? `Next course: ${nextCourseTitle}` : "Next"}</span>{next.title}</span>
              <ArrowRight className="size-4 text-muted" />
            </Link>
          ) : <span />}
        </div>
      </article>
    </div>
  );
}
