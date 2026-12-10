import { eq, lt } from "drizzle-orm";
import type { Db } from "../../db/client";
import { oauthStates } from "../../db/schema";

export type OAuthStateRow = typeof oauthStates.$inferSelect;
export type NewOAuthState = Readonly<{ stateHash: string; codeVerifierEnc: string; nonceHash: string; redirectTo: string | null; expiresAt: Date; now: Date }>;

export class OAuthStateRepository {
  constructor(private readonly db: Db) {}

  async insert(s: NewOAuthState): Promise<void> {
    await this.db.insert(oauthStates).values({
      stateHash: s.stateHash,
      codeVerifierEnc: s.codeVerifierEnc,
      nonceHash: s.nonceHash,
      redirectTo: s.redirectTo,
      expiresAt: s.expiresAt,
      createdAt: s.now,
    });
  }

  /** Single use: the row is deleted as it is read, so a replayed callback finds nothing. */
  async consume(stateHash: string): Promise<OAuthStateRow | null> {
    const rows = await this.db.delete(oauthStates).where(eq(oauthStates.stateHash, stateHash)).returning();
    return rows[0] ?? null;
  }

  async deleteExpired(now: Date): Promise<number> {
    const rows = await this.db.delete(oauthStates).where(lt(oauthStates.expiresAt, now)).returning({ id: oauthStates.stateHash });
    return rows.length;
  }
}
