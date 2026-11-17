// PAP-2029 / PNR-WISH. Internal persistence boundary; no public routing or ACL admission.
import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { preparePlsWishReversal, type WishReversalReceipt, type WishReversalState } from "../domain/pls-wish-reversal";

export interface PlsWishReverseKey {
  readonly eventId: CanonicalId<"pinoria_wish_debit">;
  readonly centerId: string;
  readonly requestKeyHash: string;
  readonly reason: string;
}
export interface LoadedPlsWishReversal {
  readonly receipt: WishReversalReceipt;
  readonly state: WishReversalState;
}
type ReplayRow={debit_id:string;center_id:string;actor_user_id:string;request_fingerprint:string;unit_cost:number;draw_count:number;reason:string};
const hash=/^[0-9a-f]{64}$/;
function check(ok:boolean,message:string): asserts ok {if(!ok)throw new Error(message);}
async function fingerprint(k:PlsWishReverseKey,actor:string):Promise<string>{
  const data=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["PLS_WISH_REVERSE_V1",actor,k.eventId,k.centerId,k.reason.trim()])));
  return Array.from(new Uint8Array(data),b=>b.toString(16).padStart(2,"0")).join("");
}

export class PlsWishAtomicReversalRepository {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  // The caller must authorize the selected Center and original learner, including replay.
  async reverse(context:RequestContext,key:PlsWishReverseKey,load:()=>Promise<LoadedPlsWishReversal>){
    const actor=context.actor;
    check(actor?.actorType==="user"&&!actor.support,"WISH_AUTHENTICATED_ACTOR_REQUIRED");
    check(hash.test(key.requestKeyHash)&&key.reason.trim().length>0&&key.reason.trim().length<=1000,"WISH_INVALID_REQUEST");
    const fp=await fingerprint(key,actor.actorId);
    const replay=async()=>{
      const r=await this.db.prepare(`SELECT r.debit_id,s.center_id,r.actor_user_id,r.request_fingerprint,d.unit_cost,d.draw_count,r.reason
        FROM pinoria_pls_wish_reversals r JOIN pinoria_pls_wish_reversal_commits c ON c.debit_id=r.debit_id
        JOIN pinoria_pls_wish_settlements s ON s.debit_id=r.debit_id
        JOIN pinoria_wish_pls_debits d ON d.id=r.debit_id WHERE r.request_key_hash=?`).bind(key.requestKeyHash).first<ReplayRow>();
      if(!r)return null;
      check(r.debit_id===key.eventId&&r.center_id===key.centerId&&r.actor_user_id===actor.actorId&&r.request_fingerprint===fp,"WISH_REPLAY_CONFLICT");
      return {eventId:r.debit_id,refund:r.unit_cost*r.draw_count,reason:r.reason};
    };
    const prior=await replay();if(prior)return {...prior,replayed:true};
    const {receipt,state}=await load();
    check(receipt.eventId===key.eventId&&receipt.pityBefore.centerId===key.centerId,"WISH_REVERSE_SCOPE");
    const plan=preparePlsWishReversal(receipt,state,key.reason);
    const at=this.clock().toISOString(),id=key.eventId;
    const statements:D1PreparedStatement[]=[
      this.db.prepare("INSERT INTO pinoria_pls_wish_reversals VALUES(?,?,?,?,?,?,?,?)").bind(id,plan.expectedSelfVersion,plan.expectedPityRevision,actor.actorId,plan.reason,key.requestKeyHash,fp,at)
    ];
    for(const grant of plan.revoke){
      statements.push(
        this.db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=revision+1,revoked_at=?,last_actor_user_id=?,last_reason=?,updated_at=? WHERE self_id=? AND item_id=? AND revision=? AND status='ACTIVE' AND provenance='WISH_DRAW'").bind(at,actor.actorId,plan.reason,at,plan.selfId,grant.itemId,grant.revision),
        this.db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,?,?,?,'REVOKE','WISH_DRAW',?,?,?,?)").bind(createCanonicalId<"pinoria_self_item_event">(),plan.selfId,grant.itemId,grant.revision+1,actor.actorId,plan.reason,"reverse:"+id,at)
      );
    }
    const p=state.pity,b=plan.restorePity;
    statements.push(
      this.db.prepare("INSERT INTO pinoria_wish_pls_refunds VALUES(?,?,?,?,?,?)").bind(id,actor.actorId,plan.reason,key.requestKeyHash,fp,at),
      this.db.prepare("UPDATE pinoria_selfs SET version=version+1,updated_at=? WHERE id=? AND version=? AND status='ACTIVE'").bind(at,plan.selfId,plan.expectedSelfVersion),
      this.db.prepare("INSERT INTO pinoria_pls_wish_pity_transitions VALUES(?,?,?,?,?,'REVERSE',?,?,?,?,?,?)").bind(p.learnerId,p.centerId,p.familyId,plan.expectedPityRevision+1,id,p.since4,p.since5,p.guarantee?1:0,b.since4,b.since5,b.guarantee?1:0),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_PLS_WISH_REVERSE","pinoria_wish_debit",id,{centerId:key.centerId,selfId:plan.selfId,refund:plan.refund,reason:plan.reason,revoked:plan.revoke},undefined,at)),
      this.db.prepare("INSERT INTO pinoria_pls_wish_reversal_commits VALUES(?)").bind(id)
    );
    try{await new D1AtomicWriter(this.db).commit(statements);}
    catch(error){const raced=await replay();if(raced)return {...raced,replayed:true};throw error;}
    const result=await replay();check(result!==null,"WISH_REVERSE_READBACK_MISSING");
    return {...result,replayed:false};
  }
}
