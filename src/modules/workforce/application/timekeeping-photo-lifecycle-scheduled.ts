import {createRequestContext,type RequestContext} from "../../../app/request-context";
import {createCanonicalId} from "../../../platform/ids/canonical-id";
import type {CameraEvidencePhase} from "./timekeeping-photo-softgate-service";
import {runPhotoLifecyclePage} from "./timekeeping-photo-lifecycle-page";

export const PHOTO_LIFECYCLE_CRON = "*/15 * * * *";
type CursorRow = {pending_after:string|null;object_cursor:string|null;lease_token:string|null};
type PhotoLifecycleEnv = {
 APP_ENV:string;
 DB:D1Database;
 STAFF_DOCUMENTS:R2Bucket;
 STAFF_DOCUMENTS_BUCKET_IDENTITY?:string;
 WORKFORCE_PHOTO_LIFECYCLE_MODE?:string;
};

/** Feature-local candidate; no Worker registration or live activation here. */
export async function runLeasedPhotoLifecyclePage(
 context:RequestContext,db:D1Database,bucket:R2Bucket,phase:CameraEvidencePhase,
 clock=()=>new Date(),limit=20,
){
 if(context.actor!==undefined||!["development","staging"].includes(context.environment))throw new Error("Photo lifecycle requires internal nonproduction context");
 if(phase!=="CHECK_IN"&&phase!=="CHECK_OUT")throw new Error("Invalid photo lifecycle phase");
 if(!Number.isInteger(limit)||limit<1||limit>25)throw new Error("Invalid photo lifecycle page limit");
 const at=clock(),now=at.toISOString(),token=createCanonicalId();
 // Lease outlasts the scheduled Worker wall-time budget; normal completion
 // releases immediately, while an interrupted execution is reclaimable.
 const until=new Date(at.getTime()+30*60_000).toISOString();
 await db.prepare("INSERT INTO workforce_photo_lifecycle_cursor(phase) VALUES(?) ON CONFLICT(phase) DO NOTHING").bind(phase).run();
 const acquired=await db.prepare("UPDATE workforce_photo_lifecycle_cursor SET lease_token=?,lease_until=? WHERE phase=? AND (lease_token IS NULL OR lease_until<=?)").bind(token,until,phase,now).run();
 if(acquired.meta.changes!==1)return {status:"busy" as const};
 try{
  const row=await db.prepare("SELECT pending_after,object_cursor,lease_token FROM workforce_photo_lifecycle_cursor WHERE phase=?").bind(phase).first<CursorRow>();
  if(row?.lease_token!==token)throw new Error("Photo lifecycle lease unavailable");
  const result=await runPhotoLifecyclePage(context,db,bucket,phase,{pendingAfter:row.pending_after,objectCursor:row.object_cursor},limit,()=>at);
  const advanced=await db.prepare("UPDATE workforce_photo_lifecycle_cursor SET pending_after=?,object_cursor=?,lease_token=NULL,lease_until=NULL WHERE phase=? AND lease_token=?").bind(result.next.pendingAfter,result.next.objectCursor,phase,token).run();
  if(advanced.meta.changes!==1)throw new Error("Photo lifecycle lease superseded");
  return {status:"processed" as const,retention:result.retention,orphan:result.orphan};
 }finally{
  await db.prepare("UPDATE workforce_photo_lifecycle_cursor SET lease_token=NULL,lease_until=NULL WHERE phase=? AND lease_token=?").bind(phase,token).run();
 }
}

export async function runScheduledPhotoLifecycle(cron:string,env:PhotoLifecycleEnv){
 if(env.APP_ENV!=="staging"||cron!==PHOTO_LIFECYCLE_CRON)return;
 if(env.WORKFORCE_PHOTO_LIFECYCLE_MODE===undefined||env.WORKFORCE_PHOTO_LIFECYCLE_MODE==="OFF")return;
 if(env.WORKFORCE_PHOTO_LIFECYCLE_MODE!=="ON")throw new Error("Unknown photo lifecycle mode");
 if(!env.STAFF_DOCUMENTS||env.STAFF_DOCUMENTS_BUCKET_IDENTITY!=="pino-staff-documents-staging")throw new Error("Photo lifecycle staging binding mismatch");
 const ctx=createRequestContext("staging");
 const results=[];
 for(const phase of ["CHECK_IN","CHECK_OUT"] as const){
  results.push(await runLeasedPhotoLifecyclePage(ctx,env.DB,env.STAFF_DOCUMENTS,phase));
 }
 if(results.some(result=>result.status==="processed"&&(result.retention.retry>0||result.orphan.retry>0)))throw new Error("Photo lifecycle page contained retryable items");
}
