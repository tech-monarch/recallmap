"use client";

import { select } from "@/components/recallmap/styles";

export default function SubjectPicker({ subjects, value, onChange }: { subjects: { id: string; name: string }[]; value: string; onChange: (id: string) => void }) {
  if (subjects.length < 2) return null;
  return (
    <label className="mb-5 flex items-center gap-2 font-ui text-sm font-semibold text-ink-2">
      Subject
      <select className={select} value={value} onChange={(e) => onChange(e.target.value)}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
    </label>
  );
}
