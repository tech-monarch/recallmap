import type { AppConfig } from "../../platform/config";
import type { Logger } from "../../platform/logger";
import { AiGateway } from "./gateway";
import { GeminiProvider, type GeminiOptions } from "./gemini";

/**
 * What the application gets when real AI is switched on. `undefined` means AI is off: every consumer then keeps its existing,
 * synthetic-only behaviour (the rule-based test extractor and the simulated companion). Real AI exists only when the configuration
 * already passed the DR-18 guard in config.ts: AI_DATA_MODE=real, the owner's AI_REAL_DATA_APPROVAL_REF, and a primary key.
 */
export type AiRuntime = Readonly<{ gateway: AiGateway; providerName: string; model: string; learnerContent: true }>;

export function createAiRuntime(config: AppConfig, logger: Logger, override?: Pick<GeminiOptions, "fetchImpl">): AiRuntime | undefined {
  const ai = config.ai;
  if (ai.dataMode !== "real" || !ai.primaryEnabled || !ai.geminiPrimaryKey) return undefined;
  const provider = new GeminiProvider({ apiKey: ai.geminiPrimaryKey, model: ai.geminiModel, ...override });
  // The secondary key (another person's) stays off: its six gates (G1 to G6) are open, and it must never see learner content anyway.
  const gateway = new AiGateway({ primary: provider, dataMode: "real", secondaryEnabled: false, logger });
  logger.warn("real AI is ENABLED: learner text will be sent to Gemini", { provider: provider.name, model: provider.model, approvalRef: ai.realDataApprovalRef });
  return { gateway, providerName: provider.name, model: provider.model, learnerContent: true };
}
