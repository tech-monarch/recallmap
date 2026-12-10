import { Suspense } from "react";
import ReviewHome from "@/components/recallmap/review/ReviewHome";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-base text-ink-2">Loading…</p>}>
      <ReviewHome />
    </Suspense>
  );
}
