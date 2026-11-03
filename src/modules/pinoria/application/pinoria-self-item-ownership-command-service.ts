// PAP-1299 / PAP-1097 S4. Canonical SelfId+ItemId, never legacy StudentProfile/Variant.
import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";
import { PinoriaSelfItemOwnershipReadService } from "./pinoria-self-item-ownership-read-service";

type SelfId=CanonicalId<"pinoria_self">;
type ItemId=CanonicalId<"pinoria_item">;
type CenterId=CanonicalId<"center">;
type ActorId=CanonicalId<"access_user">;
type Mode="GRANT"|"REVOKE";
type Owner={status:"ACTIVE"|"REVOKED";revision:number};
type Receipt={self_id:string;actor_user_id:string;request_fingerprint:string;result_json:string};
type CommandResult={selfId:string;itemId:string;status:"ACTIVE"|"REVOKED";revision:number;selfVersion:number};
export type SelfItemCommandInput={
  context:RequestContext; actorId:ActorId; centerId:CenterId; selfId:SelfId;
  itemId:ItemId; mode:Mode; expectedSelfVersion:number; reason:string;
  evidence:CommandReplayEvidence;
};

export class PinoriaSelfItemOwnershipCommandService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()) {}

  async execute(input:SelfItemCommandInput):Promise<CommandResult> {
    const {context,actorId,centerId,selfId,itemId,mode,evidence}=input;
    const expected=input.expectedSelfVersion,reason=input.reason.trim();
    if(!Number.isSafeInteger(expected)||expected<1)invalid("Positive expectedSelfVersion required");
    if(!reason||reason.length>1000)invalid("Reason must be 1–1000 characters");
    const reader=new PinoriaSelfItemOwnershipReadService(this.db,this.clock);
    await reader.assertEligible(selfId,centerId); // Center subject proof before read/replay.
    const replay=()=>this.db.prepare([
      "SELECT self_id,actor_user_id,request_fingerprint,result_json",
      "FROM pinoria_self_item_command_receipts WHERE command_scope=? AND idempotency_key_hash=?"
    ].join(" ")).bind(mode,evidence.idempotencyKeyHash).first<Receipt>();
    const existing=await replay();
    if(existing)return matchReceipt(existing,actorId,selfId,evidence);
    const self=await reader.assertEligible(selfId,centerId);
    if(self.version!==expected)conflict("Stale Self version");
    const owner=await this.db.prepare([
      "SELECT status,revision FROM pinoria_self_item_ownership",
      "WHERE self_id=? AND item_id=?"
    ].join(" ")).bind(selfId,itemId).first<Owner>();
    if(mode==="GRANT"){
      const item=await this.db.prepare([
        "SELECT status,item_type FROM pinoria_items WHERE id=?"
      ].join(" ")).bind(itemId).first<{status:string;item_type:string}>();
      if(!item||item.status!=="PUBLISHED"||!["WEARABLE","ACCESSORY"].includes(item.item_type))
        invalid("Only a published concrete Item can be granted");
      if(owner?.status==="ACTIVE")conflict("Item is already owned");
    }else{
      if(!owner||owner.status!=="ACTIVE")conflict("Item is not currently owned");
      // S5 introduces a canonical loadout. No revoke may race with an equipped
      // canonical Item until that feature supplies atomic unequip + revoke.
      const loadout=await this.db.prepare([
        "SELECT name FROM sqlite_master WHERE type='table' AND",
        "(name LIKE 'pinoria_self_%loadout%' OR name LIKE 'pinoria_self_%equipment%') LIMIT 1"
      ].join(" ")).first<{name:string}>();
      if(loadout)conflict("Canonical loadout must provide atomic unequip before revoke");
    }

    const revision=(owner?.revision??0)+1,selfVersion=expected+1;
    const status:CommandResult["status"]=mode==="GRANT"?"ACTIVE":"REVOKED";
    const result:CommandResult={selfId,itemId,status,revision,selfVersion};
    const at=this.clock().toISOString(),receiptId=createCanonicalId<"pinoria_self_item_receipt">();
    // The receipt is the exact-request CAS admission token. Its NOT NULL
    // self_id guard aborts the entire D1 batch when Self version has drifted.
    // It is inserted BEFORE changing Self so simultaneous commands cannot both
    // pass on the same version. No separate SELECT-then-UPDATE race is trusted.
    const receipt=this.db.prepare([
      "INSERT INTO pinoria_self_item_command_receipts",
      "(id,self_id,command_scope,idempotency_key_hash,request_fingerprint,",
      "result_json,actor_user_id,request_id,created_at)",
      "VALUES(?,(SELECT id FROM pinoria_selfs WHERE id=? AND status='ACTIVE' AND version=?),",
      "?,?,?,?,?,?,?)"
    ].join(" ")).bind(receiptId,selfId,expected,mode,evidence.idempotencyKeyHash,
      evidence.requestFingerprint,JSON.stringify(result),actorId,context.requestId,at);
    const selfCas=this.db.prepare([
      "UPDATE pinoria_selfs SET version=version+1,updated_at=?",
      "WHERE id=? AND status='ACTIVE' AND version=?",
      "AND EXISTS(SELECT 1 FROM pinoria_self_item_command_receipts WHERE id=?)"
    ].join(" ")).bind(at,selfId,expected,receiptId);
    let ownerWrite:D1PreparedStatement;
    if(mode==="GRANT"&&!owner){
      ownerWrite=this.db.prepare([
        "INSERT INTO pinoria_self_item_ownership",
        "(self_id,item_id,status,revision,provenance,last_actor_user_id,",
        "last_reason,first_granted_at,revoked_at,updated_at)",
        "SELECT ?,?,'ACTIVE',1,'BO_MANUAL',?,?,?,NULL,?",
        "WHERE EXISTS(SELECT 1 FROM pinoria_selfs WHERE id=? AND version=?)"
      ].join(" ")).bind(selfId,itemId,actorId,reason,at,at,selfId,selfVersion);
    }else if(mode==="GRANT"){
      ownerWrite=this.db.prepare([
        "UPDATE pinoria_self_item_ownership SET status='ACTIVE',revision=?,",
        "provenance='BO_MANUAL',last_actor_user_id=?,last_reason=?,revoked_at=NULL,updated_at=?",
        "WHERE self_id=? AND item_id=? AND revision=? AND status='REVOKED'",
        "AND EXISTS(SELECT 1 FROM pinoria_selfs WHERE id=? AND version=?)"
      ].join(" ")).bind(revision,actorId,reason,at,selfId,itemId,owner!.revision,selfId,selfVersion);
    }else{
      ownerWrite=this.db.prepare([
        "UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=?,",
        "last_actor_user_id=?,last_reason=?,revoked_at=?,updated_at=?",
        "WHERE self_id=? AND item_id=? AND revision=? AND status='ACTIVE'",
        "AND EXISTS(SELECT 1 FROM pinoria_selfs WHERE id=? AND version=?)"
      ].join(" ")).bind(revision,actorId,reason,at,at,selfId,itemId,owner!.revision,selfId,selfVersion);
    }
    const event=this.db.prepare([
      "INSERT INTO pinoria_self_item_ownership_events",
      "(id,self_id,item_id,revision,action,provenance,actor_user_id,reason,request_id,created_at)",
      "VALUES(?,?,?,?,?,'BO_MANUAL',?,?,?,?)"
    ].join(" ")).bind(createCanonicalId<"pinoria_self_item_event">(),
      selfId,itemId,revision,mode,actorId,reason,context.requestId,at);
    const audit=new AuditRepository(this.db).prepareAppend(
      createAuditEvent(context,"PINORIA_SELF_ITEM_"+mode,"pinoria_self",selfId,
        {itemId,centerId,revision,provenance:"BO_MANUAL"},
        {type:"user",id:actorId},at));
    try{
      // D1.batch is one atomic transaction; event trigger checks the exact
      // projection revision/status, rolling back receipt+CAS on any stale write.
      await this.db.batch([receipt,selfCas,ownerWrite,event,audit]);
      return result;
    }catch(error){
      const message=String(error);
      if(message.includes("UNIQUE constraint failed")){
        const converged=await replay();
        if(converged)return matchReceipt(converged,actorId,selfId,evidence);
      }
      if(/PINORIA_SELF_ITEM_|NOT NULL constraint|UNIQUE constraint|CHECK constraint|FOREIGN KEY/.test(message))
        conflict("Ownership changed concurrently; refresh Self and retry");
      throw error;
    }
  }
}
function matchReceipt(r:Receipt,actor:ActorId,self:SelfId,evidence:CommandReplayEvidence):CommandResult {
  if(r.self_id!==self||r.actor_user_id!==actor||r.request_fingerprint!==evidence.requestFingerprint)
    conflict("Idempotency key was reused with different input");
  return JSON.parse(r.result_json) as CommandResult;
}
function conflict(message:string):never {
  throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
function invalid(message:string):never {
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
