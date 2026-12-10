import JSZip from "jszip";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";
import type { FormatId } from "./formats";
import { IngestError } from "./errors";
import { MAX_EXTRACTED_CHARS, MAX_ZIP_ENTRIES, MAX_ZIP_UNCOMPRESSED_BYTES, type IngestLimits } from "./limits";
import { normalizeText, segmentMarkdown, type Segment } from "./build-document";

export type Extraction = { segments: Segment[]; pageCount: number | null; method: string };

const STAGE = "extracting";

export async function extractSegments(bytes: Uint8Array, format: FormatId, limits: IngestLimits): Promise<Extraction> {
  let result: Extraction;
  switch (format) {
    case "text":
      // Headings written as "# Title" split sections here too; text with none stays one section.
      result = { segments: segmentMarkdown(normalizeText(decodeUtf8(bytes))), pageCount: null, method: "text" };
      break;
    case "markdown":
      result = { segments: segmentMarkdown(normalizeText(decodeUtf8(bytes))), pageCount: null, method: "markdown" };
      break;
    case "pdf":
      result = await extractPdf(bytes, limits);
      break;
    case "docx":
      result = await extractDocx(bytes);
      break;
    case "pptx":
      result = await extractPptx(bytes, limits);
      break;
  }
  const total = result.segments.reduce((n, s) => n + s.text.length, 0);
  if (total > MAX_EXTRACTED_CHARS) throw new IngestError("payload_too_large", STAGE, "This material contains too much text. Split it into smaller parts.");
  if (result.segments.every((s) => !s.text.trim())) throw new IngestError("unsupported_file", STAGE, "No readable text was found in this file.");
  return result;
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new IngestError("unsupported_file", STAGE, "Text files must be saved as UTF-8.");
  }
}

async function extractPdf(bytes: Uint8Array, limits: IngestLimits): Promise<Extraction> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    // pdf.js transfers the buffer it is given, so it gets a copy.
    pdf = await getDocumentProxy(new Uint8Array(bytes), { isEvalSupported: false } as never);
    if (pdf.numPages > limits.maxPages) throw new IngestError("payload_too_large", STAGE, `This PDF has more than the ${limits.maxPages}-page limit.`);
    const { text } = await extractText(pdf, { mergePages: false });
    const pages = stripRunningLines((Array.isArray(text) ? text : [text]).map(cleanPdfPage));
    const segments: Segment[] = pages.map((t, i) => ({ heading: null, page: i + 1, text: t }));
    const readable = pages.join("").replace(/\s/g, "").length;
    if (readable < 30) {
      throw new IngestError("unsupported_file", STAGE, "This PDF has no selectable text (it may be scanned). Reading scanned pages needs OCR, which is not available yet.");
    }
    return { segments, pageCount: pdf.numPages, method: "pdf-text" };
  } catch (err) {
    if (err instanceof IngestError) throw err;
    const name = err instanceof Error ? err.name : "";
    if (name === "PasswordException") throw new IngestError("unsupported_file", STAGE, "This PDF is password-protected.");
    throw new IngestError("unsupported_file", STAGE, "This PDF could not be read. It may be damaged.");
  } finally {
    await (pdf as unknown as { destroy?: () => Promise<void> } | undefined)?.destroy?.().catch(() => undefined);
  }
}

/**
 * pdf.js emits LaTeX's ligature glyphs (fi, fl, ff, ffi, ffl) as control characters (T1 and OT1 font encodings) or as
 * U+FB00 to U+FB04. Left alone, "first normal form" becomes "rst normal form", which would corrupt concept names and
 * break citations. pdf.js never emits these control characters for real, so mapping them back is safe.
 */
const LIGATURES: Record<string, string> = {
  "\u001b": "ff", "\u001c": "fi", "\u001d": "fl", "\u001e": "ffi", "\u001f": "ffl", // T1 encoding
  "\u000b": "ff", "\u000c": "fi", "\u000d": "fl", "\u000e": "ffi", "\u000f": "ffl", // OT1 encoding
  "\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl",
};
export function cleanPdfPage(t: string): string {
  return t
    .replace(/[\u000b-\u000f\u001b-\u001f\ufb00-\ufb04]/g, (c) => LIGATURES[c] ?? "")
    .replace(/^[\u0080-\u009f]\s*/gm, "- ") // a lone C1 control at a line start is a bullet glyph
    .replace(/[\u0080-\u009f]/g, "")
    .replace(/([a-z])-\n([a-z])/g, "$1$2"); // rejoin words hyphenated at a line end
}

/**
 * Drops running headers, footers and page numbers: a line at the top or bottom of the page whose text (digits ignored)
 * repeats on at least 60% of pages (and at least 3). Deliberately conservative, because wrongly deleting content is worse
 * than keeping a header: only the first and last two lines of a page count, only pages with at least 6 non-empty lines
 * take part (on sparse pages, such as slide handouts, every line is "an edge"), and a page is never emptied.
 */
export function stripRunningLines(pages: string[]): string[] {
  if (pages.length < 3) return pages;
  // Digits are ignored so "Page 3" and "Page 4" match, but only for short lines: a long line that differs by a number is prose.
  const key = (l: string) => {
    const t = l.trim().toLowerCase();
    return /\d/.test(t) && t.length > 40 ? `${t}\u0000unique` : t.replace(/\d+/g, "#");
  };
  const edges = pages.map((p) => {
    const lines = p.split("\n");
    const idx = lines.flatMap((l, i) => (l.trim() ? [i] : []));
    return { lines, edge: idx.length >= 6 ? [...idx.slice(0, 2), ...idx.slice(-2)] : [] };
  });
  const counts = new Map<string, number>();
  for (const { lines, edge } of edges) {
    for (const k of new Set(edge.map((i) => key(lines[i])).filter((k) => k.length > 0 && k.length < 120))) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const threshold = Math.max(3, Math.ceil(pages.length * 0.6));
  const drop = new Set([...counts].filter(([, n]) => n >= threshold).map(([k]) => k));
  if (drop.size === 0) return pages;
  return edges.map(({ lines, edge }, n) => {
    const remove = new Set(edge.filter((i) => drop.has(key(lines[i]))));
    const kept = lines.filter((_, i) => !remove.has(i)).join("\n");
    return kept.trim() ? kept : pages[n];
  });
}

/** Zip-based formats: bound entry count and declared inflated size before anything is decompressed, and refuse macros. */
async function openZip(bytes: Uint8Array): Promise<JSZip> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new IngestError("unsupported_file", STAGE, "This file could not be opened. It may be damaged.");
  }
  const entries = Object.values(zip.files);
  if (entries.length > MAX_ZIP_ENTRIES) throw new IngestError("unsupported_file", STAGE, "This file has an unusual structure and was refused.");
  let total = 0;
  for (const e of entries) {
    total += (e as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
    if (/vbaProject\.bin$/i.test(e.name)) throw new IngestError("unsupported_file", STAGE, "Files with macros are not accepted.");
  }
  if (total > MAX_ZIP_UNCOMPRESSED_BYTES) throw new IngestError("payload_too_large", STAGE, "This file expands to more than the allowed size.");
  return zip;
}

async function extractDocx(bytes: Uint8Array): Promise<Extraction> {
  await openZip(bytes);
  try {
    const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) }, { convertImage: mammoth.images.imgElement(async () => ({ src: "" })) });
    const text = normalizeText(htmlToText(value));
    return { segments: segmentMarkdown(text), pageCount: null, method: "docx" };
  } catch {
    throw new IngestError("unsupported_file", STAGE, "This Word file could not be read. It may be damaged.");
  }
}

async function extractPptx(bytes: Uint8Array, limits: IngestLimits): Promise<Extraction> {
  const zip = await openZip(bytes);
  const slides = Object.keys(zip.files)
    .map((name) => ({ name, n: /^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1] }))
    .filter((s): s is { name: string; n: string } => Boolean(s.n))
    .sort((a, b) => Number(a.n) - Number(b.n));
  if (slides.length === 0) throw new IngestError("unsupported_file", STAGE, "No slides were found in this file.");
  if (slides.length > limits.maxPages) throw new IngestError("payload_too_large", STAGE, `This presentation has more than the ${limits.maxPages}-slide limit.`);
  const segments: Segment[] = [];
  for (const [i, s] of slides.entries()) {
    const xml = await zip.file(s.name)!.async("string");
    const paragraphs = xml
      .split("</a:p>")
      .map((p) => Array.from(p.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g), (m) => decodeEntities(m[1])).join(""))
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length) segments.push({ heading: paragraphs[0].slice(0, 200), page: i + 1, text: paragraphs.join("\n") });
  }
  return { segments, pageCount: slides.length, method: "pptx" };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
function safeCodePoint(n: number): string {
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
}

/** mammoth's own generated HTML to plain text, keeping headings as Markdown headings so sectioning works. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n: string, inner: string) => `\n\n${"#".repeat(Number(n))} ${inner.replace(/<[^>]+>/g, "")}\n\n`)
      // A table row becomes one line: "cell | cell | cell" (paragraph breaks inside a cell are flattened).
      .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, row: string) => `\n${Array.from(row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi), (m) => m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).join(" | ")}\n`)
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<\/(p|ul|ol|table)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}
