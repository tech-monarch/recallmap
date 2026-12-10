import { Suspense } from "react";
import AttemptPage from "@/components/recallmap/practice/AttemptPage";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<p className="text-base text-ink-2">Loading…</p>}>
      <AttemptPage id={id} />
    </Suspense>
  );
}
