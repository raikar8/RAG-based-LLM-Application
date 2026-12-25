import { Suspense } from "react";
import { notFound } from "next/navigation";
import { LABS, labById } from "@/lib/labs";
import { LabRunner } from "@/components/lab/LabRunner";
import { Spinner } from "@/components/ui";

export function generateStaticParams() {
  return LABS.map((l) => ({ id: l.id }));
}

export async function generateMetadata({ params }: PageProps<"/lab/practice/[id]">) {
  const { id } = await params;
  const l = labById(id);
  return { title: l ? `${l.title} · Hands-on lab` : "Hands-on lab" };
}

async function Lab({ params }: { params: PageProps<"/lab/practice/[id]">["params"] }) {
  const { id } = await params;
  if (!labById(id)) notFound();
  return <LabRunner key={id} id={id} />; // remount per lab so editor state never leaks between labs
}

export default function LabPage({ params }: PageProps<"/lab/practice/[id]">) {
  return (
    <Suspense fallback={<div className="grid min-h-[60vh] place-items-center"><Spinner className="size-6" /></div>}>
      <Lab params={params} />
    </Suspense>
  );
}
