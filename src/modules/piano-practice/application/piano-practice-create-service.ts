import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { PIANO_PRACTICE_FORMAT_V1, type PracticeFamily } from "../domain/piano-practice";
import type { PianoPracticeService, PracticeResourceDetail } from "./piano-practice-service";

interface ReceiptRow { request_fingerprint:string;result_json:string }

export class PianoPracticeCreateService {
  constructor(private readonly db:D1Database,private readonly practice:PianoPracticeService,private readonly clock:()=>Date=()=>new Date()){}

  async create(context:RequestContext,actorUserId:CanonicalId<"access_user">,input:{
    pathProgramId:CanonicalId<"path_program">;
    pianoRepertoireItemId:CanonicalId<"piano_repertoire_item">;
    family:PracticeFamily;
    title:string;
    idempotencyKey:string;
  }):Promise<PracticeResourceDetail>{
    const title=input.title.trim();if(!title||title.length>200)invalid("Practice title is invalid");
    const key=input.idempotencyKey.trim();if(!key)invalid("Idempotency key is required");
    const keyHash=await sha256(key),fingerprint=await sha256(JSON.stringify({actorUserId,pathProgramId:input.pathProgramId,pianoRepertoireItemId:input.pianoRepertoireItemId,family:input.family,title}));
    const replay=await this.receipt(keyHash,fingerprint);if(replay)return this.practice.getResource(replay.resourceId);
    const resourceId=createCanonicalId<"practice_resource">(),versionId=createCanonicalId<"practice_resource_version">(),mutationToken=createCanonicalId<"practice_mutation">(),at=this.clock().toISOString();
    const result={resourceId};
    const audit=createAuditEvent(context,"PRACTICE_RESOURCE_CREATED","practice_resource",resourceId,{before:null,after:{versionId,family:input.family,pathProgramId:input.pathProgramId,pianoRepertoireItemId:input.pianoRepertoireItemId,title}},{type:"user",id:actorUserId},at);
    const statements=[
      this.db.prepare(`INSERT INTO practice_resources(id,path_program_id,piano_repertoire_item_id,family,title,current_published_version_id,revision,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,NULL,1,?,?,?)`).bind(resourceId,input.pathProgramId,input.pianoRepertoireItemId,input.family,title,actorUserId,at,at),
      this.db.prepare(`INSERT INTO practice_resource_versions(id,resource_id,version_number,title,format_definition,status,revision,last_mutation_token,created_by_user_id,created_at,updated_at,published_at,published_by_user_id) VALUES(?,?,1,?,?,'DRAFT',1,?,?,?,?,NULL,NULL)`).bind(versionId,resourceId,title,PIANO_PRACTICE_FORMAT_V1,mutationToken,actorUserId,at,at),
      this.db.prepare(`INSERT INTO practice_command_receipts(id,command_type,idempotency_key_hash,request_fingerprint,result_json,created_by_user_id,request_id,created_at) VALUES(?,'CREATE_RESOURCE',?,?,?,?,?,?)`).bind(createCanonicalId<"practice_command_receipt">(),keyHash,fingerprint,JSON.stringify(result),actorUserId,context.requestId,at),
      new AuditRepository(this.db).prepareAppend(audit),
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(cause){const concurrent=await this.receipt(keyHash,fingerprint);if(concurrent)return this.practice.getResource(concurrent.resourceId);const text=String(cause);if(text.includes("PRACTICE_RESOURCE_CONTEXT_INVALID"))invalid("Practice resource context does not match the canonical Piano repertoire item");if(text.includes("UNIQUE constraint failed"))throw new DomainError({code:ErrorCode.Conflict,message:"Practice resource already exists for this repertoire item",category:"conflict",httpStatus:409,cause});throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Practice resource could not be created",category:"infrastructure",httpStatus:503,retryable:true,cause});}
    return this.practice.getResource(resourceId);
  }

  private async receipt(keyHash:string,fingerprint:string):Promise<{resourceId:CanonicalId<"practice_resource">}|null>{
    const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM practice_command_receipts WHERE command_type='CREATE_RESOURCE' AND idempotency_key_hash=?`).bind(keyHash).first<ReceiptRow>();if(!row)return null;
    if(row.request_fingerprint!==fingerprint)throw new DomainError({code:ErrorCode.Conflict,message:"Idempotency key was already used for a different Practice resource",category:"conflict",httpStatus:409});
    const result=JSON.parse(row.result_json) as {resourceId:string};return{resourceId:parseCanonicalId<"practice_resource">(result.resourceId)};
  }
}

async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.PracticeInvalidResource,message,category:"validation",httpStatus:400});}
