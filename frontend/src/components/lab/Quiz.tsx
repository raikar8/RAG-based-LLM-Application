"use client";

import { useState } from "react";
import { Check, RotateCcw, X } from "lucide-react";
import type { QuizItem } from "@/lib/lessons";
import { recordQuiz, useProgress } from "@/lib/progress";
import { Button, cn } from "@/components/ui";

/** Multiple-choice check at the end of a lesson. Answers lock once chosen; the explanation shows either way. */
export function Quiz({ slug, items }: { slug: string; items: QuizItem[] }) {
  // Keyed by lesson so a stale answer set never carries over when navigating between lessons.
  const [state, setState] = useState<{ slug: string; picks: (number | null)[] }>({ slug, picks: items.map(() => null) });
  const picks = state.slug === slug ? state.picks : items.map(() => null);
  const best = useProgress().quiz[slug];

  const answered = picks.filter((p) => p !== null).length;
  const correct = picks.filter((p, i) => p === items[i].answer).length;
  const finished = answered === items.length;

  function pick(qi: number, oi: number) {
    if (picks[qi] !== null) return;
    const next = picks.map((p, i) => (i === qi ? oi : p));
    setState({ slug, picks: next });
    if (next.every((p) => p !== null)) recordQuiz(slug, next.filter((p, i) => p === items[i].answer).length, items.length);
  }

  return (
    <div className="space-y-5">
      {items.map((it, qi) => {
        const chosen = picks[qi];
        return (
          <div key={qi}>
            <div className="mb-2 flex gap-2 text-[13.5px] font-medium leading-snug">
              <span className="font-mono text-faint">{qi + 1}.</span>{it.q}
            </div>
            <div className="grid gap-1.5">
              {it.options.map((o, oi) => {
                const isAnswer = oi === it.answer;
                const isChosen = chosen === oi;
                return (
                  <button key={oi} onClick={() => pick(qi, oi)} disabled={chosen !== null}
                    className={cn(
                      "flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-[13px] leading-snug transition-colors",
                      chosen === null && "cursor-pointer border-line hover:border-accent hover:bg-accent-soft/40",
                      chosen !== null && isAnswer && "border-ok bg-ok-soft",
                      chosen !== null && isChosen && !isAnswer && "border-danger bg-danger-soft",
                      chosen !== null && !isAnswer && !isChosen && "border-line opacity-60",
                    )}>
                    <span className="mt-0.5 grid size-4 shrink-0 place-items-center">
                      {chosen !== null && isAnswer && <Check className="size-4 text-ok" />}
                      {chosen !== null && isChosen && !isAnswer && <X className="size-4 text-danger" />}
                      {chosen === null && <span className="size-3 rounded-full border border-line-strong" />}
                    </span>
                    {o}
                  </button>
                );
              })}
            </div>
            {chosen !== null && (
              <p className="gw-fade-in mt-2 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] leading-relaxed text-muted">
                <span className={cn("font-semibold", chosen === it.answer ? "text-ok" : "text-danger")}>{chosen === it.answer ? "Correct. " : "Not quite. "}</span>
                {it.why}
              </p>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4 text-[13px]">
        {finished
          ? <span className="font-semibold">{correct} / {items.length} correct</span>
          : <span className="text-muted">{answered} of {items.length} answered</span>}
        {best && !finished && <span className="text-faint">Last attempt: {best.correct} / {best.total}</span>}
        {answered > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setState({ slug, picks: items.map(() => null) })}>
            <RotateCcw className="size-3.5" />Try again
          </Button>
        )}
      </div>
    </div>
  );
}
