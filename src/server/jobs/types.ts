import type { ConceptExtractPayload, DocumentProcessPayload } from "./payloads";

/** What the application needs from the queue: enqueue a document job. Tests substitute a fake. */
export interface DocumentJobProducer {
  enqueueDocument(payload: DocumentProcessPayload): Promise<string>;
}

export interface ExtractionJobProducer {
  enqueueExtraction(payload: ConceptExtractPayload): Promise<string>;
}
