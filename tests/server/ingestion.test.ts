import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { afterAll, describe, expect, it } from "vitest";
import {
  buildDocument,
  cleanPdfPage,
  extractSegments,
  formatForFilename,
  IngestError,
  MAX_ZIP_UNCOMPRESSED_BYTES,
  validateContent,
  stripRunningLines,
  validateDeclared,
} from "../../src/server/modules/ingestion";
import { LocalDiskObjectStore, originalObjectKey } from "../../src/server/providers/storage";
import { readExactly } from "../../src/server/modules/library/materials-service";
import { LOREM, makeBlankPdf, makeDocx, makePdf, makePptx, utf8 } from "./helpers/fixtures";

const limits = { maxBytes: 5 * 1024 * 1024, maxPages: 20 };
const U = "11111111-1111-4111-8111-111111111111";
const M = "22222222-2222-4222-8222-222222222222";

const fails = async (p: Promise<unknown>, code: string, msg?: RegExp) => {
  const err = await p.then(() => null, (e) => e);
  expect(err, "expected a failure").not.toBeNull();
  expect(err.code).toBe(code);
  if (msg) expect(err.message).toMatch(msg);
};

describe("upload validation (declared type, size, magic bytes)", () => {
  it("accepts supported formats and rejects everything else by extension", () => {
    expect(validateDeclared({ filename: "notes.PDF", contentType: "application/pdf", size: 10 }, limits)).toBe("pdf");
    expect(validateDeclared({ filename: "a.md", contentType: "", size: 10 }, limits)).toBe("markdown");
    for (const name of ["virus.exe", "a.pdf.exe", "noextension", "photo.png", "sheet.xlsx", "macro.docm"]) {
      expect(() => validateDeclared({ filename: name, contentType: "", size: 10 }, limits), name).toThrow(/not supported/);
    }
  });
  it("rejects a declared type that does not match the extension, oversize and empty files", () => {
    expect(() => validateDeclared({ filename: "a.pdf", contentType: "image/png", size: 10 }, limits)).toThrow(/does not match/);
    expect(() => validateDeclared({ filename: "a.txt", contentType: "text/plain", size: limits.maxBytes + 1 }, limits)).toThrow(/limit/);
    expect(() => validateDeclared({ filename: "a.txt", contentType: "text/plain", size: 0 }, limits)).toThrow();
  });
  it("checks the REAL bytes: a renamed or mismatched file is refused", async () => {
    await fails(validateContent(utf8("MZ\x90\x00 not a pdf at all"), "pdf"), "unsupported_file", /real PDF/);
    await fails(validateContent(makePdf(["hello"]), "docx"), "unsupported_file");
    await fails(validateContent(makePdf(["hello"]), "text"), "unsupported_file", /not plain text/);
    await fails(validateContent(new Uint8Array([0x68, 0x69, 0x00, 0x01]), "text"), "unsupported_file", /binary/);
    await fails(validateContent(new Uint8Array([0xff, 0xfe, 0x41, 0x80, 0x81]), "text"), "unsupported_file", /UTF-8/);
    expect((await validateContent(makePdf(["hello world"]), "pdf")).detectedMime).toBe("application/pdf");
    expect((await validateContent(utf8("# hello"), "markdown")).detectedMime).toBe("text/markdown");
  });
});

describe("extraction", () => {
  it("reads plain text and splits Markdown by heading (but not inside code fences)", async () => {
    const t = await extractSegments(utf8("Just some notes about cells and their parts."), "text", limits);
    expect(t.segments).toHaveLength(1);
    const md = await extractSegments(utf8("# Cells\nCells are small.\n\n```\n# not a heading\n```\n\n## Organelles\nMitochondria make ATP."), "markdown", limits);
    expect(md.segments.map((s) => s.heading)).toEqual(["Cells", "Organelles"]);
  });
  it("reads a text-layer PDF page by page with page numbers", async () => {
    const r = await extractSegments(makePdf([`First page. ${LOREM}`, `Second page. ${LOREM}`]), "pdf", limits);
    expect(r.pageCount).toBe(2);
    expect(r.segments.map((s) => s.page)).toEqual([1, 2]);
    expect(r.segments[1].text).toContain("Second page");
  });
  it("refuses a PDF with no selectable text (scanned) with an honest message", async () => {
    await fails(extractSegments(makeBlankPdf(), "pdf", limits), "unsupported_file", /scanned|OCR/i);
  });
  it("refuses a corrupt PDF and a PDF over the page limit", async () => {
    await fails(extractSegments(utf8("%PDF-1.4 garbage garbage garbage"), "pdf", limits), "unsupported_file", /could not be read/);
    await fails(extractSegments(makePdf(Array.from({ length: 3 }, (_, i) => `page ${i} ${LOREM}`)), "pdf", { ...limits, maxPages: 2 }), "payload_too_large");
  });
  it("reads DOCX with headings and PPTX per slide", async () => {
    const docx = await makeDocx([{ heading: 1, text: "Cells" }, { text: "Cells are the basic unit of life." }, { heading: 1, text: "Energy" }, { text: "Mitochondria produce ATP & more." }]);
    const d = await extractSegments(docx, "docx", limits);
    expect(d.segments.map((s) => s.heading)).toEqual(["Cells", "Energy"]);
    expect(d.segments[1].text).toContain("ATP & more");
    const p = await extractSegments(await makePptx([["Photosynthesis", "Plants make glucose from light."], ["Respiration", "Cells release energy."]]), "pptx", limits);
    expect(p.pageCount).toBe(2);
    expect(p.segments.map((s) => s.heading)).toEqual(["Photosynthesis", "Respiration"]);
  });
  it("refuses macro-enabled content, corrupt zips and zip bombs", async () => {
    await fails(extractSegments(await makeDocx([{ text: "hello there world" }], { "word/vbaProject.bin": "x" }), "docx", limits), "unsupported_file", /macros/);
    await fails(extractSegments(utf8("PK\x03\x04 not really a zip"), "docx", limits), "unsupported_file");
    const bomb = new JSZip();
    bomb.file("[Content_Types].xml", "<Types/>");
    bomb.file("ppt/slides/slide1.xml", "<a:t>x</a:t>");
    bomb.file("ppt/media/huge.bin", new Uint8Array(MAX_ZIP_UNCOMPRESSED_BYTES + 1024 * 1024), { compression: "DEFLATE", compressionOptions: { level: 9 } });
    const bytes = await bomb.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    expect(bytes.byteLength).toBeLessThan(1024 * 1024); // tiny on disk, huge when inflated
    await fails(extractSegments(bytes, "pptx", limits), "payload_too_large");
  }, 60_000);
});

describe("extraction quality on real-world documents", () => {
  const fixture = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)));
  it.each(["latex-ligatures-T1.pdf", "latex-ligatures-OT1.pdf"])("keeps LaTeX ligatures (fi, fl, ff, ffi) in %s, so concept names survive", async (name) => {
    const r = await extractSegments(fixture(name), "pdf", limits);
    const text = buildDocument(r.segments).text.replace(/\s+/g, " ");
    expect(text).toContain("first normal form");
    expect(text).toContain("efficient, flexible rule");
    expect(text).toContain("identifier of each office staff affiliate");
    expect(text).not.toMatch(/\bst normal|\becient|\bexible/);
    expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f]/);
  });
  it("maps ligature codes, rejoins line-end hyphenation and turns bullet glyphs into list markers", () => {
    expect(cleanPdfPage("e\u001ecient \u001cnal \u001dow of\u001ccial \ufb01x")).toBe("efficient final flow official fix");
    expect(cleanPdfPage("every de-\nterminant must be a can-\ndidate key")).toBe("every determinant must be a candidate key");
    expect(cleanPdfPage("\u0088 First item\n\u0088 Second item")).toBe("- First item\n- Second item");
    expect(cleanPdfPage("two-\nPhase stays (capital letter follows)")).toBe("two-\nPhase stays (capital letter follows)");
  });
  it("removes running headers, footers and page numbers that repeat across pages, but never body text", () => {
    const filler = ["First line of ordinary running text.", "Second line continues the argument.", "The CSC 301 Database Systems course is mentioned in the body.", "Fourth line of the page.", "Fifth line closes the page."];
    const page = (n: number, body: string) => ["CSC 301 Database Systems", body, ...filler, `Page ${n}`].join("\n");
    const out = stripRunningLines([1, 2, 3, 4, 5].map((n) => page(n, `Body paragraph number ${n} about relations and keys.`)));
    for (const [i, p] of out.entries()) {
      expect(p).not.toMatch(/^CSC 301 Database Systems$/m);
      expect(p).not.toMatch(/^Page \d+$/m);
      expect(p).toContain(`Body paragraph number ${i + 1} about relations and keys.`);
      expect(p).toContain("is mentioned in the body"); // same words inside the page body are kept
    }
  });
  it("leaves sparse pages (slide handouts) alone and never empties a page", () => {
    const slides = [1, 2, 3, 4].map((n) => `Course title\nSlide ${n}\nKey idea ${n}\nPage ${n}`);
    expect(stripRunningLines(slides)).toEqual(slides);
  });
  it("leaves short documents and varied first lines alone", () => {
    const two = ["Header\nA body line here\nPage 1", "Header\nAnother body line\nPage 2"];
    expect(stripRunningLines(two)).toEqual(two);
    const varied = ["Chapter 1 Intro\nx content\nend a", "Chapter 2 Models\ny content\nend b", "Chapter 3 Keys\nz content\nend c"];
    expect(stripRunningLines(varied)).toEqual(varied);
  });
  it("reads a Word table as one line per row", async () => {
    const docx = await makeDocx([{ heading: 1, text: "Scheduling" }, { text: "Algorithms compared." }, { table: [["Algorithm", "Preemptive", "Starvation"], ["FCFS", "No", "No"]] }]);
    const t = buildDocument((await extractSegments(docx, "docx", limits)).segments).text;
    expect(t).toContain("Algorithm | Preemptive | Starvation");
    expect(t).toContain("FCFS | No | No");
  });
});

describe("sections and chunks", () => {
  const long = Array.from({ length: 120 }, (_, i) => `Paragraph ${i}. ${LOREM}${LOREM}`).join("\n\n");
  it("chunks map exactly back into the text, stay inside their section, and are deterministic", () => {
    const segs = [{ heading: "A", page: 1, text: long }, { heading: "B", page: 2, text: "Short section about enzymes and rates." }];
    const a = buildDocument(segs);
    const b = buildDocument(segs);
    expect(a).toEqual(b);
    expect(a.sections).toHaveLength(2);
    expect(a.chunks.length).toBeGreaterThan(5);
    for (const c of a.chunks) {
      expect(a.text.slice(c.charStart, c.charEnd)).toBe(c.text);
      const s = a.sections[c.sectionOrdinal];
      expect(c.charStart).toBeGreaterThanOrEqual(s.charStart);
      expect(c.charEnd).toBeLessThanOrEqual(s.charEnd);
      expect(c.text.length).toBeLessThanOrEqual(2400);
      expect(c.page).toBe(s.pageStart);
    }
    // Everything in a section is covered by its chunks (overlap allowed, no gaps beyond whitespace).
    const first = a.chunks.filter((c) => c.sectionOrdinal === 0);
    expect(first[0].charStart).toBe(a.sections[0].charStart);
    expect(first.at(-1)!.charEnd).toBe(a.sections[0].charEnd);
    first.slice(1).forEach((c, i) => expect(c.charStart).toBeLessThanOrEqual(first[i].charEnd));
  });
  it("starts overlapping chunks at a sentence start, so a chunk does not open with a fragment", () => {
    const sentences = Array.from({ length: 200 }, (_, i) => `Sentence number ${i} says something quite ordinary here.`);
    const d = buildDocument([{ heading: null, page: null, text: sentences.join(" ") }]);
    expect(d.chunks.length).toBeGreaterThan(3);
    for (const c of d.chunks) {
      expect(c.text).toMatch(/^Sentence number \d+ says/); // never "number 7 says..." or "ordinary here."
      expect(c.text).toMatch(/here\.$/);
      expect(d.text.slice(c.charStart, c.charEnd)).toBe(c.text);
    }
    const covered = new Set(d.chunks.flatMap((c) => [...c.text.matchAll(/Sentence number (\d+)/g)].map((m) => m[1])));
    expect(covered.size).toBe(200); // nothing falls between chunks
  });
  it("never starts a chunk mid-word and always makes progress on text with no spaces", () => {
    const d = buildDocument([{ heading: null, page: null, text: "x".repeat(10_000) }]);
    expect(d.chunks.length).toBeGreaterThan(3);
    expect(d.chunks.every((c) => d.text.slice(c.charStart, c.charEnd) === c.text)).toBe(true);
  });
});

describe("storage safety", () => {
  const dirs: string[] = [];
  afterAll(async () => void (await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })))));
  it("builds keys only from ids and the local store refuses traversal", async () => {
    expect(originalObjectKey(U, M)).toBe(`u/${U}/m/${M}/original`);
    expect(() => originalObjectKey("../etc", M)).toThrow();
    const root = await mkdtemp(join(tmpdir(), "rm-store-"));
    dirs.push(root);
    const store = new LocalDiskObjectStore(root);
    await store.put(originalObjectKey(U, M), utf8("hello"), "text/plain");
    expect(new TextDecoder().decode((await store.get(originalObjectKey(U, M)))!)).toBe("hello");
    expect((await store.head(originalObjectKey(U, M)))?.size).toBe(5);
    for (const bad of ["../../etc/passwd", `u/${U}/m/${M}/../../x`, "/abs/path", `u/${U}/m/${M}/UP PER`]) await expect(store.put(bad, utf8("x"), "text/plain"), bad).rejects.toThrow();
    await store.delete(originalObjectKey(U, M));
    expect(await store.get(originalObjectKey(U, M))).toBeNull();
  });
  it("reads an upload stream exactly: too long and too short are both refused", async () => {
    const stream = (parts: number[]) => new ReadableStream<Uint8Array>({ start(c) { parts.forEach((n) => c.enqueue(new Uint8Array(n))); c.close(); } });
    expect((await readExactly(stream([3, 2]), 5)).byteLength).toBe(5);
    await fails(readExactly(stream([3, 3]), 5), "payload_too_large");
    await fails(readExactly(stream([2]), 5), "validation_failed");
  });
  it("IngestError carries a stable code and stage", () => {
    const e = new IngestError("unsupported_file", "extracting", "x");
    expect([e.code, e.stage]).toEqual(["unsupported_file", "extracting"]);
    expect(formatForFilename("a.docx")).toBe("docx");
  });
});
