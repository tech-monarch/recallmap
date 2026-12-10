"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Clock, FileText, FileUp, Library, Loader2, Network, Plus, RotateCcw, Sparkles, Trash2, Type, XCircle } from "lucide-react";
import type { CurriculumTemplateDto, CurriculumTreeDto, SubjectContext } from "@/src/contracts/library";
import { DemoBadge, EmptyState, PageHeader } from "@/components/recallmap/shared";
import { btnPrimary, btnSecondary, cardTitle, field, select } from "@/components/recallmap/styles";
import { apiFetch } from "@/lib/recallmap/api";
import { useLibrary, type ActionResult, type LibraryMaterial } from "@/lib/recallmap/library-store";
import type { Subject } from "@/lib/recallmap/types";

const CONTEXT_LABEL: Record<SubjectContext, string> = { school: "School", tertiary: "University or college", independent: "Independent learning" };
const LEVEL_HINT: Record<SubjectContext, string> = { school: "Class or year, e.g. SS 2", tertiary: "Level or year, e.g. 200 Level", independent: "" };
const PERIOD_HINT: Record<SubjectContext, string> = { school: "Term, e.g. Second term", tertiary: "Semester, e.g. Semester 1", independent: "" };
const ACCEPT = ".pdf,.docx,.pptx,.txt,.md,.markdown";
const FORMAT_LABEL: Record<string, string> = { pdf: "PDF", docx: "Word", pptx: "PowerPoint", text: "Text", markdown: "Markdown" };

export default function LibraryView() {
  const lib = useLibrary();
  const { subjects, materials, isDemo, source, loadState } = lib;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<"none" | "subject" | "material">("none");
  const [notice, setNotice] = useState("");
  const [sampling, setSampling] = useState(false);
  const selected = subjects.find((s) => s.id === selectedId) ?? subjects[0] ?? null;
  async function trySample() {
    setSampling(true);
    const r = await lib.createSample();
    setSampling(false);
    if (r.ok) {
      if (r.id) setSelectedId(r.id);
      setNotice("Sample subject added. Its material is being processed.");
    } else setNotice(r.message);
  }
  const subjectMaterials = selected ? materials.filter((m) => m.subjectId === selected.id) : [];

  const header = (
    <PageHeader
      title="My Library"
      description="Subjects and the materials you learn from."
      actions={
        <div className="flex items-center gap-2">
          {isDemo ? <DemoBadge label="Showing demonstration subjects" /> : null}
          {loadState === "ready" && source === "account" && !subjects.some((s) => s.name.startsWith("Sample:")) && (
            <button className={btnSecondary} disabled={sampling} onClick={trySample}><Sparkles className="h-4 w-4" />{sampling ? "Adding…" : "Try a sample subject"}</button>
          )}
          {loadState === "ready" && <button className={btnPrimary} onClick={() => { setPanel("subject"); setNotice(""); }}><Plus className="h-4 w-4" />New subject</button>}
        </div>
      }
    />
  );

  if (loadState === "loading") return <div>{header}<p role="status" className="flex items-center gap-2 text-base text-ink-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading your library…</p></div>;
  if (loadState === "error") {
    return (
      <div>
        {header}
        <EmptyState icon={AlertCircle} title="Your library could not be loaded" body={`${lib.loadError ?? "Something went wrong."} Your subjects and materials are safe.`} action={<button className={btnPrimary} onClick={() => void lib.refresh()}>Try again</button>} />
      </div>
    );
  }

  return (
    <div>
      {header}
      <p className="sr-only" role="status" aria-live="polite">{notice}</p>
      {notice && <p className="mb-4 rounded-xl border border-line bg-card px-4 py-2.5 text-[14px] font-semibold text-ink-2" aria-hidden>{notice}</p>}

      {panel === "subject" && (
        <NewSubjectPanel
          source={source}
          onCancel={() => setPanel("none")}
          onCreate={async (input) => {
            const r = await lib.createSubject(input);
            if (r.ok) {
              if (r.id) setSelectedId(r.id);
              setPanel("none");
              setNotice(`Subject ${input.title} created.`);
            }
            return r;
          }}
        />
      )}

      {subjects.length === 0 ? (
        <EmptyState
          icon={Library}
          title="Your library is empty"
          body="Create a subject, then add a document or notes. Each subject gets its own map."
          action={<div className="flex gap-2"><button className={btnPrimary} onClick={() => setPanel("subject")}><Plus className="h-4 w-4" />Create a subject</button>{source === "demo" && <button className={btnSecondary} onClick={lib.loadDemo}>Load demonstration data</button>}{source === "account" && <button className={btnSecondary} disabled={sampling} onClick={trySample}><Sparkles className="h-4 w-4" />Try a sample subject</button>}</div>}
        />
      ) : (
        <div className="grid gap-6 md:grid-cols-[230px_minmax(0,1fr)]">
          <nav aria-label="Subjects" className="space-y-2.5">
            {subjects.map((s) => {
              const count = materials.filter((m) => m.subjectId === s.id).length;
              const active = selected?.id === s.id;
              return (
                <button key={s.id} onClick={() => { setSelectedId(s.id); setPanel("none"); }} aria-current={active} className={`w-full rounded-2xl border-2 px-4 py-3.5 text-left transition-all duration-200 ${active ? "border-brand bg-brand-soft" : "rm-lift border-line bg-card"}`}>
                  <p className={`font-ui text-[15px] font-bold ${active ? "text-brand-text" : "text-ink"}`}>{s.name}</p>
                  <p className="text-[13px] text-ink-2">{[s.levelLabel, `${count} material${count === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</p>
                </button>
              );
            })}
            {isDemo && <button className="w-full pt-2 text-left text-[14px] text-ink-2 underline underline-offset-2 hover:text-ink" onClick={lib.clearDemo}>Remove demonstration data</button>}
          </nav>

          {selected && (
            <section aria-label={`${selected.name} materials`}>
              <SubjectHeader subject={selected} materialCount={subjectMaterials.length} source={source} onAdd={() => { setPanel("material"); setNotice(""); }} onDelete={async () => { const r = await lib.deleteSubject(selected.id); if (r.ok) { setSelectedId(null); setNotice(`Subject ${selected.name} deleted.`); } return r; }} />
              {panel === "material" && (
                <AddMaterialPanel
                  subject={selected}
                  source={source}
                  onCancel={() => setPanel("none")}
                  onPaste={async (title, text) => { const r = await lib.addPastedText(selected.id, title, text); if (r.ok) { setPanel("none"); setNotice(source === "account" ? "Material added. Processing will start shortly." : "Demo material added."); } return r; }}
                  onFile={async (file, title) => { const r = await lib.uploadFile(selected.id, file, title); if (r.ok) { setPanel("none"); setNotice(source === "account" ? "File uploaded. Processing will start shortly." : "Demo material added."); } return r; }}
                />
              )}
              {subjectMaterials.length === 0 ? (
                <div className="mt-4"><EmptyState icon={FileText} title="No material in this subject yet" body="Add a document or notes to start." action={<button className={btnPrimary} onClick={() => setPanel("material")}><Plus className="h-4 w-4" />Add material</button>} /></div>
              ) : (
                <ul className="mt-5 grid gap-3">
                  {subjectMaterials.map((m) => <MaterialRow key={m.id} m={m} workerAlive={lib.workerAlive} onRetry={() => lib.retryMaterial(m.id)} onCancel={() => lib.cancelMaterial(m.id)} onDelete={async (o) => { const r = await lib.deleteMaterial(m.id, o); if (r.ok && r.note) setNotice(r.note); return r; }} />)}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function SubjectHeader({ subject, materialCount, source, onAdd, onDelete }: { subject: Subject; materialCount: number; source: "demo" | "account"; onAdd: () => void; onDelete: () => Promise<ActionResult> }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const chips = [subject.context ? CONTEXT_LABEL[subject.context] : null, subject.levelLabel, subject.periodLabel].filter(Boolean) as string[];
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-ui text-[20px] font-bold tracking-[-0.02em] text-ink">{subject.name}</h3>
          {subject.description && <p className="text-base text-ink-2">{subject.description}</p>}
          {chips.length > 0 && <p className="mt-1 text-[13px] text-ink-2">{chips.join(" · ")}{subject.templateTitle ? ` · from “${subject.templateTitle}”` : ""}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/dashboard/map?subject=${subject.id}`} className={btnSecondary}><Network className="h-4 w-4" />Knowledge map</Link>
          <button className={btnPrimary} onClick={onAdd}><Plus className="h-4 w-4" />Add material</button>
          {source === "account" && <button className={btnSecondary} onClick={() => setConfirming(true)} aria-label={`Delete subject ${subject.name}`}><Trash2 className="h-4 w-4" />Delete</button>}
        </div>
      </div>
      {confirming && (
        <div role="alertdialog" aria-label="Confirm deleting subject" className="rm-enter mt-4 rounded-2xl border border-bad-ink/40 bg-card p-5">
          <p className="font-ui text-[15px] font-semibold text-ink">Delete “{subject.name}”?</p>
          <p className="mt-1 text-[14px] text-ink-2">This permanently deletes the subject, its {materialCount} material{materialCount === 1 ? "" : "s"} and the text extracted from them. This cannot be undone.</p>
          {error && <p role="alert" className="mt-2 text-sm font-semibold text-bad-ink">{error}</p>}
          <div className="mt-3 flex gap-2">
            <button className={btnPrimary} onClick={async () => { const r = await onDelete(); if (!r.ok) setError(r.message); }}>Yes, delete everything</button>
            <button className={btnSecondary} onClick={() => setConfirming(false)}>Keep it</button>
          </div>
        </div>
      )}
    </div>
  );
}

function NewSubjectPanel({ source, onCreate, onCancel }: { source: "demo" | "account"; onCreate: (i: { title: string; description: string; context: SubjectContext; levelLabel: string | null; periodLabel: string | null; curriculumNodeId: string | null }) => Promise<ActionResult>; onCancel: () => void }) {
  const id = useId();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [context, setContext] = useState<SubjectContext>("independent");
  const [level, setLevel] = useState("");
  const [period, setPeriod] = useState("");
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<CurriculumTemplateDto[] | null>(null);
  const [tree, setTree] = useState<CurriculumTreeDto | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (source !== "account") return;
    let cancelled = false;
    apiFetch<{ templates: CurriculumTemplateDto[] }>("/api/v1/curriculum/templates").then((d) => !cancelled && setTemplates(d.templates)).catch(() => !cancelled && setTemplates([]));
    return () => { cancelled = true; };
  }, [source]);

  const pickTemplate = async (slug: string) => {
    setNodeId(null);
    setTree(null);
    if (!slug) return;
    try { setTree(await apiFetch<CurriculumTreeDto>(`/api/v1/curriculum/templates/${slug}`)); } catch { setError("That outline could not be loaded. You can still create the subject yourself."); }
  };
  const startable = tree?.nodes.filter((n) => ["subject", "course", "module"].includes(n.kind)) ?? [];
  const pickNode = (value: string) => {
    setNodeId(value || null);
    const n = startable.find((x) => x.id === value);
    if (!n || !tree) return;
    setTitle(n.title);
    setContext(tree.template.audience === "general" ? "independent" : tree.template.audience);
    setLevel(n.levelLabel ?? (tree.nodes.find((p) => p.id === n.parentId)?.levelLabel ?? ""));
    setPeriod(n.periodLabel ?? "");
  };

  async function submit() {
    if (!title.trim()) return setError("Give the subject a name.");
    setBusy(true);
    setError("");
    const r = await onCreate({ title: title.trim(), description: description.trim(), context, levelLabel: context === "independent" ? null : level.trim() || null, periodLabel: context === "independent" ? null : period.trim() || null, curriculumNodeId: nodeId });
    setBusy(false);
    if (!r.ok) setError(r.message);
  }

  return (
    <section className="rm-enter mb-6 rounded-[24px] border border-line bg-card p-6" aria-label="Create subject">
      <h3 className={cardTitle}>Create a subject</h3>
      <p className="mt-1 text-[14px] text-ink-2">A subject is anything you are studying: a school subject, a university course, or something you are learning on your own.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block text-[13px] font-semibold text-ink-2" htmlFor={`${id}-ctx`}>How are you studying it?
          <select id={`${id}-ctx`} className={`${select} mt-1 w-full`} value={context} onChange={(e) => setContext(e.target.value as SubjectContext)}>
            {(Object.keys(CONTEXT_LABEL) as SubjectContext[]).map((c) => <option key={c} value={c}>{CONTEXT_LABEL[c]}</option>)}
          </select>
        </label>
        {source === "account" && templates && templates.length > 0 && (
          <label className="block text-[13px] font-semibold text-ink-2" htmlFor={`${id}-tpl`}>Start from an outline (optional)
            <select id={`${id}-tpl`} className={`${select} mt-1 w-full`} defaultValue="" onChange={(e) => void pickTemplate(e.target.value)}>
              <option value="">No outline: I will name it myself</option>
              {templates.map((t) => <option key={t.slug} value={t.slug}>{t.title}</option>)}
            </select>
          </label>
        )}
      </div>
      {tree && (
        <div className="mt-3">
          <label className="block text-[13px] font-semibold text-ink-2" htmlFor={`${id}-node`}>Choose from the outline
            <select id={`${id}-node`} className={`${select} mt-1 w-full`} value={nodeId ?? ""} onChange={(e) => pickNode(e.target.value)}>
              <option value="">Choose a subject or course…</option>
              {startable.map((n) => <option key={n.id} value={n.id}>{[n.levelLabel ?? tree.nodes.find((p) => p.id === n.parentId)?.levelLabel, n.code, n.title, n.periodLabel].filter(Boolean).join(" · ")}</option>)}
            </select>
          </label>
          <p className="mt-1 text-[13px] text-ink-3">{tree.template.sourceNote}</p>
        </div>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <input className={field} placeholder="Subject name, e.g. Database Systems" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Subject name" maxLength={120} />
        <input className={field} placeholder="Short description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Subject description" maxLength={600} />
        {context !== "independent" && (
          <>
            <input className={field} placeholder={`${LEVEL_HINT[context]} (optional)`} value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Level" maxLength={60} />
            <input className={field} placeholder={`${PERIOD_HINT[context]} (optional)`} value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Term or semester" maxLength={60} />
          </>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-bad-ink">{error}</p>}
      <div className="mt-3 flex gap-2"><button className={btnPrimary} onClick={submit} disabled={busy}>{busy ? "Creating…" : "Create subject"}</button><button className={btnSecondary} onClick={onCancel}>Cancel</button></div>
    </section>
  );
}

function AddMaterialPanel({ subject, source, onFile, onPaste, onCancel }: { subject: Subject; source: "demo" | "account"; onFile: (f: File, title?: string) => Promise<ActionResult>; onPaste: (title: string, text: string) => Promise<ActionResult>; onCancel: () => void }) {
  const [mode, setMode] = useState<"file" | "text">("file");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setError("");
    if (mode === "file") {
      if (!file) return setError("Choose a file.");
      if (!/\.(pdf|docx|pptx|txt|md|markdown)$/i.test(file.name)) return setError("That file type is not supported yet. Supported: PDF with selectable text, DOCX, PPTX, TXT and Markdown.");
    } else {
      if (!title.trim()) return setError("Give the material a title.");
      if (text.trim().length < 20) return setError("Paste a little more content.");
    }
    setBusy(true);
    const r = mode === "file" ? await onFile(file!, title.trim() || undefined) : await onPaste(title.trim(), text);
    setBusy(false);
    if (!r.ok) setError(r.message);
  }

  const tab = (m: "file" | "text") => `inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 font-ui text-[13px] font-semibold ${mode === m ? "bg-brand text-white" : "text-ink-2 hover:text-ink"}`;
  return (
    <div className="rm-enter mt-4 rounded-[24px] border border-line bg-card p-6" aria-label="Add material">
      <p className={cardTitle}>Add to {subject.name}</p>
      <div className="mt-3 inline-flex rounded-full border border-line-strong p-1" role="group" aria-label="How to add">
        <button onClick={() => setMode("file")} aria-pressed={mode === "file"} className={tab("file")}><FileUp className="h-3.5 w-3.5" />Upload a file</button>
        <button onClick={() => setMode("text")} aria-pressed={mode === "text"} className={tab("text")}><Type className="h-3.5 w-3.5" />Paste text</button>
      </div>
      <div className="mt-3 space-y-3">
        <input className={field} placeholder={mode === "file" ? "Title (optional, defaults to the file name)" : "Title"} value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Material title" maxLength={200} />
        {mode === "file" ? (
          <>
            <input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="File" className="block w-full text-sm text-ink-2 file:mr-3 file:cursor-pointer file:rounded-full file:border-0 file:bg-brand-soft file:px-4 file:py-2 file:font-ui file:text-sm file:font-semibold file:text-brand-text hover:file:bg-brand-line" />
            <p className="text-[13px] text-ink-3">PDF with selectable text, Word (.docx), PowerPoint (.pptx), plain text and Markdown. Scanned pages and images cannot be read yet.</p>
          </>
        ) : (
          <textarea className={`${field} min-h-32`} placeholder="Paste notes or lessons here" value={text} onChange={(e) => setText(e.target.value)} aria-label="Material text" />
        )}
      </div>
      {source === "demo" && <p className="mt-2 text-[13px] text-ink-3">Demo only: sign in to upload and process real files.</p>}
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-bad-ink">{error}</p>}
      <div className="mt-3 flex gap-2"><button className={btnPrimary} onClick={save} disabled={busy}>{busy ? (mode === "file" ? "Uploading…" : "Adding…") : "Add material"}</button><button className={btnSecondary} onClick={onCancel} disabled={busy}>Cancel</button></div>
    </div>
  );
}

/** What the learner is told about a material. Never claims progress that is not happening. */
export function describeStatus(m: LibraryMaterial, workerAlive: boolean): { label: string; detail?: string; tone: "ok" | "wait" | "bad" | "plain"; Icon: typeof Clock } {
  const meta = [m.format ? FORMAT_LABEL[m.format] : m.kind === "pdf" ? "PDF" : "Text"];
  switch (m.status) {
    case "demo": return { label: `${meta[0]}, demonstration material`, tone: "plain", Icon: FileText };
    case "added-unprocessed": return { label: `${meta[0]}, not processed (demo)`, tone: "plain", Icon: FileText };
    case "awaiting_upload": return { label: "Upload did not finish", detail: "You can delete this and add the file again.", tone: "bad", Icon: AlertCircle };
    case "queued":
      return workerAlive
        ? { label: "Waiting its turn", detail: "Processing will start shortly.", tone: "wait", Icon: Clock }
        : { label: "Waiting for the background worker", detail: "Nothing has been processed yet. It will continue when the service is running.", tone: "wait", Icon: Clock };
    case "processing": return { label: m.stage === "chunking" ? "Processing: organising the text" : "Processing: reading the file", tone: "wait", Icon: Loader2 };
    case "ready": return { label: `Ready${m.pageCount ? `, ${m.pageCount} ${m.format === "pptx" ? "slides" : "pages"}` : ""}${m.charCount ? `, ${m.charCount.toLocaleString("en")} characters` : ""}`, tone: "ok", Icon: CheckCircle2 };
    case "failed": return { label: "Could not be processed", detail: m.errorMessage ?? "Something went wrong.", tone: "bad", Icon: XCircle };
    case "cancelled": return { label: "Cancelled", tone: "plain", Icon: XCircle };
  }
}

function MaterialRow({ m, workerAlive, onRetry, onCancel, onDelete }: { m: LibraryMaterial; workerAlive: boolean; onRetry: () => Promise<ActionResult>; onCancel: () => Promise<ActionResult>; onDelete: (o: { removeConcepts: boolean }) => Promise<ActionResult> }) {
  const [alsoRemove, setAlsoRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const s = describeStatus(m, workerAlive);
  const act = async (fn: () => Promise<ActionResult>) => { setBusy(true); setError(""); const r = await fn(); setBusy(false); if (!r.ok) setError(r.message); };
  const account = m.source === "account";
  const tone = s.tone === "bad" ? "text-bad-ink" : "text-ink-2";
  return (
    <li className="rm-lift rounded-2xl border border-line bg-card px-4 py-3.5">
      <div className="flex items-center gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[16px] bg-brand-soft text-brand">{m.kind === "pdf" ? <FileText className="h-5 w-5" /> : <Type className="h-5 w-5" />}</div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-ui text-[15px] font-semibold text-ink">{m.title}{m.dataSource === "synthetic" && <span className="ml-2 rounded-full bg-idle-soft px-2 py-0.5 align-middle text-[11.5px] font-semibold text-ink-2">Sample</span>}</p>
          <p className={`flex items-center gap-1.5 text-[13px] ${tone}`}><s.Icon className={`h-3.5 w-3.5 shrink-0 ${m.status === "processing" ? "animate-spin" : ""}`} aria-hidden />{s.label}</p>
          {s.detail && <p className={`text-[13px] ${s.tone === "bad" ? "text-bad-ink" : "text-ink-3"}`}>{s.detail}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {(m.status === "ready" || m.status === "demo" || m.status === "added-unprocessed") && <Link href={`/dashboard/sessions?material=${m.id}`} className={btnSecondary}>{m.status === "ready" ? "Read and study" : "Study"}</Link>}
          {account && (m.status === "queued" || m.status === "processing") && <button className={btnSecondary} disabled={busy} onClick={() => void act(onCancel)}>Cancel</button>}
          {account && (m.status === "failed" || m.status === "cancelled") && <button className={btnSecondary} disabled={busy} onClick={() => void act(onRetry)}><RotateCcw className="h-4 w-4" />Retry</button>}
          <button className={btnSecondary} disabled={busy} onClick={() => setConfirming(true)} aria-label={`Delete ${m.title}`}><Trash2 className="h-4 w-4" /></button>
        </div>
      </div>
      {confirming && (
        <div role="alertdialog" aria-label={`Confirm deleting ${m.title}`} className="mt-3 rounded-xl border border-line-strong p-3">
          <p className="text-[14px] text-ink-2">Delete this material{account ? " and its extracted text" : ""}? This cannot be undone.{account ? " Any quotes from it in your knowledge map are erased." : ""}</p>
          {account && (
            <label className="mt-2 flex cursor-pointer items-start gap-2 text-[13.5px] text-ink-2">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--brand)]" checked={alsoRemove} onChange={(e) => setAlsoRemove(e.target.checked)} />
              <span>Also remove suggested concepts that came only from this material. Concepts you accepted, edited or connected are always kept.</span>
            </label>
          )}
          <div className="mt-2 flex gap-2"><button className={btnPrimary} disabled={busy} onClick={() => void act(() => onDelete({ removeConcepts: alsoRemove }))}>Yes, delete</button><button className={btnSecondary} onClick={() => setConfirming(false)}>Keep it</button></div>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-bad-ink">{error}</p>}
    </li>
  );
}
