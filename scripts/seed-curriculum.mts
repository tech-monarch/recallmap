/**
 * Seeds the starter curriculum outlines into the database in DATABASE_URL. Safe to run repeatedly.
 * Operator-only (run from your machine or a CI job); learners cannot author templates.
 */
import { createDb } from "../src/server/db/client";
import { seedCurriculum } from "../src/server/modules/library/curriculum-seed";

const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL (or MIGRATION_DATABASE_URL).");
  process.exit(1);
}
const handle = createDb({ url, max: 1, applicationName: "recallmap-seed" });
try {
  const r = await seedCurriculum(handle.db);
  console.log(`Created: ${r.created.join(", ") || "none"}. Already present: ${r.skipped.join(", ") || "none"}.`);
} catch (err) {
  console.error("Seeding failed:", err instanceof Error ? err.message : "unknown error");
  process.exitCode = 1;
} finally {
  await handle.close();
}
