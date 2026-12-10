"use client";

import { PageHeader } from "@/components/recallmap/shared";
import AttemptRunner from "./AttemptRunner";

/** `/dashboard/practice/attempt/{id}`: answer an attempt, or read its result. Also where a B9 review session sends the learner. */
export default function AttemptPage({ id }: { id: string }) {
  return (
    <div className="space-y-6">
      <PageHeader title="Practice" description="Answer what you can. Each answer you give is recorded as evidence of what you showed." />
      <AttemptRunner attemptId={id} />
    </div>
  );
}
