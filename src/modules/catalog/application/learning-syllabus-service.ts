import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { findToppiProgramById, TOPPI_PROGRAM_DEFINITIONS } from "../../toppi/domain/toppi-enrollment";
import { MediaAssetService } from "../../media/application/media-asset-service";
import type {
  LearningSyllabus, LearningSyllabusDraftInput, LearningSyllabusId, LearningSyllabusOwner,
  LearningSyllabusProfileAttachment, LearningSyllabusProfileKind, LearningSyllabusVersion, LearningSyllabusVersionId,
} from "../domain/shared-learning-syllabus";

interface ReplayEvidence { idempotencyKeyHash: string; requestFingerprint: string }
interface SyllabusRow { id:string;owner_type:"HOUSE_PATH"|"TOPPI_PROGRAM"|"HOUSE_CURRICULUM";owner_id:string;code:string;lifecycle:"ACTIVE"|"ARCHIVED";revision:number;created_by_user_id:string;created_at:string;archived_by_user_id:string|null;archived_at:string|null;archive_reason:string|null }
interface VersionRow { id:string;syllabus_id:string;version_number:number;state:"DRAFT"|"PUBLISHED";title:string;short_description:string|null;public_description:string|null;tags_json:string;thumbnail_media_id:string|null;cover_media_id:string|null;source_type:string|null;source_ref:string|null;provenance_json:string|null;revision:number;created_by_user_id:string;created_at:string;updated_at:string;published_by_user_id:string|null;published_at:string|null }
interface ReceiptRow { request_fingerprint:string;result_json:string }
interface ProfileAttachmentRow { syllabus_version_id:string;profile_kind:LearningSyllabusProfileKind;state:"DRAFT"|"FROZEN";revision:number;created_by_user_id:string;created_at:string;frozen_by_user_id:string|null;frozen_at:string|null }

export interface LearningSyllabusDetail { syllabus: LearningSyllabus; versions: LearningSyllabusVersion[]; currentDraft: LearningSyllabusVersion|null; latestPublished: LearningSyllabusVersion|null }
export interface LearningSyllabusSummary { syllabus: LearningSyllabus; currentDraftVersionNumber:number|null; latestPublishedVersionNumber:number|null; latestPublishedTitle:string|null }
export interface LearningSyllabusOwnerCatalog { housePaths:Array<{id:string;code:string;displayName:string;status:string}>; houseCurricula:Array<{id:string;code:string;lifecycle:string}>; toppiPrograms:Array<{id:string;code:string}> }
export interface LearningSyllabusProfileContext { syllabus:LearningSyllabus;version:LearningSyllabusVersion;attachment:LearningSyllabusProfileAttachment|null }
export interface LearningSyllabusProfilePublicationPlan { statements:D1PreparedStatement[]; auditMetadata:Readonly<Record<string,unknown>>|null }
export interface LearningSyllabusProfilePublishAdapter { preparePublication(input:{syllabus:LearningSyllabus;version:LearningSyllabusVersion;attachment:LearningSyllabusProfileAttachment}):Promise<LearningSyllabusProfilePublicationPlan> }
export type LearningSyllabusProfileAdapters = Partial<Record<LearningSyllabusProfileKind,LearningSyllabusProfilePublishAdapter>>;
export class LearningSyllabusService {
  private readonly media: MediaAssetService;
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date(),private readonly profileAdapters:LearningSyllabusProfileAdapters={}) { this.media=new MediaAssetService(db); }

  async curriculumOwnerForPath(pathId:CanonicalId<"path_program">):Promise<{id:CanonicalId<"learning_curriculum_owner">;code:string}|null>{
    const row=await this.db.prepare(`SELECT o.id,o.code FROM learning_curriculum_path_mappings m JOIN learning_curriculum_owners o ON o.id=m.curriculum_owner_id AND o.lifecycle='ACTIVE' WHERE m.path_program_id=?`).bind(pathId).first<{id:string;code:string}>();
    return row?{id:parseCanonicalId<"learning_curriculum_owner">(row.id),code:row.code}:null;
  }

  async profileApplicability(owner:LearningSyllabusOwner):Promise<LearningSyllabusProfileKind|null>{
    if(owner.type==='TOPPI_PROGRAM')return null;
    if(owner.type==='HOUSE_CURRICULUM'){const row=await this.db.prepare(`SELECT code FROM learning_curriculum_owners WHERE id=? AND lifecycle='ACTIVE'`).bind(owner.id).first<{code:string}>();if(!row)ownerInvalid();return row.code==='little-piner'?'LITTLE_PINER':null;}
    if(await this.curriculumOwnerForPath(owner.id))ownerInvalid();
    const row=await this.db.prepare(`SELECT code FROM path_programs WHERE id=? AND status='ACTIVE'`).bind(owner.id).first<{code:string}>();if(!row)ownerInvalid();
    if(row.code==='artchitect')return'ARTCHITECT';if(row.code==='pianohouse')return'PIANOHOUSE';return null;
  }

  async profileAttachment(versionId:LearningSyllabusVersionId):Promise<LearningSyllabusProfileAttachment|null>{const row=await this.db.prepare(`SELECT * FROM learning_syllabus_profile_attachments WHERE syllabus_version_id=?`).bind(versionId).first<ProfileAttachmentRow>();return row?mapProfileAttachment(row):null;}
  async profileContext(versionId:LearningSyllabusVersionId):Promise<LearningSyllabusProfileContext>{const version=await this.requiredVersion(versionId);return{syllabus:await this.requiredSyllabus(version.syllabusId),version,attachment:await this.profileAttachment(versionId)};}

  async createProfileAttachment(versionId:LearningSyllabusVersionId,input:{actorUserId:CanonicalId<"access_user">;profileKind:LearningSyllabusProfileKind}):Promise<LearningSyllabusProfileAttachment>{
    const existing=await this.profileAttachment(versionId);if(existing){if(existing.profileKind!==input.profileKind)profileKindMismatch();return existing;}
    const version=await this.requiredVersion(versionId);if(version.state!=='DRAFT')profileImmutable();const syllabus=await this.requiredSyllabus(version.syllabusId),required=await this.profileApplicability(syllabus.owner);if(!required||required!==input.profileKind)profileKindMismatch();const at=this.clock().toISOString();
    try{await this.db.prepare(`INSERT INTO learning_syllabus_profile_attachments(syllabus_version_id,profile_kind,state,revision,created_by_user_id,created_at) VALUES(?,?,'DRAFT',1,?,?)`).bind(versionId,input.profileKind,input.actorUserId,at).run();}catch(error){mapSyllabusError(error);}
    return (await this.profileAttachment(versionId))!;
  }

  async createSyllabus(context:RequestContext,input:ReplayEvidence&{actorUserId:CanonicalId<"access_user">;owner:LearningSyllabusOwner;code:string;draft:LearningSyllabusDraftInput}):Promise<LearningSyllabusDetail>{
    validateReplay(input);const replay=await this.replay<{syllabusId:string}>("catalog.learning_syllabus.create",input);if(replay)return this.detail(parseCanonicalId<"learning_syllabus">(replay.syllabusId));
    await this.requireOwner(input.owner);const draft=await this.normalizeDraft(input.draft),id=createCanonicalId<"learning_syllabus">(),versionId=createCanonicalId<"learning_syllabus_version">(),at=this.clock().toISOString(),code=normalizedCode(input.code);
    const statements=[
      this.db.prepare(`INSERT INTO learning_syllabi(id,owner_type,owner_id,code,lifecycle,revision,created_by_user_id,created_at) VALUES(?,?,?,?,'ACTIVE',1,?,?)`).bind(id,input.owner.type,input.owner.id,code,input.actorUserId,at),
      versionInsert(this.db,versionId,id,1,draft,input.actorUserId,at),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"catalog.syllabus.created","learning_syllabus",id,{ownerType:input.owner.type,ownerId:input.owner.id,code,versionNumber:1,initialDraftVersionId:versionId,resultingLifecycle:"ACTIVE",resultingVersionState:"DRAFT",sourceType:draft.sourceType,sourceRef:draft.sourceRef,provenance:draft.provenance},{type:"user",id:input.actorUserId},at)),
      receipt(this.db,"catalog.learning_syllabus.create",input,id,{syllabusId:id},at),
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){const raced=await this.replay<{syllabusId:string}>("catalog.learning_syllabus.create",input);if(raced)return this.detail(parseCanonicalId<"learning_syllabus">(raced.syllabusId));mapSyllabusError(error);}
    return this.detail(id);
  }
  async saveSyllabusDraft(id:LearningSyllabusId,input:{expectedRevision:number;draft:LearningSyllabusDraftInput}):Promise<LearningSyllabusVersion>{
    const syllabus=await this.requiredSyllabus(id);active(syllabus);const current=await this.currentDraft(id);if(!current)draftConflict("Syllabus has no current DRAFT");if(current.revision!==input.expectedRevision)stale();const draft=await this.normalizeDraft(input.draft),at=this.clock().toISOString();
    const result=await this.db.prepare(`UPDATE learning_syllabus_versions SET title=?,short_description=?,public_description=?,tags_json=?,thumbnail_media_id=?,cover_media_id=?,source_type=?,source_ref=?,provenance_json=?,revision=revision+1,updated_at=? WHERE id=? AND state='DRAFT' AND revision=?`).bind(draft.title,draft.shortDescription,draft.publicDescription,JSON.stringify(draft.tags),draft.thumbnailMediaId,draft.coverMediaId,draft.sourceType,draft.sourceRef,draft.provenance===null?null:JSON.stringify(draft.provenance),at,current.id,input.expectedRevision).run();
    if(Number(result.meta.changes??0)!==1)stale();return this.requiredVersion(current.id);
  }

  async publishSyllabusDraft(context:RequestContext,id:LearningSyllabusId,input:ReplayEvidence&{actorUserId:CanonicalId<"access_user">;expectedRevision:number}):Promise<LearningSyllabusVersion>{
    validateReplay(input);const scope="catalog.learning_syllabus.publish",replayed=await this.replay<{versionId:string}>(scope,input);if(replayed)return this.requiredPublishedVersion(parseCanonicalId<"learning_syllabus_version">(replayed.versionId));
    const syllabus=await this.requiredSyllabus(id);active(syllabus);const draft=await this.currentDraft(id);if(!draft)publishInvalid();if(draft.revision!==input.expectedRevision)stale();
    const requiredKind=await this.profileApplicability(syllabus.owner),attachment=requiredKind?await this.profileAttachment(draft.id):null;
    if(requiredKind&&!attachment)profileRequired();if(requiredKind&&attachment?.profileKind!==requiredKind)profileKindMismatch();if(attachment&&attachment.state!=="DRAFT")profileImmutable();
    const plan=requiredKind?await this.prepareProfilePublication(requiredKind,{syllabus,version:draft,attachment:attachment!}):{statements:[],auditMetadata:null};
    const priorPublished=await this.latestPublished(id),at=this.clock().toISOString();
    const event=createAuditEvent(context,"catalog.syllabus.version_published","learning_syllabus_version",draft.id,{syllabusId:id,ownerType:syllabus.owner.type,ownerId:syllabus.owner.id,versionNumber:draft.versionNumber,priorPublishedVersionId:priorPublished?.id??null,priorPublishedVersionNumber:priorPublished?.versionNumber??null,beforeVersionState:"DRAFT",resultingVersionState:"PUBLISHED",profileKind:attachment?.profileKind??null,profileRevision:attachment?.revision??null,profileAdapterAudit:plan.auditMetadata,sourceType:draft.sourceType,sourceRef:draft.sourceRef,provenance:draft.provenance},{type:"user",id:input.actorUserId},at);
    const profileFreeze=attachment?this.db.prepare(`UPDATE learning_syllabus_profile_attachments SET state='FROZEN',revision=revision+1,frozen_by_user_id=?,frozen_at=? WHERE syllabus_version_id=? AND state='DRAFT' AND revision=?`).bind(input.actorUserId,at,draft.id,attachment.revision):null;
    const publish=this.db.prepare(`UPDATE learning_syllabus_versions SET state='PUBLISHED',published_by_user_id=?,published_at=?,revision=revision+1,updated_at=? WHERE id=? AND state='DRAFT' AND revision=?`).bind(input.actorUserId,at,at,draft.id,input.expectedRevision);
    const publicationPredicate=`EXISTS(SELECT 1 FROM learning_syllabus_versions WHERE id=? AND state='PUBLISHED' AND revision=? AND published_at=?)`;
    const audit=guardedAudit(this.db,event,publicationPredicate,[draft.id,input.expectedRevision+1,at]);
    const profileGuard=attachment?guardedReceipt(this.db,scope,input,draft.id,{versionId:draft.id},at,`EXISTS(SELECT 1 FROM learning_syllabus_profile_attachments a JOIN learning_syllabus_versions v ON v.id=a.syllabus_version_id WHERE a.syllabus_version_id=? AND a.state='FROZEN' AND a.revision=? AND a.frozen_at=? AND v.state='DRAFT' AND v.revision=?)`,[draft.id,attachment.revision+1,at,input.expectedRevision]):null;
    const statements=profileGuard?[profileFreeze!,profileGuard,...plan.statements,publish,audit]:[publish,audit,receipt(this.db,scope,input,draft.id,{versionId:draft.id},at)];
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){const raced=await this.replay<{versionId:string}>(scope,input);if(raced)return this.requiredPublishedVersion(parseCanonicalId<"learning_syllabus_version">(raced.versionId));const text=String(error);if(text.includes("NOT NULL constraint failed: command_receipts.id")||text.includes("NOT NULL constraint failed: audit_events.id")){if(attachment)profileStale();stale();}mapSyllabusError(error);}
    return this.requiredPublishedVersion(draft.id);
  }

  async createNextSyllabusDraft(id:LearningSyllabusId,input:ReplayEvidence&{actorUserId:CanonicalId<"access_user">}):Promise<LearningSyllabusVersion>{
    validateReplay(input);const scope="catalog.learning_syllabus.next_draft",replayed=await this.replay<{versionId:string}>(scope,input);if(replayed)return this.requiredVersion(parseCanonicalId<"learning_syllabus_version">(replayed.versionId));
    const syllabus=await this.requiredSyllabus(id);active(syllabus);if(await this.currentDraft(id))draftConflict("Syllabus already has a current DRAFT");const published=await this.latestPublished(id);if(!published)publishInvalid();const nextId=createCanonicalId<"learning_syllabus_version">(),at=this.clock().toISOString(),draft=versionAsDraftInput(published);
    try{await new D1AtomicWriter(this.db).commit([versionInsert(this.db,nextId,id,published.versionNumber+1,draft,input.actorUserId,at),receipt(this.db,scope,input,nextId,{versionId:nextId},at)]);}catch(error){const raced=await this.replay<{versionId:string}>(scope,input);if(raced)return this.requiredVersion(parseCanonicalId<"learning_syllabus_version">(raced.versionId));mapSyllabusError(error);}
    return this.requiredVersion(nextId);
  }

  async archiveSyllabus(context:RequestContext,id:LearningSyllabusId,input:{actorUserId:CanonicalId<"access_user">;expectedRevision:number;reason:string}):Promise<LearningSyllabus>{
    const syllabus=await this.requiredSyllabus(id);active(syllabus);if(syllabus.revision!==input.expectedRevision)stale();const reason=requiredText(input.reason,"reason",500),at=this.clock().toISOString(),event=createAuditEvent(context,"catalog.syllabus.archived","learning_syllabus",id,{ownerType:syllabus.owner.type,ownerId:syllabus.owner.id,beforeLifecycle:"ACTIVE",resultingLifecycle:"ARCHIVED",reason},{type:"user",id:input.actorUserId},at);
    const results=await new D1AtomicWriter(this.db).commit([this.db.prepare(`UPDATE learning_syllabi SET lifecycle='ARCHIVED',revision=revision+1,archived_by_user_id=?,archived_at=?,archive_reason=? WHERE id=? AND lifecycle='ACTIVE' AND revision=?`).bind(input.actorUserId,at,reason,id,input.expectedRevision),conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM learning_syllabi WHERE id=? AND lifecycle='ARCHIVED' AND archived_at=?)`,[id,at])]);
    if(Number(results[0]?.meta.changes??0)!==1)stale();return this.requiredSyllabus(id);
  }
  async identity(id:LearningSyllabusId):Promise<LearningSyllabus>{return this.requiredSyllabus(id);}
  async detail(id:LearningSyllabusId):Promise<LearningSyllabusDetail>{
    const syllabus=await this.requiredSyllabus(id),versions=(await this.db.prepare(`SELECT * FROM learning_syllabus_versions WHERE syllabus_id=? ORDER BY version_number DESC,id`).bind(id).all<VersionRow>()).results.map(mapVersion);
    return{syllabus,versions,currentDraft:versions.find(v=>v.state==='DRAFT')??null,latestPublished:versions.find(v=>v.state==='PUBLISHED')??null};
  }
  async ownerCatalog():Promise<LearningSyllabusOwnerCatalog>{
    const housePaths=(await this.db.prepare(`SELECT p.id,p.code,p.display_name displayName,p.status FROM path_programs p WHERE p.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM learning_curriculum_path_mappings m WHERE m.path_program_id=p.id) ORDER BY p.display_name,p.id`).all<{id:string;code:string;displayName:string;status:string}>()).results;
    const houseCurricula=(await this.db.prepare(`SELECT id,code,lifecycle FROM learning_curriculum_owners WHERE lifecycle='ACTIVE' ORDER BY code,id`).all<{id:string;code:string;lifecycle:string}>()).results;
    return{housePaths,houseCurricula,toppiPrograms:TOPPI_PROGRAM_DEFINITIONS.map(program=>({id:program.id,code:program.code}))};
  }
  async list(owner?:LearningSyllabusOwner):Promise<LearningSyllabusSummary[]>{
    const rows=owner?(await this.db.prepare(`SELECT * FROM learning_syllabi WHERE owner_type=? AND owner_id=? ORDER BY code,id LIMIT 100`).bind(owner.type,owner.id).all<SyllabusRow>()).results:(await this.db.prepare(`SELECT * FROM learning_syllabi ORDER BY owner_type,owner_id,code,id LIMIT 100`).all<SyllabusRow>()).results;
    return Promise.all(rows.map(async row=>{const syllabus=mapSyllabus(row),draft=await this.currentDraft(syllabus.id),published=await this.latestPublished(syllabus.id);return{syllabus,currentDraftVersionNumber:draft?.versionNumber??null,latestPublishedVersionNumber:published?.versionNumber??null,latestPublishedTitle:published?.title??null};}));
  }
  async publishedVersion(id:LearningSyllabusVersionId):Promise<LearningSyllabusVersion|null>{const row=await this.db.prepare(`SELECT * FROM learning_syllabus_versions WHERE id=? AND state='PUBLISHED'`).bind(id).first<VersionRow>();return row?mapVersion(row):null;}
  async publishedCatalog(owner:LearningSyllabusOwner,limit=100):Promise<LearningSyllabusVersion[]>{
    const bounded=Math.max(1,Math.min(100,Math.trunc(limit)));const rows=await this.db.prepare(`SELECT v.* FROM learning_syllabus_versions v JOIN learning_syllabi s ON s.id=v.syllabus_id WHERE s.owner_type=? AND s.owner_id=? AND s.lifecycle='ACTIVE' AND v.state='PUBLISHED' AND v.version_number=(SELECT MAX(v2.version_number) FROM learning_syllabus_versions v2 WHERE v2.syllabus_id=s.id AND v2.state='PUBLISHED') ORDER BY s.code,s.id LIMIT ?`).bind(owner.type,owner.id,bounded).all<VersionRow>();return rows.results.map(mapVersion);
  }
  private async requiredSyllabus(id:LearningSyllabusId):Promise<LearningSyllabus>{const row=await this.db.prepare(`SELECT * FROM learning_syllabi WHERE id=?`).bind(id).first<SyllabusRow>();if(!row)notFound();return mapSyllabus(row);}
  private async requiredVersion(id:LearningSyllabusVersionId):Promise<LearningSyllabusVersion>{const row=await this.db.prepare(`SELECT * FROM learning_syllabus_versions WHERE id=?`).bind(id).first<VersionRow>();if(!row)notFound();return mapVersion(row);}
  private async requiredPublishedVersion(id:LearningSyllabusVersionId):Promise<LearningSyllabusVersion>{const value=await this.publishedVersion(id);if(!value)notFound();return value;}
  private async currentDraft(id:LearningSyllabusId):Promise<LearningSyllabusVersion|null>{const row=await this.db.prepare(`SELECT * FROM learning_syllabus_versions WHERE syllabus_id=? AND state='DRAFT'`).bind(id).first<VersionRow>();return row?mapVersion(row):null;}
  private async latestPublished(id:LearningSyllabusId):Promise<LearningSyllabusVersion|null>{const row=await this.db.prepare(`SELECT * FROM learning_syllabus_versions WHERE syllabus_id=? AND state='PUBLISHED' ORDER BY version_number DESC LIMIT 1`).bind(id).first<VersionRow>();return row?mapVersion(row):null;}
  private async requireOwner(owner:LearningSyllabusOwner):Promise<void>{
    if(owner.type==='TOPPI_PROGRAM'){if(!findToppiProgramById(owner.id))ownerInvalid();return;}
    if(owner.type==='HOUSE_CURRICULUM'){const row=await this.db.prepare(`SELECT 1 ok FROM learning_curriculum_owners WHERE id=? AND lifecycle='ACTIVE'`).bind(owner.id).first();if(!row)ownerInvalid();return;}
    const row=await this.db.prepare(`SELECT 1 ok FROM path_programs p WHERE p.id=? AND p.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM learning_curriculum_path_mappings m WHERE m.path_program_id=p.id)`).bind(owner.id).first();if(!row)ownerInvalid();
  }
  private async prepareProfilePublication(kind:LearningSyllabusProfileKind,input:{syllabus:LearningSyllabus;version:LearningSyllabusVersion;attachment:LearningSyllabusProfileAttachment}):Promise<LearningSyllabusProfilePublicationPlan>{
    const adapter=this.profileAdapters[kind];if(!adapter)profileDependencyUnavailable();
    const plan=await adapter.preparePublication(input);
    if(!plan||!Array.isArray(plan.statements)||plan.statements.length>20)profileDependencyUnavailable();
    const auditMetadata=plan.auditMetadata??null;try{if(auditMetadata!==null&&JSON.stringify(auditMetadata).length>4000)profileDependencyUnavailable();}catch{profileDependencyUnavailable();}
    return{statements:plan.statements,auditMetadata};
  }
  private async normalizeDraft(input:LearningSyllabusDraftInput){const tags=normalizeTags(input.tags??[]),thumbnailMediaId=input.thumbnailMediaId??null,coverMediaId=input.coverMediaId??null;await this.requirePublicMedia(thumbnailMediaId,coverMediaId);const provenance=input.provenance??null;if(provenance!==null&&JSON.stringify(provenance).length>4000)invalid("provenance");return{title:requiredText(input.title,"title",200),shortDescription:optionalText(input.shortDescription,500),publicDescription:optionalText(input.publicDescription,4000),tags,thumbnailMediaId,coverMediaId,sourceType:optionalText(input.sourceType,64),sourceRef:optionalText(input.sourceRef,500),provenance};}
  private async requirePublicMedia(...ids:Array<CanonicalId<"media_asset">|null>){for(const id of ids){if(!id)continue;const asset=await this.media.get(id);if(!asset||asset.status!=='ready'||asset.deliveryClass!=='PUBLIC')mediaUnavailable();}}
  private async replay<T>(scope:string,input:ReplayEvidence):Promise<T|null>{const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,input.idempotencyKeyHash).first<ReceiptRow>();if(!row)return null;if(row.request_fingerprint!==input.requestFingerprint)idempotencyConflict();return JSON.parse(row.result_json) as T;}
}
function versionInsert(db:D1Database,id:LearningSyllabusVersionId,syllabusId:LearningSyllabusId,versionNumber:number,draft:ReturnType<typeof normalizedDraftShape>,actor:CanonicalId<"access_user">,at:string){return db.prepare(`INSERT INTO learning_syllabus_versions(id,syllabus_id,version_number,state,title,short_description,public_description,tags_json,thumbnail_media_id,cover_media_id,source_type,source_ref,provenance_json,revision,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'DRAFT',?,?,?,?,?,?,?,?,?,1,?,?,?)`).bind(id,syllabusId,versionNumber,draft.title,draft.shortDescription,draft.publicDescription,JSON.stringify(draft.tags),draft.thumbnailMediaId,draft.coverMediaId,draft.sourceType,draft.sourceRef,draft.provenance===null?null:JSON.stringify(draft.provenance),actor,at,at);}
function normalizedDraftShape(input:{title:string;shortDescription:string|null;publicDescription:string|null;tags:string[];thumbnailMediaId:CanonicalId<"media_asset">|null;coverMediaId:CanonicalId<"media_asset">|null;sourceType:string|null;sourceRef:string|null;provenance:Record<string,unknown>|null}){return input;}
function versionAsDraftInput(value:LearningSyllabusVersion){return normalizedDraftShape({title:value.title,shortDescription:value.shortDescription,publicDescription:value.publicDescription,tags:[...value.tags],thumbnailMediaId:value.thumbnailMediaId,coverMediaId:value.coverMediaId,sourceType:value.sourceType,sourceRef:value.sourceRef,provenance:value.provenance});}
function receipt(db:D1Database,scope:string,input:ReplayEvidence,subjectId:CanonicalId,result:Record<string,unknown>,at:string){return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,subjectId,JSON.stringify(result),at);}
function guardedReceipt(db:D1Database,scope:string,input:ReplayEvidence,subjectId:CanonicalId,result:Record<string,unknown>,at:string,predicate:string,args:unknown[]){return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES((SELECT ? WHERE ${predicate}),?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),...args,scope,input.idempotencyKeyHash,input.requestFingerprint,subjectId,JSON.stringify(result),at);}
function guardedAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>,predicate:string,args:unknown[]){return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES((SELECT ? WHERE ${predicate}),?,?,?,?,?,?,?,?,?,?,?)`).bind(event.id,...args,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion);}
function conditionalAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>,predicate:string,args:unknown[]){return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);}
function mapSyllabus(row:SyllabusRow):LearningSyllabus{const owner:LearningSyllabusOwner=row.owner_type==='HOUSE_PATH'?{type:'HOUSE_PATH',id:parseCanonicalId<"path_program">(row.owner_id)}:row.owner_type==='TOPPI_PROGRAM'?{type:'TOPPI_PROGRAM',id:parseCanonicalId<"toppi_program">(row.owner_id)}:{type:'HOUSE_CURRICULUM',id:parseCanonicalId<"learning_curriculum_owner">(row.owner_id)};return{id:parseCanonicalId<"learning_syllabus">(row.id),owner,code:row.code,lifecycle:row.lifecycle,revision:row.revision,createdByUserId:parseCanonicalId<"access_user">(row.created_by_user_id),createdAt:row.created_at,archivedByUserId:row.archived_by_user_id?parseCanonicalId<"access_user">(row.archived_by_user_id):null,archivedAt:row.archived_at,archiveReason:row.archive_reason};}
function mapProfileAttachment(row:ProfileAttachmentRow):LearningSyllabusProfileAttachment{return{syllabusVersionId:parseCanonicalId<"learning_syllabus_version">(row.syllabus_version_id),profileKind:row.profile_kind,state:row.state,revision:row.revision,createdByUserId:parseCanonicalId<"access_user">(row.created_by_user_id),createdAt:row.created_at,frozenByUserId:row.frozen_by_user_id?parseCanonicalId<"access_user">(row.frozen_by_user_id):null,frozenAt:row.frozen_at};}
function mapVersion(row:VersionRow):LearningSyllabusVersion{return{id:parseCanonicalId<"learning_syllabus_version">(row.id),syllabusId:parseCanonicalId<"learning_syllabus">(row.syllabus_id),versionNumber:row.version_number,state:row.state,title:row.title,shortDescription:row.short_description,publicDescription:row.public_description,tags:JSON.parse(row.tags_json) as string[],thumbnailMediaId:row.thumbnail_media_id?parseCanonicalId<"media_asset">(row.thumbnail_media_id):null,coverMediaId:row.cover_media_id?parseCanonicalId<"media_asset">(row.cover_media_id):null,sourceType:row.source_type,sourceRef:row.source_ref,provenance:row.provenance_json?JSON.parse(row.provenance_json) as Record<string,unknown>:null,revision:row.revision,createdByUserId:parseCanonicalId<"access_user">(row.created_by_user_id),createdAt:row.created_at,updatedAt:row.updated_at,publishedByUserId:row.published_by_user_id?parseCanonicalId<"access_user">(row.published_by_user_id):null,publishedAt:row.published_at};}
function normalizedCode(value:string){const code=value.trim().toLowerCase();if(!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(code)||code.length>64)invalid("code");return code;}
function requiredText(value:string,field:string,max:number){if(typeof value!=='string')invalid(field);const text=value.trim();if(!text||text.length>max)invalid(field);return text;}
function optionalText(value:string|null|undefined,max:number){if(value===null||value===undefined||!value.trim())return null;const text=value.trim();if(text.length>max)invalid("text");return text;}
function normalizeTags(values:readonly string[]){if(values.length>20)invalid("tags");const tags=values.map(value=>requiredText(value,"tag",64));if(new Set(tags).size!==tags.length)invalid("tags");if(JSON.stringify(tags).length>2000)invalid("tags");return tags;}
function validateReplay(input:ReplayEvidence){if(!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(input.requestFingerprint))invalid("idempotency");}
function mapSyllabusError(error:unknown):never{const message=String(error);if(message.includes('SYLLABUS_PROFILE_REQUIRED'))profileRequired();if(message.includes('SYLLABUS_PROFILE_KIND_MISMATCH'))profileKindMismatch();if(message.includes('SYLLABUS_PROFILE_PUBLISHED_IMMUTABLE'))profileImmutable();if(message.includes('SYLLABUS_OWNER_INVALID'))ownerInvalid();if(message.includes('SYLLABUS_ARCHIVED'))archived();if(message.includes('SYLLABUS_PUBLISHED_IMMUTABLE'))publishedImmutable();if(message.includes('SYLLABUS_DRAFT_CONFLICT'))draftConflict();if(message.includes('SYLLABUS_MEDIA_UNAVAILABLE'))mediaUnavailable();if(message.includes('UNIQUE constraint failed: learning_syllabi.owner_type'))codeConflict();if(message.includes('idx_learning_syllabus_one_draft'))draftConflict();throw error;}
function invalid(field:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Learning Syllabus request contains invalid data",category:"validation",httpStatus:400,details:{field}});}
function notFound():never{throw new DomainError({code:ErrorCode.SyllabusNotFound,message:"Learning Syllabus was not found",category:"not_found",httpStatus:404});}
function ownerInvalid():never{throw new DomainError({code:ErrorCode.SyllabusOwnerInvalid,message:"Learning Syllabus owner is invalid",category:"conflict",httpStatus:409});}
function codeConflict():never{throw new DomainError({code:ErrorCode.SyllabusCodeConflict,message:"Learning Syllabus code already exists for this owner",category:"conflict",httpStatus:409});}
function draftConflict(message="Learning Syllabus DRAFT conflicts with canonical state"):never{throw new DomainError({code:ErrorCode.SyllabusDraftConflict,message,category:"conflict",httpStatus:409});}
function publishedImmutable():never{throw new DomainError({code:ErrorCode.SyllabusPublishedImmutable,message:"Published Learning Syllabus versions are immutable",category:"conflict",httpStatus:409});}
function publishInvalid():never{throw new DomainError({code:ErrorCode.SyllabusPublishInvalid,message:"Learning Syllabus cannot be published from the current state",category:"conflict",httpStatus:409});}
function archived():never{throw new DomainError({code:ErrorCode.SyllabusArchived,message:"Archived Learning Syllabus cannot be changed",category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.SyllabusStaleRevision,message:"Learning Syllabus revision is stale",category:"conflict",httpStatus:409});}
function idempotencyConflict():never{throw new DomainError({code:ErrorCode.SyllabusIdempotencyConflict,message:"Idempotency key was reused with a different Learning Syllabus request",category:"conflict",httpStatus:409});}
function mediaUnavailable():never{throw new DomainError({code:ErrorCode.CatalogMediaDeliveryClassMismatch,message:"Learning Syllabus media must be ready for PUBLIC delivery",category:"conflict",httpStatus:409});}
function profileRequired():never{throw new DomainError({code:ErrorCode.SyllabusProfileRequired,message:"Learning Syllabus requires a compatible content profile before publication",category:"conflict",httpStatus:409});}
function profileKindMismatch():never{throw new DomainError({code:ErrorCode.SyllabusProfileKindMismatch,message:"Learning Syllabus profile kind does not match canonical applicability",category:"conflict",httpStatus:409});}
function profileStale():never{throw new DomainError({code:ErrorCode.SyllabusProfileStaleRevision,message:"Learning Syllabus profile revision is stale",category:"conflict",httpStatus:409});}
function profileDependencyUnavailable():never{throw new DomainError({code:ErrorCode.SyllabusProfileDependencyUnavailable,message:"Learning Syllabus profile validator is unavailable",category:"infrastructure",httpStatus:503,retryable:true});}
function profileImmutable():never{throw new DomainError({code:ErrorCode.SyllabusProfilePublishedImmutable,message:"Published Learning Syllabus profile is immutable",category:"conflict",httpStatus:409});}
function active(value:LearningSyllabus){if(value.lifecycle!=='ACTIVE')archived();}
