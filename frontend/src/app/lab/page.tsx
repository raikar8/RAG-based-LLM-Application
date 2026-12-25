import { CourseCatalog } from "@/components/lab/CourseCatalog";

export const metadata = { title: "Learning Lab · Groundwork" };

export default function LabIndex() {
  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <CourseCatalog />

      <section className="mt-14 rounded-xl border border-line p-5">
        <h2 className="text-[15px] font-semibold">Further learning</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">
          DeepLearning.AI&apos;s <a className="text-accent underline underline-offset-2" href="https://www.deeplearning.ai/courses/retrieval-augmented-generation" target="_blank" rel="noreferrer">Retrieval Augmented Generation (RAG)</a> course
          (Zain Hasan; 5 modules) covers the same ground in video form: RAG overview, retrieval and search foundations, vector databases,
          LLMs and text generation, and RAG in production. This lab was checked against its syllabus; every topic it covers has a lesson or section here,
          and the lab goes further on harness design, guardrail measurement, source lifecycle and evaluation statistics.
        </p>
      </section>
    </div>
  );
}
