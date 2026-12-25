"use client";

import { useLayoutEffect, useRef } from "react";
import { cn } from "@/components/ui";

const INDENT = "    ";

/**
 * A small, dependency-free Python editor: a textarea with a line-number gutter, Tab / Shift+Tab indentation,
 * Enter keeping the current indent (plus one level after a colon), Ctrl/Cmd+Enter to run and Ctrl/Cmd+S to save.
 */
export function CodeEditor({ value, onChange, onRun, onSave, readOnly, className, minRows = 24 }: {
  value: string;
  onChange?: (v: string) => void;
  onRun?: () => void;
  onSave?: () => void;
  readOnly?: boolean;
  className?: string;
  minRows?: number;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  // Where the caret should go after our own edit. Applied in a layout effect, i.e. synchronously right after
  // React writes the new value (which would otherwise move the caret to the end), before the next keystroke.
  const pendingSel = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    const el = ta.current;
    if (el && pendingSel.current) {
      [el.selectionStart, el.selectionEnd] = pendingSel.current;
      pendingSel.current = null;
    }
  }, [value]);
  const lines = Math.max(value.split("\n").length, minRows);

  // Replace the selection [start, end) with text and put the caret/selection where asked.
  const edit = (start: number, end: number, text: string, selStart: number, selEnd = selStart) => {
    if (!ta.current || !onChange) return;
    pendingSel.current = [selStart, selEnd];
    onChange(value.slice(0, start) + text + value.slice(end));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === "Enter") { e.preventDefault(); onRun?.(); return; }
    if (mod && (e.key === "s" || e.key === "S")) { e.preventDefault(); onSave?.(); return; }
    if (readOnly) return;
    const el = e.currentTarget;
    const { selectionStart: s, selectionEnd: t } = el;
    const lineStart = value.lastIndexOf("\n", s - 1) + 1;

    if (e.key === "Tab") {
      e.preventDefault();
      const multi = value.slice(s, t).includes("\n");
      if (!multi && !e.shiftKey) { edit(s, t, INDENT, s + INDENT.length); return; }
      // Indent or dedent every line touched by the selection.
      const block = value.slice(lineStart, t);
      const rows = block.split("\n");
      const next = rows.map((r) => (e.shiftKey ? r.replace(/^ {1,4}/, "") : INDENT + r)).join("\n");
      const firstDelta = e.shiftKey ? -(rows[0].length - rows[0].replace(/^ {1,4}/, "").length) : INDENT.length;
      edit(lineStart, t, next, Math.max(lineStart, s + firstDelta), lineStart + next.length);
      return;
    }
    if (e.key === "Enter" && !mod) {
      e.preventDefault();
      const line = value.slice(lineStart, s);
      const indent = line.match(/^ */)?.[0] ?? "";
      const extra = /:\s*(#.*)?$/.test(line) ? INDENT : "";
      const insert = "\n" + indent + extra;
      edit(s, t, insert, s + insert.length);
      return;
    }
    if (e.key === "Backspace" && s === t && s > lineStart) {
      const before = value.slice(lineStart, s);
      if (/^ +$/.test(before)) { // in leading whitespace: delete back to the previous indent stop
        e.preventDefault();
        const remove = before.length % 4 || 4;
        edit(s - remove, s, "", s - remove);
      }
    }
  };

  return (
    // Fixed height (minRows lines): the gutter is clipped and scrolled in step with the textarea.
    <div style={{ height: `calc(${minRows} * 1.6em + 1.5rem)` }}
      className={cn("relative flex overflow-hidden rounded-lg border border-line bg-surface-2/40 font-mono text-[12.5px] leading-[1.6]", className)}>
      <div ref={gutter} aria-hidden className="select-none overflow-hidden border-r border-line bg-surface-2/70 px-2 py-3 text-right text-faint">
        {Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}
        <div>&nbsp;</div>{/* room for the textarea's horizontal scrollbar */}
      </div>
      <textarea
        ref={ta}
        value={value}
        readOnly={readOnly}
        onChange={(e) => onChange?.(e.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap="off"
        aria-label={readOnly ? "Code (read only)" : "Code editor"}
        className="h-full min-h-0 flex-1 resize-none overflow-auto bg-transparent px-3 py-3 text-ink outline-none [tab-size:4]"
      />
    </div>
  );
}
