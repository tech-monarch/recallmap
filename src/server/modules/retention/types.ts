/** Stored vocabularies of B9's tables (specification section 6). `due` is NOT a stored status: it is derived at read time. */
export const STORED_STATUSES = ["not_scheduled", "scheduled"] as const;
export type StoredStatus = (typeof STORED_STATUSES)[number];

export const ENROLMENTS = ["auto", "manual", "opted_out"] as const;
export type Enrolment = (typeof ENROLMENTS)[number];

export const PAUSED_REASONS = ["suspected_gap", "concept_removed", "opted_out"] as const;
export type PausedReason = (typeof PAUSED_REASONS)[number];

export const SESSION_STATUSES = ["open", "completed", "closed"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

/** The ladder has seven rungs (0 to 6); the table's CHECK allows exactly that range. */
export const MAX_RUNG = 6;
