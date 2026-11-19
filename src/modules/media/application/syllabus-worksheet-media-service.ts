import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { ProtectedMemberMediaIngestStorage } from "./protected-member-media-ingest-storage";
import type { ProtectedMemberMediaStorage } from "./protected-member-media-storage";
import { MediaAssetService } from "./media-asset-service";

export const SYLLABUS_WORKSHEET_MIME_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"] as const;
type WorksheetMimeType = typeof SYLLABUS_WORKSHEET_MIME_TYPES[number];

type MediaRow = { id:string; mime_type:string; byte_size:number|null; created_at:string; file_name:string|null; path_program_id:string|null; };
type ReceiptRow = { request_fingerprint:string; result_json:string; };
const INGEST_SCOPE="syllabus.worksheet-media.ingest";

export type SyllabusWorksheetMediaSummary = {
  mediaAssetId:CanonicalId<"media_asset">;
  mimeType:WorksheetMimeType;
  byteSize:number|null;
  createdAt:string;
  fileName:string|null;
  pathProgramId:CanonicalId<"path_program">|null;
};

export type SyllabusWorksheetMediaUpload = SyllabusWorksheetMediaSummary & { fileName:string };
export type SyllabusWorksheetMediaPreview = SyllabusWorksheetMediaSummary & { bytes:ArrayBuffer };

export class SyllabusWorksheetMediaService {
  private readonly assets: MediaAssetService;

  constructor(
    private readonly db:D1Database,
    private readonly ingestStorage:ProtectedMemberMediaIngestStorage|null,
    private readonly readStorage:ProtectedMemberMediaStorage|null,
    private readonly bucketIdentity:string|null,
    private readonly clock:()=>Date=()=>new Date(),
  ) { this.assets = new MediaAssetService(db); }

  async listSelectable(limit=100,pathProgramId:CanonicalId<"path_program">|null=null):Promise<SyllabusWorksheetMediaSummary[]> {
    const bucket=this.requireBucket();
    const bounded=Math.min(Math.max(Math.trunc(limit),1),100);
    const rows=(await this.db.prepare(`SELECT m.id,m.mime_type,m.byte_size,m.created_at,json_extract(r.result_json,'$.fileName') file_name,json_extract(r.result_json,'$.pathProgramId') path_program_id FROM media_assets m LEFT JOIN command_receipts r ON r.subject_id=m.id AND r.command_scope='syllabus.worksheet-media.ingest' WHERE m.bucket=? AND substr(m.object_key,1,12)<>'piner/posts/' AND m.status='ready' AND m.delivery_class='PROTECTED_MEMBER' AND m.mime_type IN ('application/pdf','image/png','image/jpeg','image/webp') AND (? IS NULL OR json_extract(r.result_json,'$.pathProgramId')=?) AND NOT EXISTS(SELECT 1 FROM practice_media_bindings pmb WHERE pmb.media_asset_id=m.id) ORDER BY m.created_at DESC,m.id DESC LIMIT ?`).bind(bucket,pathProgramId,pathProgramId,bounded).all<MediaRow>()).results;
    return rows.map(row=>summary(row));
  }

  async ingest(context:RequestContext,actorUserId:CanonicalId<"access_user">,input:{fileName:string;mimeType:string;bytes:ArrayBuffer;idempotencyKey:string;pathProgramId?:CanonicalId<"path_program">|null}):Promise<SyllabusWorksheetMediaUpload> {
    const storage=this.ingestStorage,bucket=this.requireBucket();
    if(!storage)dependency("Protected worksheet media ingest is not configured");
    const fileName=input.fileName.trim(),key=input.idempotencyKey.trim();
    if(!fileName||input.bytes.byteLength<1)invalid("Worksheet media file is empty or unnamed");
    if(!key)invalid("Idempotency key is required");
    if(!(SYLLABUS_WORKSHEET_MIME_TYPES as readonly string[]).includes(input.mimeType))invalid("Worksheet media type is not supported");
    const mimeType=input.mimeType as WorksheetMimeType,pathProgramId=input.pathProgramId??null;
    const keyHash=await sha256Text(key),contentHash=await sha256Bytes(input.bytes);
    const fingerprint=await sha256Text(JSON.stringify({actorUserId,fileName,mimeType,byteSize:input.bytes.byteLength,contentHash,pathProgramId}));
    const extension=mimeType==="application/pdf"?"pdf":mimeType==="image/jpeg"?"jpg":mimeType.split("/")[1]!;
    const objectKey=`syllabus/f1/${keyHash}-${fingerprint}.${extension}`;
    const replay=await this.replay(keyHash,fingerprint);
    if(replay)return replay;
    try{await storage.put({objectKey,body:input.bytes,mimeType});}catch(cause){dependency("Protected worksheet media storage is unavailable",cause);}
    const id=createCanonicalId<"media_asset">(),at=this.clock().toISOString();
    const audit=createAuditEvent(context,"SYLLABUS_WORKSHEET_MEDIA_INGESTED","media_asset",id,{mimeType,byteSize:input.bytes.byteLength,pathProgramId},{type:"user",id:actorUserId},at);
    try{
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,width,height,alt_text,checksum_sha256,status,delivery_class,created_at,updated_at,archived_at) VALUES(?,'r2',?,?,?,?,NULL,NULL,NULL,?,'ready','PROTECTED_MEMBER',?,?,NULL)`).bind(id,bucket,objectKey,mimeType,input.bytes.byteLength,contentHash,at,at),
        this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),INGEST_SCOPE,keyHash,fingerprint,id,JSON.stringify({mediaAssetId:id,fileName,mimeType,byteSize:input.bytes.byteLength,createdAt:at,pathProgramId}),at),
        new AuditRepository(this.db).prepareAppend(audit),
      ]);
    }catch(cause){
      const concurrent=await this.replay(keyHash,fingerprint);if(concurrent)return concurrent;
      if(String(cause).includes("command_receipts"))conflict("Idempotency key was already used for different worksheet media");
      dependency("Worksheet media metadata could not be persisted",cause);
    }
    return{mediaAssetId:id,mimeType,byteSize:input.bytes.byteLength,createdAt:at,fileName,pathProgramId};
  }

  async assertPathOwnership(mediaAssetIds:readonly CanonicalId<"media_asset">[],pathProgramId:CanonicalId<"path_program">):Promise<void>{
    const ids=[...new Set(mediaAssetIds)];if(ids.length===0)return;
    const placeholders=ids.map(()=>"?").join(",");
    const row=await this.db.prepare(`SELECT count(DISTINCT subject_id) count FROM command_receipts WHERE command_scope=? AND subject_id IN (${placeholders}) AND json_extract(result_json,'$.pathProgramId')=?`).bind(INGEST_SCOPE,...ids,pathProgramId).first<{count:number}>();
    if(Number(row?.count??0)!==ids.length)invalid("Worksheet media is outside the authorized Path");
  }

  async preview(mediaAssetId:CanonicalId<"media_asset">,pathProgramId:CanonicalId<"path_program">|null=null):Promise<SyllabusWorksheetMediaPreview> {
    const bucket=this.requireBucket(),storage=this.readStorage;
    if(!storage)dependency("Protected worksheet media preview is not configured");
    const asset=await this.assets.get(mediaAssetId);
    if(!asset||asset.bucket!==bucket||asset.status!=="ready"||asset.deliveryClass!=="PROTECTED_MEMBER"||!(SYLLABUS_WORKSHEET_MIME_TYPES as readonly string[]).includes(asset.mimeType)||await this.isPracticeOwned(mediaAssetId))invalid("Worksheet media is not selectable");
    const provenance=await this.ingestProvenance(mediaAssetId);
    if(pathProgramId!==null&&provenance.pathProgramId!==pathProgramId)invalid("Worksheet media is outside the authorized Path");
    let object;
    try{object=await storage.get(asset.objectKey);}catch(cause){dependency("Protected worksheet media preview is unavailable",cause);}
    if(!object)dependency("Protected worksheet media object is unavailable");
    if(object.mimeType&&object.mimeType!==asset.mimeType)dependency("Protected worksheet media metadata does not match storage");
    if(asset.byteSize!==null&&object.byteSize!==null&&asset.byteSize!==object.byteSize)dependency("Protected worksheet media size does not match storage");
    let bytes:ArrayBuffer;
    try{bytes=await new Response(object.body).arrayBuffer();}catch(cause){dependency("Protected worksheet media bytes could not be read",cause);}
    return{mediaAssetId:asset.id,mimeType:asset.mimeType as WorksheetMimeType,byteSize:asset.byteSize,createdAt:asset.createdAt,fileName:provenance.fileName,pathProgramId:provenance.pathProgramId,bytes};
  }

  async assertPathProvenance(mediaAssetIds:CanonicalId<"media_asset">[],pathProgramId:CanonicalId<"path_program">):Promise<void>{
    for(const mediaAssetId of mediaAssetIds){const provenance=await this.ingestProvenance(mediaAssetId);if(provenance.pathProgramId!==pathProgramId)invalid("Worksheet media is outside the authorized Path");}
  }
  private async ingestProvenance(mediaAssetId:CanonicalId<"media_asset">):Promise<{fileName:string|null;pathProgramId:CanonicalId<"path_program">|null}>{
    const row=await this.db.prepare(`SELECT json_extract(result_json,'$.fileName') file_name,json_extract(result_json,'$.pathProgramId') path_program_id FROM command_receipts WHERE command_scope=? AND subject_id=? ORDER BY completed_at DESC LIMIT 1`).bind(INGEST_SCOPE,mediaAssetId).first<{file_name:string|null;path_program_id:string|null}>();
    return{fileName:row?.file_name??null,pathProgramId:row?.path_program_id?parseCanonicalId<"path_program">(row.path_program_id):null};
  }

  private async isPracticeOwned(mediaAssetId:CanonicalId<"media_asset">):Promise<boolean>{return (await this.db.prepare(`SELECT 1 ok FROM practice_media_bindings WHERE media_asset_id=? LIMIT 1`).bind(mediaAssetId).first<{ok:number}>())!==null;}

  private requireBucket():string { const value=this.bucketIdentity?.trim();if(!value)dependency("Protected worksheet media bucket identity is not configured");return value; }
  private async replay(keyHash:string,fingerprint:string):Promise<SyllabusWorksheetMediaUpload|null>{const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(INGEST_SCOPE,keyHash).first<ReceiptRow>();if(!row)return null;if(row.request_fingerprint!==fingerprint)conflict("Idempotency key was already used for different worksheet media");const value=JSON.parse(row.result_json) as SyllabusWorksheetMediaUpload;return{...value,mediaAssetId:parseCanonicalId<"media_asset">(value.mediaAssetId),pathProgramId:value.pathProgramId?parseCanonicalId<"path_program">(value.pathProgramId):null};}
}

function summary(row:MediaRow):SyllabusWorksheetMediaSummary{return{mediaAssetId:parseCanonicalId<"media_asset">(row.id),mimeType:row.mime_type as WorksheetMimeType,byteSize:row.byte_size,createdAt:row.created_at,fileName:row.file_name,pathProgramId:row.path_program_id?parseCanonicalId<"path_program">(row.path_program_id):null};}
async function sha256Text(value:string){return sha256Bytes(new TextEncoder().encode(value));}
async function sha256Bytes(value:ArrayBuffer|Uint8Array){const source:ArrayBuffer=value instanceof ArrayBuffer?value:Uint8Array.from(value).buffer,digest=await crypto.subtle.digest("SHA-256",source);return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.SyllabusPublishInvalid,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function dependency(message:string,cause?:unknown):never{throw new DomainError({code:ErrorCode.SyllabusProfileDependencyUnavailable,message,category:"infrastructure",httpStatus:503,retryable:true,...(cause===undefined?{}:{cause})});}
