import type { Db } from "../../db/client";
import type { ExtractionJobProducer } from "../../jobs/types";
import type { Logger } from "../../platform/logger";
import { AiGateway } from "../../providers/ai/gateway";
import type { AiRuntime } from "../../providers/ai/runtime";
import { createTestExtractorProvider } from "./extractor";
import { ExtractionService } from "./extraction-service";
import { GraphMaterialHooks } from "./material-hooks";
import { GraphRepository } from "./repository";
import { GraphService } from "./service";

/**
 * Builds the knowledge-graph services. With no `ai` argument (the default, and every test) the AI gateway is created in SYNTHETIC mode
 * with the rule-based test extractor as its only provider: that is the AI gate, and synthetic mode makes the gateway itself refuse any
 * learner-derived prompt. With an `ai` runtime (real AI switched on by the owner, see providers/ai/runtime.ts) extraction goes through
 * that runtime's gateway and the learner's own material becomes eligible.
 */
export function createGraphRuntime(db: Db, logger: Logger, jobs: ExtractionJobProducer, ai?: AiRuntime) {
  const repo = new GraphRepository(db);
  const provider = createTestExtractorProvider();
  const gateway = ai ? ai.gateway : new AiGateway({ primary: provider, dataMode: "synthetic", secondaryEnabled: false, logger });
  const providerName = ai ? ai.providerName : provider.name;
  return {
    repo,
    provider,
    gateway,
    graph: new GraphService(repo, ai ? { providerName: ai.providerName, model: ai.model } : undefined),
    extraction: new ExtractionService({ repo, gateway, providerName, jobs, logger, learnerContent: ai !== undefined }),
    hooks: new GraphMaterialHooks(repo),
  };
}
