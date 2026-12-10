export const EXTRACTOR_LABEL = "Test extractor (rule-based, not AI)";

/** What the learner is told produced the suggestions. Real AI is named plainly; the default stays the honest "not AI" label. */
export function extractorLabel(ai?: { providerName: string; model: string }): string {
  return ai ? `AI model (${ai.providerName}, ${ai.model})` : EXTRACTOR_LABEL;
}

/**
 * THE AI GATE for extraction. By default only synthetic (sample) material may be extracted and the learner's own uploads are never
 * sent to any extractor or provider. Owner instruction 2026-12-09: when real AI has been switched on (AI_DATA_MODE=real with the owner's
 * approval reference and a key, validated in config.ts and built in providers/ai/runtime.ts), `learnerContent` is true and the
 * learner's own material may be extracted. It is false everywhere else, including every test that builds the service without AI. The
 * gateway enforces the same rule independently, so a wrong flag here still cannot reach a provider in synthetic mode.
 */
export function extractionAllowed(dataSource: "synthetic" | "learner", learnerContent = false): boolean {
  return dataSource === "synthetic" || learnerContent;
}

export const BLOCKED_MESSAGE = "AI extraction is not enabled for your own uploaded materials yet. You can build your graph by hand, or try the sample subject.";

/** A run that has been 'running' or 'queued' this long without finishing is treated as dead (a crashed or lost job). */
export const STALE_RUNNING_MS = 15 * 60 * 1000;
export const STALE_QUEUED_MS = 30 * 60 * 1000;
