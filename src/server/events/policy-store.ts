import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { policyVersions } from "../db/schema";

export type PolicyKind = "learner_state" | "recommendation" | "retention";

/** Stable JSON: keys sorted, so the same configuration always hashes the same. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
export const configHash = (config: unknown): string => createHash("sha256").update(canonicalJson(config)).digest("hex").slice(0, 32);

/** Immutable, reproducible rule configuration. A phase registers its config at startup; the same config always maps to the same version. */
export class PolicyStore {
  constructor(private readonly db: Db) {}

  /** Version number for this exact configuration; creates the next version (as `draft`) when it has not been seen. Safe to call concurrently. */
  async ensure(kind: PolicyKind, config: unknown, notes?: string): Promise<{ version: number; hash: string; status: "draft" | "active" | "retired" }> {
    const hash = configHash(config);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`policy:${kind}`}, 0))`);
      const [existing] = await tx.select().from(policyVersions).where(and(eq(policyVersions.kind, kind), eq(policyVersions.configHash, hash))).limit(1);
      if (existing) return { version: existing.version, hash, status: existing.status as "draft" | "active" | "retired" };
      const [{ next }] = await tx.select({ next: sql<number>`coalesce(max(${policyVersions.version}), 0)::int + 1` }).from(policyVersions).where(eq(policyVersions.kind, kind));
      await tx.insert(policyVersions).values({ kind, version: next, config: config as never, configHash: hash, status: "draft", notes: notes ?? null });
      return { version: next, hash, status: "draft" as const };
    });
  }

  async get(kind: PolicyKind, version: number): Promise<{ version: number; config: unknown; hash: string; status: string } | null> {
    const [r] = await this.db.select().from(policyVersions).where(and(eq(policyVersions.kind, kind), eq(policyVersions.version, version))).limit(1);
    return r ? { version: r.version, config: r.config, hash: r.configHash, status: r.status } : null;
  }

  /** Marks one version active and retires the previous active one. The owner approves this; it is never automatic. */
  async activate(kind: PolicyKind, version: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.update(policyVersions).set({ status: "retired" }).where(and(eq(policyVersions.kind, kind), eq(policyVersions.status, "active")));
      await tx.update(policyVersions).set({ status: "active" }).where(and(eq(policyVersions.kind, kind), eq(policyVersions.version, version)));
    });
  }

  async active(kind: PolicyKind): Promise<{ version: number; config: unknown } | null> {
    const [r] = await this.db.select().from(policyVersions).where(and(eq(policyVersions.kind, kind), eq(policyVersions.status, "active"))).limit(1);
    return r ? { version: r.version, config: r.config } : null;
  }
}
