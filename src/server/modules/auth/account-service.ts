import { eq, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { authIdentities, users } from "../../db/schema";
import type { GoogleClaims } from "./google-id-token";

export type LoginResolution =
  | { kind: "returning" | "created"; userId: string; onboarded: boolean }
  /** A different Google account already owns this email. Never merged silently. */
  | { kind: "conflict" }
  | { kind: "disabled" };

const MAX_AVATAR = 500;
function safeAvatar(url: string | undefined): string | null {
  if (!url || url.length > MAX_AVATAR) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * Account creation and linking policy:
 *  - the identity is (provider, Google `sub`), never the email;
 *  - a known `sub` is a returning user;
 *  - an unknown `sub` with an email that already belongs to another user is a CONFLICT (no automatic linking,
 *    because a recycled address or changed Workspace ownership could otherwise take over an account);
 *  - otherwise a new user and identity are created in one transaction;
 *  - concurrent sign-ins for one Google account are serialized with an advisory lock, so exactly one creates the account.
 */
export class AccountService {
  constructor(private readonly db: Db) {}

  async resolveGoogleLogin(claims: GoogleClaims): Promise<LoginResolution> {
    // Same-account races are removed by the advisory lock inside attempt(). The retry covers the remaining case:
    // two DIFFERENT Google accounts claiming one email at the same moment (the loser then sees a conflict).
    for (let tries = 1; ; tries++) {
      try {
        return await this.attempt(claims);
      } catch (err) {
        if ((err as { code?: string }).code !== "23505" || tries >= 3) throw err;
      }
    }
  }

  private attempt(claims: GoogleClaims): Promise<LoginResolution> {
    return this.db.transaction(async (tx) => {
      // Serialize sign-ins for one Google account: a concurrent first sign-in waits for the winner's commit and
      // then finds the identity, instead of colliding on the unique indexes. Released automatically at commit.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`recallmap:google:${claims.sub}`}))`);
      const [identity] = await tx
        .select({ userId: authIdentities.userId })
        .from(authIdentities)
        .where(sql`${authIdentities.provider} = 'google' and ${authIdentities.providerSubject} = ${claims.sub}`)
        .limit(1);

      if (identity) {
        const [user] = await tx.select().from(users).where(eq(users.id, identity.userId)).limit(1);
        if (!user) return { kind: "conflict" } as const;
        if (user.status !== "active") return { kind: "disabled" } as const;
        const patch: Partial<typeof users.$inferInsert> = { avatarUrl: safeAvatar(claims.picture), updatedAt: new Date() };
        if (!user.name && claims.name) patch.name = claims.name; // never overwrite a name the user chose
        if (user.email.toLowerCase() !== claims.email.toLowerCase()) {
          const [taken] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${claims.email.toLowerCase()}`).limit(1);
          if (!taken) {
            patch.email = claims.email;
            patch.emailVerified = true;
          }
        }
        await tx.update(users).set(patch).where(eq(users.id, user.id));
        return { kind: "returning", userId: user.id, onboarded: user.onboardedAt !== null } as const;
      }

      const [sameEmail] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${claims.email.toLowerCase()}`).limit(1);
      if (sameEmail) return { kind: "conflict" } as const;

      const [created] = await tx
        .insert(users)
        .values({ email: claims.email, emailVerified: true, name: claims.name ?? null, avatarUrl: safeAvatar(claims.picture) })
        .returning({ id: users.id });
      await tx.insert(authIdentities).values({ userId: created.id, provider: "google", providerSubject: claims.sub });
      return { kind: "created", userId: created.id, onboarded: false } as const;
    });
  }
}
