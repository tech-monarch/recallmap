/**
 * CANONICAL PAGE ROUTES AND DEEP LINKS. OWNER: central. Phases link to each other's pages ONLY through these builders, so no phase
 * imports another phase's code and a page can move without breaking a recommendation.
 */
const q = (params: Record<string, string | undefined>) => {
  const e = Object.entries(params).filter((kv): kv is [string, string] => typeof kv[1] === "string" && kv[1].length > 0);
  return e.length ? `?${e.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}` : "";
};

export const ROUTES = {
  library: "/dashboard/library",
  map: "/dashboard/map",
  sessions: "/dashboard/sessions",
  /** B6 */ practice: "/dashboard/practice",
  /** B7 */ progress: "/dashboard/progress",
  /** B7 */ gaps: "/dashboard/gaps",
  /** B7 */ history: "/dashboard/history",
  /** B9 */ review: "/dashboard/review",
} as const;

export const links = {
  /** B5 reader, opened at a passage. */
  studyMaterial: (materialId: string, highlight?: string) => `${ROUTES.sessions}${q({ material: materialId, highlight })}`,
  /** B5 companion for a subject; a concept pre-selects the focus of a NEW conversation. */
  askCompanion: (subjectId: string, conceptId?: string) => `${ROUTES.sessions}${q({ subject: subjectId, focus: conceptId })}`,
  /** B6 practice hub with an assessment pre-composed for these concepts (nothing is created until the learner starts it). */
  takeAssessment: (subjectId: string, conceptIds: string[], kind: "practice" | "check" | "follow_up" = "check") => `${ROUTES.practice}${q({ subject: subjectId, concepts: conceptIds.join(","), kind })}`,
  /** B9 review page for a subject, optionally for one concept. */
  review: (subjectId: string, conceptId?: string) => `${ROUTES.review}${q({ subject: subjectId, concept: conceptId })}`,
  /** B5 knowledge map at a concept. */
  concept: (conceptId: string) => `${ROUTES.map}${q({ concept: conceptId })}`,
};
