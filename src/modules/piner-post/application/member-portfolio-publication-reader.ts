/** PAP-2388/PAP-2391: unmounted scoped publication reader.
 * The injected scope loader MUST validate the current real session and live eligibility
 * each time. This service does not establish member authority or deliver media bytes.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import type {AfterschoolScopeCandidate} from "./member-portfolio-scope-candidate";
import type {MyTimePortfolioPersonScope} from "../../identity/application/mytime-portfolio-person-session-scope";
import {stablePortfolioPublicationCandidate,type PublicationFacts} from "./member-portfolio-publication-candidate";
import {stablePublicationMediaPin} from "./member-portfolio-publication-media-candidate";
import type {VerifiedPostImage} from "./post-image-integrity";
type Scope=AfterschoolScopeCandidate|MyTimePortfolioPersonScope;
type MediaRequest=Parameters<typeof stablePublicationMediaPin>[0];
type MediaSnapshot=Parameters<typeof stablePublicationMediaPin>[2];
type PinnedStorage={readPinned(id:string,expected:VerifiedPostImage,pin:{etag:string;version:string}):Promise<ArrayBuffer>};
type ScopeLoader=()=>Promise<Scope|null>;
type AfterschoolScopeLoader=()=>Promise<AfterschoolScopeCandidate|null>;
type MyTimeScopeLoader=()=>Promise<MyTimePortfolioPersonScope|null>;
export type PortfolioPageCursor=Readonly<{postId:string;occurredAt:string;editorialVersion:number}>;
type PageKey=Readonly<{post_id:string;occurred_at:string;editorial_version:number}>;
const PAGE_SCOPE=" FROM piner_post_current_publication WHERE subject_person_id=? AND student_id IS ? AND program_key=?";
function validInstant(value:string){
 return typeof value==="string"&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
}
function validCursor(cursor:PortfolioPageCursor){
 return isCanonicalId(cursor.postId)&&validInstant(cursor.occurredAt)&&Number.isSafeInteger(cursor.editorialVersion)&&cursor.editorialVersion>=2;
}
function pageCursor(key:PageKey):PortfolioPageCursor{
 return {postId:key.post_id,occurredAt:key.occurred_at,editorialVersion:key.editorial_version};
}
function precedes(a:PortfolioPageCursor,b:PortfolioPageCursor){
 return a.occurredAt>b.occurredAt||(a.occurredAt===b.occurredAt&&a.postId>b.postId);
}
function sameScope(a:Scope,b:Scope){
 return a.programKey===b.programKey&&a.personId===b.personId&&
 (a.programKey==="AFTERSCHOOL"?b.programKey==="AFTERSCHOOL"&&a.studentId===b.studentId:b.programKey==="MYTIME");
}

type Row={
 post_id:string;subject_person_id:string;student_id:string|null;center_id:string;program_key:string;
 submitted_version:number;editorial_version:number;caption:string;occurred_at:string;media_order_json:string;
 position:number;source_position:number;attachment_id:string;attachment_version:number;media_asset_id:string;
 source_attachment_id:string;source_attachment_version:number;source_asset_id:string;
 attachment_state:string;bucket:string;object_key:string;mime_type:string;byte_size:number;checksum_sha256:string;
 storage_etag:string;storage_version:string;provider:string;delivery_class:string;asset_status:string;
 asset_bucket:string;asset_object_key:string;asset_mime_type:string;asset_byte_size:number;asset_checksum_sha256:string;
};
const SQL=`SELECT p.*,e.media_order_json,m.position,m.source_position,m.attachment_id,m.attachment_version,m.media_asset_id,
 s.attachment_id source_attachment_id,s.attachment_version source_attachment_version,s.media_asset_id source_asset_id,
 a.state attachment_state,a.bucket,a.object_key,a.mime_type,a.byte_size,a.checksum_sha256,a.storage_etag,a.storage_version,
 z.provider,z.delivery_class,z.status asset_status,z.bucket asset_bucket,z.object_key asset_object_key,
 z.mime_type asset_mime_type,z.byte_size asset_byte_size,z.checksum_sha256 asset_checksum_sha256
 FROM piner_post_current_publication p
 JOIN piner_post_editorial_events e ON e.post_id=p.post_id AND e.editorial_version=p.editorial_version AND e.submitted_version=p.submitted_version
 JOIN piner_post_publication_media m ON m.post_id=p.post_id AND m.editorial_version=p.editorial_version AND m.submitted_version=p.submitted_version
 JOIN piner_post_submission_media s ON s.post_id=m.post_id AND s.submitted_version=m.submitted_version AND s.position=m.source_position
 JOIN piner_post_attachments a ON a.id=m.attachment_id AND a.post_id=p.post_id AND a.center_id=p.center_id
   AND a.student_id IS p.student_id AND a.version=m.attachment_version AND a.media_asset_id=m.media_asset_id AND a.state='READY'
 JOIN media_assets z ON z.id=a.media_asset_id AND z.status='ready' AND z.provider='r2' AND z.delivery_class='PROTECTED_MEMBER'
   AND z.bucket=a.bucket AND z.object_key=a.object_key AND z.mime_type=a.mime_type AND z.byte_size=a.byte_size AND z.checksum_sha256=a.checksum_sha256
 WHERE p.post_id=? AND p.subject_person_id=? AND p.student_id IS ? AND p.program_key=?
 ORDER BY m.position LIMIT 6`;
function bindable(scope:Scope,postId:string){
 return [postId,scope.personId].every(isCanonicalId)&&
 (scope.programKey==="AFTERSCHOOL"?isCanonicalId(scope.studentId):scope.programKey==="MYTIME");
}
function snapshot(rows:Row[]):PublicationFacts|null{
 const r=rows[0];if(!r||rows.length>5)return null;
 let order:unknown;
 try{order=JSON.parse(r.media_order_json);}catch{return null;}
 if(!Array.isArray(order)||order.length!==rows.length||!rows.every((m,i)=>m.attachment_id===order[i]))return null;
 const header=(m:Row)=>JSON.stringify([m.post_id,m.subject_person_id,m.student_id,m.center_id,m.program_key,m.submitted_version,m.editorial_version,m.caption,m.occurred_at,m.media_order_json]);
 if(rows.some(m=>header(m)!==header(r)))return null;
 return {postId:r.post_id,personId:r.subject_person_id,studentId:r.student_id,centerId:r.center_id,programKey:r.program_key,
 submittedVersion:r.submitted_version,editorialVersion:r.editorial_version,caption:r.caption,occurredAt:r.occurred_at,
 media:rows.map(m=>({postId:m.post_id,editorialVersion:m.editorial_version,submittedVersion:m.submitted_version,
 position:m.position,sourcePosition:m.source_position,attachmentId:m.attachment_id,attachmentVersion:m.attachment_version,
 assetId:m.media_asset_id,sourceAttachmentId:m.source_attachment_id,sourceAttachmentVersion:m.source_attachment_version,sourceAssetId:m.source_asset_id}))};
}
export class MemberPortfolioPublicationReader{
 constructor(private readonly db:D1Database){}
 private async loadRows(scope:Scope,postId:string):Promise<Row[]>{
  if(!bindable(scope,postId))return [];
  return (await this.db.prepare(SQL).bind(postId,scope.personId,scope.programKey==="AFTERSCHOOL"?scope.studentId:null,scope.programKey).all<Row>()).results;
 }
 private async load(scope:Scope,postId:string){
  const result=snapshot(await this.loadRows(scope,postId));return result?.postId===postId?result:null;
 }

 private async pageKeys(scope:Scope,limit:number,cursor:PortfolioPageCursor|null){
  if(!isCanonicalId(scope.personId)||(scope.programKey==="AFTERSCHOOL"?!isCanonicalId(scope.studentId):scope.programKey!=="MYTIME"))return null;
  const fields="SELECT post_id,occurred_at,editorial_version";
  const bind=[scope.personId,scope.programKey==="AFTERSCHOOL"?scope.studentId:null,scope.programKey];
  if(cursor){
   const anchor=await this.db.prepare(fields+PAGE_SCOPE+" AND post_id=? AND occurred_at=? AND editorial_version=?")
    .bind(...bind,cursor.postId,cursor.occurredAt,cursor.editorialVersion).first<PageKey>();
   if(!anchor||JSON.stringify(pageCursor(anchor))!==JSON.stringify(cursor))return null;
  }
  const keys=(await this.db.prepare(fields+PAGE_SCOPE+(cursor?" AND (occurred_at<? OR (occurred_at=? AND post_id<?))":"")+" ORDER BY occurred_at DESC,post_id DESC LIMIT ?")
   .bind(...bind,...(cursor?[cursor.occurredAt,cursor.occurredAt,cursor.postId]:[]),limit+1).all<PageKey>()).results.map(pageCursor);
  if(keys.length>limit+1||new Set(keys.map(k=>k.postId)).size!==keys.length||
   keys.some((k,i)=>!validCursor(k)||(i>0&&!precedes(keys[i-1]!,k))||(cursor!==null&&!precedes(cursor,k))))return null;
  return keys;
 }
 private async pageFacts(scope:Scope,keys:readonly PortfolioPageCursor[]){
  const facts:PublicationFacts[]=[];
  for(const key of keys){
   const value=await this.load(scope,key.postId);
   if(!value||value.occurredAt!==key.occurredAt||value.editorialVersion!==key.editorialVersion)return null;
   facts.push(value);
  }
  return facts;
 }
 /** Unmounted list projection; cursor never confers identity or authority. */
 async listAfterschool(loadFreshScope:AfterschoolScopeLoader,limit=10,cursor:PortfolioPageCursor|null=null){
  return this.list("AFTERSCHOOL",loadFreshScope,limit,cursor);
 }
 async listMyTime(loadFreshScope:MyTimeScopeLoader,limit=10,cursor:PortfolioPageCursor|null=null){
  return this.list("MYTIME",loadFreshScope,limit,cursor);
 }
 private async list(program:Scope["programKey"],loadFreshScope:ScopeLoader,limit:number,cursor:PortfolioPageCursor|null){
  if(!Number.isSafeInteger(limit)||limit<1||limit>10||(cursor!==null&&!validCursor(cursor)))return null;
  const boundCursor=cursor===null?null:Object.freeze({postId:cursor.postId,occurredAt:cursor.occurredAt,editorialVersion:cursor.editorialVersion});
  const first=await loadFreshScope();if(!first||first.programKey!==program)return null;
  const beforeScope=Object.freeze({...first});
  const beforeKeys=await this.pageKeys(beforeScope,limit,boundCursor);if(!beforeKeys)return null;
  const before=await this.pageFacts(beforeScope,beforeKeys.slice(0,limit));if(!before)return null;
  const second=await loadFreshScope();if(!second)return null;
  const afterScope=Object.freeze({...second});
  if(!sameScope(beforeScope,afterScope))return null;
  const afterKeys=await this.pageKeys(afterScope,limit,boundCursor);
  if(!afterKeys||JSON.stringify(beforeKeys)!==JSON.stringify(afterKeys))return null;
  const after=await this.pageFacts(afterScope,afterKeys.slice(0,limit));if(!after)return null;
  const items=after.map((value,i)=>stablePortfolioPublicationCandidate(beforeScope,before[i]??null,afterScope,value));
  if(items.some(item=>item===null))return null;
  const nextCursor=afterKeys.length>limit?Object.freeze({...afterKeys[limit-1]!}):null;
  return Object.freeze({items:Object.freeze(items),nextCursor});
 }
 private async mediaSnapshot(request:MediaRequest,loadFreshScope:ScopeLoader):Promise<MediaSnapshot|null>{
  const scope=await loadFreshScope();if(!scope)return null;
  const bound=Object.freeze({...scope}),rows=await this.loadRows(bound,request.postId),publication=snapshot(rows);
  if(!publication)return null;
  const selected=rows.filter(r=>r.attachment_id===request.attachmentId),r=selected[0];
  if(selected.length!==1||!r)return null;
  return {scope:bound,publication,pin:{postId:r.post_id,personId:r.subject_person_id,centerId:r.center_id,studentId:r.student_id,
   programKey:r.program_key,editorialVersion:r.editorial_version,submittedVersion:r.submitted_version,position:r.position,sourcePosition:r.source_position,
   attachmentId:r.attachment_id,attachmentVersion:r.attachment_version,assetId:r.media_asset_id,attachmentState:r.attachment_state,
   bucket:r.bucket,objectKey:r.object_key,mimeType:r.mime_type,byteSize:r.byte_size,checksumSha256:r.checksum_sha256,
   storageEtag:r.storage_etag,storageVersion:r.storage_version,provider:r.provider,deliveryClass:r.delivery_class,assetStatus:r.asset_status,
   assetBucket:r.asset_bucket,assetObjectKey:r.asset_object_key,assetMimeType:r.asset_mime_type,assetByteSize:r.asset_byte_size,assetChecksumSha256:r.asset_checksum_sha256}};
 }
 /** Server-only, unmounted composition. Storage must be the existing pinned-byte verifier. */
 async readMedia(request:MediaRequest,loadFreshScope:ScopeLoader,storage:PinnedStorage,expectedBucket:string){
  const bound=Object.freeze({...request});
  if(!isCanonicalId(bound.postId)||!isCanonicalId(bound.attachmentId)||!Number.isSafeInteger(bound.editorialVersion)||bound.editorialVersion<2)return null;
  const before=await this.mediaSnapshot(bound,loadFreshScope);if(!before)return null;
  const proof=stablePublicationMediaPin(bound,expectedBucket,before,before);if(!proof)return null;
  const bytes=await storage.readPinned(proof.attachmentId,proof.expected,proof.pin);
  if(bytes.byteLength!==proof.expected.byteSize)return null;
  const after=await this.mediaSnapshot(bound,loadFreshScope);if(!after)return null;
  const final=stablePublicationMediaPin(bound,expectedBucket,before,after);if(!final)return null;
  return {bytes,mimeType:final.expected.mimeType};
 }
 async read(postId:string,loadFreshScope:ScopeLoader){
  if(!isCanonicalId(postId))return null;
  const first=await loadFreshScope();if(!first)return null;
  const beforeScope=Object.freeze({...first});
  const before=await this.load(beforeScope,postId);if(!before)return null;
  const second=await loadFreshScope();if(!second)return null;
  const afterScope=Object.freeze({...second});
  if(!sameScope(beforeScope,afterScope))return null;
  const after=await this.load(afterScope,postId);
  return stablePortfolioPublicationCandidate(beforeScope,before,afterScope,after);
 }
}