import { StaffCenterAssignmentReader } from "../../access-control/application/staff-center-assignment";
import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { validateIsoDate } from "../../operating-cycle/domain/operating-cycle";
import type { TermWeekId } from "../../operating-cycle/domain/operating-cycle";
import { prepareCanonicalAssignmentCreate } from "./shift-assignment-write-authority";
import { WorkforceWeekControlService, type WorkforceWindowDecision } from "./workforce-week-control-service";
import {
  parseShiftCoverageSource,
  type AvailabilityItem, type AvailabilitySubmission, type AvailabilitySubmissionId, type ShiftAssignmentId,
  type ShiftTemplate, type ShiftTemplateId, type StaffShiftAssignment, type TermWeekContextProvider,
} from "../domain/shift-operations";

export interface WorkforceShiftAuthorizer {
  authorizeSurface(principal: AccessPrincipal, surface: "TOS" | "BO", resource: AccessResourceContext, staffProof?: { staffMemberId: CanonicalId<"staff_member">; active: boolean } | null): Promise<void>;
  authorize(principal: AccessPrincipal, permissionKey: string, resource: AccessResourceContext): Promise<void>;
}

export interface AvailabilityPolicyGate {
  decide(input: {
    action: "EDIT" | "SUBMIT";
    centerId: CenterId;
    staffMemberId: CanonicalId<"staff_member">;
    termWeekId: TermWeekId;
    now: string;
  }): Promise<{ allowed: boolean; reason?: string }>;
}

export interface ActiveStaffProvider {
  getAccessProof(id: CanonicalId<"staff_member">): Promise<{ staffMemberId: CanonicalId<"staff_member">; active: boolean }>;
}

export interface WorkforceWeeklyPlanningProjection {
  centerId: CenterId;
  termWeekId: TermWeekId;
  startDate: string;
  endDate: string;
  staff: Array<{ id: CanonicalId<"staff_member">; displayLabel: string }>;
  templates: ShiftTemplate[];
  availability: AvailabilitySubmission[];
  availabilityHistory: AvailabilitySubmission[];
  assignments: StaffShiftAssignment[];
  windows?: { availability: WorkforceWindowDecision; planning: WorkforceWindowDecision };
}

export interface WorkforceCommandReplay {
  idempotencyKeyHash: string;
  requestFingerprint: string;
}

interface SubmissionRow { id: string; staff_member_id: string; center_id: string; term_week_id: string; status: "DRAFT" | "SUBMITTED"; version: number; last_mutation_id: string; submitted_at: string | null; created_at: string; updated_at: string }
interface TemplateRow { id: string; scope_type: "GLOBAL" | "CENTER"; center_id: string | null; code: string; display_label: string; start_local_time: string; end_local_time: string; status: "ACTIVE" | "INACTIVE"; created_at: string; updated_at: string }
interface AssignmentRow { id: string; staff_member_id: string; center_id: string; work_date: string; shift_template_id: string; note?:string|null; time_basis: "SHIFT_TEMPLATE" | "TEACHING_SESSIONS"; coverage_mode:"FULL_SHIFT"|"CLASSROOM_TIME"|"CUSTOM_RANGE"; effective_start_local:string|null; effective_end_local:string|null; coverage_source_json:string|null; coverage_decided_by_user_id:string|null; coverage_decided_at:string|null; term_week_id: string | null; status: "ACTIVE" | "CANCELLED"; assigned_by_user_id: string; assigned_at: string; cancelled_by_user_id: string | null; cancelled_at: string | null; cancellation_reason: string | null; replaces_assignment_id: string | null; created_at: string; updated_at: string }
interface ShiftRoleCancelRow { id:string; role_type:"FRONT_DESK"|"TEACHER"; target_type:"CENTER"|"SESSION"; target_id:string; version:number }

export class WorkforceShiftOperationsService {
  constructor(
    private readonly db: D1Database,
    private readonly authorizer: WorkforceShiftAuthorizer,
    private readonly termWeeks: TermWeekContextProvider,
    _retiredAvailabilityPolicy: AvailabilityPolicyGate,
    private readonly staff: ActiveStaffProvider,
    private readonly clock: () => Date = () => new Date(),
    private readonly weekControl?: WorkforceWeekControlService,
  ) {}

  async createShiftTemplateCommand(
    context: RequestContext,
    principal: AccessPrincipal,
    input: { centerId: CenterId; code: string; displayLabel: string; startLocalTime: string; endLocalTime: string } & WorkforceCommandReplay,
  ): Promise<ShiftTemplate> {
    await this.requireBo(principal, "workforce.shift_template.manage", input.centerId);
    return this.createShiftTemplateInternal(context,principal,input,"workforce.shift_template.create");
  }

  async createShiftTemplateForHoCommand(
    context: RequestContext,
    principal: AccessPrincipal,
    input: { scopeType?: "GLOBAL" | "CENTER"; centerId: CenterId | null; code: string; displayLabel: string; startLocalTime: string; endLocalTime: string; status?: "ACTIVE" | "INACTIVE" } & WorkforceCommandReplay,
  ): Promise<ShiftTemplate> {
    await this.authorizer.authorizeSurface(principal,"BO",{});
    await this.authorizer.authorize(principal,"workforce.shift_template.ho_manage",{});
    return this.createShiftTemplateInternal(context,principal,input,"workforce.shift_template.ho_create");
  }

  private async createShiftTemplateInternal(
    context: RequestContext,
    principal: AccessPrincipal,
    input: { scopeType?: "GLOBAL" | "CENTER"; centerId: CenterId | null; code: string; displayLabel: string; startLocalTime: string; endLocalTime: string; status?: "ACTIVE" | "INACTIVE" } & WorkforceCommandReplay,
    scope: string,
  ): Promise<ShiftTemplate> {
    const scopeType = input.scopeType === undefined ? "CENTER" : input.scopeType;
    validateTemplateScope(scopeType, input.centerId);
    if (input.status !== undefined && input.status !== "ACTIVE" && input.status !== "INACTIVE") invalid("Invalid ShiftTemplate status");
    validateReplay(input);
    const prior = await this.replayShiftTemplate(scope, input);
    if (prior) return prior;
    const start = localTime(input.startLocalTime, "startLocalTime");
    const end = localTime(input.endLocalTime, "endLocalTime");
    if (end <= start) invalid("ShiftTemplate must end after it starts; overnight shifts are not supported");
    const at = this.now();
    const template: ShiftTemplate = {
      id: createCanonicalId<"shift_template">(this.clock().valueOf()),
      scopeType,
      centerId: input.centerId,
      code: text(input.code, "code", 64),
      displayLabel: text(input.displayLabel, "displayLabel", 160),
      startLocalTime: start,
      endLocalTime: end,
      status: input.status ?? "ACTIVE",
      createdAt: at,
      updatedAt: at,
    };
    const event = createAuditEvent(context, "WORKFORCE_SHIFT_TEMPLATE_CREATED", "shift_template", template.id, {
      scopeType: template.scopeType,
      centerId: template.centerId,
      code: template.code,
      displayLabel: template.displayLabel,
      startLocalTime: template.startLocalTime,
      endLocalTime: template.endLocalTime,
      status: template.status,
    }, { type: "user", id: principal.userId }, at);
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO workforce_shift_templates(id,scope_type,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
          .bind(template.id, template.scopeType, template.centerId, template.code, template.displayLabel, template.startLocalTime, template.endLocalTime, template.status, at, at),
        new AuditRepository(this.db).prepareAppend(event),
        templateReceipt(this.db, scope, input, template, at),
      ]);
    } catch (cause) {
      const raced = await this.replayShiftTemplate(scope, input);
      if (raced) return raced;
      if (String(cause).includes("UNIQUE constraint failed: command_receipts")) idempotencyConflict();
      persistenceConflict(cause, "ShiftTemplate code already exists in this Center");
    }
    return template;
  }

  async setShiftTemplateStatusCommand(
    context: RequestContext,
    principal: AccessPrincipal,
    centerId: CenterId,
    id: ShiftTemplateId,
    status: "ACTIVE" | "INACTIVE",
    replay: WorkforceCommandReplay,
  ): Promise<ShiftTemplate> {
    await this.requireBo(principal, "workforce.shift_template.manage", centerId);
    validateReplay(replay);
    const scope = "workforce.shift_template.status";
    const prior = await this.replayShiftTemplate(scope, replay);
    if (prior) return prior;
    const current = await this.findShiftTemplate(centerId, id);
    if (!current) notFound("ShiftTemplate was not found");
    if (current.status === status) conflict("ShiftTemplate already has that status");
    const at = this.now();
    const next: ShiftTemplate = { ...current, status, updatedAt: at };
    const event = createAuditEvent(context, "WORKFORCE_SHIFT_TEMPLATE_STATUS_CHANGED", "shift_template", id, {
      centerId,
      previousStatus: current.status,
      status,
    }, { type: "user", id: principal.userId }, at);
    let results: D1Result[];
    try {
      results = await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE workforce_shift_templates SET status=?,updated_at=? WHERE id=? AND center_id=? AND status<>?`)
          .bind(status, at, id, centerId, status),
        conditionalTemplateReceipt(this.db, scope, replay, next, at),
        prepareConditionalAudit(this.db, event, `changes()=1`, []),
      ]);
    } catch (cause) {
      const raced = await this.replayShiftTemplate(scope, replay);
      if (raced) return raced;
      if (String(cause).includes("UNIQUE constraint failed: command_receipts")) idempotencyConflict();
      throw cause;
    }
    if (Number(results[0]?.meta.changes ?? 0) !== 1) {
      const raced = await this.replayShiftTemplate(scope, replay);
      if (raced) return raced;
      conflict("ShiftTemplate status changed concurrently");
    }
    return next;
  }

  // PAP-1235: HO-only status mutation, CAS and atomic receipt/audit.
  async setShiftTemplateStatusForHoCommand(
    context: RequestContext,
    principal: AccessPrincipal,
    centerId: CenterId | null,
    id: ShiftTemplateId,
    status: "ACTIVE" | "INACTIVE",
    expectedUpdatedAt: string,
    replay: WorkforceCommandReplay,
  ): Promise<ShiftTemplate> {
    await this.authorizer.authorizeSurface(principal, "BO", {});
    await this.authorizer.authorize(principal, "workforce.shift_template.ho_manage", {});
    validateReplay(replay);
    const scope = "workforce.shift_template.ho_status";
    const prior = await this.replayShiftTemplate(scope, replay);
    if (prior) return prior;
    const current = await this.findHoShiftTemplate(centerId, id);
    if (!current) notFound("ShiftTemplate was not found");
    if (current.updatedAt !== expectedUpdatedAt) conflict("ShiftTemplate was changed concurrently");
    if (current.status === status) conflict("ShiftTemplate already has that status");
    const at = new Date(Math.max(this.clock().valueOf(), Date.parse(current.updatedAt) + 1)).toISOString();
    const next: ShiftTemplate = { ...current, status, updatedAt: at };
    const event = createAuditEvent(context, "WORKFORCE_SHIFT_TEMPLATE_STATUS_CHANGED", "shift_template", id, {
      centerId, previousStatus: current.status, status, expectedUpdatedAt,
    }, { type: "user", id: principal.userId }, at);
    let results: D1Result[];
    try {
      results = await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE workforce_shift_templates SET status=?,updated_at=? WHERE id=? AND center_id IS ? AND updated_at=? AND status<>?")
          .bind(status, at, id, centerId, expectedUpdatedAt, status),
        conditionalTemplateReceipt(this.db, scope, replay, next, at),
        prepareConditionalAudit(this.db, event, "changes()=1", []),
      ]);
    } catch (cause) {
      const raced = await this.replayShiftTemplate(scope, replay);
      if (raced) return raced;
      if (String(cause).includes("UNIQUE constraint failed: command_receipts")) idempotencyConflict();
      throw cause;
    }
    if (Number(results[0]?.meta.changes ?? 0) !== 1) {
      const raced = await this.replayShiftTemplate(scope, replay);
      if (raced) return raced;
      conflict("ShiftTemplate status was changed concurrently");
    }
    return next;
  }

  // PAP-1235: source-owned HO metadata CAS; already-used shift windows remain immutable.
  async updateShiftTemplateForHoCommand(
    context: RequestContext,
    principal: AccessPrincipal,
    input: {
      scopeType?: "GLOBAL" | "CENTER"; status?: "ACTIVE" | "INACTIVE"; centerId: CenterId | null; id: ShiftTemplateId; expectedUpdatedAt: string;
      code: string; displayLabel: string; startLocalTime: string; endLocalTime: string;
    } & WorkforceCommandReplay,
  ): Promise<ShiftTemplate> {
    await this.authorizer.authorizeSurface(principal, "BO", {});
    await this.authorizer.authorize(principal, "workforce.shift_template.ho_manage", {});
    validateReplay(input);
    const scope = "workforce.shift_template.ho_update";
    const scopeType = input.scopeType === undefined ? "CENTER" : input.scopeType;
    validateTemplateScope(scopeType, input.centerId);
    const prior = await this.replayShiftTemplate(scope, input);
    if (prior) return prior;
    const current = await this.findHoShiftTemplate(input.centerId, input.id);
    if (!current) notFound("ShiftTemplate was not found");
    if (current.scopeType !== scopeType) invalid("ShiftTemplate scope identity is immutable");
    if (current.updatedAt !== input.expectedUpdatedAt) conflict("ShiftTemplate was changed concurrently");
    const code = text(input.code, "code", 64);
    const displayLabel = text(input.displayLabel, "displayLabel", 160);
    const startLocalTime = localTime(input.startLocalTime, "startLocalTime");
    const endLocalTime = localTime(input.endLocalTime, "endLocalTime");
    if (endLocalTime <= startLocalTime) invalid("ShiftTemplate must end after it starts; overnight shifts are not supported");
    const timeUnchanged = current.startLocalTime === startLocalTime && current.endLocalTime === endLocalTime;
    if (current.code === code && current.displayLabel === displayLabel && timeUnchanged) {
      conflict("ShiftTemplate metadata has not changed");
    }
    const at = new Date(Math.max(this.clock().valueOf(), Date.parse(current.updatedAt) + 1)).toISOString();
    const next: ShiftTemplate = { ...current, code, displayLabel, startLocalTime, endLocalTime, updatedAt: at };
    const event = createAuditEvent(context, "WORKFORCE_SHIFT_TEMPLATE_UPDATED", "shift_template", input.id, {
      scopeType, centerId: input.centerId, expectedUpdatedAt: input.expectedUpdatedAt,
      previous: { code: current.code, displayLabel: current.displayLabel, startLocalTime: current.startLocalTime, endLocalTime: current.endLocalTime },
      next: { code, displayLabel, startLocalTime, endLocalTime },
    }, { type: "user", id: principal.userId }, at);
    const sql = "UPDATE workforce_shift_templates SET code=?,display_label=?,start_local_time=?,end_local_time=?,updated_at=? " +
      "WHERE id=? AND center_id IS ? AND updated_at=? AND (?=1 OR (NOT EXISTS (" +
      "SELECT 1 FROM workforce_shift_assignments WHERE shift_template_id=workforce_shift_templates.id" +
      ") AND NOT EXISTS (" +
      "SELECT 1 FROM workforce_availability_items WHERE shift_template_id=workforce_shift_templates.id)))";
    let results: D1Result[];
    try {
      results = await new D1AtomicWriter(this.db).commit([
        this.db.prepare(sql).bind(code, displayLabel, startLocalTime, endLocalTime, at,
          input.id, input.centerId, input.expectedUpdatedAt, timeUnchanged ? 1 : 0),
        conditionalTemplateReceipt(this.db, scope, input, next, at),
        prepareConditionalAudit(this.db, event, "changes()=1", []),
      ]);
    } catch (cause) {
      const raced = await this.replayShiftTemplate(scope, input);
      if (raced) return raced;
      if (String(cause).includes("UNIQUE constraint failed: command_receipts")) idempotencyConflict();
      persistenceConflict(cause, "ShiftTemplate code already exists in this Center");
    }
    if (Number(results[0]?.meta.changes ?? 0) !== 1) {
      const raced = await this.replayShiftTemplate(scope, input);
      if (raced) return raced;
      conflict("ShiftTemplate changed concurrently or its time window is already referenced by history");
    }
    return next;
  }

  async createShiftTemplate(principal: AccessPrincipal, input: { centerId: CenterId; code: string; displayLabel: string; startLocalTime: string; endLocalTime: string }): Promise<ShiftTemplate> {
    await this.requireBo(principal, "workforce.shift_template.manage", input.centerId);
    const start = localTime(input.startLocalTime, "startLocalTime");
    const end = localTime(input.endLocalTime, "endLocalTime");
    if (end <= start) invalid("ShiftTemplate must end after it starts; overnight shifts are not supported");
    const at = this.now();
    const template: ShiftTemplate = { id: createCanonicalId<"shift_template">(this.clock().valueOf()), scopeType: "CENTER", centerId: input.centerId, code: text(input.code, "code", 64), displayLabel: text(input.displayLabel, "displayLabel", 160), startLocalTime: start, endLocalTime: end, status: "ACTIVE", createdAt: at, updatedAt: at };
    try {
      await this.db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'ACTIVE',?,?)`)
        .bind(template.id, template.centerId, template.code, template.displayLabel, start, end, at, at).run();
    } catch (cause) { persistenceConflict(cause, "ShiftTemplate code already exists in this Center"); }
    return template;
  }

  async listShiftTemplates(principal: AccessPrincipal, centerId: CenterId): Promise<ShiftTemplate[]> {
    await this.requireBo(principal, "workforce.plan.view", centerId);
    const rows = await this.db.prepare(`SELECT * FROM workforce_shift_templates WHERE (scope_type='GLOBAL' OR center_id=?) AND status='ACTIVE' ORDER BY start_local_time,code,id`).bind(centerId).all<TemplateRow>();
    return rows.results.map(mapTemplate);
  }

  /**
   * PAP-1235: Explicit global HO catalog. The Core principal may use the BO transport
   * token but a Center-scoped Manager permission never grants this HO capability.
   * The transport independently verifies a real active Center before invoking this.
   */
  async listShiftTemplatesForHo(principal: AccessPrincipal, centerId?: CenterId | null) {
    await this.authorizer.authorizeSurface(principal, "BO", {});
    await this.authorizer.authorize(principal, "workforce.shift_template.ho_manage", {});
    type AuditRow = {id:string;occurredAt:string;actorId:string|null;action:string;payload:string};
    // One authorized D1 read; avoid two remote reads per catalog row.
    const rows = await this.db.prepare(`SELECT t.*,
      (SELECT count(*) FROM workforce_shift_assignments a WHERE a.shift_template_id=t.id) assignment_count,
      (SELECT count(*) FROM workforce_availability_items a WHERE a.shift_template_id=t.id) availability_count,
      (SELECT json_group_array(json_object('id',h.id,'occurredAt',h.occurred_at,'actorId',h.actor_id,'action',h.action,'payload',h.payload_json))
       FROM (SELECT id,occurred_at,actor_id,action,payload_json FROM audit_events
         WHERE subject_type='shift_template' AND subject_id=t.id AND outcome='succeeded'
         ORDER BY occurred_at DESC,id DESC LIMIT 100) h) history_json
      FROM workforce_shift_templates t` +
      (centerId === undefined ? "" : " WHERE t.center_id IS ?") + " ORDER BY t.scope_type,t.start_local_time,t.code,t.id")
      .bind(...(centerId === undefined ? [] : [centerId])).all<TemplateRow & {assignment_count:number;availability_count:number;history_json:string}>();
    return rows.results.map(row=>({...mapTemplate(row), assignmentCount:row.assignment_count,availabilityCount:row.availability_count,
      history:(JSON.parse(row.history_json) as AuditRow[]).map(({payload,...event})=>({...event,changes:templateAuditChanges(payload)}))}));
  }

  async getShiftTemplate(principal: AccessPrincipal, centerId: CenterId, id: ShiftTemplateId): Promise<ShiftTemplate | null> {
    await this.requireBo(principal, "workforce.shift_template.manage", centerId);
    const row = await this.db.prepare(`SELECT * FROM workforce_shift_templates WHERE id=? AND center_id=?`).bind(id, centerId).first<TemplateRow>();
    return row ? mapTemplate(row) : null;
  }

  async setShiftTemplateStatus(principal: AccessPrincipal, centerId: CenterId, id: ShiftTemplateId, status: "ACTIVE" | "INACTIVE"): Promise<void> {
    await this.requireBo(principal, "workforce.shift_template.manage", centerId);
    const result = await this.db.prepare(`UPDATE workforce_shift_templates SET status=?,updated_at=? WHERE id=? AND center_id=? AND status<>?`).bind(status, this.now(), id, centerId, status).run();
    if (Number(result.meta.changes ?? 0) !== 1) conflict("ShiftTemplate was not found or already has that status");
  }

  async listOwnOpenAvailabilityWeeks(principal: AccessPrincipal, centerId: CenterId): Promise<TermWeekId[]> {
    const staffId = requireStaff(principal);
    await this.requireSelf(principal, staffId, centerId, "workforce.availability.submit");
    if (!this.weekControl) return [];
    return this.weekControl.openAvailabilityTermWeekIds(centerId);
  }

  async getOrCreateOwnAvailabilityDraft(principal: AccessPrincipal, termWeekId: TermWeekId, selectedCenterId?: CenterId): Promise<AvailabilitySubmission> {
    const staffId = requireStaff(principal);
    const week = await this.requireWeek(termWeekId);
    const centerId = selectedCenterId ?? (week.scopeType === "GLOBAL" ? undefined : week.centerId);
    if(!centerId) invalid("centerId is required for a GLOBAL TermWeek");
    if(week.scopeType !== "GLOBAL" && week.centerId !== centerId) conflict("TermWeek must belong to the selected Center");
    await this.requireSelf(principal, staffId, centerId, "workforce.availability.submit");
    const existing = await this.findSubmission(staffId, termWeekId, centerId);
    if (existing) return this.withItems(existing);
    const gate=await this.requirePolicy("EDIT", centerId, staffId, termWeekId);
    const at = this.now();
    const id = createCanonicalId<"availability_submission">(this.clock().valueOf());
    try {
      const result = await this.db.prepare(`INSERT INTO workforce_availability_submissions(id,staff_member_id,center_id,term_week_id,status,version,last_mutation_id,submitted_at,created_at,updated_at) SELECT ?,?,?,?,'DRAFT',1,?,NULL,?,? WHERE EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=?) AND NOT EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id=? AND registration_locked=1)`)
        .bind(id, staffId, centerId, termWeekId, id, at, at,centerId,termWeekId,gate.controlVersion,termWeekId).run();
      if (Number(result.meta.changes ?? 0) !== 1) {
        const raced = await this.findSubmission(staffId, termWeekId, centerId);
        if (raced) return this.withItems(raced);
        stale();
      }
    } catch (cause) {
      const raced = await this.findSubmission(staffId, termWeekId, centerId);
      if (raced) return this.withItems(raced);
      throw cause;
    }
    return this.withItems((await this.findSubmission(staffId, termWeekId, centerId))!);
  }

  async listOwnAvailableShiftTemplates(principal: AccessPrincipal, termWeekId: TermWeekId, selectedCenterId?: CenterId): Promise<ShiftTemplate[]> {
    const staffId = requireStaff(principal);
    const week = await this.requireWeek(termWeekId);
    const centerId = selectedCenterId ?? (week.scopeType === "GLOBAL" ? undefined : week.centerId);
    if(!centerId) invalid("centerId is required for a GLOBAL TermWeek");
    if(week.scopeType !== "GLOBAL" && week.centerId !== centerId) conflict("TermWeek must belong to the selected Center");
    await this.requireSelf(principal, staffId, centerId, "workforce.availability.submit");
    await this.requirePolicy("EDIT", centerId, staffId, termWeekId);
    const rows = await this.db.prepare(`SELECT * FROM workforce_shift_templates WHERE (scope_type='GLOBAL' OR center_id=?) AND status='ACTIVE' ORDER BY start_local_time,code,id`).bind(centerId).all<TemplateRow>();
    return rows.results.map(mapTemplate);
  }

  async replaceOwnAvailabilityItems(principal: AccessPrincipal, submissionId: AvailabilitySubmissionId, expectedVersion: number, items: readonly AvailabilityItem[]): Promise<AvailabilitySubmission> {
    const staffId = requireStaff(principal);
    const submission = await this.requireOwnSubmission(submissionId, staffId);
    const centerId = parseCanonicalId<"center">(submission.center_id);
    await this.requireSelf(principal, staffId, centerId, "workforce.availability.submit");
    if (await this.findAvailabilityVoid(submissionId)) immutable();
    if (submission.status !== "DRAFT" && submission.status !== "SUBMITTED") immutable();
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) invalid("expectedVersion must be a positive integer");
    const gate=await this.requirePolicy("EDIT",centerId,staffId,parseCanonicalId<"term-week">(submission.term_week_id));
    const normalized = uniqueItems(items);
    const at = this.now();
    const nextVersion = expectedVersion + 1;
    const mutationId = createCanonicalId<"workforce_mutation">();
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`UPDATE workforce_availability_submissions SET version=?,last_mutation_id=?,updated_at=? WHERE id=? AND staff_member_id=? AND status IN ('DRAFT','SUBMITTED') AND version=? AND NOT EXISTS(SELECT 1 FROM audit_events WHERE action='WORKFORCE_AVAILABILITY_VOIDED' AND subject_type='availability_submission' AND subject_id=? AND outcome='succeeded') AND EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=?) AND NOT EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id=? AND registration_locked=1)`).bind(nextVersion, mutationId, at, submissionId, staffId, expectedVersion, submissionId,centerId,submission.term_week_id,gate.controlVersion,submission.term_week_id),
      this.db.prepare(`DELETE FROM workforce_availability_items WHERE submission_id=? AND EXISTS(SELECT 1 FROM workforce_availability_submissions WHERE id=? AND last_mutation_id=?)`).bind(submissionId, submissionId, mutationId),
      ...normalized.map((item) => this.db.prepare(`INSERT INTO workforce_availability_items(submission_id,work_date,shift_template_id,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_availability_submissions WHERE id=? AND last_mutation_id=?)`).bind(submissionId, item.workDate, item.shiftTemplateId, at, submissionId, mutationId)),
    ];
    try {
      const results = await new D1AtomicWriter(this.db).commit(statements);
      if (Number(results[0]?.meta.changes ?? 0) !== 1) stale();
    } catch (cause) { mapWriteError(cause); }
    return this.withItems((await this.findSubmission(staffId, parseCanonicalId<"term-week">(submission.term_week_id), centerId))!);
  }

  async submitOwnAvailability(context: RequestContext, principal: AccessPrincipal, submissionId: AvailabilitySubmissionId, expectedVersion: number): Promise<AvailabilitySubmission> {
    const staffId = requireStaff(principal);
    const submission = await this.requireOwnSubmission(submissionId, staffId);
    const centerId = parseCanonicalId<"center">(submission.center_id);
    await this.requireSelf(principal, staffId, centerId, "workforce.availability.submit");
    if (await this.findAvailabilityVoid(submissionId)) immutable();
    if (submission.status !== "DRAFT" && submission.status !== "SUBMITTED") immutable();
    const at = this.now();
    const nextVersion = expectedVersion + 1;
    const mutationId = createCanonicalId<"workforce_mutation">();
    const gate=await this.requirePolicy("SUBMIT",centerId,staffId,parseCanonicalId<"term-week">(submission.term_week_id));
    const event = createAuditEvent(context, "WORKFORCE_AVAILABILITY_SUBMITTED", "availability_submission", submissionId, { termWeekId: submission.term_week_id, version: nextVersion }, { type: "user", id: principal.userId }, at);
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE workforce_availability_submissions SET status='SUBMITTED',version=?,last_mutation_id=?,submitted_at=?,updated_at=? WHERE id=? AND staff_member_id=? AND status IN ('DRAFT','SUBMITTED') AND version=? AND NOT EXISTS(SELECT 1 FROM audit_events WHERE action='WORKFORCE_AVAILABILITY_VOIDED' AND subject_type='availability_submission' AND subject_id=? AND outcome='succeeded') AND EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=?) AND NOT EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id=? AND registration_locked=1)`).bind(nextVersion, mutationId, at, at, submissionId, staffId, expectedVersion, submissionId,centerId,submission.term_week_id,gate.controlVersion,submission.term_week_id),
      prepareConditionalAudit(this.db, event, `EXISTS(SELECT 1 FROM workforce_availability_submissions WHERE id=? AND status='SUBMITTED' AND last_mutation_id=?)`, [submissionId, mutationId]),
    ]);
    if (Number(results[0]?.meta.changes ?? 0) !== 1) stale();
    return this.withItems((await this.findSubmission(staffId, parseCanonicalId<"term-week">(submission.term_week_id), centerId))!);
  }

  async getOwnAvailability(principal: AccessPrincipal, termWeekId: TermWeekId, selectedCenterId?: CenterId): Promise<AvailabilitySubmission | null> {
    const staffId = requireStaff(principal);
    const week = await this.requireWeek(termWeekId);
    const centerId = selectedCenterId ?? (week.scopeType === "GLOBAL" ? undefined : week.centerId);
    if(!centerId) invalid("centerId is required for a GLOBAL TermWeek");
    if(week.scopeType !== "GLOBAL" && week.centerId !== centerId) conflict("TermWeek must belong to the selected Center");
    await this.requireSelf(principal, staffId, centerId, "workforce.availability.submit");
    const row = await this.findSubmission(staffId, termWeekId, centerId);
    return row ? this.withItems(row) : null;
  }

  async voidAvailabilitySubmission(
    context: RequestContext,
    principal: AccessPrincipal,
    submissionId: AvailabilitySubmissionId,
    reason: string,
    replay: WorkforceCommandReplay,
  ): Promise<AvailabilitySubmission> {
    validateReplay(replay);
    const submission = await this.findSubmissionById(submissionId);
    if (!submission) notFound("Availability submission was not found");
    const centerId = parseCanonicalId<"center">(submission.center_id);
    await this.requireBo(principal, "workforce.plan.edit", centerId);
    const prior = await this.replayAvailabilityVoid("workforce.availability.void", replay);
    if (prior) return prior;
    if (submission.status !== "SUBMITTED") conflict("Only submitted availability can be voided");
    if (await this.findAvailabilityVoid(submissionId)) conflict("Availability is already voided");
    const normalizedReason = text(reason, "voidReason", 240);
    const at = this.now();
    const event = createAuditEvent(context, "WORKFORCE_AVAILABILITY_VOIDED", "availability_submission", submissionId, {
      centerId,
      termWeekId: submission.term_week_id,
      reason: normalizedReason,
      submittedAt: submission.submitted_at,
    }, { type: "user", id: principal.userId }, at);
    try {
      const results = await new D1AtomicWriter(this.db).commit([
        prepareConditionalAudit(this.db, event, `NOT EXISTS(SELECT 1 FROM audit_events WHERE action='WORKFORCE_AVAILABILITY_VOIDED' AND subject_type='availability_submission' AND subject_id=?)`, [submissionId]),
        conditionalAvailabilityVoidReceipt(this.db, "workforce.availability.void", replay, submissionId, at, event.id),
      ]);
      if (Number(results[0]?.meta.changes ?? 0) !== 1) conflict("Availability is already voided");
    } catch (cause) {
      const raced = await this.replayAvailabilityVoid("workforce.availability.void", replay);
      if (raced) return raced;
      if (String(cause).includes("UNIQUE constraint failed: command_receipts")) idempotencyConflict();
      throw cause;
    }
    return this.withItems(submission);
  }

  async getWeeklyPlanningProjection(principal: AccessPrincipal, input: { centerId: CenterId; termWeekId: TermWeekId }): Promise<WorkforceWeeklyPlanningProjection> {
    await this.requireBo(principal, "workforce.plan.view", input.centerId);
    const week = await this.requireWeek(input.termWeekId);
    if (week.scopeType !== "GLOBAL" && week.centerId !== input.centerId) conflict("TermWeek must belong to the selected Center");
    const assignedStaffIds=await new StaffCenterAssignmentReader(this.db).listStaffIds(input.centerId,this.now());
    const [staffRows, templateRows, submissionRows, historyRows, assignmentRows] = await Promise.all([
      this.db.prepare(`SELECT id,display_label FROM workforce_staff_members WHERE status='active' ORDER BY display_label,id`).all<{ id: string; display_label: string }>(),
      this.db.prepare(`SELECT * FROM workforce_shift_templates WHERE (scope_type='GLOBAL' OR center_id=?) AND status='ACTIVE' ORDER BY start_local_time,code,id`).bind(input.centerId).all<TemplateRow>(),
      this.db.prepare(`SELECT * FROM workforce_availability_submissions s WHERE s.center_id=? AND s.term_week_id=? AND s.status='SUBMITTED' AND NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.action='WORKFORCE_AVAILABILITY_VOIDED' AND a.subject_type='availability_submission' AND a.subject_id=s.id AND a.outcome='succeeded') ORDER BY s.staff_member_id,s.id`).bind(input.centerId, input.termWeekId).all<SubmissionRow>(),
      this.db.prepare(`SELECT * FROM workforce_availability_submissions WHERE center_id=? AND term_week_id=? AND status='SUBMITTED' ORDER BY staff_member_id,id`).bind(input.centerId, input.termWeekId).all<SubmissionRow>(),
      this.db.prepare(`SELECT * FROM workforce_shift_assignments WHERE center_id=? AND work_date BETWEEN ? AND ? ORDER BY work_date,id`).bind(input.centerId, week.startDate, week.endDate).all<AssignmentRow>(),
    ]);
    return {
      centerId: input.centerId,
      termWeekId: input.termWeekId,
      startDate: week.startDate,
      endDate: week.endDate,
      staff: staffRows.results.filter(row=>assignedStaffIds.includes(row.id)).map((row) => ({ id: parseCanonicalId<"staff_member">(row.id), displayLabel: row.display_label })),
      templates: templateRows.results.map(mapTemplate),
      availability: await Promise.all(submissionRows.results.map((row) => this.withItems(row))),
      availabilityHistory: await Promise.all(historyRows.results.map((row) => this.withItems(row))),
      assignments: assignmentRows.results.map(mapAssignment),
      ...(this.weekControl ? { windows: {
        availability: await this.weekControl.availability(input.centerId, input.termWeekId, this.now()),
        planning: await this.weekControl.planning(input.centerId, input.termWeekId, this.now()),
      } } : {}),
    };
  }

  async createAssignment(context: RequestContext, principal: AccessPrincipal, input: { staffMemberId: CanonicalId<"staff_member">; centerId: CenterId; workDate: string; shiftTemplateId: ShiftTemplateId; termWeekId?: TermWeekId | null; replacesAssignmentId?: ShiftAssignmentId | null } & WorkforceCommandReplay): Promise<StaffShiftAssignment> {
    await this.requireBo(principal, "workforce.assignment.assign", input.centerId);
    validateReplay(input);
    const prior = await this.replayAssignment("workforce.assignment.create", input);
    if (prior) return prior;
    validateIsoDate(input.workDate, "workDate");
    const governedWeekId = await this.resolvePlanningWeek(input.centerId, input.workDate, input.termWeekId ?? null);
    let planningWindow: WorkforceWindowDecision | null = null;
    if (this.weekControl && governedWeekId) {
      planningWindow = await this.weekControl.planning(input.centerId, governedWeekId, this.now());
      if (planningWindow.state !== "OPEN") planningLocked(planningWindow.reason);
    }
    const fence = planningWindow && governedWeekId ? planningWeekControlGuard(input.centerId, governedWeekId, planningWindow) : undefined;
    const staffProof = await this.staff.getAccessProof(input.staffMemberId);
    if (!staffProof.active) {
      throw new DomainError({
        code: ErrorCode.WorkforceStaffMemberInactive,
        message: "StaffMember is inactive",
        category: "forbidden",
        httpStatus: 403,
      });
    }
    await new StaffCenterAssignmentReader(this.db).require(input.staffMemberId,input.centerId,this.now());
    const template = await this.findShiftTemplate(input.centerId, input.shiftTemplateId);
    if (!template || template.status !== "ACTIVE") conflict("ShiftTemplate must be active in the selected Center");
    const at = this.now();
    const id = createCanonicalId<"shift_assignment">(this.clock().valueOf());
    const assignmentCreate = { ...input, coverageMode: "FULL_SHIFT" as const, effectiveStartLocal: `${input.workDate}T${template.startLocalTime}`, effectiveEndLocal: `${input.workDate}T${template.endLocalTime}`, coverageSource: { sourceType: "SHIFT_TEMPLATE", shiftTemplateId: input.shiftTemplateId }, coverageDecidedByUserId: principal.userId, coverageDecidedAt: at };
    try {
      const results = await new D1AtomicWriter(this.db).commit([
        ...prepareCanonicalAssignmentCreate(this.db, context, principal, id, { ...assignmentCreate, ...(governedWeekId ? { termWeekId: governedWeekId } : {}) }, at, fence),
        assignmentReceipt(this.db, "workforce.assignment.create", input, id, { assignmentId: id }, at),
      ]);
      if (Number(results[0]?.meta.changes ?? 0) !== 1) {
        if (this.weekControl && governedWeekId) {
          const latest = await this.weekControl.planning(input.centerId, governedWeekId, this.now());
          if (latest.state !== "OPEN") planningLocked(latest.reason);
        }
        conflict("Workforce planning changed while the assignment was being created");
      }
    } catch (cause) {
      const raced = await this.replayAssignment("workforce.assignment.create", input);
      if (raced) return raced;
      mapWriteError(cause);
    }
    return (await this.findAssignment(id))!;
  }

  async cancelAssignment(context: RequestContext, principal: AccessPrincipal, assignmentId: ShiftAssignmentId, reason: string, replay: WorkforceCommandReplay): Promise<StaffShiftAssignment> {
    validateReplay(replay);
    const current = await this.findAssignment(assignmentId);
    if (!current) notFound("Assignment was not found");
    await this.requireBo(principal, "workforce.assignment.assign", current.centerId);
    const governedWeekId = await this.resolvePlanningWeek(current.centerId, current.workDate, current.termWeekId);
    let planningWindow: WorkforceWindowDecision | null = null;
    if (this.weekControl && governedWeekId) {
      planningWindow = await this.weekControl.planning(current.centerId, governedWeekId, this.now());
      if (planningWindow.state !== "OPEN") planningLocked(planningWindow.reason);
    }
    const fence = planningWindow && governedWeekId ? planningWeekControlGuard(current.centerId, governedWeekId, planningWindow) : { sql: "1=1", args: [] };
    const prior = await this.replayAssignment("workforce.assignment.cancel", replay);
    if (prior) return prior;
    const activeRoles = (await this.db.prepare(`SELECT id,role_type,target_type,target_id,version FROM workforce_shift_role_assignments WHERE shift_assignment_id=? AND status='ACTIVE' ORDER BY id`)
      .bind(assignmentId).all<ShiftRoleCancelRow>()).results;
    for (const role of activeRoles) {
      if (role.role_type !== "TEACHER") continue;
      const owner = await this.db.prepare(`SELECT o.staff_member_id,s.status session_status FROM session_learning_owners o JOIN sessions s ON s.id=o.session_id WHERE o.session_id=?`).bind(role.target_id).first<{ staff_member_id:string; session_status:string }>();
      if (owner?.staff_member_id === current.staffMemberId && owner.session_status !== "CANCELLED") {
        conflict("Hand off the Session Learning Owner before cancelling this ShiftAssignment");
      }
    }
    const activeRunningClassResponsibilities = (await this.db.prepare(`SELECT id,role_type,running_class_id,version FROM workforce_running_class_responsibilities WHERE shift_assignment_id=? AND status='ACTIVE' ORDER BY id`)
      .bind(assignmentId).all<{id:string;role_type:"TEACHER"|"TEACHING_ASSISTANT";running_class_id:string;version:number}>()).results;
    const activeShiftLeaders=(await this.db.prepare(`SELECT id,version FROM workforce_shift_leader_responsibilities WHERE shift_assignment_id=? AND status='ACTIVE' ORDER BY id`).bind(assignmentId).all<{id:string;version:number}>()).results;
    const normalizedReason = text(reason, "cancellationReason", 240);
    const at = this.now();
    const mutationId = createCanonicalId<"workforce_mutation">();
    const event = createAuditEvent(context, "WORKFORCE_SHIFT_ASSIGNMENT_CANCELLED", "shift_assignment", assignmentId, { reason: normalizedReason }, { type: "user", id: principal.userId }, at);
    const roleStatements=activeRoles.flatMap((role)=>{
      const roleEvent=createAuditEvent(context,"WORKFORCE_SHIFT_ROLE_CANCELLED","shift_role_assignment",parseCanonicalId<"shift_role_assignment">(role.id),{
        shiftAssignmentId:assignmentId,roleType:role.role_type,targetType:role.target_type,targetId:role.target_id,reason:normalizedReason,
      },{type:"user",id:principal.userId},at);
      return[
        this.db.prepare(`UPDATE workforce_shift_role_assignments SET status='CANCELLED',version=version+1,cancelled_by_user_id=?,cancelled_at=?,cancellation_reason=?,updated_at=? WHERE id=? AND status='ACTIVE' AND version=? AND EXISTS(SELECT 1 FROM workforce_shift_assignments WHERE id=? AND cancellation_mutation_id=?)`)
          .bind(principal.userId,at,normalizedReason,at,role.id,role.version,assignmentId,mutationId),
        prepareConditionalAudit(this.db,roleEvent,`EXISTS(SELECT 1 FROM workforce_shift_role_assignments WHERE id=? AND status='CANCELLED' AND cancelled_by_user_id=? AND cancelled_at=?)`,[role.id,principal.userId,at]),
      ];
    });
    const runningClassStatements=activeRunningClassResponsibilities.flatMap((role)=>{
      const roleEvent=createAuditEvent(context,"WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_CANCELLED","running_class_responsibility",parseCanonicalId<"running_class_responsibility">(role.id),{
        shiftAssignmentId:assignmentId,roleType:role.role_type,runningClassId:role.running_class_id,reason:normalizedReason,
      },{type:"user",id:principal.userId},at);
      return[
        this.db.prepare(`UPDATE workforce_running_class_responsibilities SET status='CANCELLED',version=version+1,cancelled_by_user_id=?,cancelled_at=?,cancellation_reason=?,updated_at=? WHERE id=? AND status='ACTIVE' AND version=? AND EXISTS(SELECT 1 FROM workforce_shift_assignments WHERE id=? AND cancellation_mutation_id=?)`)
          .bind(principal.userId,at,normalizedReason,at,role.id,role.version,assignmentId,mutationId),
        prepareConditionalAudit(this.db,roleEvent,`EXISTS(SELECT 1 FROM workforce_running_class_responsibilities WHERE id=? AND status='CANCELLED' AND cancelled_by_user_id=? AND cancelled_at=?)`,[role.id,principal.userId,at]),
      ];
    });
    const shiftLeaderStatements=activeShiftLeaders.flatMap((leader)=>{
      const leaderEvent=createAuditEvent(context,"WORKFORCE_SHIFT_LEADER_CANCELLED","shift_role_assignment",parseCanonicalId<"shift_role_assignment">(leader.id),{shiftAssignmentId:assignmentId,reason:normalizedReason},{type:"user",id:principal.userId},at);
      return [
        this.db.prepare(`UPDATE workforce_shift_leader_responsibilities SET status='CANCELLED',version=version+1,cancelled_by_user_id=?,cancelled_at=?,cancellation_reason=?,updated_at=? WHERE id=? AND status='ACTIVE' AND version=? AND EXISTS(SELECT 1 FROM workforce_shift_assignments WHERE id=? AND cancellation_mutation_id=?)`).bind(principal.userId,at,normalizedReason,at,leader.id,leader.version,assignmentId,mutationId),
        prepareConditionalAudit(this.db,leaderEvent,`EXISTS(SELECT 1 FROM workforce_shift_leader_responsibilities WHERE id=? AND status='CANCELLED' AND cancelled_by_user_id=? AND cancelled_at=?)`,[leader.id,principal.userId,at]),
      ];
    });
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE workforce_shift_assignments SET status='CANCELLED',cancelled_by_user_id=?,cancelled_at=?,cancellation_reason=?,cancellation_mutation_id=?,updated_at=? WHERE id=? AND status='ACTIVE' AND ${fence.sql}`).bind(principal.userId, at, normalizedReason, mutationId, at, assignmentId, ...fence.args),
      ...roleStatements,
      ...runningClassStatements,
      ...shiftLeaderStatements,
      prepareConditionalAudit(this.db, event, `EXISTS(SELECT 1 FROM workforce_shift_assignments WHERE id=? AND status='CANCELLED' AND cancellation_mutation_id=?)`, [assignmentId, mutationId]),
      conditionalAssignmentReceipt(this.db, "workforce.assignment.cancel", replay, assignmentId, { assignmentId }, at, mutationId),
    ]);
    if (Number(results[0]?.meta.changes ?? 0) !== 1) {
      const raced = await this.replayAssignment("workforce.assignment.cancel", replay);
      if (raced) return raced;
      if (this.weekControl && governedWeekId) {
        const latest = await this.weekControl.planning(current.centerId, governedWeekId, this.now());
        if (latest.state !== "OPEN") planningLocked(latest.reason);
      }
      conflict("Assignment is already cancelled");
    }
    return (await this.findAssignment(assignmentId))!;
  }

  // PAP-1111: narrow, audited note-only edit. Planning gates and assignment identity/roles remain immutable.
  async updateAssignmentNote(
    context: RequestContext, principal: AccessPrincipal, assignmentId: ShiftAssignmentId,
    expectedUpdatedAt: string, noteInput: string | null, replay: WorkforceCommandReplay,
  ): Promise<StaffShiftAssignment> {
    validateReplay(replay);
    const current = await this.findAssignment(assignmentId);
    if (!current) notFound("Assignment was not found");
    await this.requireBo(principal, "workforce.assignment.assign", current.centerId);
    const scope = "workforce.assignment.note.update";
    const prior = await this.replayAssignment(scope, replay);
    if (prior) return prior;
    const note = noteInput === null ? null : noteInput.trim();
    if (note !== null && note.length > 500) invalid("Note ca làm must be at most 500 characters");
    const normalizedNote = note || null;
    if (current.status !== "ACTIVE") conflict("Only active assignments permit note edits");
    if (current.updatedAt !== expectedUpdatedAt) conflict("Assignment has changed; reload before editing note");
    if ((current.note ?? null) === normalizedNote) conflict("Note ca làm is unchanged");
    const weekId = await this.resolvePlanningWeek(current.centerId, current.workDate, current.termWeekId);
    let window: WorkforceWindowDecision | null = null;
    if (this.weekControl && weekId) {
      window = await this.weekControl.planning(current.centerId, weekId, this.now());
      if (window.state !== "OPEN") planningLocked(window.reason);
    }
    const fence = window && weekId ? planningWeekControlGuard(current.centerId, weekId, window) : {sql:"1=1",args:[]};
    const at = new Date(Math.max(this.clock().valueOf(), Date.parse(current.updatedAt) + 1)).toISOString();
    const event = createAuditEvent(context, "WORKFORCE_SHIFT_ASSIGNMENT_NOTE_UPDATED", "shift_assignment", assignmentId, {
      previousNote: current.note ?? null, note: normalizedNote,
    }, {type:"user",id:principal.userId}, at);
    const matches = "EXISTS(SELECT 1 FROM workforce_shift_assignments WHERE id=? AND status='ACTIVE' AND updated_at=? AND note IS ?)";
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE workforce_shift_assignments SET note=?,updated_at=?
        WHERE id=? AND center_id=? AND status='ACTIVE' AND updated_at=? AND note IS ? AND ${fence.sql}`)
        .bind(normalizedNote, at, assignmentId, current.centerId, expectedUpdatedAt, current.note ?? null, ...fence.args),
      prepareConditionalAudit(this.db, event, matches, [assignmentId, at, normalizedNote]),
      this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
        SELECT ?,?,?,?,?,?,? WHERE ${matches}`)
        .bind(createCanonicalId<"command_receipt">(), scope, replay.idempotencyKeyHash, replay.requestFingerprint,
          assignmentId, JSON.stringify({assignmentId}), at, assignmentId, at, normalizedNote),
    ]);
    if (Number(results[0]?.meta.changes ?? 0) !== 1) {
      const raced = await this.replayAssignment(scope, replay);
      if (raced) return raced;
      conflict("Assignment or planning state changed; reload and retry");
    }
    return (await this.findAssignment(assignmentId))!;
  }

  async listOwnAssignments(principal: AccessPrincipal, input: { centerId: CenterId; startDate: string; endDate: string; termWeekId?: TermWeekId }): Promise<StaffShiftAssignment[]> {
    const staffId = requireStaff(principal);
    await this.requireSelf(principal, staffId, input.centerId, "staff.schedule.view_self");
    validateRange(input.startDate, input.endDate);
    const rows = await this.db.prepare(`SELECT * FROM workforce_shift_assignments WHERE staff_member_id=? AND center_id=? AND work_date BETWEEN ? AND ? AND (? IS NULL OR term_week_id=?) ORDER BY work_date,id`).bind(staffId, input.centerId, input.startDate, input.endDate, input.termWeekId ?? null, input.termWeekId ?? null).all<AssignmentRow>();
    return rows.results.map(mapAssignment);
  }

  async listAssignmentsForCenter(principal: AccessPrincipal, input: { centerId: CenterId; startDate: string; endDate: string }): Promise<StaffShiftAssignment[]> {
    await this.requireBo(principal, "workforce.assignment.assign", input.centerId);
    validateRange(input.startDate, input.endDate);
    const rows = await this.db.prepare(`SELECT * FROM workforce_shift_assignments WHERE center_id=? AND work_date BETWEEN ? AND ? ORDER BY work_date,id`).bind(input.centerId, input.startDate, input.endDate).all<AssignmentRow>();
    return rows.results.map(mapAssignment);
  }

  // Founder operational preview intentionally bounds D1 reads before transport projection.
  // The 101st row is used only to report that additional assignments exist.
  async listAssignmentsForCenterPreview(principal: AccessPrincipal, input: { centerId: CenterId; startDate: string; endDate: string }): Promise<StaffShiftAssignment[]> {
    await this.requireBo(principal, "workforce.assignment.assign", input.centerId);
    validateRange(input.startDate, input.endDate);
    const rows = await this.db.prepare(`SELECT * FROM workforce_shift_assignments WHERE center_id=? AND work_date BETWEEN ? AND ? ORDER BY work_date,id LIMIT 101`)
      .bind(input.centerId, input.startDate, input.endDate).all<AssignmentRow>();
    return rows.results.map(mapAssignment);
  }
  private async requireBo(principal: AccessPrincipal, permission: string, centerId: CenterId): Promise<void> { const resource = { centerId }; await this.authorizer.authorizeSurface(principal, "BO", resource); await this.authorizer.authorize(principal, permission, resource); }
  private async requireSelf(principal: AccessPrincipal, staffId: CanonicalId<"staff_member">, centerId: CenterId, permission: string): Promise<void> { const proof = await this.staff.getAccessProof(staffId); await new StaffCenterAssignmentReader(this.db).require(staffId,centerId,this.now()); const resource = { centerId, targetStaffMemberId: staffId }; await this.authorizer.authorizeSurface(principal, "TOS", resource, proof); await this.authorizer.authorize(principal, permission, resource); }
  private async requirePolicy(action: "EDIT" | "SUBMIT", centerId: CenterId, staffMemberId: CanonicalId<"staff_member">, termWeekId: TermWeekId): Promise<WorkforceWindowDecision> {
    const control=await this.db.prepare("SELECT version FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND plan_created_at IS NOT NULL AND availability_registration_open=1").bind(centerId,termWeekId).first<{version:number}>();
    if(!control) policyDenied("REGISTRATION_CLOSED");
    const weekControl = this.weekControl ?? new WorkforceWeekControlService(this.db, this.authorizer);
    const decision = await weekControl.availability(centerId, termWeekId, this.now());
    if (decision.state !== "OPEN") policyDenied(decision.reason);
    return decision;

  }
  private async resolvePlanningWeek(centerId: CenterId, workDate: string, explicit: TermWeekId | null): Promise<TermWeekId | null> {
    if (explicit) {
      const week = await this.requireWeek(explicit);
      if ((week.scopeType !== "GLOBAL" && week.centerId !== centerId) || workDate < week.startDate || workDate > week.endDate) conflict("workDate and Center must match the TermWeek");
      return explicit;
    }
    const rows = await this.db.prepare(`SELECT w.id FROM term_weeks w JOIN terms t ON t.id=w.term_id WHERE (t.scope_type='GLOBAL' OR t.center_id=?) AND ? BETWEEN w.start_date AND w.end_date ORDER BY w.start_date,w.id LIMIT 2`).bind(centerId,workDate).all<{id:string}>();
    if (rows.results.length > 1) conflict("Work date resolves to more than one TermWeek");
    return rows.results[0] ? parseCanonicalId<"term-week">(rows.results[0].id) : null;
  }
  private async requireWeek(id: TermWeekId) { const week = await this.termWeeks.getTermWeekContext(id); if (!week) notFound("TermWeek was not found"); return week; }
  private async findSubmission(staffId: CanonicalId<"staff_member">, weekId: TermWeekId, centerId: CenterId) { return this.db.prepare(`SELECT * FROM workforce_availability_submissions WHERE staff_member_id=? AND term_week_id=? AND center_id=?`).bind(staffId, weekId, centerId).first<SubmissionRow>(); }
  private async findSubmissionById(id: AvailabilitySubmissionId) { return this.db.prepare(`SELECT * FROM workforce_availability_submissions WHERE id=?`).bind(id).first<SubmissionRow>(); }
  private async findAvailabilityVoid(id: AvailabilitySubmissionId) {
    const row = await this.db.prepare(`SELECT occurred_at,actor_id,payload_json FROM audit_events WHERE action='WORKFORCE_AVAILABILITY_VOIDED' AND subject_type='availability_submission' AND subject_id=? AND outcome='succeeded' ORDER BY occurred_at DESC,id DESC LIMIT 1`).bind(id).first<{ occurred_at: string; actor_id: string | null; payload_json: string }>();
    if (!row) return null;
    const payload = JSON.parse(row.payload_json) as { reason?: unknown };
    return { voided_at: row.occurred_at, voided_by_user_id: row.actor_id, reason: typeof payload.reason === "string" ? payload.reason : null };
  }
  private async requireOwnSubmission(id: AvailabilitySubmissionId, staffId: CanonicalId<"staff_member">) { const row = await this.db.prepare(`SELECT * FROM workforce_availability_submissions WHERE id=? AND staff_member_id=?`).bind(id, staffId).first<SubmissionRow>(); if (!row) notFound("Availability submission was not found"); return row; }
  private async withItems(row: SubmissionRow): Promise<AvailabilitySubmission> {
    const [result, voided] = await Promise.all([
      this.db.prepare(`SELECT work_date,shift_template_id FROM workforce_availability_items WHERE submission_id=? ORDER BY work_date,shift_template_id`).bind(row.id).all<{ work_date: string; shift_template_id: string }>(),
      this.findAvailabilityVoid(parseCanonicalId<"availability_submission">(row.id)),
    ]);
    return {
      id: parseCanonicalId<"availability_submission">(row.id), staffMemberId: parseCanonicalId<"staff_member">(row.staff_member_id), centerId: parseCanonicalId<"center">(row.center_id), termWeekId: parseCanonicalId<"term-week">(row.term_week_id),
      status: voided ? "VOIDED" : row.status, version: row.version, submittedAt: row.submitted_at,
      voidedAt: voided?.voided_at ?? null, voidedByUserId: voided?.voided_by_user_id ? parseCanonicalId<"access_user">(voided.voided_by_user_id) : null, voidReason: voided?.reason ?? null,
      createdAt: row.created_at, updatedAt: row.updated_at,
      items: result.results.map((item) => ({ workDate: item.work_date, shiftTemplateId: parseCanonicalId<"shift_template">(item.shift_template_id) })),
    };
  }
  private async findAssignment(id: ShiftAssignmentId): Promise<StaffShiftAssignment | null> { const row = await this.db.prepare(`SELECT * FROM workforce_shift_assignments WHERE id=?`).bind(id).first<AssignmentRow>(); return row ? mapAssignment(row) : null; }
  private async findShiftTemplate(centerId: CenterId, id: ShiftTemplateId): Promise<ShiftTemplate | null> {
    const row = await this.db.prepare(`SELECT * FROM workforce_shift_templates WHERE id=? AND (scope_type='GLOBAL' OR center_id=?)`).bind(id, centerId).first<TemplateRow>();
    return row ? mapTemplate(row) : null;
  }
  private async findHoShiftTemplate(centerId: CenterId | null, id: ShiftTemplateId): Promise<ShiftTemplate | null> {
    const row = await this.db.prepare(`SELECT * FROM workforce_shift_templates WHERE id=? AND center_id IS ?`).bind(id, centerId).first<TemplateRow>();
    return row ? mapTemplate(row) : null;
  }
  private async replayShiftTemplate(scope: string, replay: WorkforceCommandReplay): Promise<ShiftTemplate | null> {
    const row = await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope, replay.idempotencyKeyHash).first<{ request_fingerprint: string; result_json: string }>();
    if (!row) return null;
    if (row.request_fingerprint !== replay.requestFingerprint) idempotencyConflict();
    const parsed = JSON.parse(row.result_json) as { template?: ShiftTemplate };
    const template = parsed.template;
    if (!template || typeof template.id !== "string" || (template.centerId !== null && typeof template.centerId !== "string")) idempotencyConflict();
    return { ...template, scopeType: template.scopeType ?? "CENTER", id: parseCanonicalId<"shift_template">(template.id), centerId: template.centerId === null ? null : parseCanonicalId<"center">(template.centerId) };
  }
  private async replayAvailabilityVoid(scope: string, replay: WorkforceCommandReplay): Promise<AvailabilitySubmission | null> {
    const row = await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope, replay.idempotencyKeyHash).first<{ request_fingerprint: string; result_json: string }>();
    if (!row) return null;
    if (row.request_fingerprint !== replay.requestFingerprint) idempotencyConflict();
    const parsed = JSON.parse(row.result_json) as { submissionId?: unknown };
    if (typeof parsed.submissionId !== "string") idempotencyConflict();
    const submission = await this.findSubmissionById(parseCanonicalId<"availability_submission">(parsed.submissionId));
    if (!submission) idempotencyConflict();
    return this.withItems(submission);
  }
  private async replayAssignment(scope: string, replay: WorkforceCommandReplay): Promise<StaffShiftAssignment | null> {
    const row = await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope, replay.idempotencyKeyHash).first<{ request_fingerprint: string; result_json: string }>();
    if (!row) return null;
    if (row.request_fingerprint !== replay.requestFingerprint) idempotencyConflict();
    const parsed = JSON.parse(row.result_json) as { assignmentId?: unknown };
    if (typeof parsed.assignmentId !== "string") idempotencyConflict();
    const assignment = await this.findAssignment(parseCanonicalId<"shift_assignment">(parsed.assignmentId));
    if (!assignment) idempotencyConflict();
    return assignment;
  }
  private now(): string { return this.clock().toISOString(); }
}

function mapTemplate(row: TemplateRow): ShiftTemplate { return { id: parseCanonicalId<"shift_template">(row.id), scopeType: row.scope_type, centerId: row.center_id === null ? null : parseCanonicalId<"center">(row.center_id), code: row.code, displayLabel: row.display_label, startLocalTime: row.start_local_time, endLocalTime: row.end_local_time, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at }; }
function mapAssignment(row: AssignmentRow): StaffShiftAssignment { return { id: parseCanonicalId<"shift_assignment">(row.id), staffMemberId: parseCanonicalId<"staff_member">(row.staff_member_id), centerId: parseCanonicalId<"center">(row.center_id), workDate: row.work_date, shiftTemplateId: parseCanonicalId<"shift_template">(row.shift_template_id), note: row.note ?? null, timeBasis: row.time_basis ?? "SHIFT_TEMPLATE", coverageMode: row.coverage_mode ?? (row.time_basis === "TEACHING_SESSIONS" ? "CLASSROOM_TIME" : "FULL_SHIFT"), effectiveStartLocal: row.effective_start_local ?? null, effectiveEndLocal: row.effective_end_local ?? null, coverageSource: parseShiftCoverageSource(row.coverage_source_json), coverageDecidedByUserId: row.coverage_decided_by_user_id ? parseCanonicalId<"access_user">(row.coverage_decided_by_user_id) : null, coverageDecidedAt: row.coverage_decided_at ?? null, termWeekId: row.term_week_id ? parseCanonicalId<"term-week">(row.term_week_id) : null, status: row.status, assignedByUserId: parseCanonicalId<"access_user">(row.assigned_by_user_id), assignedAt: row.assigned_at, cancelledByUserId: row.cancelled_by_user_id ? parseCanonicalId<"access_user">(row.cancelled_by_user_id) : null, cancelledAt: row.cancelled_at, cancellationReason: row.cancellation_reason, replacesAssignmentId: row.replaces_assignment_id ? parseCanonicalId<"shift_assignment">(row.replaces_assignment_id) : null, createdAt: row.created_at, updatedAt: row.updated_at }; }
function requireStaff(principal: AccessPrincipal): CanonicalId<"staff_member"> { if (!principal.staffMemberId) forbidden("An active linked StaffMember is required"); return principal.staffMemberId; }
function uniqueItems(items: readonly AvailabilityItem[]): AvailabilityItem[] { const seen = new Set<string>(); return items.map((item) => { validateIsoDate(item.workDate, "workDate"); const key = `${item.workDate}:${item.shiftTemplateId}`; if (seen.has(key)) invalid("Availability items must be unique"); seen.add(key); return item; }); }
function validateRange(start: string, end: string): void { validateIsoDate(start, "startDate"); validateIsoDate(end, "endDate"); if (end < start) invalid("endDate must be on or after startDate"); }
function localTime(value: string, field: string): string { if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) invalid(`${field} must use HH:mm`); return value; }
function text(value: string, field: string, max: number): string { const result = value.trim(); if (!result || result.length > max) invalid(`${field} must contain 1-${max} characters`); return result; }
function prepareConditionalAudit(db: D1Database, event: ReturnType<typeof createAuditEvent>, predicate: string, args: unknown[]): D1PreparedStatement { return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args); }
function templateReceipt(db: D1Database, scope: string, replay: WorkforceCommandReplay, template: ShiftTemplate, at: string): D1PreparedStatement { return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,template.id,JSON.stringify({ template }),at); }
function conditionalTemplateReceipt(db: D1Database, scope: string, replay: WorkforceCommandReplay, template: ShiftTemplate, at: string): D1PreparedStatement { return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,template.id,JSON.stringify({ template }),at); }
function conditionalAvailabilityVoidReceipt(db: D1Database, scope: string, replay: WorkforceCommandReplay, subjectId: AvailabilitySubmissionId, at: string, auditEventId: CanonicalId<"audit_event">): D1PreparedStatement { return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM audit_events WHERE id=? AND action='WORKFORCE_AVAILABILITY_VOIDED' AND subject_id=?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,subjectId,JSON.stringify({ submissionId: subjectId }),at,auditEventId,subjectId); }
function assignmentReceipt(db: D1Database, scope: string, replay: WorkforceCommandReplay, subjectId: ShiftAssignmentId, result: unknown, at: string): D1PreparedStatement { return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_shift_assignments WHERE id=?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,subjectId,JSON.stringify(result),at,subjectId); }
function conditionalAssignmentReceipt(db: D1Database, scope: string, replay: WorkforceCommandReplay, subjectId: ShiftAssignmentId, result: unknown, at: string, mutationId: CanonicalId<"workforce_mutation">): D1PreparedStatement { return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_shift_assignments WHERE id=? AND status='CANCELLED' AND cancellation_mutation_id=?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,subjectId,JSON.stringify(result),at,subjectId,mutationId); }
function planningWeekControlGuard(centerId: CenterId, termWeekId: TermWeekId, decision: WorkforceWindowDecision): { sql: string; args: unknown[] } {
  const version = decision.controlVersion;
  return {
    sql: "NOT EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id=? AND registration_locked=1) AND ((?=0 AND NOT EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=?)) OR EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=?))",
    args: [termWeekId, version, centerId, termWeekId, centerId, termWeekId, version],
  };
}
function validateReplay(input: WorkforceCommandReplay): void { if (!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) invalid("Workforce command replay evidence is invalid"); }
function mapWriteError(cause: unknown): never { const message = String(cause); if (message.includes("WORKFORCE_ASSIGNMENT_OVERLAP") || message.includes("idx_workforce_shift_assignments_active_exact")) conflict("StaffMember already has an overlapping active assignment"); if (message.includes("WORKFORCE_TERM_WEEK_CONTEXT_INVALID")) conflict("workDate and Center must match the optional TermWeek"); if (message.includes("WORKFORCE_SHIFT_TEMPLATE_CENTER_MISMATCH")) conflict("ShiftTemplate must be active and belong to the assignment Center"); if (message.includes("WORKFORCE_ASSIGNMENT_REPLACEMENT_INVALID")) conflict("Replacement must reference a cancelled assignment for the same StaffMember, Center, and date"); if (message.includes("WORKFORCE_AVAILABILITY_ITEM_CONTEXT_INVALID")) conflict("Availability item must use an active same-Center ShiftTemplate and a date inside the TermWeek"); throw cause; }
function persistenceConflict(cause: unknown, message: string): never { if (String(cause).includes("UNIQUE constraint failed") || String(cause).includes("WORKFORCE_SHIFT_TEMPLATE_CODE_CONFLICT")) conflict(message); throw cause; }
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceShiftInvalidInput, message, category: "validation", httpStatus: 400 }); }
function conflict(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceShiftConflict, message, category: "conflict", httpStatus: 409 }); }
function idempotencyConflict(): never { conflict("Idempotency key was reused with a different Workforce command"); }
function stale(): never { throw new DomainError({ code: ErrorCode.WorkforceAvailabilityStaleVersion, message: "Availability draft was changed by another request", category: "conflict", httpStatus: 409 }); }
function immutable(): never { throw new DomainError({ code: ErrorCode.WorkforceAvailabilityImmutable, message: "Availability is not editable in its current lifecycle state", category: "conflict", httpStatus: 409 }); }
function planningLocked(reason?: string): never { throw new DomainError({ code: ErrorCode.WorkforceShiftConflict, message: "Workforce planning is locked for this TermWeek", category: "conflict", httpStatus: 409, ...(reason ? { details: { reason } } : {}) }); }
function policyDenied(reason?: string): never { throw new DomainError({ code: ErrorCode.WorkforceAvailabilityPolicyDenied, message: "Availability edit or submit is outside the approved policy window", category: "forbidden", httpStatus: 403, ...(reason ? { details: { reason } } : {}) }); }
function forbidden(message: string): never { throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message, category: "forbidden", httpStatus: 403 }); }
function notFound(message: string): never { throw new DomainError({ code: ErrorCode.NotFound, message, category: "not_found", httpStatus: 404 }); }
function validateTemplateScope(scope: string, centerId: CenterId | null): void {
  if (scope !== "GLOBAL" && scope !== "CENTER") invalid("Invalid ShiftTemplate scope");
  if ((scope === "GLOBAL") !== (centerId === null)) invalid("GLOBAL has no Center; CENTER requires a Center");
}

function templateAuditChanges(raw: string) {
  const payload = JSON.parse(raw) as {previous?: Record<string,unknown>; next?: Record<string,unknown>; previousStatus?: unknown; status?: unknown};
  const changes: Array<{field:string;before:string|null;after:string|null}> = [];
  for (const field of ["code","displayLabel","startLocalTime","endLocalTime"] as const) {
    const before = payload.previous?.[field], after = payload.next?.[field];
    if (typeof before === "string" && typeof after === "string" && before !== after) changes.push({field,before,after});
  }
  if (typeof payload.previousStatus === "string" && typeof payload.status === "string") changes.push({field:"status",before:payload.previousStatus,after:payload.status});
  return changes;
}
