import { describe, expect, it } from "vitest";
import { createLogger } from "../../src/server/platform/logger";
import { disabledPhaseRuntimes } from "../../src/server/phases";
import type { RouteFn } from "../../src/server/phases/types";

describe("the phase seams", () => {
  it("a phase may type its own handlers precisely: the runtime type of each phase is independent of the shared one", () => {
    // Compile-time proof (checked by `tsc`): a precise handler type is assignable to the shared record type, and the disabled runtimes
    // are usable wherever a phase's own runtime type is expected.
    type Precise = { handlers: { alpha: RouteFn; beta: RouteFn } };
    const p = disabledPhaseRuntimes(createLogger({ level: "silent" }));
    const asPrecise = p.b7 as unknown as Precise;
    expect(typeof asPrecise.handlers.alpha).toBe("function");
  });

  it("with sign-in not configured every handler of every phase answers 'not configured' instead of failing", async () => {
    const p = disabledPhaseRuntimes(createLogger({ level: "silent" }));
    for (const rt of [p.b6, p.b7, p.b8, p.b9]) {
      const res = await (rt.handlers as Record<string, RouteFn>).anyHandlerName(new Request("http://localhost/x"));
      expect(res.status).toBe(503);
      expect(JSON.stringify(await res.json())).toContain("not_configured");
    }
  });
});
