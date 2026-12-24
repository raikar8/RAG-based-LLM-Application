"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, SlidersHorizontal, Square } from "lucide-react";
import { PRESETS } from "@/lib/harness";
import { cn } from "@/components/ui";
import { HarnessSettings, Overrides } from "@/components/harness/HarnessSettings";

export function Composer({ onSend, onStop, busy, disabled, selectedCount, totalCount, preset, setPreset, overrides, setOverrides, value, setValue }: {
  onSend: (q: string) => void; onStop: () => void; busy: boolean; disabled?: boolean; selectedCount: number; totalCount: number;
  preset: string; setPreset: (p: string) => void; overrides: Overrides; setOverrides: (o: Overrides) => void;
  value: string; setValue: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ta.current) return;
    ta.current.style.height = "0px";
    ta.current.style.height = `${Math.min(180, ta.current.scrollHeight)}px`;
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (pop.current && !pop.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const send = () => { const q = value.trim(); if (!q || busy || disabled) return; onSend(q); setValue(""); };
  const presetLabel = PRESETS.find((p) => p.value === preset)?.label ?? preset;
  const customized = Object.keys(overrides).length > 0;

  return (
    <div className="relative rounded-2xl border border-line bg-surface p-2 shadow-card focus-within:border-accent/60">
      <textarea
        ref={ta} value={value} onChange={(e) => setValue(e.target.value)} rows={1}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        placeholder={disabled ? "Add a source to start asking questions" : selectedCount === 0 ? "Select at least one source on the left" : "Ask about your sources…"}
        disabled={disabled}
        className="block max-h-[180px] w-full resize-none bg-transparent px-2.5 py-2 text-[14.5px] outline-none placeholder:text-faint"
      />
      <div className="flex items-center gap-2 px-1 pt-1">
        <div className="relative" ref={pop}>
          <button onClick={() => setOpen(!open)}
            className={cn("flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[12px] font-medium transition-colors",
              open ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-ink")}>
            <SlidersHorizontal className="size-3.5" />{presetLabel}{customized && <span className="size-1.5 rounded-full bg-accent" />}
          </button>
          {open && (
            <div className="gw-fade-in absolute bottom-full left-0 z-30 mb-2 max-h-[70vh] w-[340px] overflow-y-auto rounded-2xl border border-line bg-surface p-4 shadow-pop">
              <HarnessSettings preset={preset} setPreset={setPreset} overrides={overrides} setOverrides={setOverrides} />
            </div>
          )}
        </div>
        <span className="text-[11.5px] text-faint">{selectedCount} of {totalCount} sources</span>
        <span className="ml-auto hidden text-[11px] text-faint sm:inline">Enter to send · Shift+Enter for a new line</span>
        {busy ? (
          <button onClick={onStop} className="grid size-8 cursor-pointer place-items-center rounded-xl bg-ink text-bg" aria-label="Stop"><Square className="size-3.5" /></button>
        ) : (
          <button onClick={send} disabled={!value.trim() || disabled || selectedCount === 0}
            className="grid size-8 cursor-pointer place-items-center rounded-xl bg-accent text-accent-text transition-opacity disabled:cursor-not-allowed disabled:opacity-40" aria-label="Send">
            <ArrowUp className="size-4" />
          </button>
        )}
      </div>
    </div>
  );
}
