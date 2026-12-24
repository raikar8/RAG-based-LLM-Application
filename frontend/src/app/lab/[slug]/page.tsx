import { Suspense } from "react";
import { notFound } from "next/navigation";
import { LESSONS, lessonBySlug } from "@/lib/lessons";
import { LessonView } from "@/components/lab/LessonView";
import { Spinner } from "@/components/ui";

// Every lesson slug is known at build time, so lessons are prerendered.
export function generateStaticParams() {
  return LESSONS.map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({ params }: PageProps<"/lab/[slug]">) {
  const { slug } = await params;
  const l = lessonBySlug(slug);
  return { title: l ? `${l.n}. ${l.title} · Harness Lab` : "Harness Lab" };
}

// The URL param is read inside Suspense, so client navigations between lessons can show the
// shared shell instantly instead of waiting on URL data (Next.js partial prefetching).
async function Lesson({ params }: { params: PageProps<"/lab/[slug]">["params"] }) {
  const { slug } = await params;
  if (!lessonBySlug(slug)) notFound();
  return <LessonView slug={slug} />;
}

export default function LessonPage({ params }: PageProps<"/lab/[slug]">) {
  return (
    <Suspense fallback={<div className="grid min-h-[60vh] place-items-center"><Spinner className="size-6" /></div>}>
      <Lesson params={params} />
    </Suspense>
  );
}
