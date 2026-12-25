"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, CircleAlert, Clock, FlaskConical, Terminal } from "lucide-react";
import { api } from "@/lib/api";
import { LABS } from "@/lib/labs";
import { COURSES } from "@/lib/courses";
import { useProgress } from "@/lib/progress";
import { Badge, Progress, cn } from "@/components/ui";

export function HandsOnIndex() {
  const progress = useProgress();
  const [server, setServer] = useState<"checking" | "on" | "off" | "down">("checking");

  useEffect(() => {
    api.labs().then((r) => setServer(r.enabled ? "on" : "off")).catch(() => setServer("down"));
  }, []);

  const passed = LABS.filter((l) => { const b = progress.labs?.[l.id]; return b && b.passed === b.total; }).length;
  const minutes = LABS.reduce((a, l) => a + l.minutes, 0);
  const groups = COURSES.map((c) => ({ c, labs: LABS.filter((l) => l.course === c.id) })).filter((g) => g.labs.length);

  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <Link href="/lab" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="size-3.5" />Learning Lab</Link>

      <div className="mt-3 mb-8 grid gap-6 md:grid-cols-[1fr_280px] md:items-end">
        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-accent"><FlaskConical className="size-4" />Hands-on labs</div>
          <h1 className="text-3xl font-semibold tracking-tight">Build each piece yourself. Get graded instantly.</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-muted">
            {LABS.length} labs, about {Math.round(minutes / 60)} hours. Each one is a Python file with function stubs and a set of pytest checks.
            Write the code in the browser, press <b>Run checks</b>, and see exactly which behaviour is still wrong.
            Every lab mirrors real code in this app, so you finish by comparing your version with the production one.
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4 shadow-card">
          <div className="flex items-baseline justify-between text-[13px]">
            <span className="font-semibold">Labs passed</span>
            <span className="font-mono text-muted">{passed} / {LABS.length}</span>
          </div>
          <Progress value={(passed / LABS.length) * 100} tone="ok" className="mt-2" />
          <p className="mt-2 text-[11px] text-faint">Your code is saved in labs/workspace (git-ignored). Scores are kept in this browser.</p>
        </div>
      </div>

      {server !== "on" && server !== "checking" && (
        <div className="mb-8 flex items-start gap-3 rounded-xl border border-warn/40 bg-warn-soft/40 p-4 text-[13px] leading-relaxed">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn" />
          <div>
            <b>{server === "off" ? "Labs are turned off on this backend (GW_ENV=prod)." : "The backend isn't reachable."}</b>{" "}
            Labs execute your Python, so they only run against a local API in dev mode: <code className="font-mono text-[12px]">cd backend; uv run groundwork serve</code>.
            Offline, you can do them in any editor: copy <code className="font-mono text-[12px]">labs/starters/&lt;lab&gt;.py</code> to <code className="font-mono text-[12px]">labs/workspace/</code> and
            run <code className="font-mono text-[12px]">pytest -c labs/pytest.ini labs/tests</code>.
          </div>
        </div>
      )}

      <div className="space-y-10">
        {groups.map(({ c, labs }) => (
          <section key={c.id}>
            <h2 className="text-lg font-semibold tracking-tight">{c.title}</h2>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {labs.map((l) => {
                const b = progress.labs?.[l.id];
                const done = !!b && b.passed === b.total;
                return (
                  <Link key={l.id} href={`/lab/practice/${l.id}`}
                    className={cn("group rounded-xl border bg-surface p-5 shadow-card transition-all hover:-translate-y-0.5 hover:shadow-pop", done ? "border-ok/40" : "border-line")}>
                    <div className="flex items-center gap-2">
                      {done ? <CheckCircle2 className="size-7 text-ok" />
                        : <span className="grid size-7 place-items-center rounded-lg bg-accent-soft font-mono text-[12px] font-semibold text-accent">{l.id.slice(0, 2)}</span>}
                      <Badge tone={l.level === "Advanced" ? "danger" : l.level === "Intermediate" ? "warn" : "neutral"}>{l.level}</Badge>
                      {b && !done && <span className="text-[11px] text-muted">{b.passed}/{b.total} checks</span>}
                      <span className="ml-auto flex items-center gap-1 text-[11.5px] text-muted"><Clock className="size-3" />{l.minutes} min</span>
                    </div>
                    <div className="mt-3 font-semibold leading-snug">{l.title}</div>
                    <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-muted">{l.goal}</p>
                    <div className="mt-3 flex items-center gap-1 text-[12.5px] font-medium text-accent">
                      <Terminal className="size-3.5" />{done ? "Review" : b ? "Continue" : "Start lab"}<ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
