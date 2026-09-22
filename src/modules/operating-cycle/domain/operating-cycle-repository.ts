import type { AuditEvent } from "../../../platform/audit/audit-event";
import type { CenterId } from "../../center/domain/center";
import type { Term, TermId, TermWeek, TermWeekContext, TermWeekId } from "./operating-cycle";

export interface OperatingCycleRepository {
  insertTerm(term: Term): Promise<void>;
  findTermById(termId: TermId): Promise<Term | null>;
  listTermsForCenter(centerId: CenterId): Promise<Term[]>;
  insertTermWeek(termWeek: TermWeek): Promise<void>;
  insertTermWeekWithAudit(termWeek: TermWeek, event: AuditEvent): Promise<void>;
  listTermWeeks(termId: TermId): Promise<TermWeek[]>;
  findTermWeeksForDate(termId: TermId, centerId: CenterId, date: string): Promise<TermWeek[]>;
  findTermWeekContext(termWeekId: TermWeekId): Promise<TermWeekContext | null>;
}
