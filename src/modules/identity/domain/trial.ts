import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { addLocalDays, pinoLocalDate } from "../../../platform/time/pino-calendar";

export interface StudentTrial {
  id: CanonicalId<"student_trial">;
  studentId: CanonicalId<"student">;
  startsOn: string;
  endsOnExclusive: string;
  activatedAt: string;
}

export function trialDates(occurredAt: string): { startsOn: string; endsOnExclusive: string } {
  const startsOn = pinoLocalDate(occurredAt);
  return { startsOn, endsOnExclusive: addLocalDays(startsOn, 14) };
}
