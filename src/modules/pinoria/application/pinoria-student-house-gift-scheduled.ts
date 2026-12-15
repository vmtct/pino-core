/** PAP-2768 / PAP-650 — fast-path exact Visit and durable recovery.
 * Both use the same canonical CAS transaction. No new cron, queue, credentials,
 * direct D1 data patch or Production mutation. */
import {createRequestContext} from "../../../app/request-context";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import {createStudentHouseGiftRuntime} from "./pinoria-student-house-gift-runtime";

type GiftWorkerEnv=Pick<Env,"APP_ENV"|"DB"|"MEDIA">;
export const STUDENT_HOUSE_GIFT_RECOVERY_CRON="*/15 * * * *";
export async function runAcceptedStudentHouseGift(env:GiftWorkerEnv,visitId:CanonicalId<"student_visit">):Promise<void>{
 if(env.APP_ENV!=="staging"&&env.APP_ENV!=="development")return;
 const result=await createStudentHouseGiftRuntime(env).runPending(createRequestContext(env.APP_ENV),1,visitId);
 // waitUntil failure is observable but never rewrites the accepted receipt.
 // The job remains PENDING on transient fault for the durable recovery scan.
 if(result.some(r=>r.result==="RETRY"))throw new Error("Student House Gift fast-path retained pending work");
}
export async function runScheduledStudentHouseGiftRecovery(cron:string,env:GiftWorkerEnv):Promise<void>{
 if(env.APP_ENV!=="staging"||cron!==STUDENT_HOUSE_GIFT_RECOVERY_CRON)return;
 const result=await createStudentHouseGiftRuntime(env).runPending(createRequestContext("staging"),4);
 if(result.some(r=>r.result==="RETRY"))throw new Error("Student House Gift recovery retained pending work");
}
