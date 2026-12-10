import type { ErrorCode } from "../../../contracts/errors";

/**
 * A permanent, user-presentable processing failure (corrupt, encrypted, too large, unsupported).
 * The message is safe to show and never contains document content. Retrying cannot help, so the pipeline records
 * it and does not rethrow.
 */
export class IngestError extends Error {
  readonly code: ErrorCode;
  readonly stage: string;
  constructor(code: ErrorCode, stage: string, message: string) {
    super(message);
    this.name = "IngestError";
    this.code = code;
    this.stage = stage;
  }
}
