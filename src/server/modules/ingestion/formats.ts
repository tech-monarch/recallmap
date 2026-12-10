import { fileTypeFromBuffer } from "file-type";
import { AppError } from "../../platform/errors";
import type { IngestLimits } from "./limits";

export const FORMAT_IDS = ["text", "markdown", "pdf", "docx", "pptx"] as const;
export type FormatId = (typeof FORMAT_IDS)[number];

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

type FormatSpec = { extensions: readonly string[]; declared: readonly string[]; detected: string | null; label: string };

/**
 * Supported formats. Declared types are only a hint (browsers send "" or octet-stream for some files); the real check
 * is the magic-byte sniff in validateContent. Scanned PDFs, images and XLSX are not supported yet (see DEFERRED_ENGINEERING).
 */
export const FORMATS: Readonly<Record<FormatId, FormatSpec>> = {
  text: { extensions: ["txt"], declared: ["text/plain", "", "application/octet-stream"], detected: null, label: "plain text" },
  markdown: { extensions: ["md", "markdown"], declared: ["text/markdown", "text/x-markdown", "text/plain", "", "application/octet-stream"], detected: null, label: "Markdown" },
  pdf: { extensions: ["pdf"], declared: ["application/pdf"], detected: "application/pdf", label: "PDF" },
  docx: { extensions: ["docx"], declared: [DOCX], detected: DOCX, label: "Word (.docx)" },
  pptx: { extensions: ["pptx"], declared: [PPTX], detected: PPTX, label: "PowerPoint (.pptx)" },
};

export const SUPPORTED_EXTENSIONS_TEXT = "TXT, Markdown, PDF with selectable text, DOCX and PPTX";

export function formatForFilename(filename: string): FormatId | null {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  if (!filename.includes(".")) return null;
  return FORMAT_IDS.find((f) => FORMATS[f].extensions.includes(ext)) ?? null;
}

/** Display name only: never used for storage keys or paths. */
export function safeDisplayName(filename: string): string {
  const base = filename.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f]/g, "").trim() ?? "";
  return base.slice(0, 200) || "file";
}

/** First line of defence, before any bytes are accepted: extension, declared type and size. */
export function validateDeclared(input: { filename: string; contentType: string; size: number }, limits: IngestLimits): FormatId {
  const format = formatForFilename(input.filename);
  if (!format) throw new AppError("unsupported_file", `That file type is not supported yet. Supported: ${SUPPORTED_EXTENSIONS_TEXT}.`);
  const ct = input.contentType.split(";")[0].trim().toLowerCase();
  if (!FORMATS[format].declared.includes(ct)) throw new AppError("unsupported_file", `The file type does not match a ${FORMATS[format].label} file.`);
  if (input.size > limits.maxBytes) throw new AppError("payload_too_large", `That file is larger than the ${Math.round(limits.maxBytes / 1024 / 1024)} MB limit.`);
  if (input.size <= 0) throw new AppError("validation_failed", "The file is empty.");
  return format;
}

/**
 * Second line of defence, on the real bytes: magic bytes must agree with the extension. Text formats have no magic
 * bytes, so they must be valid UTF-8 with no NUL bytes AND must not look like any known binary format.
 */
export async function validateContent(bytes: Uint8Array, format: FormatId): Promise<{ detectedMime: string }> {
  const spec = FORMATS[format];
  const sniffed = await fileTypeFromBuffer(bytes);
  if (spec.detected) {
    if (sniffed?.mime !== spec.detected) throw new AppError("unsupported_file", `This does not look like a real ${spec.label} file.`);
    return { detectedMime: spec.detected };
  }
  if (sniffed) throw new AppError("unsupported_file", `This file is not plain text (it looks like ${sniffed.ext.toUpperCase()}).`);
  if (bytes.includes(0)) throw new AppError("unsupported_file", "This file contains binary data and is not plain text.");
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new AppError("unsupported_file", "Text files must be saved as UTF-8.");
  }
  return { detectedMime: format === "markdown" ? "text/markdown" : "text/plain" };
}
