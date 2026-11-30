import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
const idPattern="[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const keyPattern=new RegExp("^timekeeping-checkin/("+idPattern+")/("+idPattern+")/("+idPattern+")/("+idPattern+")\\.(jpg|webp)$");
const graceMs=86400000;
type Claim={etag:string;sha256:string;uploaded_at:string;deleted_at:string|null};
/** Internal exact-key reconciler; never deletes unknown legacy keys or registered evidence. */
export class WorkforcePhotoOrphanService {
 constructor(private readonly db:D1Database,private readonly bucket:R2Bucket,private readonly clock:()=>Date=()=>new Date()){}
 async reconcile(context:RequestContext,key:string):Promise<"SKIPPED"|"DELETED"|"RETRY">{
  const parts=keyPattern.exec(key);if(!parts)return "SKIPPED";
  const [,center,staff,session,photo]=parts;
  const now=this.clock().toISOString();
  const read=()=>this.db.prepare("SELECT etag,sha256,uploaded_at,deleted_at FROM workforce_checkin_photo_orphan_claims WHERE object_key=?").bind(key).first<Claim>();
  try{
   let claim=await read();
   if(claim?.deleted_at)return "SKIPPED";
   const object=await this.bucket.head(key);
   if(!claim){
    if(!object||object.customMetadata?.photoProtocol!=="pap1430-v1"||!(/^[0-9a-f]{64}$/.test(object.customMetadata.sha256??""))||!object.etag||Date.parse(now)-object.uploaded.getTime()<graceMs)return "SKIPPED";
    const hash=object.customMetadata.sha256;
    await this.db.prepare("INSERT INTO workforce_checkin_photo_orphan_claims(object_key,photo_id,session_id,center_id,staff_member_id,etag,sha256,uploaded_at,claimed_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_timekeeping_sessions WHERE id=? AND center_id=? AND staff_member_id=?) AND NOT EXISTS(SELECT 1 FROM workforce_checkin_photo_evidence WHERE object_key=? OR id=?) ON CONFLICT(object_key) DO NOTHING").bind(key,photo,session,center,staff,object.etag,hash,object.uploaded.toISOString(),now,session,center,staff,key,photo).run();
    claim=await read();if(!claim||claim.deleted_at)return "SKIPPED";
   }
   // The permanent D1 claim fences a later receipt insert. Never delete a replaced object.
   const current=await this.bucket.head(key);
   if(current){
    if(current.etag!==claim.etag||current.customMetadata?.sha256!==claim.sha256||current.customMetadata.photoProtocol!=="pap1430-v1"||current.uploaded.toISOString()!==claim.uploaded_at)return "RETRY";
    await this.bucket.delete(key);
   }
   if(await this.bucket.head(key))return "RETRY";
   const event=createAuditEvent(context,"WORKFORCE_CHECKIN_PHOTO_ORPHAN_DELETED","workforce_checkin_photo_orphan_claim",parseCanonicalId(photo!),{sessionId:session,centerId:center,staffMemberId:staff},{type:"system",id:null},now);
   const result=await this.db.batch([
    this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_checkin_photo_orphan_claims WHERE object_key=? AND deleted_at IS NULL)").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,key),
    this.db.prepare("UPDATE workforce_checkin_photo_orphan_claims SET deleted_at=? WHERE object_key=? AND deleted_at IS NULL").bind(now,key)
   ]);
   return result[1]?.meta.changes===1?"DELETED":"SKIPPED";
  }catch{return "RETRY"}
 }
}
