/** Fixed development-stage caps (the configurable ones, upload size and page count, come from AppConfig.limits). */
export const MAX_SUBJECTS_PER_USER = 50;
export const MAX_MATERIALS_PER_SUBJECT = 100;
export const MAX_EXTRACTED_CHARS = 1_500_000;
export const MAX_ZIP_ENTRIES = 2_000;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
export const UPLOAD_RATE_LIMIT_PER_MINUTE = 60;

export type IngestLimits = Readonly<{ maxBytes: number; maxPages: number }>;
