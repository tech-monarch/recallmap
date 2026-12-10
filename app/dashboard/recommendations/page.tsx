import { Suspense } from "react";
import RecommendationsHome from "@/components/recallmap/recommendations/RecommendationsHome";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-base text-ink-2">Loading…</p>}>
      <RecommendationsHome />
    </Suspense>
  );
}
