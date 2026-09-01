import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { MediaAssetService } from "../../media/application/media-asset-service";
import type { ProtectedMemberMediaUsabilityService, UsableProtectedMemberMedia } from "../../media/application/protected-member-media-usability-service";
import {
  PIANO_PRACTICE_FORMAT_V1,
  type PracticeFamily,
  type PracticePage,
  type PracticeResource,
  type PracticeResourceId,
  type PracticeResourceVersion,
  type PracticeResourceVersionId,
} from "../domain/piano-practice";

interface ResourceRow { id:string;path_program_id:string;piano_repertoire_item_id:string;family:PracticeFamily;title:string;current_published_version_id:string|null;revision:number }
interface VersionRow { id:string;resource_id:string;version_number:number;title:string;format_definition:typeof PIANO_PRACTICE_FORMAT_V1;status:"DRAFT"|"PUBLISHED";revision:number;published_at:string|null }
interface PageRow { id:string;version_id:string;page_order:number;sheet_media_asset_id:string;worksheet_media_asset_id:string|null;revision:number }

export interface PracticeResourceDetail extends PracticeResource {
  draft: PracticeResourceVersion | null;
  currentPublished: PracticeResourceVersion | null;
}
export class PianoPracticeService {
  private readonly media: MediaAssetService;
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date(),media?:MediaAssetService,private readonly mediaUsability?:Pick<ProtectedMemberMediaUsabilityService,"requireUsable">){this.media=media??new MediaAssetService(db);}

  async createResource(context:RequestContext,actorUserId:CanonicalId<"access_user">,input:{
    pathProgramId:CanonicalId<"path_program">;pianoRepertoireItemId:CanonicalId<"piano_repertoire_item">;
    family:PracticeFamily;title:string;
  }):Promise<PracticeResourceDetail>{
    const title=requiredTitle(input.title),resourceId=createCanonicalId<"practice_resource">(),versionId=createCanonicalId<"practice_resource_version">(),mutationToken=createCanonicalId<"practice_mutation">(),at=this.clock().toISOString();
    const statements=[
      this.db.prepare(`INSERT INTO practice_resources(id,path_program_id,piano_repertoire_item_id,family,title,current_published_version_id,last_publish_token,revision,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,NULL,NULL,1,?,?,?)`).bind(resourceId,input.pathProgramId,input.pianoRepertoireItemId,input.family,title,actorUserId,at,at),
      this.db.prepare(`INSERT INTO practice_resource_versions(id,resource_id,version_number,title,format_definition,status,revision,last_mutation_token,created_by_user_id,created_at,updated_at,published_at,published_by_user_id,publish_audit_event_id,publish_request_id,publish_environment) VALUES(?,?,1,?,?,'DRAFT',1,?,?,?,?,NULL,NULL,NULL,NULL,NULL)`).bind(versionId,resourceId,title,PIANO_PRACTICE_FORMAT_V1,mutationToken,actorUserId,at,at),
      this.audit(context,"PRACTICE_RESOURCE_CREATED","practice_resource",resourceId,{before:null,after:{versionId,family:input.family,pathProgramId:input.pathProgramId,pianoRepertoireItemId:input.pianoRepertoireItemId,title}},actorUserId,at),
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(cause){mapWriteFailure(cause);}
    return this.requireDetail(resourceId);
  }

  async listResources(pathProgramId:CanonicalId<"path_program">):Promise<PracticeResourceDetail[]>{
    const rows=(await this.db.prepare(`SELECT * FROM practice_resources WHERE path_program_id=? ORDER BY updated_at DESC,id`).bind(pathProgramId).all<ResourceRow>()).results;
    return Promise.all(rows.map(row=>this.detailFromRow(row)));
  }

  async getResource(resourceId:PracticeResourceId):Promise<PracticeResourceDetail>{return this.requireDetail(resourceId);}
  async ensureDraft(context:RequestContext,actorUserId:CanonicalId<"access_user">,resourceId:PracticeResourceId):Promise<PracticeResourceVersion>{
    const detail=await this.requireDetail(resourceId);if(detail.draft)return detail.draft;
    const source=detail.currentPublished;if(!source)notFound("Practice draft");
    const versionId=createCanonicalId<"practice_resource_version">(),mutationToken=createCanonicalId<"practice_mutation">(),at=this.clock().toISOString(),number=source.versionNumber+1;
    const statements:D1PreparedStatement[]=[
      this.db.prepare(`INSERT INTO practice_resource_versions(id,resource_id,version_number,title,format_definition,status,revision,last_mutation_token,created_by_user_id,created_at,updated_at,published_at,published_by_user_id,publish_audit_event_id,publish_request_id,publish_environment) VALUES(?,?,?,?,?,'DRAFT',1,?,?,?,?,NULL,NULL,NULL,NULL,NULL)`).bind(versionId,resourceId,number,source.title,source.formatDefinition,mutationToken,actorUserId,at,at),
    ];
    for(const page of source.pages)statements.push(this.db.prepare(`INSERT INTO practice_pages(id,version_id,page_order,sheet_media_asset_id,worksheet_media_asset_id,revision,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)`).bind(createCanonicalId<"practice_page">(),versionId,page.order,page.sheetMediaAssetId,page.worksheetMediaAssetId,at,at));
    statements.push(this.audit(context,"PRACTICE_DRAFT_CREATED","practice_resource_version",versionId,{before:{currentPublishedVersionId:source.id},after:{resourceId,draftVersionId:versionId,versionNumber:number}},actorUserId,at));
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(cause){mapWriteFailure(cause);}
    return (await this.version(versionId))!;
  }

  async updateDraft(context:RequestContext,actorUserId:CanonicalId<"access_user">,versionId:PracticeResourceVersionId,input:{title:string;expectedRevision:number}):Promise<PracticeResourceVersion>{
    const current=await this.version(versionId);if(!current)notFound("Practice version");if(current.status!=="DRAFT")immutable();if(current.revision!==input.expectedRevision)stale();
    const title=requiredTitle(input.title),mutationToken=createCanonicalId<"practice_mutation">(),at=this.clock().toISOString(),event=createAuditEvent(context,"PRACTICE_DRAFT_UPDATED","practice_resource_version",versionId,{before:{title:current.title},after:{title}},{type:"user",id:actorUserId},at);
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE practice_resource_versions SET title=?,revision=revision+1,last_mutation_token=?,updated_at=? WHERE id=? AND status='DRAFT' AND revision=?`).bind(title,mutationToken,at,versionId,input.expectedRevision),
      conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM practice_resource_versions WHERE id=? AND last_mutation_token=?)`,[versionId,mutationToken]),
    ]);
    if(!(await this.ownsMutation(versionId,mutationToken)))stale();
    const version=await this.version(versionId);if(!version)notFound("Practice version");return version;
  }
  async replaceDraftPages(context:RequestContext,actorUserId:CanonicalId<"access_user">,versionId:PracticeResourceVersionId,input:{
    expectedRevision:number;pages:Array<{sheetMediaAssetId:CanonicalId<"media_asset">;worksheetMediaAssetId?:CanonicalId<"media_asset">|null}>;
  }):Promise<PracticeResourceVersion>{
    const current=await this.version(versionId);if(!current)notFound("Practice version");if(current.status!=="DRAFT")immutable();if(current.revision!==input.expectedRevision)stale();
    if(input.pages.length<1)invalid("Practice draft requires at least one page");
    for(const page of input.pages)await this.requireProtectedMedia(page.sheetMediaAssetId,page.worksheetMediaAssetId??null);
    const mutationToken=createCanonicalId<"practice_mutation">(),at=this.clock().toISOString(),nextRevision=input.expectedRevision+1;
    const event=createAuditEvent(context,"PRACTICE_DRAFT_PAGES_REPLACED","practice_resource_version",versionId,{before:{pages:current.pages.map(page=>({order:page.order,sheetMediaAssetId:page.sheetMediaAssetId,worksheetMediaAssetId:page.worksheetMediaAssetId}))},after:{pages:input.pages.map((page,index)=>({order:index+1,sheetMediaAssetId:page.sheetMediaAssetId,worksheetMediaAssetId:page.worksheetMediaAssetId??null}))}},{type:"user",id:actorUserId},at);
    const statements:D1PreparedStatement[]=[
      this.db.prepare(`UPDATE practice_resource_versions SET revision=revision+1,last_mutation_token=?,updated_at=? WHERE id=? AND status='DRAFT' AND revision=?`).bind(mutationToken,at,versionId,input.expectedRevision),
      this.db.prepare(`DELETE FROM practice_pages WHERE version_id=? AND EXISTS(SELECT 1 FROM practice_resource_versions WHERE id=? AND revision=? AND last_mutation_token=?)`).bind(versionId,versionId,nextRevision,mutationToken),
    ];
    input.pages.forEach((page,index)=>statements.push(this.db.prepare(`INSERT INTO practice_pages(id,version_id,page_order,sheet_media_asset_id,worksheet_media_asset_id,revision,created_at,updated_at) SELECT ?,?,?,?,?,1,?,? WHERE EXISTS(SELECT 1 FROM practice_resource_versions WHERE id=? AND revision=? AND last_mutation_token=?)`).bind(createCanonicalId<"practice_page">(),versionId,index+1,page.sheetMediaAssetId,page.worksheetMediaAssetId??null,at,at,versionId,nextRevision,mutationToken)));
    statements.push(conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM practice_resource_versions WHERE id=? AND revision=? AND last_mutation_token=?)`,[versionId,nextRevision,mutationToken]));
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(cause){mapWriteFailure(cause);}
    if(!(await this.ownsMutation(versionId,mutationToken)))stale();
    const version=await this.version(versionId);if(!version)notFound("Practice version");return version;
  }
  async publish(context:RequestContext,actorUserId:CanonicalId<"access_user">,versionId:PracticeResourceVersionId,expectedRevision:number):Promise<PracticeResourceDetail>{
    const version=await this.version(versionId);if(!version)notFound("Practice version");
    if(version.status!=="DRAFT")immutable();if(version.revision!==expectedRevision)stale();
    if(version.pages.length<1)publishInvalid("Practice version has no pages");
    const ordered=[...version.pages].sort((a,b)=>a.order-b.order);
    ordered.forEach((page,index)=>{if(page.order!==index+1)publishInvalid("Practice page order must be contiguous");});
    const versionMutationToken=await this.mutationToken(versionId),usableById=new Map<CanonicalId<"media_asset">,UsableProtectedMemberMedia>();
    for(const page of ordered){for(const mediaId of [page.sheetMediaAssetId,page.worksheetMediaAssetId]){if(mediaId&&!usableById.has(mediaId))usableById.set(mediaId,await this.requireUsableProtectedMedia(mediaId));}}
    const at=this.clock().toISOString(),mutationToken=createCanonicalId<"practice_mutation">(),auditEventId=createCanonicalId<"audit_event">(),statements:D1PreparedStatement[]=[this.db.prepare(`DELETE FROM practice_publish_media_attestations WHERE version_id=?`).bind(versionId)];
    for(const [mediaAssetId,usable] of usableById)statements.push(this.db.prepare(`INSERT INTO practice_publish_media_attestations(version_id,version_revision,version_mutation_token,media_asset_id,bucket,object_key,asset_mime_type,asset_byte_size,object_mime_type,object_byte_size,attested_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(versionId,expectedRevision,versionMutationToken,mediaAssetId,usable.asset.bucket,usable.asset.objectKey,usable.asset.mimeType,usable.asset.byteSize,usable.object.mimeType,usable.object.byteSize,at));
    statements.push(this.db.prepare(`UPDATE practice_resource_versions SET status='PUBLISHED',revision=revision+1,last_mutation_token=?,updated_at=?,published_at=?,published_by_user_id=?,publish_audit_event_id=?,publish_request_id=?,publish_environment=? WHERE id=? AND status='DRAFT' AND revision=?`).bind(mutationToken,at,at,actorUserId,auditEventId,context.requestId,context.environment,versionId,expectedRevision));
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(cause){mapWriteFailure(cause);}
    if(!(await this.ownsMutation(versionId,mutationToken)))stale();
    const detail=await this.requireDetail(version.resourceId);
    if(detail.currentPublishedVersionId!==versionId||detail.currentPublished?.status!=="PUBLISHED")publishInvalid("Practice publish did not commit current version atomically");
    return detail;
  }

  async getPublished(resourceId:PracticeResourceId):Promise<PracticeResourceDetail>{
    const detail=await this.requireDetail(resourceId);if(!detail.currentPublished)notFound("Published Practice resource");return detail;
  }
  private async requireDetail(id:PracticeResourceId):Promise<PracticeResourceDetail>{
    const row=await this.db.prepare(`SELECT * FROM practice_resources WHERE id=?`).bind(id).first<ResourceRow>();if(!row)notFound("Practice resource");return this.detailFromRow(row);
  }

  private async detailFromRow(row:ResourceRow):Promise<PracticeResourceDetail>{
    const draftRow=await this.db.prepare(`SELECT * FROM practice_resource_versions WHERE resource_id=? AND status='DRAFT' LIMIT 1`).bind(row.id).first<VersionRow>();
    const resource=mapResource(row),draft=draftRow?await this.version(parseCanonicalId<"practice_resource_version">(draftRow.id)):null;
    const currentPublished=row.current_published_version_id?await this.version(parseCanonicalId<"practice_resource_version">(row.current_published_version_id)):null;
    return{...resource,draft,currentPublished};
  }

  async version(id:PracticeResourceVersionId):Promise<PracticeResourceVersion|null>{
    const row=await this.db.prepare(`SELECT * FROM practice_resource_versions WHERE id=?`).bind(id).first<VersionRow>();if(!row)return null;
    const pages=(await this.db.prepare(`SELECT * FROM practice_pages WHERE version_id=? ORDER BY page_order,id`).bind(id).all<PageRow>()).results.map(mapPage);
    return mapVersion(row,pages);
  }

  private async ownsMutation(versionId:PracticeResourceVersionId,token:CanonicalId):Promise<boolean>{const row=await this.db.prepare(`SELECT last_mutation_token FROM practice_resource_versions WHERE id=?`).bind(versionId).first<{last_mutation_token:string}>();return row?.last_mutation_token===token;}
  private async mutationToken(versionId:PracticeResourceVersionId):Promise<CanonicalId>{const row=await this.db.prepare(`SELECT last_mutation_token FROM practice_resource_versions WHERE id=? AND status='DRAFT'`).bind(versionId).first<{last_mutation_token:string}>();if(!row)immutable();return parseCanonicalId(row.last_mutation_token);}

  private async requireProtectedMedia(sheetId:CanonicalId<"media_asset">,worksheetId:CanonicalId<"media_asset">|null):Promise<void>{
    for(const id of [sheetId,worksheetId]){if(!id)continue;const asset=await this.media.get(id);if(!asset||asset.status!=="ready"||asset.deliveryClass!=="PROTECTED_MEMBER"||!["image/webp","image/png","image/jpeg"].includes(asset.mimeType))mediaInvalid();}
  }

  private async requireUsableProtectedMedia(id:CanonicalId<"media_asset">):Promise<UsableProtectedMemberMedia>{
    if(!this.mediaUsability)dependencyUnavailable(new Error("Protected member media validation is unavailable"));
    try{return await this.mediaUsability.requireUsable(id);}catch(cause){if(cause instanceof DomainError&&cause.code===ErrorCode.MemberContentMediaStorageUnavailable)dependencyUnavailable(cause);mediaInvalid();}
  }

  private audit(context:RequestContext,action:string,subjectType:string,subjectId:CanonicalId,payload:Record<string,unknown>,actorUserId:CanonicalId<"access_user">,at:string){
    return new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,subjectType,subjectId,payload,{type:"user",id:actorUserId},at));
  }
}
function mapResource(row:ResourceRow):PracticeResource{return{
  id:parseCanonicalId<"practice_resource">(row.id),pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),
  pianoRepertoireItemId:parseCanonicalId<"piano_repertoire_item">(row.piano_repertoire_item_id),family:row.family,title:row.title,
  currentPublishedVersionId:row.current_published_version_id?parseCanonicalId<"practice_resource_version">(row.current_published_version_id):null,revision:row.revision,
};}
function mapVersion(row:VersionRow,pages:PracticePage[]):PracticeResourceVersion{return{
  id:parseCanonicalId<"practice_resource_version">(row.id),resourceId:parseCanonicalId<"practice_resource">(row.resource_id),versionNumber:row.version_number,
  title:row.title,formatDefinition:row.format_definition,status:row.status,revision:row.revision,publishedAt:row.published_at,pages,
};}
function mapPage(row:PageRow):PracticePage{return{
  id:parseCanonicalId<"practice_page">(row.id),versionId:parseCanonicalId<"practice_resource_version">(row.version_id),order:row.page_order,
  sheetMediaAssetId:parseCanonicalId<"media_asset">(row.sheet_media_asset_id),worksheetMediaAssetId:row.worksheet_media_asset_id?parseCanonicalId<"media_asset">(row.worksheet_media_asset_id):null,revision:row.revision,
};}
function requiredTitle(value:string):string{const title=value.trim();if(!title||title.length>200)invalid("Practice title is invalid");return title;}
function conditionalAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>,condition:string,args:unknown[]):D1PreparedStatement{return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${condition}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.PracticeInvalidResource,message,category:"validation",httpStatus:400});}
function stale():never{throw new DomainError({code:ErrorCode.PracticeStaleRevision,message:"Practice draft changed since it was loaded",category:"conflict",httpStatus:409});}
function immutable():never{throw new DomainError({code:ErrorCode.PracticePublishedImmutable,message:"Published Practice versions are immutable",category:"conflict",httpStatus:409});}
function notFound(subject:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${subject} was not found`,category:"not_found",httpStatus:404});}
function mediaInvalid():never{throw new DomainError({code:ErrorCode.PracticeMediaInvalid,message:"Practice media must be ready protected-member media",category:"validation",httpStatus:400});}
function publishInvalid(message:string):never{throw new DomainError({code:ErrorCode.PracticePublishValidationFailed,message,category:"validation",httpStatus:400});}
function dependencyUnavailable(cause:unknown):never{throw new DomainError({code:ErrorCode.PracticeDependencyUnavailable,message:"Practice protected-media dependency is unavailable",category:"infrastructure",httpStatus:503,retryable:true,cause});}
function mapWriteFailure(cause:unknown):never{
  const text=String(cause);
  if(text.includes("PRACTICE_MEDIA_INVALID"))mediaInvalid();
  if(text.includes("PRACTICE_RESOURCE_CONTEXT_INVALID"))invalid("Practice resource context does not match the canonical Piano repertoire item");
  if(text.includes("PRACTICE_PUBLISHED_IMMUTABLE"))immutable();
  if(text.includes("PRACTICE_PUBLISH_INVALID"))publishInvalid("Practice publish invariant failed");
  if(text.includes("UNIQUE constraint failed"))throw new DomainError({code:ErrorCode.Conflict,message:"Practice resource or draft already exists",category:"conflict",httpStatus:409,cause});
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Practice persistence failed",category:"infrastructure",httpStatus:503,retryable:true,cause});
}
