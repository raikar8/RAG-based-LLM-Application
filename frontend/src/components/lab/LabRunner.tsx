"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft, BookOpen, Briefcase, CheckCircle2, ChevronDown, CircleAlert, CircleDashed, Clock, Code2, Eye, Lightbulb,
  ListChecks, Play, RotateCcw, Rocket, Save, Terminal, XCircle,
} from "lucide-react";
import { api, errMsg, type LabRun, type LabTest } from "@/lib/api";
import { labById, LABS } from "@/lib/labs";
import { lessonBySlug } from "@/lib/lessons";
import { courseById } from "@/lib/courses";
import { recordLab, useProgress } from "@/lib/progress";
import { Badge, Button, Card, Kbd, Progress, Spinner, cn } from "@/components/ui";
import { CodeEditor } from "@/components/lab/CodeEditor";

type Tab = "code" | "tests" | "solution";

/** "test_softmax_rows_sum_to_one" -> "Softmax rows sum to one" */
function prettyTest(name: string) {
  const s = name.replace(/^test_/, "").replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** pytest's failure message, made readable: the assertion hint first, the raw detail after. */
function explain(t: LabTest): { headline: string; detail: string } {
  const msg = t.message || "";
  const notImpl = msg.match(/NotImplementedError:?\s*(\w+)?/);
  if (notImpl) return { headline: `Not implemented yet${notImpl[1] ? `: ${notImpl[1]}()` : ""}`, detail: "" };
  const [first, ...rest] = msg.split("\n");
  const headline = first.replace(/^AssertionError:\s*/, "").trim() || (t.status === "error" ? "Error while loading or running your code" : "Check failed");
  return { headline, detail: rest.join("\n").trim() };
}

export function LabRunner({ id }: { id: string }) {
  const lab = labById(id)!;
  const course = courseById(lab.course);
  const progress = useProgress();
  const best = progress.labs?.[id];

  const [code, setCode] = useState<string | null>(null);
  const [tests, setTests] = useState("");
  const [solution, setSolution] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("code");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [started, setStarted] = useState(false); // a workspace copy exists on disk
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState<LabRun | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [hints, setHints] = useState(0);
  const [showOutput, setShowOutput] = useState(false);
  useEffect(() => {
    // The page remounts this component per lab (key={id}), so state starts fresh: just load.
    let alive = true;
    api.lab(id).then((l) => { if (alive) { setCode(l.code); setTests(l.tests); setDirty(false); setStarted(l.started); } })
      .catch((e) => {
        if (!alive) return;
        const m = errMsg(e);
        if (/turned off/i.test(m)) setDisabled(true);
        setLoadError(m);
      });
    return () => { alive = false; };
  }, [id]);

  const save = useCallback(async () => {
    if (code == null) return;
    setSaving(true);
    try { await api.saveLab(id, code); setDirty(false); setStarted(true); } catch (e) { setRunError(errMsg(e)); } finally { setSaving(false); }
  }, [id, code]);

  // Autosave 2 s after the last keystroke, so closing the tab never loses work.
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(save, 2000);
    return () => clearTimeout(t);
  }, [dirty, save]);

  const runChecks = useCallback(async () => {
    if (code == null || running) return;
    setRunning(true); setRunError(null);
    try {
      const r = await api.runLab(id, code);
      setRun(r); setDirty(false); setStarted(true);
      if (r.total > 0) recordLab(id, r.passed, r.total);
      if (r.status === "error" || r.status === "timeout") setShowOutput(true);
    } catch (e) { setRunError(errMsg(e)); } finally { setRunning(false); }
  }, [id, code, running]);

  const reset = async () => {
    if (!confirm("Replace your code with the original starter file? Your current code will be lost.")) return;
    try { const r = await api.resetLab(id); setCode(r.code); setDirty(false); setStarted(false); setRun(null); setTab("code"); } catch (e) { setRunError(errMsg(e)); }
  };

  const reveal = async () => {
    if (solution == null) {
      if (!confirm("Show the reference solution? Try the hints first: you learn far more from a failing check you fixed yourself.")) return;
      try { setSolution((await api.labSolution(id)).code); } catch (e) { setRunError(errMsg(e)); return; }
    }
    setTab("solution");
  };

  const idx = LABS.findIndex((l) => l.id === id);
  const next = LABS[idx + 1];
  const allPassed = run?.status === "passed";

  return (
    <div className="mx-auto max-w-7xl px-6 py-8">
      <Link href="/lab/practice" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink">
        <ArrowLeft className="size-3.5" />All hands-on labs
      </Link>

      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <span className="font-mono">Lab {lab.id.slice(0, 2)}</span>
            {course && <><span>·</span><span>{course.title}</span></>}
            <span>·</span><span className="flex items-center gap-1"><Clock className="size-3" />{lab.minutes} min</span>
            <Badge tone={lab.level === "Advanced" ? "danger" : lab.level === "Intermediate" ? "warn" : "neutral"}>{lab.level}</Badge>
            {best && <Badge tone={best.passed === best.total ? "ok" : "neutral"}>Best: {best.passed}/{best.total}</Badge>}
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{lab.title}</h1>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">{lab.goal}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {lab.lessons.map((s) => {
            const l = lessonBySlug(s);
            return l ? (
              <Link key={s} href={`/lab/${s}`} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[12.5px] hover:bg-surface-2">
                <BookOpen className="size-3.5 text-accent" />{l.title}
              </Link>
            ) : null;
          })}
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* ---------- editor ---------- */}
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-line p-0.5 text-[12.5px]">
              {([["code", "Your code"], ["tests", "Checks"], ["solution", "Solution"]] as const).map(([t, label]) => (
                <button key={t} onClick={() => (t === "solution" ? reveal() : setTab(t))}
                  className={cn("rounded-md px-2.5 py-1 font-medium transition-colors", tab === t ? "bg-surface-3 text-ink" : "text-muted hover:text-ink")}>
                  {label}
                </button>
              ))}
            </div>
            <span className="text-[11.5px] text-faint">
              {saving ? "Saving…" : dirty ? "Unsaved changes" : code == null ? "" : started ? "Saved to labs/workspace" : "Starter file (not saved yet)"}
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              <Button variant="ghost" size="sm" onClick={reset} disabled={code == null} title="Restore the starter file"><RotateCcw className="size-3.5" />Reset</Button>
              <Button variant="ghost" size="sm" onClick={save} disabled={code == null || !dirty} title="Ctrl+S"><Save className="size-3.5" />Save</Button>
              <Button variant="primary" size="sm" onClick={runChecks} loading={running} disabled={code == null} title="Ctrl+Enter" icon={<Play className="size-3.5" />}>
                Run checks
              </Button>
            </div>
          </div>

          {loadError ? (
            <Card className="p-6">
              <div className="flex items-start gap-3">
                <CircleAlert className="mt-0.5 size-5 shrink-0 text-warn" />
                <div className="text-[13.5px] leading-relaxed">
                  <div className="font-semibold">{disabled ? "Labs are turned off on this server" : "Couldn't load the lab"}</div>
                  <p className="mt-1 text-muted">{loadError}</p>
                  <p className="mt-3 text-muted">
                    Labs run your Python on the backend, so they need the API running locally in dev mode
                    (<code className="font-mono text-[12px]">uv run groundwork serve</code> in <code className="font-mono text-[12px]">backend/</code>).
                    You can also work offline: edit <code className="font-mono text-[12px]">labs/starters/{lab.id}.py</code> (copy it to <code className="font-mono text-[12px]">labs/workspace/</code>) and run
                    <code className="ml-1 font-mono text-[12px]">pytest -c labs/pytest.ini labs/tests/test_{lab.id}.py</code>.
                  </p>
                </div>
              </div>
            </Card>
          ) : code == null ? (
            <div className="grid h-[480px] place-items-center rounded-lg border border-line"><Spinner className="size-5" /></div>
          ) : tab === "code" ? (
            <CodeEditor value={code} onChange={(v) => { setCode(v); setDirty(true); }} onRun={runChecks} onSave={save} minRows={30} />
          ) : tab === "tests" ? (
            <CodeEditor value={tests} readOnly onRun={runChecks} minRows={30} />
          ) : (
            <CodeEditor value={solution ?? ""} readOnly minRows={30} />
          )}
          <div className="mt-2 flex flex-wrap gap-3 text-[11.5px] text-faint">
            <span><Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd> run checks</span>
            <span><Kbd>Ctrl</Kbd> + <Kbd>S</Kbd> save</span>
            <span><Kbd>Tab</Kbd> / <Kbd>Shift</Kbd> + <Kbd>Tab</Kbd> indent</span>
          </div>
        </div>

        {/* ---------- side panel ---------- */}
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-4 py-2.5">
              <ListChecks className="size-4 text-accent" />
              <span className="text-[13px] font-semibold">Results</span>
              {run && <span className="ml-auto font-mono text-[12px] text-muted">{run.passed}/{run.total} · {(run.ms / 1000).toFixed(1)} s</span>}
            </div>
            <div className="p-4">
              {runError && <div className="mb-3 rounded-lg border border-danger/40 bg-danger/5 p-2.5 text-[12.5px] text-danger">{runError}</div>}
              {running && !run && <div className="flex items-center gap-2 text-[13px] text-muted"><Spinner className="size-4" />Running pytest…</div>}
              {!run && !running && !runError && (
                <p className="text-[13px] leading-relaxed text-muted">
                  Press <b>Run checks</b>. Each check is a pytest test from <code className="font-mono text-[12px]">labs/tests/test_{lab.id}.py</code>.
                  They all fail on the starter file. Make them pass one function at a time.
                </p>
              )}
              {run && (
                <>
                  <Progress value={run.total ? (run.passed / run.total) * 100 : 0} tone={allPassed ? "ok" : run.status === "error" ? "danger" : "accent"} />
                  {allPassed && (
                    <div className="mt-3 flex items-start gap-2 rounded-lg border border-ok/40 bg-ok/5 p-3 text-[13px]">
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
                      <div><b>All checks pass.</b> Compare your code with the production version below, then try the stretch task.</div>
                    </div>
                  )}
                  {run.status === "timeout" && <div className="mt-3 text-[13px] text-warn">{run.output}</div>}
                  {run.status === "error" && run.total === 0 && (
                    <div className="mt-3 text-[13px] text-danger">pytest couldn&apos;t run your file. See the output below.</div>
                  )}
                  <ul className="mt-3 space-y-1.5">
                    {run.tests.map((t) => {
                      const ex = explain(t);
                      return (
                        <li key={t.name} className="text-[12.5px]">
                          <div className="flex items-start gap-1.5">
                            {t.status === "passed" ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-ok" />
                              : t.status === "skipped" ? <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-faint" />
                              : <XCircle className="mt-0.5 size-3.5 shrink-0 text-danger" />}
                            <span className={cn(t.status === "passed" ? "text-ink" : "font-medium")}>{prettyTest(t.name)}</span>
                          </div>
                          {t.status !== "passed" && t.status !== "skipped" && (
                            <div className="ml-5 mt-0.5">
                              <div className="text-muted">{ex.headline}</div>
                              {ex.detail && <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-1.5 font-mono text-[11px] text-faint">{ex.detail}</pre>}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <button onClick={() => setShowOutput((v) => !v)} className="mt-3 flex items-center gap-1 text-[12px] text-muted hover:text-ink">
                    <Terminal className="size-3.5" />pytest output<ChevronDown className={cn("size-3.5 transition-transform", showOutput && "rotate-180")} />
                  </button>
                  {showOutput && <pre className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2 font-mono text-[11px] text-muted">{run.output || "(no output)"}</pre>}
                </>
              )}
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold"><Code2 className="size-4 text-accent" />What you&apos;ll build</div>
            <ol className="list-decimal space-y-1 pl-5 text-[12.5px] leading-snug text-muted">
              {lab.build.map((b) => <li key={b}>{b}</li>)}
            </ol>
          </Card>

          <Card className="p-4">
            <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold"><Lightbulb className="size-4 text-warn" />Hints<span className="font-normal text-faint">· {hints}/{lab.hints.length}</span></div>
            {hints === 0 && <p className="text-[12.5px] text-muted">Stuck? Reveal one hint at a time.</p>}
            <ol className="space-y-2 text-[12.5px] leading-relaxed">
              {lab.hints.slice(0, hints).map((h, i) => <li key={i} className="rounded-lg bg-surface-2 p-2"><b className="mr-1 font-mono text-faint">{i + 1}</b>{h}</li>)}
            </ol>
            <div className="mt-2 flex gap-1.5">
              {hints < lab.hints.length && <Button size="sm" variant="outline" onClick={() => setHints((h) => h + 1)}>Show hint {hints + 1}</Button>}
              <Button size="sm" variant="ghost" onClick={reveal}><Eye className="size-3.5" />Solution</Button>
            </div>
          </Card>

          {lab.production && (
            <Card className="p-4">
              <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold"><Rocket className="size-4 text-accent" />Compare with production</div>
              <div className="font-mono text-[11.5px] text-accent">{lab.production.file}</div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{lab.production.note}</p>
            </Card>
          )}

          <Card className="p-4">
            <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold"><Briefcase className="size-4 text-accent" />In the interview</div>
            <p className="text-[12.5px] leading-relaxed text-muted">{lab.interview}</p>
            <div className="mt-3 mb-1 text-[12px] font-semibold">Stretch task</div>
            <p className="text-[12.5px] leading-relaxed text-muted">{lab.extend}</p>
          </Card>

          {next && (
            <Link href={`/lab/practice/${next.id}`} className={cn("block rounded-xl border p-4 transition-colors hover:bg-surface-2", allPassed ? "border-accent" : "border-line")}>
              <div className="text-[11.5px] text-muted">Next lab</div>
              <div className="text-[13.5px] font-semibold">{next.title}</div>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
