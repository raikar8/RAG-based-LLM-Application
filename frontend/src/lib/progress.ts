"use client";

import { useSyncExternalStore } from "react";

/** Course progress, kept in this browser only (localStorage). Nothing is sent to the server. */
export interface Progress {
  done: string[];
  quiz: Record<string, { correct: number; total: number }>;
  /** Hands-on lab results: best run so far, by lab id. */
  labs?: Record<string, { passed: number; total: number }>;
}

const KEY = "gw-lab-progress-v1";
const EMPTY: Progress = { done: [], quiz: {} };
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: Progress } = { raw: null, value: EMPTY };

function read(): Progress {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { return EMPTY; }
  if (raw === cache.raw) return cache.value; // same string → same object, as useSyncExternalStore requires
  let value = EMPTY;
  try {
    const p = raw ? JSON.parse(raw) : null;
    if (p && Array.isArray(p.done) && p.quiz && typeof p.quiz === "object") value = p;
  } catch { /* corrupt entry: start fresh */ }
  cache = { raw, value };
  return value;
}

function write(next: Progress) {
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
  listeners.forEach((f) => f());
}

function subscribe(f: () => void) {
  listeners.add(f);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) f(); }; // other tabs
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(f); window.removeEventListener("storage", onStorage); };
}

export function useProgress(): Progress {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

export function setDone(slug: string, done: boolean) {
  const p = read();
  const set = new Set(p.done);
  if (done) set.add(slug); else set.delete(slug);
  write({ ...p, done: [...set] });
}

export function recordQuiz(slug: string, correct: number, total: number) {
  const p = read();
  write({ ...p, quiz: { ...p.quiz, [slug]: { correct, total } } });
}

export function recordLab(id: string, passed: number, total: number) {
  const p = read();
  const prev = p.labs?.[id];
  if (prev && prev.passed >= passed && prev.total === total) return; // keep the best run
  write({ ...p, labs: { ...p.labs, [id]: { passed, total } } });
}

export function resetProgress() {
  write(EMPTY);
}
