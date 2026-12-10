/**
 * Turns extracted segments into the stored shape: one normalised full text, sections and chunks whose character
 * offsets map exactly back into that text (chunk.text === fullText.slice(charStart, charEnd)). Deterministic: the same
 * input always produces the same sections and chunks, so re-processing is safe.
 */
export type Segment = { heading: string | null; page: number | null; text: string };
export type BuiltSection = { ordinal: number; heading: string | null; pageStart: number | null; pageEnd: number | null; charStart: number; charEnd: number };
export type BuiltChunk = { ordinal: number; sectionOrdinal: number; text: string; tokenEstimate: number; charStart: number; charEnd: number; page: number | null };
export type BuiltDocument = { text: string; sections: BuiltSection[]; chunks: BuiltChunk[] };

export const CHUNK_CHARS = 2400; // about 600 tokens
export const CHUNK_OVERLAP_CHARS = 200;
const MAX_CHUNKS = 5000;

export function normalizeText(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Splits Markdown (or text converted to Markdown headings) into one segment per heading. Fenced code is not split. */
export function segmentMarkdown(text: string): Segment[] {
  const lines = text.split("\n");
  const segments: Segment[] = [];
  let heading: string | null = null;
  let buf: string[] = [];
  let fenced = false;
  const flush = () => {
    const body = buf.join("\n");
    if (body.trim()) segments.push({ heading, page: null, text: body });
    buf = [];
  };
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const m = !fenced ? /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (m) {
      flush();
      heading = m[1].slice(0, 200);
    }
    buf.push(line);
  }
  flush();
  return segments;
}

export function buildDocument(segments: Segment[], opts: { chunkChars?: number; overlap?: number } = {}): BuiltDocument {
  const chunkChars = opts.chunkChars ?? CHUNK_CHARS;
  const overlap = Math.min(opts.overlap ?? CHUNK_OVERLAP_CHARS, Math.floor(chunkChars / 3));
  let full = "";
  const sections: BuiltSection[] = [];
  const chunks: BuiltChunk[] = [];

  for (const seg of segments) {
    const body = normalizeText(seg.text);
    if (!body) continue;
    if (full) full += "\n\n";
    const charStart = full.length;
    full += body;
    const charEnd = full.length;
    const ordinal = sections.length;
    sections.push({ ordinal, heading: seg.heading, pageStart: seg.page, pageEnd: seg.page, charStart, charEnd });
    for (const [s, e] of splitRange(full, charStart, charEnd, chunkChars, overlap)) {
      if (chunks.length >= MAX_CHUNKS) break;
      const text = full.slice(s, e);
      chunks.push({ ordinal: chunks.length, sectionOrdinal: ordinal, text, tokenEstimate: Math.ceil(text.length / 4), charStart: s, charEnd: e, page: seg.page });
    }
  }
  return { text: full, sections, chunks };
}

const isSpace = (c: string) => c === " " || c === "\n" || c === "\t";

function splitRange(full: string, start: number, end: number, size: number, overlap: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let pos = start;
  while (pos < end) {
    let e = Math.min(pos + size, end);
    if (e < end) {
      const floor = pos + Math.floor(size / 2);
      const window = full.slice(floor, e);
      const para = window.lastIndexOf("\n\n");
      const sentence = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "), window.lastIndexOf(".\n"));
      const space = Math.max(window.lastIndexOf(" "), window.lastIndexOf("\n"));
      if (para >= 0) e = floor + para + 2;
      else if (sentence >= 0) e = floor + sentence + 2;
      else if (space >= 0) e = floor + space + 1;
    }
    let s = pos;
    let t = e;
    while (s < t && isSpace(full[s])) s++;
    while (t > s && isSpace(full[t - 1])) t--;
    if (t > s) out.push([s, t]);
    if (e >= end) break;
    // The next chunk overlaps this one a little. Start it at a SENTENCE start when the overlap window has one (a chunk that
    // opens mid-sentence reads as a fragment, to a person and to a model), otherwise at a word start, never mid-word.
    const floor = Math.max(e - Math.ceil(overlap * 1.5), pos + 1);
    let next = -1;
    for (let i = floor; i < e - 1; i++) {
      if (isSpace(full[i - 1]) && !isSpace(full[i]) && /[.!?]/.test(full[i - 2] ?? "") ) { next = i; break; }
      if (full[i - 1] === "\n" && full[i - 2] === "\n" && !isSpace(full[i])) { next = i; break; }
    }
    if (next < 0) {
      next = Math.max(e - overlap, pos + 1);
      while (next < e && !isSpace(full[next - 1])) next++;
    }
    pos = next >= e ? e : next;
  }
  return out;
}
