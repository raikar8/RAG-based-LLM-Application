import type { Lesson } from "./lessons";
import { FOUNDATION_LESSONS } from "./lessons-foundations";
import { HARNESS_LESSONS } from "./lessons-harness";
import { OPTIMIZATION_LESSONS } from "./lessons-optimization";
import { OPS_LESSONS } from "./lessons-ops";

// New course lessons, appended after the original lessons. Course order comes from courses.ts, not from here.
export const EXTRA_LESSONS: Lesson[] = [...FOUNDATION_LESSONS, ...HARNESS_LESSONS, ...OPTIMIZATION_LESSONS, ...OPS_LESSONS];
