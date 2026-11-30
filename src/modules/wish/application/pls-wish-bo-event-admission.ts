// PAP-2092 / PNR-WISH. Private BO admission candidate, not a mounted route or role grant.
import type {RequestContext} from "../../../app/request-context";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {PlsWishEventReadRepository} from "./pls-wish-event-read-repository";
import {PinoriaPlsLedgerService} from "../../pinoria/application/pinoria-pls-ledger-service";
import type {PlsWishAtomicReversalRepository,PlsWishReverseKey} from "./pls-wish-atomic-reversal-repository";
import type {PlsWishReversalSnapshotLoader} from "./pls-wish-reversal-snapshot-loader";
const deny=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish BO access denied",category:"forbidden",httpStatus:403});
const absent=()=>new DomainError({code:ErrorCode.NotFound,message:"Wish record unavailable in selected Center",category:"not_found",httpStatus:404});
const invalid=()=>new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Wish BO scope",category:"validation",httpStatus:400});
function id<K extends string>(v:string){try{return parseCanonicalId<K>(v);}catch{throw invalid();}}
// Only known business conflicts cross the transport as 409; corruption remains 500.
const reversalConflicts=new Set(["WISH_REVERSAL_SCOPE_CONFLICT","WISH_ALREADY_REVERSED","WISH_REVERSAL_PITY_DEPENDENCY","WISH_REVERSAL_OWNERSHIP_DEPENDENCY","WISH_REPLAY_CONFLICT","WISH_REVERSE_SCOPE","WISH_REVERSE_PITY_DEPENDENCY","WISH_REVERSE_OWNERSHIP_DEPENDENCY","WISH_REVERSE_LOADOUT_DEPENDENCY","WISH_REVERSE_LATER_OUTCOME","WISH_NATIVE_REVERSE_DUPLICATE","WISH_NATIVE_REVERSE_SCOPE","WISH_NATIVE_REVERSE_SOURCE_CHANGED","WISH_NATIVE_REVERSE_ACL_CHANGED","WISH_NATIVE_REVERSE_PITY_DEPENDENCY","WISH_NATIVE_REVERSE_OWNERSHIP_DEPENDENCY","WISH_NATIVE_REVERSE_LOADOUT_DEPENDENCY","WISH_NATIVE_REVERSE_LATER_OUTCOME"]);
export function wishReversalConflict(error:unknown){
 if(!(error instanceof Error))return false;
 const message=error.message;
 if(reversalConflicts.has(message))return true;
 const sqlite=/^(?:D1_ERROR: )?(WISH_(?:NATIVE_)?REVERSE_[A-Z_]+)(?:: SQLITE_CONSTRAINT(?:_TRIGGER| \(extended: SQLITE_CONSTRAINT_TRIGGER\))?)?$/.exec(message);
 return !!sqlite&&reversalConflicts.has(sqlite[1]!);
}
type ListOptions=Omit<Parameters<PlsWishEventReadRepository["list"]>[1],"currentAffiliationOnly">;
export class PlsWishBoEventAdmission{
 constructor(private readonly db:D1Database,private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">,private readonly read:PlsWishEventReadRepository,private readonly reverse:PlsWishAtomicReversalRepository,private readonly loader:PlsWishReversalSnapshotLoader){}
 private async admit(c:RequestContext,p:AccessPrincipal,selectedCenter:string,mutate=false){
  if((c.environment!=="staging"&&c.environment!=="development")||c.actor?.actorType!=="user"||c.actor.actorId!==p.userId||c.actor.support||p.externalProvider==="support"||p.externalProvider==="staff_pin")throw deny();
  const centerId=id<"center">(selectedCenter);
  await this.access.authorizeSurface(p,"BO",{centerId});
  await this.access.authorize(p,"pinoria.wish_event.view",{centerId});
  if(mutate)await this.access.authorize(p,"pinoria.wish_event.invalidate",{centerId});
  const active=await this.db.prepare("SELECT 1 AS present FROM centers WHERE id=? AND status='active'").bind(centerId).first();
  if(!active)throw absent();
  return centerId;
 }
 private async eligible(centerId:string,eventId:string){
  const match=await this.db.prepare(`SELECT s.debit_id FROM pinoria_pls_wish_settlements s
   JOIN pinoria_pls_wish_settlement_commits done ON done.debit_id=s.debit_id
   JOIN student_profile_identity_view st ON st.id=s.student_profile_id AND st.status='ACTIVE'
   JOIN student_center_affiliations a ON a.student_profile_id=st.id AND a.center_id=s.center_id
   JOIN centers ce ON ce.id=a.center_id AND ce.status='active'
   WHERE s.center_id=? AND s.debit_id=?`).bind(centerId,eventId).first();
  if(!match)throw absent();
 }
 async economyMode(c:RequestContext,p:AccessPrincipal,selectedCenter:string){
  const centerId=await this.admit(c,p,selectedCenter);
  return {centerId,...await new PinoriaPlsLedgerService(this.db).cutoverState()};
 }
 async list(c:RequestContext,p:AccessPrincipal,selectedCenter:string,options:ListOptions){
  const centerId=await this.admit(c,p,selectedCenter);
  if(!Number.isSafeInteger(options.limit)||options.limit<1||options.limit>100)throw invalid();
  if(options.learnerId!==undefined)id<"student_profile">(options.learnerId);
  if(options.before){id<"pinoria_wish_debit">(options.before.eventId);if(!Number.isFinite(Date.parse(options.before.createdAt))||new Date(options.before.createdAt).toISOString()!==options.before.createdAt)throw invalid();}
  return this.read.displayList(centerId,{...options,currentAffiliationOnly:true});
 }
 async detail(c:RequestContext,p:AccessPrincipal,selectedCenter:string,event:string){
  const centerId=await this.admit(c,p,selectedCenter),eventId=id<"pinoria_wish_debit">(event);
  await this.eligible(centerId,eventId);
  const detail=await this.read.displayDetail(centerId,eventId);if(!detail)throw absent();return detail;
 }
 async invalidate(c:RequestContext,p:AccessPrincipal,key:PlsWishReverseKey){
  const centerId=await this.admit(c,p,key.centerId,true),eventId=id<"pinoria_wish_debit">(key.eventId);
  if(!/^[0-9a-f]{64}$/.test(key.requestKeyHash)||typeof key.reason!=="string"||!key.reason.trim()||key.reason.trim().length>1000)throw invalid();
  // Recheck original immutable event Center and current affiliation before ANY replay.
  await this.eligible(centerId,eventId);
  const receipt=await this.reverse.reverse(c,{...key,centerId,eventId,reason:key.reason.trim()},()=>this.loader.load(eventId,centerId)).catch((error:unknown)=>{if(wishReversalConflict(error))throw new DomainError({code:ErrorCode.Conflict,message:"Wish Event changed or has dependent activity",category:"conflict",httpStatus:409});throw error;});
  const readback=await this.detail(c,p,centerId,eventId);
  if(readback.status!=="INVALIDATED"||readback.reversedBy!==p.userId||readback.reversalReason!==key.reason.trim()||receipt.eventId!==eventId||receipt.refund!==readback.spent)throw new Error("WISH_REVERSE_READBACK_MISMATCH");
  return {receipt,readback};
 }
}
