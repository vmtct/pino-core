/** PAP-2173 / PNR-APP-HUB — internal scheduled cleanup, no user or public transport. */
import {createRequestContext,type RequestContext} from "../../../app/request-context";
import {createCanonicalId} from "../../../platform/ids/canonical-id";
import {PostAttachmentCleanupService} from "./post-attachment-cleanup-service";
import {R2PostAttachmentStorage} from "../infrastructure/r2/r2-post-attachment-storage";
export const POST_CLEANUP_CRON="*/15 * * * *";
type Cursor={after_id:string|null;lease_token:string|null};
type Storage={deleteAbandoned(id:string):Promise<boolean>};
export async function runPostCleanupPage(ctx:RequestContext,db:D1Database,storage:Storage,bucket:string,clock=()=>new Date()){
 if(ctx.actor!==undefined||!["development","staging"].includes(ctx.environment))throw new Error("Post cleanup requires internal nonproduction context");
 if(!bucket||bucket.length<3||bucket.length>64)throw new Error("Post cleanup bucket identity unavailable");
 const token=createCanonicalId(),at=clock(),now=at.toISOString(),until=new Date(at.getTime()+600000).toISOString();
 await db.prepare("INSERT INTO piner_post_cleanup_cursor(bucket) VALUES(?) ON CONFLICT(bucket) DO NOTHING").bind(bucket).run();
 await db.prepare("UPDATE piner_post_cleanup_cursor SET lease_token=?,lease_until=? WHERE bucket=? AND (lease_token IS NULL OR lease_until<=?)").bind(token,until,bucket,now).run();
 const row=await db.prepare("SELECT after_id,lease_token FROM piner_post_cleanup_cursor WHERE bucket=?").bind(bucket).first<Cursor>();
 if(row?.lease_token!==token)return {status:"busy" as const};
 try{
  const result=await new PostAttachmentCleanupService(db,storage,bucket,clock).sweep(ctx,20,row.after_id);
  // Only the current lease holder may advance the durable cursor.
  const committed=await db.prepare("UPDATE piner_post_cleanup_cursor SET after_id=?,lease_token=NULL,lease_until=NULL WHERE bucket=? AND lease_token=?").bind(result.nextAfterId,bucket,token).run();
  if(committed.meta.changes!==1)throw new Error("Post cleanup lease was superseded");
  return {status:"processed" as const,...result};
 }finally{
  await db.prepare("UPDATE piner_post_cleanup_cursor SET lease_token=NULL,lease_until=NULL WHERE bucket=? AND lease_token=?").bind(bucket,token).run();
 }
}
export async function runScheduledPostCleanup(cron:string,env:Env){
 if(env.APP_ENV!=="staging"||cron!==POST_CLEANUP_CRON)return;
 if(!env.MEMBER_MEDIA||env.MEMBER_MEDIA_BUCKET_IDENTITY!=="pino-member-media-staging")throw new Error("Post cleanup staging binding mismatch");
 const result=await runPostCleanupPage(createRequestContext("staging"),env.DB,new R2PostAttachmentStorage(env.MEMBER_MEDIA),env.MEMBER_MEDIA_BUCKET_IDENTITY);
 // Counts only, never attachment or student IDs, storage keys or bytes.
 if(result.status==="processed"&&result.failed)throw new Error("Post cleanup page contained failed items");
}
