/** PAP-2173 — internal expiry/reconciliation. Never mounted as a user command. */
import type {RequestContext} from "../../../app/request-context";
import {isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";

type Row={id:string;post_id:string;student_id:string|null;center_id:string;bucket:string;object_key:string;state:"RESERVED"|"READY"|"REVOKED";media_asset_id:string|null;version:number;expires_at:string;updated_at:string};
type Parent={version:number;updated_by_user_id:string};
type PurgeStorage={deleteAbandoned(id:string):Promise<void|boolean>};
const GRACE_MS=24*60*60*1000;
export class PostAttachmentCleanupService {
 constructor(private readonly db:D1Database,private readonly storage:PurgeStorage,private readonly bucketIdentity:string,private readonly clock=()=>new Date()){}
 private async row(id:string){return this.db.prepare("SELECT id,post_id,student_id,center_id,bucket,object_key,state,media_asset_id,version,expires_at,updated_at FROM piner_post_attachments WHERE id=?").bind(id).first<Row>();}
 private owns(r:Row|null):r is Row{return r!==null&&isCanonicalId(r.id)&&r.bucket===this.bucketIdentity&&r.object_key==="piner/posts/"+r.id;}
 private system(ctx:RequestContext){if(ctx.actor!==undefined||ctx.environment==="production")throw new Error("Post cleanup requires internal non-production system context");}
 /** Retain last human actor on parent; expiry audit explicitly has system actor. */
 async expire(ctx:RequestContext,id:string):Promise<boolean>{
  this.system(ctx);if(!isCanonicalId(id))return false;
  const r=await this.row(id),now=this.clock().toISOString();
  if(!this.owns(r)||r.state!=="RESERVED"||r.media_asset_id!==null||r.expires_at>now)return false;
  const p=await this.db.prepare("SELECT version,updated_by_user_id FROM piner_post_drafts WHERE id=? AND student_id IS ? AND center_id=?").bind(r.post_id,r.student_id,r.center_id).first<Parent>();
  if(!p||!Number.isSafeInteger(p.version)||p.version>=Number.MAX_SAFE_INTEGER)return false;
  const event=createAuditEvent(ctx,"piner.post.attachment_expired","piner_post_attachment",parseCanonicalId(r.id),{postId:r.post_id,centerId:r.center_id,studentId:r.student_id,postVersion:p.version+1,attachmentVersion:r.version+1,retainedLastHumanActor:true},undefined,now);
  try{
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare("UPDATE piner_post_drafts SET version=version+1,updated_at=?,last_audit_event_id=? WHERE id=? AND student_id IS ? AND center_id=? AND status='DRAFT' AND version=? AND EXISTS(SELECT 1 FROM piner_post_attachments WHERE id=? AND state='RESERVED' AND version=? AND expires_at<=? AND media_asset_id IS NULL)").bind(now,event.id,r.post_id,r.student_id,r.center_id,p.version,r.id,r.version,now),
    this.db.prepare("UPDATE piner_post_attachments SET state='REVOKED',version=version+1,post_version=?,last_audit_event_id=?,updated_at=?,updated_by_user_id=? WHERE id=? AND state='RESERVED' AND version=? AND expires_at<=? AND media_asset_id IS NULL").bind(p.version+1,event.id,now,p.updated_by_user_id,r.id,r.version,now),
    // Guard audit on the exact transition; a stale/no-op batch cannot leave a false success.
    this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN EXISTS(SELECT 1 FROM piner_post_attachments WHERE id=? AND state='REVOKED' AND last_audit_event_id=?) THEN ? ELSE '!' END,?").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,r.id,event.id,JSON.stringify(event.payload),event.schemaVersion)
   ]);
  }catch(error){const current=await this.row(id);if(current?.state!=="RESERVED"||current.version!==r.version)return false;throw error;}
  return true;
 }
 /** Only never-confirmed terminal objects: no canonical asset row, no reusable key.
  * Grace is not a proof that all remote writes finished. Repeat reconciliation on
  * every sweep, including after a successful delete, so late puts stay private and
  * get collected later. Confirm cannot succeed from the terminal DB state.
  * Confirmed/archived assets are deliberately excluded from physical purge.
  */
 async purgeAbandoned(ctx:RequestContext,id:string):Promise<boolean>{
  this.system(ctx);if(!isCanonicalId(id))return false;
  const r=await this.row(id),now=this.clock();
  if(!this.owns(r)||r.state!=="REVOKED"||r.media_asset_id!==null||!Number.isFinite(Date.parse(r.updated_at))||!Number.isFinite(Date.parse(r.expires_at))||now.getTime()-Math.max(Date.parse(r.updated_at),Date.parse(r.expires_at))<GRACE_MS)return false;
  if(await this.db.prepare("SELECT 1 FROM media_assets WHERE bucket=? AND object_key=? LIMIT 1").bind(r.bucket,r.object_key).first())return false;
  const fresh=await this.row(id);
  if(!this.owns(fresh)||fresh.state!=="REVOKED"||fresh.version!==r.version||fresh.media_asset_id!==null)return false;
  if(await this.db.prepare("SELECT 1 FROM media_assets WHERE bucket=? AND object_key=? LIMIT 1").bind(r.bucket,r.object_key).first())return false;
  if(await this.storage.deleteAbandoned(id)===false)return false;
  // Reconciliation audit is separate from metadata transition, and never marks
  // a permanent purge-complete flag (a delayed object put can still occur).
  const event=createAuditEvent(ctx,"piner.post.abandoned_object_cleanup_attempted","piner_post_attachment",parseCanonicalId(id),{postId:r.post_id,centerId:r.center_id,attachmentVersion:r.version},undefined,now.toISOString());
  await new D1AtomicWriter(this.db).commit([new AuditRepository(this.db).prepareAppend(event)]);
  return true;
 }

 /** Bounded internal batch. Cursor is an attachment UUID, null starts a new pass.
  * A completed pass resets to null so late writes and CAS losers are revisited.
  * No public route exposes this method or storage keys.
  */
 async sweep(ctx:RequestContext,limit=20,afterId:string|null=null){
  this.system(ctx);
  if(!Number.isSafeInteger(limit)||limit<1||limit>50||(afterId!==null&&!isCanonicalId(afterId)))throw new Error("Invalid Post cleanup page");
  const at=this.clock(),now=at.toISOString(),cutoff=new Date(at.getTime()-GRACE_MS).toISOString();
  const rows=(await this.db.prepare("SELECT id,state FROM piner_post_attachments WHERE bucket=? AND media_asset_id IS NULL AND (? IS NULL OR id>?) AND ((state='RESERVED' AND expires_at<=?) OR (state='REVOKED' AND updated_at<=? AND expires_at<=?)) ORDER BY id LIMIT ?").bind(this.bucketIdentity,afterId,afterId,now,cutoff,cutoff,limit+1).all<{id:string;state:"RESERVED"|"REVOKED"}>()).results;
  const items=rows.slice(0,limit);
  let expired=0,purged=0,skipped=0,failed=0;
  for(const item of items){
   try{
    if(item.state==="RESERVED"){if(await this.expire(ctx,item.id))expired++;else skipped++;}
    else {if(await this.purgeAbandoned(ctx,item.id))purged++;else skipped++;}
   }catch{failed++;}
  }
  return {examined:items.length,expired,purged,skipped,failed,nextAfterId:rows.length>limit?items.at(-1)!.id:null};
 }

}