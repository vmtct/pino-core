import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { ProtectedMemberMediaIngestStorage } from "../../media/application/protected-member-media-ingest-storage";

export const PRACTICE_MEDIA_INGEST_MIME_TYPES = ["image/webp", "image/png", "image/jpeg"] as const;

type PracticeMediaMimeType = typeof PRACTICE_MEDIA_INGEST_MIME_TYPES[number];
export interface PracticeMediaIngestResult {
  mediaAssetId: CanonicalId<"media_asset">;
  fileName: string;
  mimeType: PracticeMediaMimeType;
  byteSize: number;
}
interface ReceiptRow { request_fingerprint:string; result_json:string }

export class PianoPracticeMediaIngestService {
  constructor(
    private readonly db: D1Database,
    private readonly storage: ProtectedMemberMediaIngestStorage | null,
    private readonly bucketIdentity: string | null,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async ingest(context:RequestContext,actorUserId:CanonicalId<"access_user">,input:{
    pathProgramId:CanonicalId<"path_program">;
    fileName:string;
    mimeType:string;
    bytes:ArrayBuffer;
    idempotencyKey:string;
  }):Promise<PracticeMediaIngestResult>{
    if(!this.storage||!this.bucketIdentity)dependencyUnavailable("Protected Practice media ingest is not configured");
    const fileName=input.fileName.trim();if(!fileName||input.bytes.byteLength<1)invalidMedia("Practice media file is empty or unnamed");
    if(!(PRACTICE_MEDIA_INGEST_MIME_TYPES as readonly string[]).includes(input.mimeType))invalidMedia("Practice media type is not supported");
    const mimeType=input.mimeType as PracticeMediaMimeType,key=input.idempotencyKey.trim();if(!key)invalidMedia("Idempotency key is required");
    const keyHash=await sha256Text(key),contentHash=await sha256Bytes(input.bytes),fingerprint=await sha256Text(JSON.stringify({actorUserId,inputPathProgramId:input.pathProgramId,fileName,mimeType,byteSize:input.bytes.byteLength,contentHash}));
    const replay=await this.receipt(keyHash,fingerprint);if(replay)return replay;

    const mediaAssetId=createCanonicalId<"media_asset">(),extension=mimeType==="image/jpeg"?"jpg":mimeType.split("/")[1]!,objectKey=`practice/f0/${keyHash}-${fingerprint}.${extension}`;
    try{await this.storage.put({objectKey,body:input.bytes,mimeType});}catch(cause){dependencyUnavailable("Protected Practice media storage is unavailable",cause);}
    const at=this.clock().toISOString(),result:PracticeMediaIngestResult={mediaAssetId,fileName,mimeType,byteSize:input.bytes.byteLength};
    const audit=createAuditEvent(context,"PRACTICE_MEDIA_INGESTED","media_asset",mediaAssetId,{pathProgramId:input.pathProgramId,mimeType,byteSize:input.bytes.byteLength},{type:"user",id:actorUserId},at);
    const statements=[
      this.db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,width,height,alt_text,checksum_sha256,status,delivery_class,created_at,updated_at,archived_at) VALUES(?,'r2',?,?,?,?,NULL,NULL,NULL,?,'ready','PROTECTED_MEMBER',?,?,NULL)`).bind(mediaAssetId,this.bucketIdentity,objectKey,mimeType,input.bytes.byteLength,contentHash,at,at),
      this.db.prepare(`INSERT INTO practice_media_bindings(media_asset_id,path_program_id,created_by_user_id,created_at) VALUES(?,?,?,?)`).bind(mediaAssetId,input.pathProgramId,actorUserId,at),
      this.db.prepare(`INSERT INTO practice_command_receipts(id,command_type,idempotency_key_hash,request_fingerprint,result_json,created_by_user_id,request_id,created_at) VALUES(?,'INGEST_MEDIA',?,?,?,?,?,?)`).bind(createCanonicalId<"practice_command_receipt">(),keyHash,fingerprint,JSON.stringify(result),actorUserId,context.requestId,at),
      new AuditRepository(this.db).prepareAppend(audit),
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(cause){const concurrent=await this.receipt(keyHash,fingerprint);if(concurrent)return concurrent;throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Practice media metadata could not be persisted",category:"infrastructure",httpStatus:503,retryable:true,cause});}
    return result;
  }

  private async receipt(keyHash:string,fingerprint:string):Promise<PracticeMediaIngestResult|null>{
    const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM practice_command_receipts WHERE command_type='INGEST_MEDIA' AND idempotency_key_hash=?`).bind(keyHash).first<ReceiptRow>();
    if(!row)return null;if(row.request_fingerprint!==fingerprint)throw new DomainError({code:ErrorCode.Conflict,message:"Idempotency key was already used for different Practice media",category:"conflict",httpStatus:409});
    const value=JSON.parse(row.result_json) as PracticeMediaIngestResult;
    return{...value,mediaAssetId:parseCanonicalId<"media_asset">(value.mediaAssetId)};
  }
}

async function sha256Text(value:string){return sha256Bytes(new TextEncoder().encode(value));}
async function sha256Bytes(value:ArrayBuffer|Uint8Array){const source:ArrayBuffer=value instanceof ArrayBuffer?value:Uint8Array.from(value).buffer,digest=await crypto.subtle.digest("SHA-256",source);return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
function invalidMedia(message:string):never{throw new DomainError({code:ErrorCode.PracticeMediaInvalid,message,category:"validation",httpStatus:400});}
function dependencyUnavailable(message:string,cause?:unknown):never{throw new DomainError({code:ErrorCode.PracticeDependencyUnavailable,message,category:"infrastructure",httpStatus:503,retryable:true,...(cause===undefined?{}:{cause})});}
