import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId,type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { mapCapacityError } from "./registration-service";
import { sha256,stableJson } from "./hashing";

type LifecycleCommand="confirm"|"reject"|"cancel";
export class RegistrationLifecycleService {
  constructor(private readonly db:D1Database){}
  async execute(context:RequestContext,registrationId:CanonicalId<"public_registration">,command:LifecycleCommand,idempotencyKey:string,now=new Date()):Promise<void>{
    const keyHash=await sha256(idempotencyKey); const fingerprint=await sha256(stableJson({registrationId,command})); const at=now.toISOString();
    const prior=await this.db.prepare(`SELECT request_fingerprint FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(`registration.${command}`,keyHash).first<{request_fingerprint:string}>();
    if(prior){if(prior.request_fingerprint!==fingerprint)throw new DomainError({code:ErrorCode.IdempotencyConflict,message:"Idempotency key conflict",category:"conflict",httpStatus:409});return;}
    const next=command==='confirm'?'confirmed':command==='reject'?'rejected':'cancelled';
    const timeColumn=command==='confirm'?'confirmed_at':command==='reject'?'rejected_at':'cancelled_at';
    const statements:D1PreparedStatement[]=[];
    if(command==='confirm') statements.push(this.db.prepare(`UPDATE capacity_holds SET status='confirmed',confirmed_at=? WHERE source_id=? AND status='active'`).bind(at,registrationId));
    else statements.push(this.db.prepare(`UPDATE capacity_holds SET status='released',released_at=?,release_reason=? WHERE source_id=? AND (status='active' OR status='confirmed')`).bind(at,next,registrationId));
    statements.push(this.db.prepare(`UPDATE lead_public_registrations SET registration_status=?,${timeColumn}=? WHERE id=? AND registration_status ${command==='cancel'?"IN ('holding','confirmed')":"='holding'"}`).bind(next,at,registrationId));
    const receipt=createCanonicalId<"command_receipt">();
    statements.push(this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
      SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM lead_public_registrations WHERE id=? AND registration_status=?)`).bind(receipt,`registration.${command}`,keyHash,fingerprint,registrationId,JSON.stringify({status:next}),at,registrationId,next));
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(context,`open_studio.registration_${next}`,"public_registration",registrationId,{status:next},undefined,at)));
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){throw mapCapacityError(error);}
    if(!(await this.db.prepare(`SELECT 1 FROM command_receipts WHERE id=?`).bind(receipt).first()))throw new DomainError({code:ErrorCode.InvalidLifecycleTransition,message:"The registration cannot make that transition",category:"conflict",httpStatus:409});
  }
}
