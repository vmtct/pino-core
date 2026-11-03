import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import type { Center, CenterId } from "../../center/domain/center";
import type { OperatingCycleReplayEvidence, OperatingCycleRepository } from "../domain/operating-cycle-repository";
import {
  parseRhythmKey,
  validateDateRange,
  validateIsoDate,
  validateOrdinal,
  validateText,
  type Term,
  type TermId,
  type TermWeek,
  type TermWeekContext,
  type TermWeekId,
} from "../domain/operating-cycle";

export interface ActiveCenterProvider {
  getCenter(centerId: CenterId): Promise<Center | null>;
  requireActiveCenter(centerId: CenterId): Promise<Center>;
}

export interface CreateTermInput {
  scopeType?: "CENTER" | "GLOBAL";
  centerId: CenterId;
  code: string;
  displayName: string;
  startDate: string;
  endDate: string;
}

export interface CreateTermWeekInput {
  termId: TermId;
  code: string;
  ordinal: number;
  startDate: string;
  endDate: string;
  rhythmKey: string;
  reason?: string;
}

export interface UpdateTermWeekInput {
  code: string;
  ordinal: number;
  startDate: string;
  endDate: string;
  rhythmKey: string;
  expectedUpdatedAt: string;
  reason?: string;
}

export class OperatingCycleService {
  constructor(
    private readonly cycles: OperatingCycleRepository,
    private readonly centers: ActiveCenterProvider,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async createTerm(input: CreateTermInput): Promise<Term> {
    const term = await this.prepareTerm(input);
    await this.cycles.insertTerm(term);
    return term;
  }

  async createTermWithAudit(context: RequestContext, input: CreateTermInput & OperatingCycleReplayEvidence): Promise<Term> {
    const replay = await this.cycles.replayCreatedTerm("operating_cycle.term.create", input);
    if (replay) return replay;
    const term = await this.prepareTerm(input);
    const event = createAuditEvent(context, "OPERATING_CYCLE_TERM_CREATED", "term", term.id, {
      scopeType: term.scopeType ?? "CENTER",
      centerId: term.centerId,
      code: term.code,
      displayName: term.displayName,
      startDate: term.startDate,
      endDate: term.endDate,
    }, undefined, term.createdAt);
    await this.cycles.insertTermWithAuditAndReceipt(term, event, input);
    return (await this.cycles.replayCreatedTerm("operating_cycle.term.create", input)) ?? term;
  }

  async getTerm(termId: TermId, centerId: CenterId): Promise<Term | null> {
    const term = await this.cycles.findTermById(termId);
    return term?.scopeType !== "GLOBAL" && term?.centerId === centerId ? term : null;
  }

  async neutralizeTermWithAudit(context: RequestContext, termId: TermId, input: { centerId: CenterId; expectedUpdatedAt: string } & OperatingCycleReplayEvidence): Promise<{ termId: TermId; centerId: CenterId; deleted: true }> {
    const replay = await this.cycles.replayDeletedTerm("operating_cycle.term.neutralize", input);
    if (replay) return replay;
    const current = await this.getTerm(termId, input.centerId);
    if (!current) notFound(ErrorCode.TermNotFound, "Term was not found in this Center");
    if (current.updatedAt !== input.expectedUpdatedAt) staleTerm();
    const at = this.clock().toISOString();
    const event = createAuditEvent(context, "OPERATING_CYCLE_TERM_NEUTRALIZED", "term", current.id, {
      centerId: current.centerId, code: current.code, displayName: current.displayName,
      startDate: current.startDate, endDate: current.endDate, updatedAt: current.updatedAt,
    }, undefined, at);
    await this.cycles.deleteTermWithAuditAndReceipt(current.id, input.centerId, input.expectedUpdatedAt, event, input);
    return (await this.cycles.replayDeletedTerm("operating_cycle.term.neutralize", input)) ?? { termId, centerId: input.centerId, deleted: true };
  }

  listGlobalTerms(): Promise<Term[]> { return this.cycles.listGlobalTerms(); }

  /** PAP-1318: GLOBAL ownership is independent of the legacy Center storage anchor. */
  async getGlobalTerm(termId: TermId): Promise<Term> {
    const term = await this.requireTerm(termId);
    if (term.scopeType !== "GLOBAL") notFound(ErrorCode.TermNotFound, "Global Term was not found");
    return term;
  }

  async getGlobalTermHistory(termId: TermId) {
    await this.getGlobalTerm(termId);
    return this.cycles.listTermHistory(termId);
  }

  async updateGlobalTermWithAudit(context: RequestContext, termId: TermId, input: {
    displayName: string; code?: string; startDate?: string; endDate?: string; expectedUpdatedAt: string;
  } & OperatingCycleReplayEvidence): Promise<Term> {
    const replay = await this.cycles.replayUpdatedGlobalTerm(input);
    if (replay) {
      if (replay.id !== termId || replay.scopeType !== "GLOBAL") notFound(ErrorCode.TermNotFound, "Global Term was not found");
      return replay;
    }
    const current = await this.getGlobalTerm(termId);
    if (current.updatedAt !== input.expectedUpdatedAt) staleTerm();
    const updated: Term = {
      ...current,
      displayName: validateText(input.displayName, "displayName", 160),
      code: input.code === undefined ? current.code : validateText(input.code, "code", 96),
      startDate: input.startDate ?? current.startDate,
      endDate: input.endDate ?? current.endDate,
      updatedAt: nextTimestamp(current.updatedAt, this.clock()),
    };
    validateDateRange(updated.startDate, updated.endDate);
    const event = createAuditEvent(context, "OPERATING_CYCLE_GLOBAL_TERM_UPDATED", "term", termId,
      { scopeType: "GLOBAL", before: { ...current }, after: { ...updated } }, undefined, updated.updatedAt);
    await this.cycles.updateGlobalTermWithAuditAndReceipt(updated, input.expectedUpdatedAt, event, input);
    return (await this.cycles.replayUpdatedGlobalTerm(input)) ?? updated;
  }

  async deleteGlobalTermWithAudit(context: RequestContext, termId: TermId, input: {
    expectedUpdatedAt: string;
  } & OperatingCycleReplayEvidence): Promise<{ termId: TermId; centerId: CenterId; deleted: true }> {
    const scope = "operating_cycle.global_term.delete";
    const replay = await this.cycles.replayDeletedTerm(scope, input);
    if (replay) {
      if (replay.termId !== termId) notFound(ErrorCode.TermNotFound, "Global Term was not found");
      return replay;
    }
    const current = await this.getGlobalTerm(termId);
    if (current.updatedAt !== input.expectedUpdatedAt) staleTerm();
    const event = createAuditEvent(context, "OPERATING_CYCLE_GLOBAL_TERM_DELETED", "term", termId,
      { ...current }, undefined, this.clock().toISOString());
    await this.cycles.deleteGlobalTermWithAuditAndReceipt(current, input.expectedUpdatedAt, event, input);
    return (await this.cycles.replayDeletedTerm(scope, input)) ?? { termId, centerId: current.centerId, deleted: true };
  }

  async listTermsForCenter(centerId: CenterId): Promise<Term[]> {
    const center = await this.centers.getCenter(centerId);
    if (!center) notFound(ErrorCode.CenterNotFound, "Center was not found");
    return this.cycles.listTermsForCenter(centerId);
  }

  async createTermWeek(input: CreateTermWeekInput): Promise<TermWeek> {
    const termWeek = await this.prepareTermWeek(input);
    await this.cycles.insertTermWeek(termWeek);
    return termWeek;
  }

  async createTermWeekWithAudit(context: RequestContext, input: CreateTermWeekInput & OperatingCycleReplayEvidence): Promise<TermWeek> {
    const replay = await this.cycles.replayCreatedTermWeek("operating_cycle.term_week.create", input);
    if (replay) return replay;
    const termWeek = await this.prepareTermWeek(input);
    const event = createAuditEvent(context, "OPERATING_CYCLE_TERM_WEEK_CREATED", "term_week", termWeek.id, {
      termId: termWeek.termId,
      code: termWeek.code,
      ordinal: termWeek.ordinal,
      startDate: termWeek.startDate,
      endDate: termWeek.endDate,
      rhythmKey: termWeek.rhythmKey,
      ...(input.reason ? {reason: input.reason} : {}),
    }, undefined, termWeek.createdAt);
    await this.cycles.insertTermWeekWithAuditAndReceipt(termWeek, event, input);
    return (await this.cycles.replayCreatedTermWeek("operating_cycle.term_week.create", input)) ?? termWeek;
  }

  async getTermWeek(termWeekId: TermWeekId, centerId: CenterId): Promise<TermWeek | null> {
    const week = await this.cycles.findTermWeekById(termWeekId);
    if (!week) return null;
    const term = await this.cycles.findTermById(week.termId);
    return term?.centerId === centerId ? week : null;
  }

  async updateTermWeekWithAudit(context: RequestContext, termWeekId: TermWeekId, centerId: CenterId, input: UpdateTermWeekInput & OperatingCycleReplayEvidence): Promise<TermWeek> {
    const replay = await this.cycles.replayUpdatedTermWeek("operating_cycle.term_week.update", input);
    if (replay) {
      const term = await this.requireTerm(replay.termId);
      if (term.scopeType === "GLOBAL" || term.centerId !== centerId) notFound(ErrorCode.TermWeekNotFound, "TermWeek was not found in this Center");
      return replay;
    }
    const current = await this.requireTermWeekInCenter(termWeekId, centerId);
    if (current.updatedAt !== input.expectedUpdatedAt) staleTermWeek();
    const updated = await this.prepareExistingTermWeek(current, input);
    const event = createAuditEvent(context, "OPERATING_CYCLE_TERM_WEEK_UPDATED", "term_week", current.id, {
      termId: current.termId,
      before: { code: current.code, ordinal: current.ordinal, startDate: current.startDate, endDate: current.endDate, rhythmKey: current.rhythmKey, updatedAt: current.updatedAt },
      after: { code: updated.code, ordinal: updated.ordinal, startDate: updated.startDate, endDate: updated.endDate, rhythmKey: updated.rhythmKey, updatedAt: updated.updatedAt },
    }, undefined, updated.updatedAt);
    await this.cycles.updateTermWeekWithAuditAndReceipt(updated, input.expectedUpdatedAt, event, input);
    return (await this.cycles.replayUpdatedTermWeek("operating_cycle.term_week.update", input)) ?? updated;
  }

  /** PAP-1197: global metadata edits have no Center fallback or legacy Center-scoped writer. */
  async updateGlobalTermWeekWithAudit(
    context: RequestContext, termWeekId: TermWeekId,
    input: UpdateTermWeekInput & OperatingCycleReplayEvidence,
  ): Promise<TermWeek> {
    const requireGlobal = async (week: TermWeek): Promise<TermWeek> => {
      if (week.id !== termWeekId || (await this.requireTerm(week.termId)).scopeType !== "GLOBAL") {
        notFound(ErrorCode.TermWeekNotFound, "Global TermWeek was not found");
      }
      return week;
    };
    const replay = await this.cycles.replayUpdatedTermWeek("operating_cycle.term_week.update", input);
    if (replay) return requireGlobal(replay);
    const current = await requireGlobal(await this.requireTermWeek(termWeekId));
    if (current.updatedAt !== input.expectedUpdatedAt) staleTermWeek();
    const updated = await this.prepareExistingTermWeek(current, input);
    const event = createAuditEvent(context, "OPERATING_CYCLE_TERM_WEEK_UPDATED", "term_week", current.id, {
      termId: current.termId, scopeType: "GLOBAL", reason: input.reason,
      before: { code: current.code, ordinal: current.ordinal, startDate: current.startDate, endDate: current.endDate, rhythmKey: current.rhythmKey, updatedAt: current.updatedAt },
      after: { code: updated.code, ordinal: updated.ordinal, startDate: updated.startDate, endDate: updated.endDate, rhythmKey: updated.rhythmKey, updatedAt: updated.updatedAt },
    }, undefined, updated.updatedAt);
    await this.cycles.updateTermWeekWithAuditAndReceipt(updated, input.expectedUpdatedAt, event, input);
    return (await this.cycles.replayUpdatedTermWeek("operating_cycle.term_week.update", input)) ?? updated;
  }

  /** PAP-1373: no Center authority fallback; parent and identity remain canonical. */
  async getGlobalTermWeek(id: TermWeekId): Promise<TermWeek> {
    const week=await this.requireTermWeek(id);
    await this.getGlobalTerm(week.termId);
    return week;
  }

  async deleteGlobalTermWeekWithAudit(context: RequestContext,id: TermWeekId,input: {
    expectedUpdatedAt:string;reason:string;
  } & OperatingCycleReplayEvidence): Promise<{termWeekId:TermWeekId;centerId:CenterId;deleted:true}> {
    const scope="operating_cycle.term_week.delete";
    const replay=await this.cycles.replayDeletedTermWeek(scope,input);
    if(replay){if(replay.termWeekId!==id)notFound(ErrorCode.TermWeekNotFound,"Global TermWeek was not found");return replay;}
    const week=await this.getGlobalTermWeek(id);
    const term=await this.getGlobalTerm(week.termId);
    if(week.updatedAt!==input.expectedUpdatedAt)staleTermWeek();
    const event=createAuditEvent(context,"OPERATING_CYCLE_TERM_WEEK_DELETED","term_week",id,
      {scopeType:"GLOBAL",reason:validateText(input.reason,"reason",500),before:{...week}},undefined,this.clock().toISOString());
    await this.cycles.deleteTermWeekWithAuditAndReceipt(id,term.centerId,input.expectedUpdatedAt,event,input);
    return (await this.cycles.replayDeletedTermWeek(scope,input)) ?? {termWeekId:id,centerId:term.centerId,deleted:true};
  }

  async deleteTermWeekWithAudit(context: RequestContext, termWeekId: TermWeekId, input: { centerId: CenterId; expectedUpdatedAt: string } & OperatingCycleReplayEvidence): Promise<{ termWeekId: TermWeekId; centerId: CenterId; deleted: true }> {
    const replay = await this.cycles.replayDeletedTermWeek("operating_cycle.term_week.delete", input);
    if (replay) return replay;
    const current = await this.getTermWeek(termWeekId, input.centerId);
    if (!current) notFound(ErrorCode.TermWeekNotFound, "TermWeek was not found in this Center");
    if (current.updatedAt !== input.expectedUpdatedAt) staleTermWeek();
    const at = this.clock().toISOString();
    const event = createAuditEvent(context, "OPERATING_CYCLE_TERM_WEEK_DELETED", "term_week", current.id, {
      termId: current.termId,
      code: current.code,
      ordinal: current.ordinal,
      startDate: current.startDate,
      endDate: current.endDate,
      rhythmKey: current.rhythmKey,
      updatedAt: current.updatedAt,
    }, undefined, at);
    await this.cycles.deleteTermWeekWithAuditAndReceipt(current.id, input.centerId, input.expectedUpdatedAt, event, input);
    return (await this.cycles.replayDeletedTermWeek("operating_cycle.term_week.delete", input)) ?? { termWeekId, centerId: input.centerId, deleted: true };
  }

  async listTermWeeks(termId: TermId): Promise<TermWeek[]> {
    await this.requireTerm(termId);
    return this.cycles.listTermWeeks(termId);
  }

  async resolveTermWeekForDate(termId: TermId, centerId: CenterId, date: string): Promise<TermWeek> {
    validateIsoDate(date);
    const term = await this.requireTerm(termId);
    if (term.scopeType === "GLOBAL" || term.centerId !== centerId) notFound(ErrorCode.TermNotFound, "Term was not found in this Center");
    const matches = await this.cycles.findTermWeeksForDate(termId, centerId, date);
    if (matches.length === 0) notFound(ErrorCode.TermWeekNotFound, "No TermWeek contains this date");
    if (matches.length !== 1) {
      throw new DomainError({
        code: ErrorCode.TermWeekAmbiguous,
        message: "Date resolves to more than one TermWeek",
        category: "conflict",
        httpStatus: 409,
      });
    }
    return matches[0]!;
  }

  async getTermWeekContext(termWeekId: TermWeekId): Promise<TermWeekContext | null> {
    return this.cycles.findTermWeekContext(termWeekId);
  }

  private async prepareTerm(input: CreateTermInput): Promise<Term> {
    await this.centers.requireActiveCenter(input.centerId);
    validateDateRange(input.startDate, input.endDate);
    const at = this.clock().toISOString();
    return {
      id: createCanonicalId<"term">(this.clock().valueOf()),
      scopeType: input.scopeType ?? "CENTER",
      centerId: input.centerId,
      code: validateText(input.code, "code", 96),
      displayName: validateText(input.displayName, "displayName", 160),
      startDate: input.startDate,
      endDate: input.endDate,
      createdAt: at,
      updatedAt: at,
    };
  }

  private async prepareExistingTermWeek(current: TermWeek, input: UpdateTermWeekInput): Promise<TermWeek> {
    validateOrdinal(input.ordinal);
    validateDateRange(input.startDate, input.endDate);
    const term = await this.requireTerm(current.termId);
    if (input.startDate < term.startDate || input.endDate > term.endDate) {
      throw new DomainError({
        code: ErrorCode.TermWeekOutsideTerm,
        message: "TermWeek dates must lie within its Term",
        category: "conflict",
        httpStatus: 409,
      });
    }
    return {
      ...current,
      code: validateText(input.code, "code", 96),
      ordinal: input.ordinal,
      startDate: input.startDate,
      endDate: input.endDate,
      rhythmKey: parseRhythmKey(input.rhythmKey),
      updatedAt: nextTimestamp(current.updatedAt, this.clock()),
    };
  }

  private async prepareTermWeek(input: CreateTermWeekInput): Promise<TermWeek> {
    validateOrdinal(input.ordinal);
    validateDateRange(input.startDate, input.endDate);
    const term = await this.requireTerm(input.termId);
    if (input.startDate < term.startDate || input.endDate > term.endDate) {
      throw new DomainError({
        code: ErrorCode.TermWeekOutsideTerm,
        message: "TermWeek dates must lie within its Term",
        category: "conflict",
        httpStatus: 409,
      });
    }
    const at = this.clock().toISOString();
    return {
      id: createCanonicalId<"term-week">(this.clock().valueOf()),
      termId: input.termId,
      code: validateText(input.code, "code", 96),
      ordinal: input.ordinal,
      startDate: input.startDate,
      endDate: input.endDate,
      rhythmKey: parseRhythmKey(input.rhythmKey),
      createdAt: at,
      updatedAt: at,
    };
  }

  private async requireTermWeek(termWeekId: TermWeekId): Promise<TermWeek> {
    const week = await this.cycles.findTermWeekById(termWeekId);
    if (!week) notFound(ErrorCode.TermWeekNotFound, "TermWeek was not found");
    return week;
  }

  private async requireTermWeekInCenter(termWeekId: TermWeekId, centerId: CenterId): Promise<TermWeek> {
    const week = await this.requireTermWeek(termWeekId);
    const term = await this.requireTerm(week.termId);
    if (term.scopeType === "GLOBAL" || term.centerId !== centerId) notFound(ErrorCode.TermWeekNotFound, "TermWeek was not found in this Center");
    return week;
  }

  private async requireTerm(termId: TermId): Promise<Term> {
    const term = await this.cycles.findTermById(termId);
    if (!term) notFound(ErrorCode.TermNotFound, "Term was not found");
    return term;
  }
}

function notFound(code: typeof ErrorCode.CenterNotFound | typeof ErrorCode.TermNotFound | typeof ErrorCode.TermWeekNotFound, message: string): never {
  throw new DomainError({ code, message, category: "not_found", httpStatus: 404 });
}

function staleTerm(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Term changed since it was loaded; refresh before retrying", category: "conflict", httpStatus: 409 });
}

function staleTermWeek(): never {
  throw new DomainError({
    code: ErrorCode.Conflict,
    message: "TermWeek changed since it was loaded; refresh before retrying",
    category: "conflict",
    httpStatus: 409,
  });
}

function nextTimestamp(previous: string, now: Date): string {
  const candidate = now.toISOString();
  if (candidate > previous) return candidate;
  return new Date(new Date(previous).valueOf() + 1).toISOString();
}
