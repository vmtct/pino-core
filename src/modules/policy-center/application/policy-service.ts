import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { AuditEvent } from "../../../platform/audit/audit-event";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { PolicyAuthorizer, PolicyDefinition, PolicyStreamId, PolicyTarget, PolicyVersionId } from "../domain/policy";

interface StreamRow { id: string; revision: number; latest_version: number }
interface DraftRow { id: string; stream_id: string; version: number; stored_state: "DRAFT" | "PUBLISHED"; payload_json: string }

export class PolicyService {
  constructor(private readonly db: D1Database, private readonly authorizer: PolicyAuthorizer, private readonly clock: () => Date = () => new Date()) {}

  async createDraft<T>(context: RequestContext, principal: AccessPrincipal, definition: PolicyDefinition<T>, target: PolicyTarget, input: { value: unknown; changeReason: string; expectedRevision?: number }): Promise<{ streamId: PolicyStreamId; versionId: PolicyVersionId; version: number; revision: number }> {
    validateSupportedDefinition(definition);
    await this.authorize(principal,definition);
    validateTarget(definition, target);
    const value = definition.validate(input.value);
    const reason = requiredText(input.changeReason);
    const at = this.clock().toISOString();
    const existing = await this.findStream(definition, target);
    const streamId = existing ? parseCanonicalId<"policy_stream">(existing.id) : createCanonicalId<"policy_stream">(this.clock().valueOf());
    const versionId = createCanonicalId<"policy_version">(this.clock().valueOf());
    const expected = input.expectedRevision ?? 0;
    if ((existing?.revision ?? 0) !== expected) stale();
    const version = (existing?.latest_version ?? 0) + 1;
    const event = createAuditEvent(context, "POLICY_VERSION_CREATED", "policy_version", versionId, { streamId, domain: definition.domain, policyKey: definition.key, targetType: target.type, targetId: target.id, version, changeReason: reason }, { type: "user", id: principal.userId }, at);
    const statements: D1PreparedStatement[] = [];
    if (!existing) statements.push(this.db.prepare(`INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,?,?,?,?,0,?,?)`).bind(streamId,definition.domain,definition.key,target.type,target.id,at,principal.userId));
    statements.push(
      this.db.prepare(`INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,supersedes_version_id,publish_mutation_id) SELECT ?,?,?,'DRAFT',NULL,NULL,?,?,?,?,NULL,NULL WHERE EXISTS(SELECT 1 FROM policy_streams WHERE id=? AND revision=?)`).bind(versionId,streamId,version,JSON.stringify(value),principal.userId,at,reason,streamId,expected),
      this.db.prepare(`UPDATE policy_streams SET revision=revision+1 WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND stored_state='DRAFT')`).bind(streamId,expected,versionId),
      conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND stored_state='DRAFT')`,[versionId]),
    );
    try { const results = await new D1AtomicWriter(this.db).commit(statements); const offset = existing ? 0 : 1; if (Number(results[offset + 1]?.meta.changes ?? 0) !== 1) stale(); }
    catch (cause) { mapConflict(cause); }
    return { streamId, versionId, version, revision: expected + 1 };
  }

  async publish(context: RequestContext, principal: AccessPrincipal, definition: PolicyDefinition<unknown>, versionId: PolicyVersionId, input: { effectiveFrom: string; expectedRevision: number }): Promise<void> {
    validateSupportedDefinition(definition);
    await this.authorize(principal,definition);
    const effectiveFrom = canonicalInstant(input.effectiveFrom);
    const draft = await this.db.prepare(`SELECT v.id,v.stream_id,v.version,v.stored_state,v.payload_json FROM policy_versions v JOIN policy_streams s ON s.id=v.stream_id WHERE v.id=? AND s.domain=? AND s.policy_key=?`).bind(versionId,definition.domain,definition.key).first<DraftRow>();
    if (!draft || draft.stored_state !== "DRAFT") notFound();
    try { definition.validate(JSON.parse(draft.payload_json)); } catch (cause) { invalidPayload(cause); }
    const at = this.clock().toISOString();
    const mutationId = createCanonicalId<"policy_mutation">(this.clock().valueOf());
    const prior = await this.db.prepare(`SELECT id FROM policy_versions WHERE stream_id=? AND stored_state='PUBLISHED' ORDER BY effective_from DESC LIMIT 1`).bind(draft.stream_id).first<{ id: string }>();
    const event = createAuditEvent(context, "POLICY_VERSION_PUBLISHED", "policy_version", versionId, { streamId: draft.stream_id, domain: definition.domain, policyKey: definition.key, version: draft.version, effectiveFrom, supersedesVersionId: prior?.id ?? null }, { type: "user", id: principal.userId }, at);
    const supersededEvent = prior ? createAuditEvent(context, "POLICY_VERSION_SUPERSEDED", "policy_version", parseCanonicalId<"policy_version">(prior.id), { streamId: draft.stream_id, supersededByVersionId: versionId, effectiveUntil: effectiveFrom }, { type: "user", id: principal.userId }, at) : null;
    const guard = `EXISTS(SELECT 1 FROM policy_streams WHERE id=? AND revision=?) AND NOT EXISTS(SELECT 1 FROM policy_versions WHERE stream_id=? AND stored_state='PUBLISHED' AND effective_from>=?)`;
    const statements = [
      this.db.prepare(`UPDATE policy_versions SET effective_until=? WHERE id=(SELECT id FROM policy_versions WHERE stream_id=? AND stored_state='PUBLISHED' ORDER BY effective_from DESC LIMIT 1) AND ${guard}`).bind(effectiveFrom,draft.stream_id,draft.stream_id,input.expectedRevision,draft.stream_id,effectiveFrom),
      this.db.prepare(`UPDATE policy_versions SET stored_state='PUBLISHED',effective_from=?,supersedes_version_id=?,publish_mutation_id=? WHERE id=? AND stored_state='DRAFT' AND ${guard}`).bind(effectiveFrom,prior?.id ?? null,mutationId,versionId,draft.stream_id,input.expectedRevision,draft.stream_id,effectiveFrom),
      this.db.prepare(`UPDATE policy_streams SET revision=revision+1 WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND stored_state='PUBLISHED' AND publish_mutation_id=?)`).bind(draft.stream_id,input.expectedRevision,versionId,mutationId),
      conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND stored_state='PUBLISHED' AND publish_mutation_id=?)`,[versionId,mutationId]),
    ];
    if (supersededEvent) statements.push(conditionalAudit(this.db,supersededEvent,`EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND effective_until=?) AND EXISTS(SELECT 1 FROM policy_versions WHERE id=? AND publish_mutation_id=?)`,[prior!.id,effectiveFrom,versionId,mutationId]));
    try { const results = await new D1AtomicWriter(this.db).commit(statements); if (Number(results[1]?.meta.changes ?? 0) !== 1 || Number(results[2]?.meta.changes ?? 0) !== 1) timeline(); }
    catch (cause) { mapConflict(cause); }
  }

  private authorize(principal: AccessPrincipal,definition:PolicyDefinition<unknown>): Promise<void> { const permission=definition.domain==="workforce"?"workforce.policy.manage":"learning.policy.manage";return this.authorizer.authorizeSurface(principal,"BO",{}).then(() => this.authorizer.authorize(principal,permission,{})); }
  private findStream<T>(definition: PolicyDefinition<T>, target: PolicyTarget): Promise<StreamRow | null> { return this.db.prepare(`SELECT s.id,s.revision,COALESCE(MAX(v.version),0) latest_version FROM policy_streams s LEFT JOIN policy_versions v ON v.stream_id=s.id WHERE s.domain=? AND s.policy_key=? AND s.target_type=? AND s.target_id IS ? GROUP BY s.id,s.revision`).bind(definition.domain,definition.key,target.type,target.id).first<StreamRow>(); }
}

const SUPPORTED_POLICY_KEYS:Readonly<Record<string,readonly string[]>>={
  workforce:["AVAILABILITY_ELIGIBILITY","TIMEKEEPING_ELIGIBILITY"],
  delivery:["materialization.v1","future_reservation.v1"],
  membership:["renewal_grace.v1"],
  piano:["practice_access.v1"],
  open_studio:["monthly_path_pass.v1","bring_a_friend.v1","public_acquisition.v1","cancellation.v1"],
};
function validateSupportedDefinition(definition:PolicyDefinition<unknown>):void{if(!SUPPORTED_POLICY_KEYS[definition.domain]?.includes(definition.key))invalid("Policy definition is not supported by this bounded service");}
function validateTarget(definition: PolicyDefinition<unknown>, target: PolicyTarget): void { if(definition.domain==="workforce"){if(target.type!=="CENTER"||!target.id)invalid("Workforce seed policies require a canonical Center target");return;}if(["delivery","membership","piano","open_studio"].includes(definition.domain)){if((target.type==="GLOBAL"&&target.id===null)||(target.type==="CENTER"&&target.id!==null))return;invalid("Learning policy requires a GLOBAL or canonical Center target");}invalid("Policy domain is not supported by this bounded service"); }
function requiredText(value: string): string { const text=value.trim(); if (!text || text.length>1000) invalid("changeReason is required and must be at most 1000 characters"); return text; }
function canonicalInstant(value: string): string { const parsed=Date.parse(value); if (!Number.isFinite(parsed) || new Date(parsed).toISOString()!==value) invalid("effectiveFrom must be a canonical UTC instant"); return value; }
function conditionalAudit(db: D1Database,event: AuditEvent,predicate:string,args:unknown[]):D1PreparedStatement{return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);}
function mapConflict(cause:unknown):never{if(cause instanceof DomainError)throw cause;const message=String(cause);if(message.includes("idx_policy_version_one_draft"))conflict("A Draft already exists for this policy stream");if(message.includes("POLICY_PUBLISHED_VERSION_IMMUTABLE"))immutable();conflict("Policy mutation conflicts with canonical state",cause);}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.PolicyInvalidInput,message,category:"validation",httpStatus:400});}
function invalidPayload(cause:unknown):never{throw new DomainError({code:ErrorCode.PolicyInvalidPayload,message:"Policy payload failed its owning domain schema",category:"validation",httpStatus:400,cause});}
function stale():never{throw new DomainError({code:ErrorCode.PolicyStaleRevision,message:"Policy stream revision is stale",category:"conflict",httpStatus:409});}
function timeline():never{throw new DomainError({code:ErrorCode.PolicyTimelineConflict,message:"Published policy versions must append a strictly later effective time",category:"conflict",httpStatus:409});}
function immutable():never{throw new DomainError({code:ErrorCode.PolicyPublishedImmutable,message:"Published policy history is immutable",category:"conflict",httpStatus:409});}
function conflict(message:string,cause?:unknown):never{throw new DomainError({code:ErrorCode.PolicyTimelineConflict,message,category:"conflict",httpStatus:409,...(cause===undefined?{}:{cause})});}
function notFound():never{throw new DomainError({code:ErrorCode.PolicyVersionNotFound,message:"Policy Draft was not found",category:"not_found",httpStatus:404});}
