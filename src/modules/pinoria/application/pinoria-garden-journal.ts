// PAP-2953 Sky Garden. Private learner journal. The host must resolve current assignments.
import type { RequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { eligibleAvatarWorldLearnerSql, type AvatarWorldSubject } from "./world-avatar-learner-eligibility";

type Proof = {actorId:string; centerId:string; selfId:string} & (
  {surface:"BO";role:"Founder"|"Manager"} | {surface:"TOS";role:"PA";assigned:true}
);
type Discovery = {itemId:string;kind:string;firstAt:number;lastAt:number;receiptCount:number};
function denied(): never {
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Garden journal unavailable",category:"forbidden",httpStatus:403});
}
export async function readGardenJournal(db:D1Database,ctx:RequestContext,s:AvatarWorldSubject,
  authorize:(subject:AvatarWorldSubject)=>Promise<Proof>,seasonId:string|null=null,afterItemId=""){
  const actor=ctx.actor;
  if(actor?.actorType!=="user"||actor.support||!authorize)denied();
  const proof=await authorize(s);
  if(!proof||proof.actorId!==actor.actorId||proof.centerId!==s.centerId||proof.selfId!==s.selfId)denied();
  if(!(proof.surface==="BO"&&["Founder","Manager"].includes(proof.role))&&
     !(proof.surface==="TOS"&&proof.role==="PA"&&proof.assigned===true))denied();
  const result=await db.prepare(`
   WITH eligible AS (${eligibleAvatarWorldLearnerSql}), discoveries AS (
    SELECT j.item_id AS itemId,i.kind AS kind,MIN(j.discovered_ms) AS firstAt,
           MAX(j.discovered_ms) AS lastAt,COUNT(*) AS receiptCount
    FROM pinoria_garden_journal j JOIN pinoria_garden_items i ON i.id=j.item_id
    WHERE j.self_id=? AND j.center_id=? AND (? IS NULL OR j.season_id=?) AND j.item_id>?
    GROUP BY j.item_id,i.kind ORDER BY j.item_id LIMIT 101
   )
   SELECT d.* FROM eligible e LEFT JOIN discoveries d ON 1=1
   WHERE e.scope_count=1 AND e.student_profile_id=? AND e.person_id=? AND e.self_version=? AND e.affiliation_version=?
   ORDER BY d.itemId
  `).bind(s.selfId,s.centerId,s.selfId,s.centerId,seasonId,seasonId,afterItemId,
    s.studentProfileId,s.personId,s.selfVersion,s.affiliationVersion).all<Discovery>();
  if(!result.results.length)denied();
  const rows=result.results.filter(row=>row.itemId!==null);
  return {discoveries:rows.slice(0,100),next:rows.length>100?rows[99]!.itemId:null};
}
