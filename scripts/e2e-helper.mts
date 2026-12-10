/**
 * Helper for scripts/e2e-server.sh. Creates users and sessions directly in a TEST database (real Google cannot be
 * called from automated runs). Refuses any database whose name does not contain "test".
 *   reset                         empty users and oauth_states
 *   session <email> <name> <yes|no>   create a user (onboarded or not) and print {"userId","token","sessionId"} as JSON
 *   sessionid <email>             print the session id (hash) of that user's first session
 *   seed                          seed the starter curriculum outlines (idempotent)
 *   fixture <kind> <path>         write a test file: pdf | scanned-pdf | docx | fake-pdf
 */
import { createDb } from "../src/server/db/client";
import { SessionRepository } from "../src/server/modules/auth/session-repository";
import { SessionService } from "../src/server/modules/auth/session-service";
import { hashSessionToken } from "../src/server/modules/auth/tokens";
import { UsersRepository } from "../src/server/modules/users/repository";
import { seedCurriculum } from "../src/server/modules/library/curriculum-seed";
import { makeBlankPdf, makeDocx, makePdf } from "../tests/server/helpers/fixtures";
import { writeFileSync } from "node:fs";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/test/i.test(new URL(url).pathname.slice(1))) {
  console.error('TEST_DATABASE_URL is required and its database name must contain "test".');
  process.exit(2);
}
const [command, ...args] = process.argv.slice(2);
const h = createDb({ url, max: 2, applicationName: "recallmap-e2e-helper" });
try {
  if (command === "reset") {
    await h.pool.query("truncate users, oauth_states cascade");
  } else if (command === "session") {
    const [email, name, onboarded] = args;
    const users = new UsersRepository(h.db);
    const userId = await users.create({ email, emailVerified: true, name });
    if (onboarded === "yes") await users.markOnboarded({ requestId: "e2e", userId });
    const s = await new SessionService(new SessionRepository(h.db), { absoluteTtlHours: 24, idleTtlHours: 12 }).create({ userId, userAgent: "e2e-curl" });
    console.log(JSON.stringify({ userId, token: s.token, sessionId: hashSessionToken(s.token) }));
  } else if (command === "sessionid") {
    const r = await h.pool.query("select s.id_hash from sessions s join users u on u.id = s.user_id where u.email = $1 limit 1", [args[0]]);
    console.log(r.rows[0]?.id_hash ?? "");
  } else if (command === "seed") {
    const r = await seedCurriculum(h.db);
    console.log(JSON.stringify(r));
  } else if (command === "fixture") {
    const [kind, path] = args;
    const sentence = "Photosynthesis converts light energy into chemical energy stored in glucose. ";
    const bytes =
      kind === "pdf" ? makePdf([`Lecture notes page one. ${sentence}`, `Page two. ${sentence}`])
      : kind === "scanned-pdf" ? makeBlankPdf()
      : kind === "docx" ? await makeDocx([{ heading: 1, text: "Cells" }, { text: sentence }])
      : kind === "fake-pdf" ? new TextEncoder().encode("MZ this is a program pretending to be a pdf")
      : null;
    if (!bytes) throw new Error("unknown fixture");
    writeFileSync(path, bytes);
  } else {
    console.error("unknown command");
    process.exit(2);
  }
} finally {
  await h.close();
}
