// PAP-1768 — Parent Center multi-select (S2 internal writer).
// Epic PAP-1384 SCH-PARENTS-GUARDIANS. NOT a route, permission grant or release.
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {planParentCenterMembershipDelta} from "./parent-center-membership-delta-plan";
import {ParentDetailReadService} from "./parent-detail-read-service";

type CenterId=CanonicalId<"center">;
type ParentId=CanonicalId<"parent_user">;
const scopeFor=(version:number)=>"identity.parent.cm.v"+version;
const placeholders=(n:number)=>Array.from({length:n},()=>"?").join(",");
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,
  message:"Parent Center membership is not available for this actor and Center",
  category:"forbidden",httpStatus:403});
const invalid=(message:string)=>new DomainError({code:ErrorCode.InvalidInput,
  message,category:"validation",httpStatus:400});
const stale=()=>new DomainError({code:ErrorCode.Conflict,
  message:"Parent Center membership has changed; refresh before saving",
  category:"conflict",httpStatus:409});
const bounded=(rows:readonly {center_id:string}[])=>{
  if(rows.length>50)throw invalid("Parent Center snapshot exceeds safe bound");
  return [...new Set(rows.map(row=>parseCanonicalId<"center">(row.center_id)))];
};
const isSha256=(value:string)=>typeof value==="string"&&/^[0-9a-f]{64}$/.test(value);

export interface ParentCenterMembershipCommand {
  parentId:ParentId;
  selectedCenterId:CenterId;
  /** Must be effective write grants calculated by authenticated transport, not client input. */
  grantedWriteCenterIds:readonly CenterId[];
  requestedWritableDirectCenterIds:readonly CenterId[];
  expectedVersion:number;
  idempotencyKeyHash:string;
  requestFingerprint:string;
}
export interface ParentCenterMembershipCommandResult {
  parentId:ParentId;
  version:number;
  addedCenterIds:CenterId[];
  removedCenterIds:CenterId[];
  changed:boolean;
}

/** CAS + receipt-gated atomic D1 writer; caller MUST independently verify
 * every grantedWriteCenterId against authenticated actor's effective Center
 * permissions before constructing this internal input. No public route.
 */
export class ParentCenterMembershipCommandService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  private async replay(scope:string,input:ParentCenterMembershipCommand):
    Promise<ParentCenterMembershipCommandResult|null>{
    const row=await this.db.prepare(
      "SELECT subject_id,request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=? LIMIT 1"
    ).bind(scope,input.idempotencyKeyHash).first<{subject_id:string;request_fingerprint:string;result_json:string}>();
    if(!row)return null;
    if(row.subject_id!==input.parentId||row.request_fingerprint!==input.requestFingerprint)throw stale();
    return JSON.parse(row.result_json) as ParentCenterMembershipCommandResult;
  }

  async execute(context:RequestContext,input:ParentCenterMembershipCommand):
    Promise<ParentCenterMembershipCommandResult>{
    if(context.actor?.actorType!=="user"&&context.actor?.actorType!=="founder")throw denied();
    const parentId=parseCanonicalId<"parent_user">(input.parentId);
    const selectedCenterId=parseCanonicalId<"center">(input.selectedCenterId);
    if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||
       !isSha256(input.idempotencyKeyHash)||!isSha256(input.requestFingerprint))
      throw invalid("Expected version and SHA256 idempotency evidence are required");
    const at=this.clock().toISOString();
    const scope=scopeFor(input.expectedVersion);
    // Scope before even returning a replay; do not reveal a removed Parent.
    const visible=await new ParentDetailReadService(this.db).detail({
      parentId,centerIds:[selectedCenterId],auditAuthorized:false,now:at,
    });
    if(!visible)throw denied();
    // Idempotent replay is still an access-controlled read of an earlier
    // mutation. Never let a stale receipt outlive effective write grants.
    if(!Array.isArray(input.grantedWriteCenterIds)||
       input.grantedWriteCenterIds.length===0||input.grantedWriteCenterIds.length>50||
       !Array.isArray(input.requestedWritableDirectCenterIds))throw denied();
    const rawGrants:readonly unknown[]=input.grantedWriteCenterIds;
    const rawRequested:readonly unknown[]=input.requestedWritableDirectCenterIds;
    const parseScoped=(value:unknown):CenterId=>{
      if(typeof value!=="string")throw denied();
      return parseCanonicalId<"center">(value);
    };
    const grants=new Set(rawGrants.map(parseScoped));
    const requested=rawRequested.map(parseScoped);
    if(requested.some(id=>!grants.has(id)))throw denied();
    const replay=await this.replay(scope,input);
    if(replay){
      if([...replay.addedCenterIds,...replay.removedCenterIds].some(id=>!grants.has(id)))
        throw denied();
      return replay;
    }

    const parent=await this.db.prepare(
      "SELECT version FROM parent_user_identity_view WHERE id=? AND status='ACTIVE'"
    ).bind(parentId).first<{version:number}>();
    if(!parent)throw denied();
    const direct=bounded((await this.db.prepare(
      "SELECT center_id FROM parent_center_affiliations WHERE parent_user_id=? AND status='ACTIVE' ORDER BY center_id LIMIT 51"
    ).bind(parentId).all<{center_id:string}>()).results);
    const inherited=await this.inheritedCenters(parentId,at);

    const delta=planParentCenterMembershipDelta({
      selectedCenterId,expectedVersion:input.expectedVersion,currentVersion:parent.version,
      writableCenterIds:input.grantedWriteCenterIds,
      currentDirectCenterIds:direct,
      inheritedCenterIds:inherited,
      requestedWritableDirectCenterIds:input.requestedWritableDirectCenterIds,
    });
    const result:ParentCenterMembershipCommandResult={
      parentId,version:parent.version+(delta.changed?1:0),
      addedCenterIds:delta.addCenterIds,removedCenterIds:delta.removeCenterIds,
      changed:delta.changed,
    };
    if(!delta.changed)return result;
    // Fail closed for inactive Centers. Derived visibility never becomes direct.
    const activeCandidate=[...new Set([...delta.nextDirectCenterIds,...inherited])];
    const active=(await this.db.prepare(
      "SELECT id FROM centers WHERE status='active' AND id IN ("+placeholders(activeCandidate.length)+")"
    ).bind(...activeCandidate).all<{id:string}>()).results;
    if(active.length===0)throw stale();
    const actorId=context.actor.actorType==="user"?context.actor.actorId:null;
    const receiptId=createCanonicalId<"command_receipt">();
    const receiptExists="EXISTS(SELECT 1 FROM command_receipts WHERE id=? AND command_scope=? AND idempotency_key_hash=? AND request_fingerprint=?)";
    const receiptArgs=[receiptId,scope,input.idempotencyKeyHash,input.requestFingerprint];

    // CHECK snapshot in the same atomic batch (no invisible direct affiliation
    // can be overwritten); a concurrent version bump or state change denies.
    const exactDirect="(SELECT count(*) FROM parent_center_affiliations WHERE parent_user_id=? AND status='ACTIVE')=?";
    const directArgs:unknown[]=[parentId,direct.length];
    const noForeignDirect=direct.length===0?"":(
      " AND NOT EXISTS(SELECT 1 FROM parent_center_affiliations WHERE parent_user_id=? AND status='ACTIVE' AND center_id NOT IN ("+
      placeholders(direct.length)+"))"
    );
    if(direct.length>0)directArgs.push(parentId,...direct);
    const changing=[...new Set([...delta.addCenterIds,...delta.removeCenterIds])];
    const changedActive="(SELECT count(*) FROM centers WHERE status='active' AND id IN ("+placeholders(changing.length)+"))=?";
    const guard="EXISTS(SELECT 1 FROM parent_user_identity_view WHERE id=? AND status='ACTIVE' AND version=?)"+
      " AND "+exactDirect+noForeignDirect+" AND "+changedActive+
      " AND EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active')";
    const statements:D1PreparedStatement[]=[
      this.db.prepare(
        "INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) "+
        "SELECT ?,?,?,?,?,?,? WHERE "+guard
      ).bind(receiptId,scope,input.idempotencyKeyHash,input.requestFingerprint,parentId,JSON.stringify(result),at,
        parentId,input.expectedVersion,...directArgs,...changing,changing.length,selectedCenterId),
      this.db.prepare(
        "UPDATE parent_users SET version=version+1,updated_at=? WHERE id=? AND status='ACTIVE' AND version=? AND "+receiptExists
      ).bind(at,parentId,input.expectedVersion,...receiptArgs),
    ];
    for(const centerId of delta.removeCenterIds){
      statements.push(this.db.prepare(
        "UPDATE parent_center_affiliations SET status='REVOKED',revoked_at=?,revoked_by_user_id=? "+
        "WHERE parent_user_id=? AND center_id=? AND status='ACTIVE' AND "+receiptExists
      ).bind(at,actorId,parentId,centerId,...receiptArgs));
    }
    for(const centerId of delta.addCenterIds){
      statements.push(this.db.prepare(
        "INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at,assigned_by_user_id,revoked_at,revoked_by_user_id) "+
        "SELECT ?,?,'ACTIVE','AUTHORIZED_TRANSFER',?,?,?,NULL,NULL WHERE "+receiptExists+
        " ON CONFLICT(parent_user_id,center_id) DO UPDATE SET status='ACTIVE',source='AUTHORIZED_TRANSFER',"+
        "source_reference=excluded.source_reference,assigned_at=excluded.assigned_at,assigned_by_user_id=excluded.assigned_by_user_id,"+
        "revoked_at=NULL,revoked_by_user_id=NULL WHERE parent_center_affiliations.status='REVOKED'"
      ).bind(parentId,centerId,receiptId,at,actorId,...receiptArgs));
    }
    // An audit JSON CHECK sentinel ABORTS the whole batch if ANY expected
    // membership/parent version postcondition fails. No partial CAS/receipt.
    const next=delta.nextDirectCenterIds;
    const noUnexpected=next.length===0?"":(
      " AND NOT EXISTS(SELECT 1 FROM parent_center_affiliations WHERE parent_user_id=? AND status='ACTIVE' AND center_id NOT IN ("+
      placeholders(next.length)+"))"
    );
    const noUnexpectedArgs:unknown[]=next.length===0?[]:[parentId,...next];
    const post="EXISTS(SELECT 1 FROM parent_user_identity_view WHERE id=? AND version=?)"+
      " AND (SELECT count(*) FROM parent_center_affiliations WHERE parent_user_id=? AND status='ACTIVE')=?"+
      noUnexpected+" AND "+receiptExists;
    const event=createAuditEvent(context,"identity.parent_center_membership_updated","parent_user",
      parentId,{changedFields:["centerMembership"],selectedCenterId,
        addedCenterIds:delta.addCenterIds,removedCenterIds:delta.removeCenterIds},undefined,at);
    statements.push(this.db.prepare(
      "INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) "+
      "SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN "+post+" THEN ? ELSE '!' END,? WHERE "+receiptExists
    ).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,
      event.subjectType,event.subjectId,event.outcome,event.environment,
      parentId,input.expectedVersion+1,parentId,next.length,...noUnexpectedArgs,...receiptArgs,
      JSON.stringify(event.payload),event.schemaVersion,...receiptArgs));
    try{
      const rows=await new D1AtomicWriter(this.db).commit(statements);
      if(rows[0]?.meta?.changes!==1)throw stale();
      if(rows[rows.length-1]?.meta?.changes!==1)throw stale();
    }catch(error){
      const raced=await this.replay(scope,input);
      if(raced)return raced;
      if(error instanceof DomainError)throw error;
      if(/constraint|CHECK|UNIQUE/i.test(String(error)))throw stale();
      throw error;
    }
    const committed=await this.replay(scope,input);
    if(!committed)throw stale();
    return committed;
  }

  private async inheritedCenters(parentId:ParentId,now:string):Promise<CenterId[]>{
    const localDate=new Intl.DateTimeFormat("en-CA",{
      timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit",
    }).format(new Date(now));
    const student=(await this.db.prepare(
      "SELECT DISTINCT sa.center_id FROM guardian_relationships gr "+
      "JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE' "+
      "JOIN student_center_affiliations sa ON sa.student_profile_id=sp.id "+
      "JOIN centers c ON c.id=sa.center_id AND c.status='active' "+
      "WHERE gr.parent_user_id=? AND gr.status='ACTIVE' AND gr.effective_from<=? "+
      "AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?) LIMIT 51"
    ).bind(parentId,now,now).all<{center_id:string}>()).results;
    const enrollment=(await this.db.prepare(
      "SELECT DISTINCT rc.center_id FROM guardian_relationships gr "+
      "JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE' "+
      "JOIN subscriptions sb ON sb.student_profile_id=sp.id AND sb.lifecycle='ACTIVE' "+
      "JOIN enrollments en ON en.subscription_id=sb.id "+
      "JOIN running_classes rc ON rc.id=en.running_class_id "+
      "JOIN centers c ON c.id=rc.center_id AND c.status='active' "+
      "WHERE gr.parent_user_id=? AND gr.status='ACTIVE' AND gr.effective_from<=? "+
      "AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?) "+
      "AND en.effective_from_local_date<=? "+
      "AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) LIMIT 51"
    ).bind(parentId,now,now,localDate,localDate).all<{center_id:string}>()).results;
    return bounded([...student,...enrollment]);
  }
}
