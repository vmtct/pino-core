// PAP-1977 / Epic PAP-1974: Core-only atomic Create+Starter candidate.
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { normalizePinoriaSelfNickname } from "./pinoria-self-nickname";
import { prepareStarterSet } from "./pinoria-self-starter-set";
import type { SelfSetInput } from "./pinoria-self-set-service";

type Input=Omit<SelfSetInput,"selfId"|"mode"|"expectedVersion"|"expectedSelfVersion"|"setItemId"> & {
 personId:CanonicalId<"person">; nickname?:string; setItemId:string; expectedMembershipRevision:number;
};
const scope="SELECT p.id FROM persons p WHERE p.id=? AND (EXISTS(SELECT 1 FROM person_staff_member_links l JOIN workforce_staff_members s ON s.id=l.staff_member_id JOIN access_users u ON u.staff_member_id=s.id JOIN access_role_assignments a ON a.user_id=u.id JOIN access_roles r ON r.id=a.role_id JOIN centers c ON c.id=a.scope_id WHERE l.person_id=p.id AND upper(s.status)='ACTIVE' AND u.status='active' AND a.scope_type='CENTER' AND a.scope_id=? AND a.status='active' AND r.status='active' AND c.status='active' AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)) OR EXISTS(SELECT 1 FROM person_student_profile_links l JOIN student_profiles s ON s.id=l.student_profile_id JOIN student_center_affiliations a ON a.student_profile_id=s.id JOIN centers c ON c.id=a.center_id WHERE l.person_id=p.id AND s.status='ACTIVE' AND a.center_id=? AND c.status='active'))";
function conflict(message:string):never { throw new DomainError({code:ErrorCode.Conflict,category:"conflict",httpStatus:409,message}); }
function invalid():never { throw new DomainError({code:ErrorCode.InvalidInput,category:"validation",httpStatus:400,message:"Invalid Avatar Starter command"}); }
/** Caller must authorize BO surface, self.create and loadout.manage before invoking. */
export async function createSelfWithStarter(db:D1Database,input:Input,clock:()=>Date=()=>new Date()){
 const at=clock().toISOString(), nickname=normalizePinoriaSelfNickname(input.nickname);
 parseCanonicalId<"person">(input.personId);parseCanonicalId<"pinoria_item">(input.setItemId);
 if(!Number.isSafeInteger(input.expectedMembershipRevision)||input.expectedMembershipRevision<1||!input.reason.trim()||input.reason.trim().length>1000||!/^[a-f0-9]{64}$/.test(input.evidence.idempotencyKeyHash)||!/^[a-f0-9]{64}$/.test(input.evidence.requestFingerprint)) invalid();
 const params=[input.personId,input.centerId,at,at,input.centerId] as const;
 if(!await db.prepare(scope).bind(...params).first())throw new DomainError({code:ErrorCode.NotFound,category:"not_found",httpStatus:404,message:"Eligible Person not found"});
 const replay=async()=>{
  const row=await db.prepare("SELECT r.result_json,r.actor_user_id,r.center_id,r.request_fingerprint,s.person_id,s.status FROM pinoria_self_set_command_receipts r JOIN pinoria_selfs s ON s.id=r.self_id WHERE r.command_scope='STARTER_SET' AND r.idempotency_key_hash=?").bind(input.evidence.idempotencyKeyHash).first<{result_json:string;actor_user_id:string;center_id:string;request_fingerprint:string;person_id:string;status:string}>();
  if(!row)return null;
  const result=JSON.parse(row.result_json) as {selfId:string;selfVersion:number;starterSetItemId:string;starterMembershipRevision:number;loadoutVersion:number;equipMode:"PERSONAL_SLOTS";starterOrigin:"CREATE_AVATAR";starterMembers:{itemId:string;slot:string}[]};
  if(row.actor_user_id!==input.actorId||row.center_id!==input.centerId||row.request_fingerprint!==input.evidence.requestFingerprint||row.person_id!==input.personId||row.status!=="ACTIVE"||result.equipMode!=="PERSONAL_SLOTS"||result.starterOrigin!=="CREATE_AVATAR"||result.starterSetItemId!==input.setItemId||result.starterMembershipRevision!==input.expectedMembershipRevision||result.loadoutVersion!==1||result.selfVersion!==2)conflict("Create Starter key or command differs");
  return result;
 };
 const prior=await replay();if(prior)return prior;
 if(await db.prepare("SELECT id FROM pinoria_selfs WHERE person_id=?").bind(input.personId).first())conflict("Person already has a Pinoria Self");
 const selfId=createCanonicalId<"pinoria_self">(clock().valueOf());
 const prepared=await prepareStarterSet(db,{...input,selfId,mode:"STARTER_SET",expectedVersion:0,expectedSelfVersion:1},at,{expectedMembershipRevision:input.expectedMembershipRevision,expectedLoadoutVersion:0},true);
 const create=db.prepare("INSERT INTO pinoria_selfs(id,person_id,nickname,status,created_at,updated_at,version) SELECT ?,id,?,'ACTIVE',?,?,1 FROM ("+scope+")").bind(selfId,nickname,at,at,...params);
 const audit=new AuditRepository(db).prepareAppend(createAuditEvent(input.context,"PINORIA_SELF_CREATED_BY_BO","pinoria_self",selfId,{personId:input.personId},{type:"user",id:input.actorId},at));
 try{await db.batch([create,audit,...prepared.statements]);}catch(error){
  const converged=await replay();if(converged)return converged;
  if(/PINORIA_|constraint/i.test(String(error)))conflict("Avatar or Starter changed; refresh and retry");
  throw error;
 }
 const result=await replay();if(!result)throw Error("Committed Create Starter receipt missing");
 return result;
}
