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
    return term?.centerId === centerId ? term : null;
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
    }, undefined, termWeek.createdAt);
    await this.cycles.insertTermWeekWithAuditAndReceipt(termWeek, event, input);
    return (await this.cycles.replayCreatedTermWeek("operating_cycle.term_week.create", input)) ?? termWeek;
  }

  async listTermWeeks(termId: TermId): Promise<TermWeek[]> {
    await this.requireTerm(termId);
    return this.cycles.listTermWeeks(termId);
  }

  async resolveTermWeekForDate(termId: TermId, centerId: CenterId, date: string): Promise<TermWeek> {
    validateIsoDate(date);
    const term = await this.requireTerm(termId);
    if (term.centerId !== centerId) notFound(ErrorCode.TermNotFound, "Term was not found in this Center");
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
      centerId: input.centerId,
      code: validateText(input.code, "code", 96),
      displayName: validateText(input.displayName, "displayName", 160),
      startDate: input.startDate,
      endDate: input.endDate,
      createdAt: at,
      updatedAt: at,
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

  private async requireTerm(termId: TermId): Promise<Term> {
    const term = await this.cycles.findTermById(termId);
    if (!term) notFound(ErrorCode.TermNotFound, "Term was not found");
    return term;
  }
}

function notFound(code: typeof ErrorCode.CenterNotFound | typeof ErrorCode.TermNotFound | typeof ErrorCode.TermWeekNotFound, message: string): never {
  throw new DomainError({ code, message, category: "not_found", httpStatus: 404 });
}
