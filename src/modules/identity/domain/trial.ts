import type { CanonicalId } from "../../../platform/ids/canonical-id";

export interface StudentTrial {
  id: CanonicalId<"student_trial">;
  studentId: CanonicalId<"student">;
  startsOn: string;
  endsOnExclusive: string;
  activatedAt: string;
}

const PINO_TIME_ZONE = "Asia/Ho_Chi_Minh";

export function trialDates(occurredAt: string): { startsOn: string; endsOnExclusive: string } {
  const instant = new Date(occurredAt);
  if (Number.isNaN(instant.valueOf())) throw new TypeError("Attendance occurredAt must be an ISO timestamp");
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: PINO_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const value = (kind: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === kind)?.value ?? "";
  const startsOn = `${value("year")}-${value("month")}-${value("day")}`;
  const date = new Date(`${startsOn}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 14);
  return { startsOn, endsOnExclusive: date.toISOString().slice(0, 10) };
}
