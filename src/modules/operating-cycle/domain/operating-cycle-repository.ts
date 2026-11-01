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
  listGlobalTerms(): Promise<Term[]>;
  listTermHistory(termId: TermId): Promise<Array<{ id: string; occurredAt: string; action: string; actorId: string | null; payload: unknown }>>;
  replayUpdatedGlobalTerm(replay: OperatingCycleReplayEvidence): Promise<Term | null>;
  updateGlobalTermWithAuditAndReceipt(term: Term, expectedUpdatedAt: string, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void>;
  deleteGlobalTermWithAuditAndReceipt(term: Term, expectedUpdatedAt: string, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void>;
  listTermsForCenter(centerId: CenterId): Promise<Term[]>;
  deleteTermWithAuditAndReceipt(termId: TermId, centerId: CenterId, expectedUpdatedAt: string, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void>;
  insertTermWeek(termWeek: TermWeek): Promise<void>;
  insertTermWeekWithAudit(termWeek: TermWeek, event: AuditEvent): Promise<void>;
  insertTermWeekWithAuditAndReceipt(termWeek: TermWeek, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void>;
  replayCreatedTerm(scope: string, replay: OperatingCycleReplayEvidence): Promise<Term | null>;
  replayDeletedTerm(scope: string, replay: OperatingCycleReplayEvidence): Promise<{ termId: TermId; centerId: CenterId; deleted: true } | null>;
  replayCreatedTermWeek(scope: string, replay: OperatingCycleReplayEvidence): Promise<TermWeek | null>;
  replayUpdatedTermWeek(scope: string, replay: OperatingCycleReplayEvidence): Promise<TermWeek | null>;
  replayDeletedTermWeek(scope: string, replay: OperatingCycleReplayEvidence): Promise<{ termWeekId: TermWeekId; centerId: CenterId; deleted: true } | null>;
  findTermWeekById(termWeekId: TermWeekId): Promise<TermWeek | null>;
  updateTermWeekWithAuditAndReceipt(termWeek: TermWeek, expectedUpdatedAt: string, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void>;
  deleteTermWeekWithAuditAndReceipt(termWeekId: TermWeekId, centerId: CenterId, expectedUpdatedAt: string, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void>;
  listTermWeeks(termId: TermId): Promise<TermWeek[]>;
  findTermWeeksForDate(termId: TermId, centerId: CenterId, date: string): Promise<TermWeek[]>;
  findTermWeekContext(termWeekId: TermWeekId): Promise<TermWeekContext | null>;
}
