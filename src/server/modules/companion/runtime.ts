import type { Db } from "../../db/client";
import type { Logger } from "../../platform/logger";
import type { GraphRepository } from "../graph/repository";
import type { PreferencesService } from "../preferences/service";
import { CompanionMaterialHooks } from "./material-hooks";
import { CompanionRepository } from "./repository";
import { CompanionRetrieval } from "./retrieval";
import { CompanionService } from "./service";
import { SimulatedCompanionEngine } from "./simulated-engine";
import type { CompanionEngine } from "./types";

/**
 * Builds the companion. THE AI GATE LIVES HERE: the engine is the local simulated companion, which has no path to any provider.
 * Learner material and questions are never sent anywhere. Enabling a real model means replacing `engine` below with
 * `new GatewayCompanionEngine(gateway, ...)` over a gateway that has an approved provider and data mode "real" (DR-18). That is a
 * deliberate, owner-approved edit to this one function, not a setting; see docs/architecture/B5_COMPANION_DESIGN.md.
 */
export function createCompanionRuntime(db: Db, logger: Logger, graph: GraphRepository, prefs: PreferencesService, engineOverride?: CompanionEngine) {
  const engine: CompanionEngine = engineOverride ?? new SimulatedCompanionEngine();
  const service = new CompanionService({ repo: new CompanionRepository(db), retrieval: new CompanionRetrieval(db), graph, engine, prefs, logger });
  return { service, hooks: new CompanionMaterialHooks(), engine };
}
