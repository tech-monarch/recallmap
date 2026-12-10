/** Calm review wording. No blame, no "forgotten", no "failed", no streaks, no percentages as knowledge. */
const DAY = 86_400_000;

export function dueWording(dueAtIso: string, now: Date = new Date()): string {
  const days = Math.floor((now.getTime() - new Date(dueAtIso).getTime()) / DAY);
  if (days <= 0) return "Ready to refresh";
  if (days === 1) return "Ready to refresh since yesterday";
  return `Ready to refresh for ${days} days`;
}

export function whenWording(iso: string, now: Date = new Date()): string {
  const days = Math.ceil((new Date(iso).getTime() - now.getTime()) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  if (days < 14) return `in ${days} days`;
  return `on ${new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}

export const lastResultWording = (o: "recalled" | "partial" | "forgot" | null): string | null => (o === "recalled" ? "Remembered last time" : o === "partial" ? "Partly there last time" : o === "forgot" ? "Brought back after last time" : null);

export const countWording = (n: number): string => (n === 1 ? "1 concept to refresh" : `${n} concepts to refresh`);
