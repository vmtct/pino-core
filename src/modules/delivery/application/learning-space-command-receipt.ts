/** PAP-2370: atomic receipt for the existing canonical writer; no new persistence schema. */
import type {RequestContext} from "../../../app/request-context";
import {createCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {LearningSpace,LearningSpaceId} from "../domain/topology";

export type LearningSpaceReplay={centerId:CanonicalId<"center">;idempotencyKeyHash:string;requestFingerprint:string};
type ResultMap={create:LearningSpace;update:LearningSpace;delete:{id:LearningSpaceId;deleted:true}};
const scope="delivery.learning_space.ho_command";
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Learning Space idempotency key was reused for a different command",category:"conflict",httpStatus:409});}
function actor(context:RequestContext,evidence:LearningSpaceReplay):string{
 if(context.actor?.actorType!=="user"||!/[a-f0-9]{64}/.test(evidence.idempotencyKeyHash)||evidence.idempotencyKeyHash.length!==64||!/[a-f0-9]{64}/.test(evidence.requestFingerprint)||evidence.requestFingerprint.length!==64)throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Learning Space command replay evidence",category:"validation",httpStatus:400});
 return context.actor.actorId;
}
export async function readSpaceReceipt<K extends keyof ResultMap>(db:D1Database,context:RequestContext,evidence:LearningSpaceReplay|undefined,operation:K):Promise<ResultMap[K]|null>{
 if(!evidence)return null;
 const actorId=actor(context,evidence);
 const row=await db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(scope,evidence.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();
 if(!row)return null;
 const envelope=JSON.parse(row.result_json) as {actorId:string;centerId:string;operation:string;result:ResultMap[K]};
 if(row.request_fingerprint!==evidence.requestFingerprint||envelope.actorId!==actorId||envelope.centerId!==evidence.centerId||envelope.operation!==operation)conflict();
 return envelope.result;
}
/** Call directly after the conditional audit INSERT; its changes() proves the preceding write succeeded. */
export function spaceReceiptStatements<K extends keyof ResultMap>(db:D1Database,context:RequestContext,evidence:LearningSpaceReplay|undefined,operation:K,result:ResultMap[K],at:string):D1PreparedStatement[]{
 if(!evidence)return [];
 const actorId=actor(context,evidence);
 return [db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1").bind(createCanonicalId<"command_receipt">(),scope,evidence.idempotencyKeyHash,evidence.requestFingerprint,result.id,JSON.stringify({actorId,centerId:evidence.centerId,operation,result}),at)];
}
