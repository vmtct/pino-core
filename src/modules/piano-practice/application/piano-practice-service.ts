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
import type { PracticePublicationCertificateService, PracticePublicationManifest, PracticePublicationMediaSeal } from "./practice-publication-certificate";

interface ResourceRow { id:string;path_program_id:string;piano_repertoire_item_id:string;family:PracticeFamily;title:string;current_published_version_id:string|null;revision:number }
interface VersionRow { id:string;resource_id:string;version_number:number;title:string;format_definition:typeof PIANO_PRACTICE_FORMAT_V1;status:"DRAFT"|"FROZEN";revision:number;last_mutation_token:string;published_at:string|null;published_by_user_id:string|null;publish_audit_event_id:string|null;publish_request_id:string|null;publish_environment:"development"|"staging"|"production"|null }
interface PageRow { id:string;version_id:string;page_order:number;sheet_media_asset_id:string;worksheet_media_asset_id:string|null;revision:number }
interface CertificateRow { version_id:string;resource_id:string;source_revision:number;source_mutation_token:string;manifest_json:string;manifest_sha256:string;key_id:string;signature_hex:string;published_at:string;published_by_user_id:string;request_id:string;audit_event_id:string;environment:"development"|"staging"|"production" }

export interface PracticeResourceDetail extends PracticeResource {
  draft: PracticeResourceVersion | null;
  currentPublished: PracticeResourceVersion | null;
}

export class PianoPracticeService {
  private readonly media:MediaAssetService;
  constructor(
    private readonly db:D1Database,
    private readonly clock:()=>Date=()=>new Date(),
    media?:MediaAssetService,
    private readonly mediaUsability?:Pick<ProtectedMemberMediaUsabilityService,"requireUsable">,
    private readonly publication?:PracticePublicationCertificateService,
  ){this.media=media??new MediaAssetService(db);}

  async createResource(context:RequestContext,actorUserId:CanonicalId<"access_user">,input:{pathProgramId:CanonicalId<"path_program">;pianoRepertoireItemId:CanonicalId<"piano_repertoire_item">;family:PracticeFamily;title:string}):Promise<PracticeResourceDetail>{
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

  async replaceDraftPages(context:RequestContext,actorUserId:CanonicalId<"access_user">,versionId:PracticeResourceVersionId,input:{expectedRevision:number;pages:Array<{sheetMediaAssetId:CanonicalId<"media_asset">;worksheetMediaAssetId?:CanonicalId<"media_asset">|null}>}):Promise<PracticeResourceVersion>{
    const current=await this.version(versionId);if(!current)notFound("Practice version");if(current.status!=="DRAFT")immutable();if(current.revision!==input.expectedRevision)stale();
    if(input.pages.length<1)invalid("Practice draft requires at least one page");
    const pathProgramId=await this.pathProgramIdForVersion(versionId);
    for(const page of input.pages)await this.requireProtectedMedia(pathProgramId,page.sheetMediaAssetId,page.worksheetMediaAssetId??null);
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
    const pathProgramId=await this.pathProgramIdForVersion(versionId),sourceMutationToken=await this.mutationToken(versionId),usableById=new Map<CanonicalId<"media_asset">,UsableProtectedMemberMedia>();
    for(const page of ordered){for(const mediaId of [page.sheetMediaAssetId,page.worksheetMediaAssetId]){if(mediaId&&!usableById.has(mediaId)){await this.requireMediaBinding(pathProgramId,mediaId);usableById.set(mediaId,await this.requireUsableProtectedMedia(mediaId));}}}
    const publication=this.requirePublication(),manifest=buildManifest(version,sourceMutationToken,ordered,usableById),manifestJson=publication.serialize(manifest),certificate=await publication.sign(manifestJson);
    const at=this.clock().toISOString(),mutationToken=createCanonicalId<"practice_mutation">(),auditEventId=createCanonicalId<"audit_event">();
    const statements:D1PreparedStatement[]=[
      this.db.prepare(`DELETE FROM practice_publication_certificates WHERE version_id=?`).bind(versionId),
      this.db.prepare(`INSERT INTO practice_publication_certificates(version_id,resource_id,source_revision,source_mutation_token,manifest_json,manifest_sha256,key_id,signature_hex,published_at,published_by_user_id,request_id,audit_event_id,environment) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(versionId,version.resourceId,expectedRevision,sourceMutationToken,manifestJson,certificate.manifestSha256,certificate.keyId,certificate.signatureHex,at,actorUserId,context.requestId,auditEventId,context.environment),
      this.db.prepare(`UPDATE practice_resource_versions SET status='FROZEN',revision=revision+1,last_mutation_token=?,updated_at=?,published_at=?,published_by_user_id=?,publish_audit_event_id=?,publish_request_id=?,publish_environment=? WHERE id=? AND status='DRAFT' AND revision=?`).bind(mutationToken,at,at,actorUserId,auditEventId,context.requestId,context.environment,versionId,expectedRevision),
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(cause){mapWriteFailure(cause);}
    if(!(await this.ownsMutation(versionId,mutationToken)))stale();
    const detail=await this.requireDetail(version.resourceId);
    if(detail.currentPublishedVersionId!==versionId||detail.currentPublished?.status!=="PUBLISHED")publishInvalid("Practice publish certificate did not become effective");
    return detail;
  }
  async getPublished(resourceId:PracticeResourceId):Promise<PracticeResourceDetail>{
    const detail=await this.requireDetail(resourceId);if(!detail.currentPublished)notFound("Published Practice resource");return detail;
  }
  async publishedForPianoRepertoireItem(pianoRepertoireItemId:CanonicalId<"piano_repertoire_item">):Promise<PracticeResourceDetail|null>{
    const row=await this.db.prepare(`SELECT * FROM practice_resources WHERE piano_repertoire_item_id=?`).bind(pianoRepertoireItemId).first<ResourceRow>();if(!row)return null;const detail=await this.detailFromRow(row);return detail.currentPublished?detail:null;
  }

  async publishedMediaSeal(resourceId:PracticeResourceId,pageId:CanonicalId<"practice_page">,role:"SHEET"|"WORKSHEET"):Promise<PracticePublicationMediaSeal>{
    const row=await this.db.prepare(`SELECT * FROM practice_resources WHERE id=?`).bind(resourceId).first<ResourceRow>();if(!row)notFound("Practice resource");
    const verified=await this.currentPublished(row.id);if(!verified)notFound("Published Practice resource");
    const page=verified.manifest.pages.find(value=>value.pageId===pageId);if(!page)notFound("Published Practice page");
    const seal=role==="SHEET"?page.sheet:page.worksheet;if(!seal)notFound("Published Practice media");return seal;
  }

  private async requireDetail(id:PracticeResourceId):Promise<PracticeResourceDetail>{
    const row=await this.db.prepare(`SELECT * FROM practice_resources WHERE id=?`).bind(id).first<ResourceRow>();if(!row)notFound("Practice resource");return this.detailFromRow(row);
  }

  private async detailFromRow(row:ResourceRow):Promise<PracticeResourceDetail>{
    const draftRow=await this.db.prepare(`SELECT * FROM practice_resource_versions WHERE resource_id=? AND status='DRAFT' LIMIT 1`).bind(row.id).first<VersionRow>();
    const draft=draftRow?await this.version(parseCanonicalId<"practice_resource_version">(draftRow.id)):null,current=await this.currentPublished(row.id);
    const resource=mapResource(row,current?.version.id??null,current?.version.title??row.title);
    return{...resource,draft,currentPublished:current?.version??null};
  }

  async version(id:PracticeResourceVersionId):Promise<PracticeResourceVersion|null>{
    const row=await this.db.prepare(`SELECT * FROM practice_resource_versions WHERE id=?`).bind(id).first<VersionRow>();if(!row)return null;
    const pages=await this.pages(id);if(row.status==="DRAFT")return mapVersion(row,pages,"DRAFT");
    const verified=await this.verifyFrozen(row,pages);return verified?.version??null;
  }
  private async currentPublished(resourceId:string):Promise<{version:PracticeResourceVersion;manifest:PracticePublicationManifest}|null>{
    const rows=(await this.db.prepare(`SELECT * FROM practice_resource_versions WHERE resource_id=? AND status='FROZEN' ORDER BY version_number DESC,id DESC`).bind(resourceId).all<VersionRow>()).results;
    for(const row of rows){const verified=await this.verifyFrozen(row,await this.pages(parseCanonicalId<"practice_resource_version">(row.id)));if(verified)return verified;}
    return null;
  }

  private async verifyFrozen(row:VersionRow,pages:PracticePage[]):Promise<{version:PracticeResourceVersion;manifest:PracticePublicationManifest}|null>{
    const certificate=await this.db.prepare(`SELECT * FROM practice_publication_certificates WHERE version_id=?`).bind(row.id).first<CertificateRow>();if(!certificate)return null;
    const publication=this.requirePublication();
    let valid:boolean;try{valid=await publication.verify(certificate.manifest_json,{keyId:certificate.key_id,manifestSha256:certificate.manifest_sha256,signatureHex:certificate.signature_hex});}catch(cause){dependencyUnavailable(cause);}
    if(!valid)return null;
    let manifest:PracticePublicationManifest;try{manifest=JSON.parse(certificate.manifest_json) as PracticePublicationManifest;}catch{return null;}
    if(!certificateMatchesRow(certificate,row,manifest)||!await this.manifestMatchesState(manifest,row,pages))return null;
    return{version:mapVersion(row,pages,"PUBLISHED"),manifest};
  }

  private async manifestMatchesState(manifest:PracticePublicationManifest,row:VersionRow,pages:PracticePage[]):Promise<boolean>{
    if(manifest.schemaVersion!==1||manifest.resourceId!==row.resource_id||manifest.versionId!==row.id||manifest.versionNumber!==row.version_number||manifest.title!==row.title||manifest.formatDefinition!==row.format_definition)return false;
    const ordered=[...pages].sort((a,b)=>a.order-b.order);if(manifest.pages.length!==ordered.length)return false;
    for(let index=0;index<ordered.length;index++){
      const page=ordered[index]!,sealed=manifest.pages[index];if(!sealed||sealed.pageId!==page.id||sealed.order!==page.order)return false;
      if(!await this.mediaSealMatches(sealed.sheet,page.sheetMediaAssetId))return false;
      if(page.worksheetMediaAssetId===null){if(sealed.worksheet!==null)return false;}
      else if(!sealed.worksheet||!await this.mediaSealMatches(sealed.worksheet,page.worksheetMediaAssetId))return false;
    }
    return true;
  }
  private async mediaSealMatches(seal:PracticePublicationMediaSeal,expectedId:CanonicalId<"media_asset">):Promise<boolean>{
    if(seal.mediaAssetId!==expectedId)return false;const asset=await this.media.get(expectedId);if(!asset)return false;
    return asset.status==="ready"&&asset.deliveryClass==="PROTECTED_MEMBER"&&asset.bucket===seal.bucket&&asset.objectKey===seal.objectKey&&asset.mimeType===seal.assetMimeType&&asset.byteSize===seal.assetByteSize&&asset.checksumSha256===seal.assetChecksumSha256;
  }

  private async pages(id:PracticeResourceVersionId):Promise<PracticePage[]>{
    return (await this.db.prepare(`SELECT * FROM practice_pages WHERE version_id=? ORDER BY page_order,id`).bind(id).all<PageRow>()).results.map(mapPage);
  }

  private async ownsMutation(versionId:PracticeResourceVersionId,token:CanonicalId):Promise<boolean>{const row=await this.db.prepare(`SELECT last_mutation_token FROM practice_resource_versions WHERE id=?`).bind(versionId).first<{last_mutation_token:string}>();return row?.last_mutation_token===token;}
  private async mutationToken(versionId:PracticeResourceVersionId):Promise<CanonicalId>{const row=await this.db.prepare(`SELECT last_mutation_token FROM practice_resource_versions WHERE id=? AND status='DRAFT'`).bind(versionId).first<{last_mutation_token:string}>();if(!row)immutable();return parseCanonicalId(row.last_mutation_token);}

  private async pathProgramIdForVersion(versionId:PracticeResourceVersionId):Promise<CanonicalId<"path_program">>{
    const row=await this.db.prepare(`SELECT r.path_program_id pathProgramId FROM practice_resource_versions v JOIN practice_resources r ON r.id=v.resource_id WHERE v.id=?`).bind(versionId).first<{pathProgramId:string}>();
    if(!row)notFound("Practice version");return parseCanonicalId<"path_program">(row.pathProgramId);
  }

  private async requireProtectedMedia(pathProgramId:CanonicalId<"path_program">,sheetId:CanonicalId<"media_asset">,worksheetId:CanonicalId<"media_asset">|null):Promise<void>{
    for(const id of [sheetId,worksheetId]){if(!id)continue;const asset=await this.media.get(id);if(!asset||asset.status!=="ready"||asset.deliveryClass!=="PROTECTED_MEMBER"||!["image/webp","image/png","image/jpeg"].includes(asset.mimeType))mediaInvalid();await this.requireMediaBinding(pathProgramId,id);}
  }

  private async requireMediaBinding(pathProgramId:CanonicalId<"path_program">,mediaAssetId:CanonicalId<"media_asset">):Promise<void>{
    const row=await this.db.prepare(`SELECT 1 ok FROM practice_media_bindings WHERE media_asset_id=? AND path_program_id=?`).bind(mediaAssetId,pathProgramId).first<{ok:number}>();
    if(!row)mediaInvalid();
  }

  private async requireUsableProtectedMedia(id:CanonicalId<"media_asset">):Promise<UsableProtectedMemberMedia>{
    if(!this.mediaUsability)dependencyUnavailable(new Error("Protected member media validation is unavailable"));
    try{return await this.mediaUsability.requireUsable(id);}catch(cause){if(cause instanceof DomainError&&cause.code===ErrorCode.MemberContentMediaStorageUnavailable)dependencyUnavailable(cause);mediaInvalid();}
  }

  private requirePublication():PracticePublicationCertificateService{if(!this.publication)dependencyUnavailable(new Error("Practice publication verification is unavailable"));return this.publication;}

  private audit(context:RequestContext,action:string,subjectType:string,subjectId:CanonicalId,payload:Record<string,unknown>,actorUserId:CanonicalId<"access_user">,at:string){
    return new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,subjectType,subjectId,payload,{type:"user",id:actorUserId},at));
  }
}
function buildManifest(version:PracticeResourceVersion,sourceMutationToken:CanonicalId,pages:PracticePage[],usableById:Map<CanonicalId<"media_asset">,UsableProtectedMemberMedia>):PracticePublicationManifest{
  return{
    schemaVersion:1,resourceId:version.resourceId,versionId:version.id,versionNumber:version.versionNumber,title:version.title,formatDefinition:version.formatDefinition,sourceRevision:version.revision,sourceMutationToken,
    pages:pages.map(page=>({pageId:page.id,order:page.order,sheet:mediaSeal(page.sheetMediaAssetId,usableById),worksheet:page.worksheetMediaAssetId?mediaSeal(page.worksheetMediaAssetId,usableById):null})),
  };
}

function mediaSeal(id:CanonicalId<"media_asset">,usableById:Map<CanonicalId<"media_asset">,UsableProtectedMemberMedia>):PracticePublicationMediaSeal{
  const usable=usableById.get(id);if(!usable)publishInvalid("Practice media validation snapshot is incomplete");
  return{mediaAssetId:id,bucket:usable.asset.bucket,objectKey:usable.asset.objectKey,assetMimeType:usable.asset.mimeType,assetByteSize:usable.asset.byteSize,assetChecksumSha256:usable.asset.checksumSha256,objectMimeType:usable.object.mimeType!,objectByteSize:usable.object.byteSize,objectEtag:usable.object.etag,objectVersion:usable.object.version};
}

function certificateMatchesRow(certificate:CertificateRow,row:VersionRow,manifest:PracticePublicationManifest):boolean{
  return certificate.version_id===row.id&&certificate.resource_id===row.resource_id&&certificate.source_revision===manifest.sourceRevision&&certificate.source_mutation_token===manifest.sourceMutationToken&&row.revision===certificate.source_revision+1&&certificate.published_at===row.published_at&&certificate.published_by_user_id===row.published_by_user_id&&certificate.request_id===row.publish_request_id&&certificate.audit_event_id===row.publish_audit_event_id&&certificate.environment===row.publish_environment;
}

function mapResource(row:ResourceRow,currentPublishedVersionId:PracticeResourceVersionId|null,title:string):PracticeResource{return{
  id:parseCanonicalId<"practice_resource">(row.id),pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),pianoRepertoireItemId:parseCanonicalId<"piano_repertoire_item">(row.piano_repertoire_item_id),family:row.family,title,currentPublishedVersionId,revision:row.revision,
};}

function mapVersion(row:VersionRow,pages:PracticePage[],status:"DRAFT"|"PUBLISHED"):PracticeResourceVersion{return{
  id:parseCanonicalId<"practice_resource_version">(row.id),resourceId:parseCanonicalId<"practice_resource">(row.resource_id),versionNumber:row.version_number,title:row.title,formatDefinition:row.format_definition,status,revision:row.revision,publishedAt:row.published_at,pages,
};}
function mapPage(row:PageRow):PracticePage{return{
  id:parseCanonicalId<"practice_page">(row.id),versionId:parseCanonicalId<"practice_resource_version">(row.version_id),order:row.page_order,sheetMediaAssetId:parseCanonicalId<"media_asset">(row.sheet_media_asset_id),worksheetMediaAssetId:row.worksheet_media_asset_id?parseCanonicalId<"media_asset">(row.worksheet_media_asset_id):null,revision:row.revision,
};}
function requiredTitle(value:string):string{const title=value.trim();if(!title||title.length>200)invalid("Practice title is invalid");return title;}
function conditionalAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>,condition:string,args:unknown[]):D1PreparedStatement{return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${condition}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.PracticeInvalidResource,message,category:"validation",httpStatus:400});}
function stale():never{throw new DomainError({code:ErrorCode.PracticeStaleRevision,message:"Practice draft changed since it was loaded",category:"conflict",httpStatus:409});}
function immutable():never{throw new DomainError({code:ErrorCode.PracticePublishedImmutable,message:"Published Practice versions are immutable",category:"conflict",httpStatus:409});}
function notFound(subject:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${subject} was not found`,category:"not_found",httpStatus:404});}
function mediaInvalid():never{throw new DomainError({code:ErrorCode.PracticeMediaInvalid,message:"Practice media must be ready protected-member media",category:"validation",httpStatus:400});}
function publishInvalid(message:string):never{throw new DomainError({code:ErrorCode.PracticePublishValidationFailed,message,category:"validation",httpStatus:400});}
function dependencyUnavailable(cause:unknown):never{throw new DomainError({code:ErrorCode.PracticeDependencyUnavailable,message:"Practice publication or protected-media dependency is unavailable",category:"infrastructure",httpStatus:503,retryable:true,cause});}
function mapWriteFailure(cause:unknown):never{
  const text=String(cause);
  if(text.includes("PRACTICE_MEDIA_INVALID"))mediaInvalid();
  if(text.includes("PRACTICE_RESOURCE_CONTEXT_INVALID"))invalid("Practice resource context does not match the canonical Piano repertoire item");
  if(text.includes("PRACTICE_PUBLISHED_IMMUTABLE"))immutable();
  if(text.includes("PRACTICE_PUBLISH_INVALID"))publishInvalid("Practice publish invariant failed");
  if(text.includes("UNIQUE constraint failed"))throw new DomainError({code:ErrorCode.Conflict,message:"Practice resource or draft already exists",category:"conflict",httpStatus:409,cause});
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Practice persistence failed",category:"infrastructure",httpStatus:503,retryable:true,cause});
}
