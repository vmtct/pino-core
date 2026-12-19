// PAP-2029: native internal atomic repository candidate, not a mounted route.
import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {createCanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {preparePlsWish,type PlsWishInput} from "../domain/pls-wish-plan";
import type {WishEntropy} from "../domain/wish-types";
import {CryptoWishEntropy} from "../infrastructure/crypto-wish-entropy";
import {prepareNativeWishPresenceCandidate,type NativeWishScope,type NativeWishScopeKey} from "./person-wish-native-scope-candidate";
export interface NativeWishDrawKey extends NativeWishScopeKey {
 readonly requestKeyHash:string;
 readonly policyRevisionId:string;
 readonly bannerRevisionId:string;
 readonly expectedCost:number;
 readonly count:number;
}
export interface LoadedNativeWishDraw {
 readonly scope:NativeWishScope;
 readonly input:PlsWishInput;
 readonly pityRevision:number;
 readonly owners:ReadonlyMap<string,{status:"ACTIVE"|"REVOKED";revision:number}>;
 readonly itemRevisions:ReadonlyMap<string,{revisionId:string;revision:number}>;
}
const hash=/^[0-9a-f]{64}$/;
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
function check(ok:boolean,message:string):asserts ok{if(!ok)throw Error(message)}
type Receipt={event_id:string;actor_ref:string;person_id:string;center_id:string;request_fingerprint:string;balance_before:number;balance_after:number;draw_count:number;unit_cost:number;policy_revision_id:string;banner_revision_id:string;source_type:string;source_id:string};
async function fingerprint(k:NativeWishDrawKey,actor:string){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["PERSON_WISH_DRAW_V1",actor,k.personId,k.centerId,k.sourceType,k.sourceId,k.policyRevisionId,k.bannerRevisionId,k.expectedCost,k.count])));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
export class NativeWishDrawRepositoryCandidate {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date(),private readonly entropy:()=>WishEntropy=()=>new CryptoWishEntropy()){}
 // The trusted caller MUST authorize actual actor, beneficiary and Center on every call,
 // including replay. A caller-supplied snapshot is never a public request.
 async draw(context:RequestContext,key:NativeWishDrawKey,load:()=>Promise<LoadedNativeWishDraw>){
  const actor=context.actor;
  check(actor?.actorType==="user"&&!actor.support,"WISH_AUTHENTICATED_ACTOR_REQUIRED");
  check(hash.test(key.requestKeyHash)&&positive(key.expectedCost)&&positive(key.count)&&key.count<=10,"WISH_INVALID_REQUEST");
  const fp=await fingerprint(key,actor.actorId);
  const replay=async()=>{
   const r=await this.db.prepare(`SELECT s.*,e.actor_ref,e.person_id,e.center_id,q.request_fingerprint,p.source_type,p.source_id
    FROM candidate_person_wish_native_requests q JOIN candidate_person_wish_native_commits c ON c.event_id=q.event_id
    JOIN candidate_person_wish_native_settlements s ON s.event_id=c.event_id
    JOIN candidate_person_pls_events e ON e.id=s.event_id JOIN candidate_person_wish_draw_presence p ON p.event_id=e.id
    WHERE q.request_key_hash=?`).bind(key.requestKeyHash).first<Receipt>();
   if(!r)return null;
   check(r.actor_ref===actor.actorId&&r.person_id===key.personId&&r.center_id===key.centerId&&r.source_type===key.sourceType&&r.source_id===key.sourceId&&r.request_fingerprint===fp,"WISH_REPLAY_CONFLICT");
   const outcomes=(await this.db.prepare("SELECT ordinal,item_id,item_revision,rarity,duplicate,grant_event_id,before4,before5,before_featured,after4,after5,after_featured FROM candidate_person_wish_native_outcomes WHERE event_id=? ORDER BY ordinal").bind(r.event_id).all()).results;
   check(outcomes.length===r.draw_count,"WISH_RECEIPT_CORRUPT");
   return {eventId:r.event_id,balanceBefore:r.balance_before,balanceAfter:r.balance_after,unitCost:r.unit_cost,count:r.draw_count,policyRevisionId:r.policy_revision_id,bannerRevisionId:r.banner_revision_id,outcomes};
  };
  const prior=await replay();if(prior)return {...prior,replayed:true};
  const {scope,input,pityRevision,owners,itemRevisions}=await load();
  check(scope.personId===key.personId&&scope.centerId===key.centerId&&scope.sourceType===key.sourceType&&scope.sourceId===key.sourceId&&input.learnerId===key.personId&&input.centerId===key.centerId&&input.policyRevisionId===key.policyRevisionId&&input.bannerRevisionId===key.bannerRevisionId&&input.expectedCost===key.expectedCost&&input.count===key.count&&input.balance===scope.balance,"WISH_STALE_SCOPE");
  check(positive(scope.selfVersion)&&scope.selfVersion<Number.MAX_SAFE_INTEGER&&Number.isSafeInteger(pityRevision)&&pityRevision>=0&&pityRevision<Number.MAX_SAFE_INTEGER,"WISH_STALE_VERSION");
  const active=new Set([...owners].filter(([,o])=>o.status==="ACTIVE").map(([id])=>id));
  check(active.size===new Set(input.ownedItemIds).size&&input.ownedItemIds.every(id=>active.has(id)),"WISH_OWNER_SNAPSHOT_MISMATCH");
  const plan=preparePlsWish(input,this.entropy()),at=this.clock().toISOString(),id=createCanonicalId<"person_pls_event">(),selfId=scope.selfId;
  const statements:D1PreparedStatement[]=[
   this.db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)").bind(id,key.personId,key.centerId,actor.actorId,"WISH_DRAW",id,-plan.debit,null,at),
   prepareNativeWishPresenceCandidate(this.db,scope,id),
   this.db.prepare("INSERT INTO candidate_person_wish_native_settlements VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(id,selfId,scope.selfVersion,key.policyRevisionId,key.bannerRevisionId,input.banner.familyId,key.expectedCost,key.count,input.balance,plan.balanceAfter,at)
  ];
  for(const outcome of plan.outcomes){
   const item=outcome.item,rev=itemRevisions.get(item.itemId);
   check(rev!==undefined&&rev.revisionId===item.revisionId&&positive(rev.revision),"WISH_ITEM_REVISION_MISSING");
   let eventId:string|null=null;
   if(!outcome.duplicate){
    const owner=owners.get(item.itemId),revision=(owner?.revision??0)+1;
    check(!owner||(owner.status==="REVOKED"&&positive(owner.revision)&&positive(revision)),"WISH_OWNER_SNAPSHOT_MISMATCH");
    if(owner)statements.push(this.db.prepare("UPDATE pinoria_self_item_ownership SET status='ACTIVE',revision=?,provenance='WISH_DRAW',last_actor_user_id=?,last_reason=?,revoked_at=NULL,updated_at=? WHERE self_id=? AND item_id=? AND revision=? AND status='REVOKED'").bind(revision,actor.actorId,"Wish draw",at,selfId,item.itemId,owner.revision));
    else statements.push(this.db.prepare("INSERT INTO pinoria_self_item_ownership VALUES(?,?,'ACTIVE',1,'WISH_DRAW',?,?,?,NULL,?)").bind(selfId,item.itemId,actor.actorId,"Wish draw",at,at));
    eventId=createCanonicalId<"pinoria_self_item_event">();
    statements.push(this.db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,?,?,?,'GRANT','WISH_DRAW',?,?,?,?)").bind(eventId,selfId,item.itemId,revision,actor.actorId,"Wish draw",id,at));
   }
   statements.push(this.db.prepare("INSERT INTO candidate_person_wish_native_outcomes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,outcome.ordinal,item.itemId,rev.revision,item.rarity,outcome.duplicate?1:0,eventId,outcome.pityBefore.since4,outcome.pityBefore.since5,outcome.pityBefore.guarantee?1:0,outcome.pityAfter.since4,outcome.pityAfter.since5,outcome.pityAfter.guarantee?1:0));
  }
  const audit=createAuditEvent(context,"PINORIA_PLS_WISH_DRAW","person_pls_event",id,{personId:key.personId,centerId:key.centerId,selfId,policyRevisionId:key.policyRevisionId,bannerRevisionId:key.bannerRevisionId,count:key.count,debit:plan.debit,sourceType:scope.sourceType,sourceId:scope.sourceId,requestKeyHash:key.requestKeyHash,requestFingerprint:fp,outcomes:plan.outcomes},undefined,at);
  statements.push(
   this.db.prepare("UPDATE pinoria_selfs SET version=version+1,updated_at=? WHERE id=? AND version=? AND status='ACTIVE'").bind(at,selfId,scope.selfVersion),
   this.db.prepare("INSERT INTO candidate_person_wish_pity_transitions VALUES(?,?,?,?,?,'DRAW',?,?,?,?,?,?)").bind(key.personId,key.centerId,input.banner.familyId,pityRevision+1,id,input.pity.since4,input.pity.since5,input.pity.guarantee?1:0,plan.pityAfter.since4,plan.pityAfter.since5,plan.pityAfter.guarantee?1:0),
   new AuditRepository(this.db).prepareAppend(audit),
   this.db.prepare("INSERT INTO candidate_person_wish_native_commits VALUES(?,?,?,?)").bind(id,audit.id,audit.requestId,audit.environment),
   this.db.prepare("INSERT INTO candidate_person_wish_native_requests VALUES(?,?,?)").bind(key.requestKeyHash,fp,id)
  );
  try{await new D1AtomicWriter(this.db).commit(statements)}
  catch(error){const raced=await replay();if(raced)return {...raced,replayed:true};throw error}
  const result=await replay();check(result!==null,"WISH_COMMIT_READBACK_MISSING");return {...result,replayed:false};
 }
}
