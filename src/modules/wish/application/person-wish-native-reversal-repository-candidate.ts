// PAP-2029 internal reversal candidate. No public transport or authorization.
import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {createCanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
export interface NativeWishReverseKey {
 readonly eventId:string;
 readonly personId:string;
 readonly centerId:string;
 readonly reason:string;
 readonly requestKeyHash:string;
}
type Scope={self_id:string;self_version:number;balance:number;delta:number;family_id:string;revision:number;before4:number;before5:number;before_featured:number;after4:number;after5:number;after_featured:number};
type Grant={item_id:string;revision:number;grant_event_id:string};
type Receipt={draw_id:string;refund_id:string;actor_id:string;reason:string;person_id:string;center_id:string;delta:number;request_fingerprint:string;balance_before:number};
const hash=/^[0-9a-f]{64}$/;
function check(ok:boolean,code:string):asserts ok {if(!ok)throw Error(code)}
async function fingerprint(key:NativeWishReverseKey,actor:string){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["PERSON_WISH_REVERSE_V1",actor,key.eventId,key.personId,key.centerId,key.reason.trim()])));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
export class NativeWishReversalRepositoryCandidate {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 // Trusted caller MUST authorize the actor, Person, Center and original event every time,
 // including replay. Reversal does not require a new visit or active banner.
 async reverse(context:RequestContext,key:NativeWishReverseKey,expectedStaffMemberId?:string|null){
  const actor=context.actor,reason=key.reason.trim();
  check(actor?.actorType==="user"&&!actor.support,"WISH_AUTHENTICATED_ACTOR_REQUIRED");
  check(hash.test(key.requestKeyHash)&&reason.length>0&&reason.length<=1000,"WISH_INVALID_REQUEST");
  const fp=await fingerprint(key,actor.actorId);
  const replay=async()=>{
   const r=await this.db.prepare(`SELECT r.draw_id,r.refund_id,r.actor_id,r.reason,e.person_id,e.center_id,e.delta,q.request_fingerprint,r.balance_before
    FROM candidate_person_wish_native_reverse_requests q JOIN candidate_person_wish_native_reversal_commits c ON c.draw_id=q.draw_id
    JOIN candidate_person_wish_native_reversals r ON r.draw_id=c.draw_id JOIN candidate_person_pls_events e ON e.id=c.refund_id
    WHERE q.request_key_hash=?`).bind(key.requestKeyHash).first<Receipt>();
   if(!r)return null;
   check(r.draw_id===key.eventId&&r.person_id===key.personId&&r.center_id===key.centerId&&r.actor_id===actor.actorId&&r.request_fingerprint===fp,"WISH_REPLAY_CONFLICT");
   return {eventId:r.draw_id,refundEventId:r.refund_id,refund:r.delta,reason:r.reason,balanceBefore:r.balance_before,balanceAfter:r.balance_before+r.delta};
  };
  const prior=await replay();if(prior)return {...prior,replayed:true};
  const s=await this.db.prepare(`SELECT s.self_id,a.version self_version,b.balance,d.delta,s.family_id,p.revision,p.before4,p.before5,p.before_featured,p.after4,p.after5,p.after_featured
   FROM candidate_person_wish_native_commits c JOIN candidate_person_wish_native_settlements s ON s.event_id=c.event_id
   JOIN candidate_person_pls_events d ON d.id=s.event_id AND d.source_kind='WISH_DRAW'
   JOIN pinoria_selfs a ON a.id=s.self_id AND a.person_id=d.person_id AND a.status='ACTIVE'
   JOIN centers ce ON ce.id=d.center_id AND ce.status='active'
   JOIN candidate_person_pls_balances b ON b.person_id=d.person_id
   JOIN candidate_person_wish_pity_transitions p ON p.event_id=d.id AND p.action='DRAW'
   WHERE c.event_id=? AND d.person_id=? AND d.center_id=?
   AND NOT EXISTS(SELECT 1 FROM candidate_person_wish_native_reversal_commits r WHERE r.draw_id=c.event_id)`).bind(key.eventId,key.personId,key.centerId).first<Scope>();
  check(s!==null,"WISH_REVERSE_SCOPE");
  check(Number.isSafeInteger(s.balance)&&Number.isSafeInteger(s.delta)&&s.delta<0&&Number.isSafeInteger(s.balance-s.delta)&&Number.isSafeInteger(s.self_version)&&s.self_version>0&&s.self_version<Number.MAX_SAFE_INTEGER&&Number.isSafeInteger(s.revision)&&s.revision>0&&s.revision<Number.MAX_SAFE_INTEGER,"WISH_REVERSE_INVALID_STATE");
  const grants=(await this.db.prepare(`SELECT o.item_id,g.revision,o.grant_event_id FROM candidate_person_wish_native_outcomes o
   JOIN pinoria_self_item_ownership_events g ON g.id=o.grant_event_id AND g.self_id=? AND g.item_id=o.item_id AND g.action='GRANT' AND g.provenance='WISH_DRAW'
   WHERE o.event_id=? AND o.duplicate=0 ORDER BY o.ordinal`).bind(s.self_id,key.eventId).all<Grant>()).results;
  const count=await this.db.prepare("SELECT COUNT(*) n FROM candidate_person_wish_native_outcomes WHERE event_id=? AND duplicate=0").bind(key.eventId).first<{n:number}>();
  check(count?.n===grants.length,"WISH_REVERSE_GRANT_EVIDENCE");
  const id=createCanonicalId<"person_pls_event">(),at=this.clock().toISOString(),refund=-s.delta;
  const statements:D1PreparedStatement[]=[
   ...(expectedStaffMemberId===undefined?[]:[this.db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM access_users WHERE id=? AND status='active' AND staff_member_id IS ?) THEN 1 ELSE json_extract('!','$') END AS actor_binding_guard").bind(actor.actorId,expectedStaffMemberId)]),
   this.db.prepare("INSERT INTO candidate_person_wish_native_reversals VALUES(?,?,?,?,?,?,?,?)").bind(key.eventId,id,s.self_version,s.revision,actor.actorId,reason,s.balance,at)
  ];
  for(const g of grants){
   statements.push(
    this.db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=revision+1,revoked_at=?,last_actor_user_id=?,last_reason=?,updated_at=? WHERE self_id=? AND item_id=? AND revision=? AND status='ACTIVE' AND provenance='WISH_DRAW'").bind(at,actor.actorId,reason,at,s.self_id,g.item_id,g.revision),
    this.db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,?,?,?,'REVOKE','WISH_DRAW',?,?,?,?)").bind(createCanonicalId<"pinoria_self_item_event">(),s.self_id,g.item_id,g.revision+1,actor.actorId,reason,id,at));
  }
  const audit=createAuditEvent(context,"PINORIA_PLS_WISH_REVERSE","person_pls_event",id,{drawId:key.eventId,personId:key.personId,centerId:key.centerId,selfId:s.self_id,refund,reason,requestKeyHash:key.requestKeyHash,requestFingerprint:fp,revoked:grants},undefined,at);
  statements.push(
   this.db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)").bind(id,key.personId,key.centerId,actor.actorId,"WISH_REFUND",key.eventId,refund,key.eventId,at),
   this.db.prepare("UPDATE pinoria_selfs SET version=version+1,updated_at=? WHERE id=? AND version=? AND status='ACTIVE'").bind(at,s.self_id,s.self_version),
   this.db.prepare("INSERT INTO candidate_person_wish_pity_transitions VALUES(?,?,?,?,?,'REVERSE',?,?,?,?,?,?)").bind(key.personId,key.centerId,s.family_id,s.revision+1,id,s.after4,s.after5,s.after_featured,s.before4,s.before5,s.before_featured),
   new AuditRepository(this.db).prepareAppend(audit),
   this.db.prepare("INSERT INTO candidate_person_wish_native_reversal_commits VALUES(?,?,?,?,?)").bind(key.eventId,id,audit.id,audit.requestId,audit.environment),
   this.db.prepare("INSERT INTO candidate_person_wish_native_reverse_requests VALUES(?,?,?)").bind(key.requestKeyHash,fp,key.eventId)
  );
  try{await new D1AtomicWriter(this.db).commit(statements)}catch(error){const raced=await replay();if(raced)return {...raced,replayed:true};throw error}
  const result=await replay();check(result!==null,"WISH_REVERSE_READBACK_MISSING");return {...result,replayed:false};
 }
}