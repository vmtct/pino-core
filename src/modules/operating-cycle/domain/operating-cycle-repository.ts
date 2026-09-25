import type { AuditEvent } from "../../../platform/audit/audit-event";
import type { CenterId } from "../../center/domain/center";
import type { Term, TermId, TermWeek, TermWeekContext, TermWeekId } from "./operating-cycle";

export interface OperatingCycleReplayEvidence {
  idempotencyKeyHash: string;
  requestFingerprint: string;
}

export interface OperatingCycleRepository {
  insertTerm(term: Term): Promise<void>;
  insertTermWithAuditAndReceipt(term: Term, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void>;
  findTermById(termId: TermId): Promise<Term | null>;
  listTermsForCenter(centerId: CenterId): Promise<Term[]>;
  insertTermWeek(termWeek: TermWeek): Promise<void>;
  insertTermWeekWithAudit(termWeek: TermWeek, event: AuditEvent): Promise<void>;
  insertTermWeekWithAuditAndReceipt(termWeek: TermWeek, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void>;
  replayCreatedTerm(scope: string, replay: OperatingCycleReplayEvidence): Promise<Term | null>;
  replayCreatedTermWeek(scope: string, replay: OperatingCycleReplayEvidence): Promise<TermWeek | null>;
  listTermWeeks(termId: TermId): Promise<TermWeek[]>;
  findTermWeeksForDate(termId: TermId, centerId: CenterId, date: string): Promise<TermWeek[]>;
  findTermWeekContext(termWeekId: TermWeekId): Promise<TermWeekContext | null>;
}
