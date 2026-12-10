import { Suspense } from "react";
import PracticeHome from "@/components/recallmap/practice/PracticeHome";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-base text-ink-2">Loading…</p>}>
      <PracticeHome />
    </Suspense>
  );
}
