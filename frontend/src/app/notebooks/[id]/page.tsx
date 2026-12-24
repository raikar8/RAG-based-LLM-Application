import { Suspense } from "react";
import { NotebookWorkspace } from "@/components/workspace/NotebookWorkspace";
import { Spinner } from "@/components/ui";

// The notebook id is only known at request time, so the client workspace (which reads it with
// useParams) renders inside a Suspense boundary, as Next.js Cache Components requires.
export default function NotebookPage() {
  return (
    <Suspense fallback={<div className="grid h-full place-items-center"><Spinner className="size-6" /></div>}>
      <NotebookWorkspace />
    </Suspense>
  );
}
