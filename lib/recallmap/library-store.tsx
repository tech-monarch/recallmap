"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { CreateSubjectInput, LibrarySnapshotDto, MaterialDto, MaterialStatus, SubjectDto, UploadIntentDto } from "@/src/contracts/library";
import type { Material, Subject } from "./types";
import { DEMO_MATERIALS, DEMO_SUBJECTS } from "./demo-data";
import { useMe } from "./me-store";
import { apiFetch, ApiError } from "./api";

/**
 * Library state with two clearly separate sources:
 *  - "account": a signed-in learner. Real subjects and materials from the server, never mixed with demo data.
 *  - "demo": signed out (or sign-in not configured). Labelled demonstration data held in this browser only.
 * While the account is being checked nothing is shown (no flash of demo data for someone who is signed in).
 */
export type LibraryMaterial = Material & {
  status: "demo" | "added-unprocessed" | MaterialStatus;
  content?: string;
  /** Absent means demonstration data. */
  source?: "demo" | "account";
  dataSource?: "learner" | "synthetic";
  format?: MaterialDto["format"];
  stage?: string | null;
  errorMessage?: string | null;
  pageCount?: number | null;
  charCount?: number | null;
  sizeBytes?: number | null;
};

export type ActionResult = { ok: true; id?: string; note?: string } | { ok: false; message: string };
export type NewSubjectInput = Pick<CreateSubjectInput, "title"> & Partial<Pick<CreateSubjectInput, "description" | "context" | "levelLabel" | "periodLabel" | "curriculumNodeId">>;

type Library = {
  source: "demo" | "account";
  loadState: "loading" | "ready" | "error";
  loadError: string | null;
  /** True when a background worker has reported recently. A "queued" material with no worker is waiting, not progressing. */
  workerAlive: boolean;
  subjects: Subject[];
  materials: LibraryMaterial[];
  isDemo: boolean;
  /** Demo-only synchronous helpers (kept for the demonstration workspace). */
  addSubject: (name: string, description: string) => string;
  addMaterial: (m: { subjectId: string; title: string; kind: "pdf" | "text"; content?: string }) => void;
  clearDemo: () => void;
  loadDemo: () => void;
  /** Work in both sources. In "account" they call the server and then refresh from it. */
  createSubject: (input: NewSubjectInput) => Promise<ActionResult>;
  deleteSubject: (id: string) => Promise<ActionResult>;
  addPastedText: (subjectId: string, title: string, text: string) => Promise<ActionResult>;
  uploadFile: (subjectId: string, file: File, title?: string) => Promise<ActionResult>;
  retryMaterial: (id: string) => Promise<ActionResult>;
  cancelMaterial: (id: string) => Promise<ActionResult>;
  deleteMaterial: (id: string, options?: { removeConcepts?: boolean }) => Promise<ActionResult>;
  /** Creates the sample subject (synthetic material) so the knowledge graph can be tried. Signed-in only. */
  createSample: () => Promise<ActionResult>;
  refresh: () => Promise<void>;
};

const Ctx = createContext<Library | null>(null);
const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const seedMaterials = (): LibraryMaterial[] => DEMO_MATERIALS.map((m) => ({ ...m, status: "demo" as const, source: "demo" as const }));
const ACTIVE: ReadonlySet<string> = new Set<MaterialStatus>(["queued", "processing"]);

const toSubject = (s: SubjectDto): Subject => ({ id: s.id, name: s.title, description: s.description, context: s.context, levelLabel: s.levelLabel, periodLabel: s.periodLabel, templateTitle: s.curriculumTemplateTitle });
const toMaterial = (m: MaterialDto): LibraryMaterial => ({
  id: m.id,
  subjectId: m.subjectId,
  title: m.title,
  kind: m.format === "pdf" ? "pdf" : "text",
  addedAt: m.createdAt,
  status: m.status,
  source: "account",
  dataSource: m.dataSource,
  format: m.format,
  stage: m.stage,
  errorMessage: m.errorMessage,
  pageCount: m.pageCount,
  charCount: m.charCount,
  sizeBytes: m.sizeBytes,
});
const fail = (err: unknown): ActionResult => ({ ok: false, message: err instanceof ApiError ? err.message : "Something went wrong. Please try again." });

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const source: "demo" | "account" = me.status === "signed-in" ? "account" : "demo";
  const waiting = me.status === "loading";
  // If we could not even tell who is signed in, show nothing rather than guess (demo data must never stand in for a real library).
  const accountUnknown = me.status === "error";

  // Demo state (this browser only).
  const [demoSubjects, setDemoSubjects] = useState<Subject[]>(DEMO_SUBJECTS);
  const [demoMaterials, setDemoMaterials] = useState<LibraryMaterial[]>(seedMaterials);
  const [isDemo, setIsDemo] = useState(true);

  // Account state (from the server).
  const [snap, setSnap] = useState<{ subjects: Subject[]; materials: LibraryMaterial[]; workerAlive: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    if (accountUnknown) return void window.location.reload();
    if (source !== "account") return;
    const mine = ++seq.current;
    try {
      const d = await apiFetch<LibrarySnapshotDto>("/api/v1/library");
      if (mine !== seq.current) return; // a newer request already answered
      setSnap({ subjects: d.subjects.map(toSubject), materials: d.materials.map(toMaterial), workerAlive: d.workerAlive });
      setLoadError(null);
    } catch (err) {
      if (mine !== seq.current) return;
      setLoadError(err instanceof ApiError ? err.message : "Your library could not be loaded.");
    }
  }, [source, accountUnknown]);

  useEffect(() => {
    if (source !== "account") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load from the server
    void refresh();
  }, [source, refresh]);

  // Poll only while something is being processed; slow down after a minute. Stops when nothing is active or the tab is hidden.
  const anyActive = snap?.materials.some((m) => ACTIVE.has(m.status)) ?? false;
  useEffect(() => {
    if (source !== "account" || !anyActive) return;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
      timer = setTimeout(tick, Date.now() - started > 60_000 ? 10_000 : 3_000);
    };
    timer = setTimeout(tick, 3_000);
    return () => clearTimeout(timer);
  }, [source, anyActive, refresh]);

  /* ---- demo helpers ---- */
  const addSubject = useCallback((name: string, description: string) => {
    const id = uid("sub-");
    setDemoSubjects((s) => [...s, { id, name: name.trim(), description: description.trim() }]);
    return id;
  }, []);
  const addMaterial: Library["addMaterial"] = useCallback((m) => {
    setDemoMaterials((list) => [...list, { id: uid("mat-"), subjectId: m.subjectId, title: m.title.trim(), kind: m.kind, addedAt: "Just now", status: "added-unprocessed", content: m.content, source: "demo" }]);
  }, []);
  const clearDemo = useCallback(() => {
    setDemoSubjects([]);
    setDemoMaterials([]);
    setIsDemo(false);
  }, []);
  const loadDemo = useCallback(() => {
    setDemoSubjects(DEMO_SUBJECTS);
    setDemoMaterials(seedMaterials());
    setIsDemo(true);
  }, []);

  /* ---- actions ---- */
  const run = useCallback(
    async (fn: () => Promise<ActionResult>): Promise<ActionResult> => {
      try {
        const r = await fn();
        await refresh();
        return r;
      } catch (err) {
        await refresh();
        return fail(err);
      }
    },
    [refresh],
  );

  const createSubject: Library["createSubject"] = useCallback(
    async (input) => {
      if (source === "demo") return { ok: true, id: addSubject(input.title, input.description ?? "") };
      return run(async () => {
        const s = await apiFetch<SubjectDto>("/api/v1/subjects", { method: "POST", json: input });
        return { ok: true, id: s.id };
      });
    },
    [source, addSubject, run],
  );
  const deleteSubject: Library["deleteSubject"] = useCallback(
    async (id) => {
      if (source === "demo") {
        setDemoSubjects((l) => l.filter((s) => s.id !== id));
        setDemoMaterials((l) => l.filter((m) => m.subjectId !== id));
        return { ok: true };
      }
      return run(async () => {
        await apiFetch(`/api/v1/subjects/${id}?confirm=yes`, { method: "DELETE" });
        return { ok: true };
      });
    },
    [source, run],
  );
  const addPastedText: Library["addPastedText"] = useCallback(
    async (subjectId, title, text) => {
      if (source === "demo") {
        addMaterial({ subjectId, title, kind: "text", content: text });
        return { ok: true };
      }
      return run(async () => {
        const m = await apiFetch<MaterialDto>(`/api/v1/subjects/${subjectId}/materials`, { method: "POST", json: { title, text } });
        return { ok: true, id: m.id };
      });
    },
    [source, addMaterial, run],
  );
  const uploadFile: Library["uploadFile"] = useCallback(
    async (subjectId, file, title) => {
      if (source === "demo") {
        addMaterial({ subjectId, title: title || file.name.replace(/\.[^.]+$/, ""), kind: "pdf" });
        return { ok: true };
      }
      return run(async () => {
        const intent = await apiFetch<UploadIntentDto>(`/api/v1/subjects/${subjectId}/materials/uploads`, {
          method: "POST",
          json: { filename: file.name, contentType: file.type, size: file.size, ...(title ? { title } : {}) },
        });
        const m = await apiFetch<MaterialDto>(intent.upload.url, { method: "PUT", raw: file });
        return { ok: true, id: m.id };
      });
    },
    [source, addMaterial, run],
  );
  const retryMaterial: Library["retryMaterial"] = useCallback(
    (id) => (source === "demo" ? Promise.resolve({ ok: true }) : run(async () => (await apiFetch(`/api/v1/materials/${id}/retry`, { method: "POST" }), { ok: true, id }))),
    [source, run],
  );
  const cancelMaterial: Library["cancelMaterial"] = useCallback(
    (id) => (source === "demo" ? Promise.resolve({ ok: true }) : run(async () => (await apiFetch(`/api/v1/materials/${id}/cancel`, { method: "POST" }), { ok: true, id }))),
    [source, run],
  );
  const deleteMaterial: Library["deleteMaterial"] = useCallback(
    async (id, options) => {
      if (source === "demo") {
        setDemoMaterials((l) => l.filter((m) => m.id !== id));
        return { ok: true };
      }
      return run(async () => {
        const r = await apiFetch<{ removedConcepts: number; keptConcepts: number }>(`/api/v1/materials/${id}?concepts=${options?.removeConcepts ? "remove" : "keep"}`, { method: "DELETE" });
        const note = r.removedConcepts || r.keptConcepts
          ? `${r.removedConcepts} concept${r.removedConcepts === 1 ? "" : "s"} removed, ${r.keptConcepts} kept (their evidence from this material was erased).`
          : undefined;
        return { ok: true as const, note };
      });
    },
    [source, run],
  );
  const createSample: Library["createSample"] = useCallback(
    async () => {
      if (source === "demo") return { ok: false, message: "Sign in to try the sample subject." };
      return run(async () => ({ ok: true as const, id: (await apiFetch<SubjectDto>("/api/v1/sample-subject", { method: "POST" })).id }));
    },
    [source, run],
  );

  const value = useMemo<Library>(() => {
    const account = source === "account";
    return {
      source,
      loadState: waiting || (account && !snap && !loadError) ? "loading" : accountUnknown || (account && !snap && loadError) ? "error" : "ready",
      loadError: accountUnknown ? "We could not check your account." : account ? loadError : null,
      workerAlive: account ? (snap?.workerAlive ?? false) : false,
      subjects: waiting || accountUnknown ? [] : account ? (snap?.subjects ?? []) : demoSubjects,
      materials: waiting || accountUnknown ? [] : account ? (snap?.materials ?? []) : demoMaterials,
      isDemo: !waiting && !accountUnknown && !account && isDemo,
      addSubject, addMaterial, clearDemo, loadDemo,
      createSubject, deleteSubject, addPastedText, uploadFile, retryMaterial, cancelMaterial, deleteMaterial, createSample, refresh,
    };
  }, [source, waiting, accountUnknown, snap, loadError, demoSubjects, demoMaterials, isDemo, addSubject, addMaterial, clearDemo, loadDemo, createSubject, deleteSubject, addPastedText, uploadFile, retryMaterial, cancelMaterial, deleteMaterial, createSample, refresh]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLibrary() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLibrary must be used inside LibraryProvider");
  return v;
}
