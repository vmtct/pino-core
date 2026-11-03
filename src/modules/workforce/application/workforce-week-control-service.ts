// PAP-1202: canonical Operating Cycle read fence; business semantics unchanged.
import { GLOBAL_WEEK_REGISTRATION_CONTROL_OPEN_SQL } from "../../operating-cycle/application/global-week-registration-contract";
import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import type { TermWeekId } from "../../operating-cycle/domain/operating-cycle";
import type { PolicyResolver } from "../../policy-center/application/policy-resolver";
import type { WorkforceCommandReplay } from "./shift-operations-service";
import { GlobalTermWeekRegistrationLockService } from "../../operating-cycle/application/global-termweek-registration-lock-service";

export type WorkforceWindowKind = "AVAILABILITY" | "PLANNING";
export type WorkforceWindowState = "OPEN" | "LOCKED";
export type WorkforceWindowReason = "POLICY" | "MANUAL_LOCK" | "MANUAL_REOPEN" | "REGISTRATION_CLOSED" | "CONFIGURATION_UNAVAILABLE" | "GLOBAL_WEEK_LOCK" | "MANUAL_OPEN";

export interface WorkforceWindowDecision {
  kind: WorkforceWindowKind;
  state: WorkforceWindowState;
  reason: WorkforceWindowReason;
  cutoffAt: string | null;
  overrideUntil: string | null;
  policyVersionId: CanonicalId<"policy_version"> | null;
  controlVersion: number;
  availabilityRegistrationOpen: boolean;
  shiftPlanExists?: boolean;
  globalWeekRegistrationLocked?: boolean;
}

export interface WorkforceWeekControlAuthorizer {
  authorizeSurface(principal: AccessPrincipal, surface: "BO", resource: AccessResourceContext): Promise<void>;
  authorize(principal: AccessPrincipal, permissionKey: string, resource: AccessResourceContext): Promise<void>;
}

interface WeekRow { center_id: string; start_date: string; end_date: string; time_zone: string }
interface ControlRow {
  center_id: string; term_week_id: string;
  availability_override: "FORCE_OPEN" | "FORCE_LOCKED" | null; availability_override_until: string | null;
  planning_override: "FORCE_OPEN" | "FORCE_LOCKED" | null; planning_override_until: string | null;
  availability_registration_open: number;
  plan_created_at: string | null;
  version: number; updated_at: string; updated_by_user_id: string; last_mutation_id: string;
}

export class WorkforceWeekControlService {
  constructor(
    private readonly db: D1Database,
    private readonly authorizer: WorkforceWeekControlAuthorizer,
    _retiredPolicyResolver?: PolicyResolver,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  availability(centerId: CenterId, termWeekId: TermWeekId, now = this.clock().toISOString()) {
    return this.resolve("AVAILABILITY", centerId, termWeekId, now);
  }

  planning(centerId: CenterId, termWeekId: TermWeekId, now = this.clock().toISOString()) {
    return this.resolve("PLANNING", centerId, termWeekId, now);
  }
  async resolve(kind: WorkforceWindowKind, centerId: CenterId, termWeekId: TermWeekId, now: string): Promise<WorkforceWindowDecision> {
    canonicalInstant(now);
    await this.requireWeek(centerId, termWeekId);
    const control = await this.control(centerId, termWeekId);
    const global = await new GlobalTermWeekRegistrationLockService(this.db, this.authorizer).readIfGlobal(termWeekId);
    if (global?.locked) return {
      kind, state: "LOCKED", reason: "GLOBAL_WEEK_LOCK", cutoffAt: null, overrideUntil: null,
      policyVersionId: null, controlVersion: control?.version ?? 0,
      availabilityRegistrationOpen: control?.plan_created_at != null && control?.availability_registration_open === 1,
      shiftPlanExists: control?.plan_created_at != null, globalWeekRegistrationLocked: true,
    };
    const override = kind === "AVAILABILITY" ? control?.availability_override ?? null : control?.planning_override ?? null;
    const availabilityRegistrationOpen = control?.plan_created_at != null && control?.availability_registration_open === 1;

    if (kind === "AVAILABILITY" && !availabilityRegistrationOpen) return {
      kind, state: "LOCKED", reason: "REGISTRATION_CLOSED", cutoffAt: null, overrideUntil: null,
      policyVersionId: null, controlVersion: control?.version ?? 0, availabilityRegistrationOpen, shiftPlanExists: control?.plan_created_at != null,
    };
    if (override === "FORCE_LOCKED") return {
      kind, state: "LOCKED", reason: "MANUAL_LOCK", cutoffAt: null, overrideUntil: null,
      policyVersionId: null, controlVersion: control?.version ?? 0, availabilityRegistrationOpen, shiftPlanExists: control?.plan_created_at != null,
    };
    // All automatic policy cutoffs, published versions and temporary reopen expiry are retired.
    // No policy-center lookup occurs. Historical policy data remains intact for audit.
    return {
      kind, state: "OPEN", reason: override === "FORCE_OPEN" ? "MANUAL_REOPEN" : "MANUAL_OPEN", cutoffAt: null, overrideUntil: null,
      policyVersionId: null, controlVersion: control?.version ?? 0,
      availabilityRegistrationOpen, shiftPlanExists: control?.plan_created_at != null,
    };
  }

  lockAvailability(context: RequestContext, principal: AccessPrincipal, input: WeekCommand) {
    return this.mutate(context, principal, "AVAILABILITY", "FORCE_LOCKED", "workforce.availability.lock", input);
  }
  reopenAvailability(context: RequestContext, principal: AccessPrincipal, input: ReopenCommand) {
    return this.mutate(context, principal, "AVAILABILITY", "FORCE_OPEN", "workforce.availability.reopen", input);
  }
  createShiftPlan(context: RequestContext, principal: AccessPrincipal, input: AvailabilityRegistrationCommand) {
    return this.mutateRegistration(context, principal, input, true);
  }
  setAvailabilityRegistration(context: RequestContext, principal: AccessPrincipal, input: AvailabilityRegistrationCommand) {
    return this.mutateRegistration(context, principal, input, false);
  }
  private async mutateRegistration(context: RequestContext, principal: AccessPrincipal, input: AvailabilityRegistrationCommand, createPlan: boolean): Promise<WorkforceWindowDecision> {
    validateReplay(input);
    const resource = { centerId: input.centerId };
    const permission = createPlan ? "workforce.plan.edit" : "workforce.availability.registration.manage";
    await this.authorizer.authorizeSurface(principal, "BO", resource);
    await this.authorizer.authorize(principal, permission, resource);
    await this.requireWeek(input.centerId, input.termWeekId);
    const reason = requiredText(input.reason, "reason", 500);
    const now = this.clock().toISOString();
    const scope = createPlan ? "workforce.shift_plan.create" : input.open ? "workforce.availability.registration.open" : "workforce.availability.registration.close";
    if (await this.replay(scope, input)) return this.availability(input.centerId, input.termWeekId, now);
    const current = await this.control(input.centerId, input.termWeekId);
    if(!createPlan && current?.plan_created_at == null) conflict("Create the Center Shift Plan before toggling registration");
    if(createPlan && current?.plan_created_at != null) conflict("Shift Plan already exists for this Center and TermWeek");
    const expected = input.expectedVersion;
    if ((current?.version ?? 0) !== expected) stale();
    const nextVersion = expected + 1;
    const mutationId = createCanonicalId<"workforce_mutation">();
    const event = createAuditEvent(
      context,
      createPlan ? "WORKFORCE_SHIFT_PLAN_CREATED" : input.open ? "WORKFORCE_AVAILABILITY_REGISTRATION_OPENED" : "WORKFORCE_AVAILABILITY_REGISTRATION_CLOSED",
      "term_week",
      input.termWeekId,
      { centerId: input.centerId, termWeekId: input.termWeekId, open: input.open, reason, expectedVersion: expected, nextVersion },
      { type: "user", id: principal.userId },
      now,
    );
    const upsert = this.db.prepare(`
      INSERT INTO workforce_week_controls(
        center_id,term_week_id,availability_override,availability_override_until,planning_override,planning_override_until,
        availability_registration_open,version,updated_at,updated_by_user_id,last_mutation_id,plan_created_at,plan_created_by_user_id
      ) SELECT ?,?,?,?,?,?,?,1,?,?,?,?,?
      WHERE (?=0 AND ?=1 AND NOT EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=?))
        OR EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=? AND (?=1 OR plan_created_at IS NOT NULL))
      ON CONFLICT(center_id,term_week_id) DO UPDATE SET
        availability_registration_open=excluded.availability_registration_open,
        plan_created_at=COALESCE(workforce_week_controls.plan_created_at,excluded.plan_created_at),
        plan_created_by_user_id=COALESCE(workforce_week_controls.plan_created_by_user_id,excluded.plan_created_by_user_id),
        version=workforce_week_controls.version+1,updated_at=excluded.updated_at,updated_by_user_id=excluded.updated_by_user_id,last_mutation_id=excluded.last_mutation_id
      WHERE workforce_week_controls.version=?
    `).bind(
      input.centerId,input.termWeekId,
      current?.availability_override ?? null,current?.availability_override_until ?? null,
      current?.planning_override ?? null,current?.planning_override_until ?? null,
      input.open ? 1 : 0,now,principal.userId,mutationId,now,principal.userId,
      expected,createPlan ? 1 : 0,input.centerId,input.termWeekId,input.centerId,input.termWeekId,expected,createPlan ? 1 : 0,expected,
    );
    const audit = this.db.prepare(`
      INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=? AND last_mutation_id=?
      )
    `).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,input.centerId,input.termWeekId,nextVersion,mutationId);
    const receipt = this.db.prepare(`
      INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
      SELECT ?,?,?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=? AND last_mutation_id=?
      )
    `).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,event.id,JSON.stringify({centerId:input.centerId,termWeekId:input.termWeekId,open:input.open,version:nextVersion}),now,input.centerId,input.termWeekId,nextVersion,mutationId);
    try {
      const results = await new D1AtomicWriter(this.db).commit([upsert,audit,receipt]);
      if (Number(results[0]?.meta.changes ?? 0) !== 1 || Number(results[2]?.meta.changes ?? 0) !== 1) stale();
    } catch (cause) {
      if (!(await this.replay(scope,input))) throw cause;
    }
    return this.availability(input.centerId, input.termWeekId, now);
  }
  async openAvailabilityTermWeekIds(centerId: CenterId): Promise<TermWeekId[]> {
    const rows = await this.db.prepare(`
      SELECT wc.term_week_id FROM workforce_week_controls wc
      WHERE wc.center_id=? AND wc.plan_created_at IS NOT NULL AND wc.availability_registration_open=1
        AND COALESCE(wc.availability_override,'')<>'FORCE_LOCKED'
        AND ${GLOBAL_WEEK_REGISTRATION_CONTROL_OPEN_SQL}
      ORDER BY term_week_id
    `).bind(centerId).all<{term_week_id:string}>();
    return rows.results.map((row) => row.term_week_id as TermWeekId);
  }
  publishPlanning(context: RequestContext, principal: AccessPrincipal, input: WeekCommand) {
    return this.mutate(context, principal, "PLANNING", "FORCE_LOCKED", "workforce.plan.publish", input);
  }
  reopenPlanning(context: RequestContext, principal: AccessPrincipal, input: ReopenCommand) {
    return this.mutate(context, principal, "PLANNING", "FORCE_OPEN", "workforce.plan.reopen", input);
  }
  private async mutate(
    context: RequestContext,
    principal: AccessPrincipal,
    kind: WorkforceWindowKind,
    override: "FORCE_OPEN" | "FORCE_LOCKED",
    permission: string,
    input: WeekCommand | ReopenCommand,
  ): Promise<WorkforceWindowDecision> {
    validateReplay(input);
    const resource = { centerId: input.centerId };
    await this.authorizer.authorizeSurface(principal, "BO", resource);
    await this.authorizer.authorize(principal, permission, resource);
    await this.requireWeek(input.centerId, input.termWeekId);
    const reason = requiredText(input.reason, "reason", 500);
    const now = this.clock().toISOString();
    const until = override === "FORCE_OPEN" ? "9999-12-31T23:59:59.999Z" : null; // Compatibility-only sentinel for old CHECK; never used as cutoff.
    const scope = kind === "AVAILABILITY"
      ? (override === "FORCE_OPEN" ? "workforce.availability.reopen" : "workforce.availability.lock")
      : (override === "FORCE_OPEN" ? "workforce.plan.reopen" : "workforce.plan.publish");
    const replayed = await this.replay(scope, input);
    if (replayed) return this.resolve(kind, input.centerId, input.termWeekId, now);
    const current = await this.control(input.centerId, input.termWeekId);
    if (kind === "AVAILABILITY" && override === "FORCE_OPEN" && current?.availability_registration_open !== 1) registrationClosed();
    const expected = input.expectedVersion;
    if ((current?.version ?? 0) !== expected) stale();
    const nextVersion = expected + 1;
    const mutationId = createCanonicalId<"workforce_mutation">();
    const availabilityOverride = kind === "AVAILABILITY" ? override : current?.availability_override ?? null;
    const availabilityUntil = kind === "AVAILABILITY" ? until : current?.availability_override_until ?? null;
    const planningOverride = kind === "PLANNING" ? override : current?.planning_override ?? null;
    const planningUntil = kind === "PLANNING" ? until : current?.planning_override_until ?? null;
    const eventAction = kind === "AVAILABILITY"
      ? (override === "FORCE_OPEN" ? "WORKFORCE_AVAILABILITY_WINDOW_REOPENED" : "WORKFORCE_AVAILABILITY_WINDOW_LOCKED")
      : (override === "FORCE_OPEN" ? "WORKFORCE_PLANNING_WEEK_REOPENED" : "WORKFORCE_PLANNING_WEEK_PUBLISHED");
    const policyVersionId = null;
    const event = createAuditEvent(context, eventAction, "term_week", input.termWeekId, {
      centerId: input.centerId, termWeekId: input.termWeekId, reason, overrideUntil: until, expectedVersion: expected, nextVersion, policyVersionId,
    }, { type: "user", id: principal.userId }, now);
    const upsert = this.db.prepare(`
      INSERT INTO workforce_week_controls(
        center_id,term_week_id,availability_override,availability_override_until,planning_override,planning_override_until,
        version,updated_at,updated_by_user_id,last_mutation_id
      ) SELECT ?,?,?,?,?,?,1,?,?,?
      WHERE ?=0 OR EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=?)
      ON CONFLICT(center_id,term_week_id) DO UPDATE SET
        availability_override=excluded.availability_override,
        availability_override_until=excluded.availability_override_until,
        planning_override=excluded.planning_override,
        planning_override_until=excluded.planning_override_until,
        version=workforce_week_controls.version+1,updated_at=excluded.updated_at,updated_by_user_id=excluded.updated_by_user_id,last_mutation_id=excluded.last_mutation_id
      WHERE workforce_week_controls.version=?
    `).bind(input.centerId,input.termWeekId,availabilityOverride,availabilityUntil,planningOverride,planningUntil,now,principal.userId,mutationId,expected,input.centerId,input.termWeekId,expected,expected);
    const audit = this.db.prepare(`
      INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=? AND last_mutation_id=?
      )
    `).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,input.centerId,input.termWeekId,nextVersion,mutationId);
    const receipt = this.db.prepare(`
      INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
      SELECT ?,?,?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=? AND last_mutation_id=?
      )
    `).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,event.id,JSON.stringify({centerId:input.centerId,termWeekId:input.termWeekId,version:nextVersion}),now,input.centerId,input.termWeekId,nextVersion,mutationId);
    try {
      const results = await new D1AtomicWriter(this.db).commit([upsert,audit,receipt]);
      if (Number(results[0]?.meta.changes ?? 0) !== 1 || Number(results[2]?.meta.changes ?? 0) !== 1) stale();
    } catch (cause) {
      const raced = await this.replay(scope,input);
      if (!raced) throw cause;
    }
    return this.resolve(kind,input.centerId,input.termWeekId,now);
  }

  private async requireWeek(centerId: CenterId, termWeekId: TermWeekId): Promise<WeekRow> {
    const row = await this.db.prepare(`
      SELECT c.id center_id,w.start_date,w.end_date,c.time_zone
      FROM term_weeks w JOIN terms t ON t.id=w.term_id JOIN centers c ON c.id=?
      WHERE w.id=? AND (t.scope_type='GLOBAL' OR t.center_id=c.id) AND c.status='active'
    `).bind(centerId,termWeekId).first<WeekRow>();
    if (!row) throw new DomainError({code:ErrorCode.NotFound,message:"TermWeek was not found in this Center",category:"not_found",httpStatus:404});
    return row;
  }
  private control(centerId: CenterId, termWeekId: TermWeekId) {
    return this.db.prepare(`SELECT * FROM workforce_week_controls WHERE center_id=? AND term_week_id=?`).bind(centerId,termWeekId).first<ControlRow>();
  }
  private async replay(scope: string, input: WorkforceCommandReplay): Promise<boolean> {
    const row=await this.db.prepare(`SELECT request_fingerprint FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,input.idempotencyKeyHash).first<{request_fingerprint:string}>();
    if(!row)return false;
    if(row.request_fingerprint!==input.requestFingerprint) conflict("Idempotency key was reused with another week-control command");
    return true;
  }
}

export interface WeekCommand extends WorkforceCommandReplay {
  centerId: CenterId; termWeekId: TermWeekId; expectedVersion: number; reason: string;
}
export interface ReopenCommand extends WeekCommand { until: string }
export interface AvailabilityRegistrationCommand extends WeekCommand { open: boolean }

function canonicalInstant(v:string):string{const p=Date.parse(v);if(!Number.isFinite(p)||new Date(p).toISOString()!==v)invalid("Expected a canonical UTC instant");return v}
function requiredText(v:string,f:string,max:number):string{const x=v.trim();if(!x||x.length>max)invalid(`${f} must contain 1-${max} characters`);return x}
function validateReplay(v:WorkforceCommandReplay){if(!/^[0-9a-f]{64}$/.test(v.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(v.requestFingerprint))invalid("Invalid command replay evidence")}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.WorkforceShiftInvalidInput,message,category:"validation",httpStatus:400})}
function stale():never{throw new DomainError({code:ErrorCode.WorkforceAvailabilityStaleVersion,message:"Workforce week control was changed by another request",category:"conflict",httpStatus:409})}
function registrationClosed():never{throw new DomainError({code:ErrorCode.WorkforceStaffRegistrationClosed,message:"Availability registration is closed for this TermWeek",category:"forbidden",httpStatus:403})}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.WorkforceShiftConflict,message,category:"conflict",httpStatus:409})}
