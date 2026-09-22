import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { resolvePublicMediaUrl } from "../../media/application/media-storage";
import { MediaAssetService } from "../../media/application/media-asset-service";
import type { MediaAsset } from "../../media/domain/media-asset";
import type {
  WebCmsContentKind, WebCmsLocale, WebCmsManifestEntry, WebCmsRevisionId, WebCmsSite,
  WebCmsSlotId, WebCmsValue,
} from "../domain/editorial-content";

export interface WebCmsReplayEvidence { idempotencyKeyHash: string; requestFingerprint: string }
export interface WebCmsSlotSummary {
  id: WebCmsSlotId;
  site: WebCmsSite;
  page: string;
  key: string;
  kind: WebCmsContentKind;
  status: "ACTIVE" | "RETIRED";
  currentRevision: number;
  sourceFallback: WebCmsValue;
  draftRevisionId: WebCmsRevisionId | null;
  publishedRevisionId: WebCmsRevisionId | null;
}
export interface WebCmsRevision {
  id: WebCmsRevisionId;
  slotId: WebCmsSlotId;
  revision: number;
  state: "DRAFT" | "PUBLISHED";
  value: WebCmsValue;
  rollbackSourceRevisionId: WebCmsRevisionId | null;
  createdAt: string;
  createdByUserId: CanonicalId<"access_user">;
  publishedAt: string | null;
}
export interface WebCmsSlotDetail extends WebCmsSlotSummary {
  draft: WebCmsRevision | null;
  published: WebCmsRevision | null;
}
export interface WebCmsPublicBundle {
  site: WebCmsSite;
  locale: WebCmsLocale;
  pages: Array<{
    page: string;
    slots: Array<{
      key: string;
      kind: WebCmsContentKind;
      source: "PUBLISHED" | "FALLBACK";
      value: string | {
        mediaAssetId: CanonicalId<"media_asset">;
        url: string;
        mimeType: string;
        width: number | null;
        height: number | null;
        alt: string;
      };
    }>;
  }>;
}

interface SlotRow {
  id:string;site:WebCmsSite;page:string;slot_key:string;content_kind:WebCmsContentKind;status:"ACTIVE"|"RETIRED";
  fallback_text_vi:string|null;fallback_text_en:string|null;fallback_media_asset_id:string|null;fallback_alt_vi:string|null;fallback_alt_en:string|null;
  current_revision:number;current_draft_revision_id:string|null;current_published_revision_id:string|null;
}
interface RevisionRow {
  id:string;slot_id:string;revision_number:number;revision_state:"DRAFT"|"PUBLISHED";text_vi:string|null;text_en:string|null;
  media_asset_id:string|null;alt_vi:string|null;alt_en:string|null;rollback_source_revision_id:string|null;created_at:string;created_by_user_id:string;published_at:string|null;
}
interface ReceiptRow { request_fingerprint:string;result_json:string }

const SCOPES = {
  sync: "web_cms.manifest.sync",
  save: "web_cms.draft.save",
  publish: "web_cms.slot.publish",
  rollback: "web_cms.slot.rollback",
} as const;

export class WebCmsService {
  private readonly writer: D1AtomicWriter;
  private readonly audit: AuditRepository;
  private readonly media: MediaAssetService;

  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {
    this.writer = new D1AtomicWriter(db);
    this.audit = new AuditRepository(db);
    this.media = new MediaAssetService(db);
  }

  async manifestState(site: WebCmsSite): Promise<{ revision: number; slots: WebCmsSlotSummary[] }> {
    const manifest = await this.db.prepare("SELECT revision FROM web_cms_manifests WHERE site=?").bind(site).first<{ revision: number }>();
    if (!manifest) invalid("Web CMS manifest is missing");
    return { revision: manifest.revision, slots: await this.registry({ site }) };
  }

  async registry(filter: { site?: WebCmsSite; page?: string; includeRetired?: boolean } = {}): Promise<WebCmsSlotSummary[]> {
    const clauses: string[] = [];
    const bindings: unknown[] = [];
    if (filter.site) { clauses.push("site=?"); bindings.push(filter.site); }
    if (filter.page) { clauses.push("page=?"); bindings.push(filter.page); }
    if (!filter.includeRetired) clauses.push("status='ACTIVE'");
    const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
    const rows = (await this.db.prepare(`SELECT * FROM web_cms_slots${where} ORDER BY site,page,slot_key`).bind(...bindings).all<SlotRow>()).results;
    return rows.map(mapSlot);
  }

  async detail(slotId: WebCmsSlotId): Promise<WebCmsSlotDetail> {
    const row = await this.requiredSlot(slotId, false);
    const [draft, published] = await Promise.all([
      row.current_draft_revision_id ? this.revision(parseCanonicalId<"web_cms_revision">(row.current_draft_revision_id)) : null,
      row.current_published_revision_id ? this.revision(parseCanonicalId<"web_cms_revision">(row.current_published_revision_id)) : null,
    ]);
    return { ...mapSlot(row), draft, published };
  }

  async history(slotId: WebCmsSlotId): Promise<WebCmsRevision[]> {
    await this.requiredSlot(slotId, false);
    const rows = (await this.db.prepare("SELECT * FROM web_cms_revisions WHERE slot_id=? ORDER BY revision_number DESC").bind(slotId).all<RevisionRow>()).results;
    return rows.map(mapRevision);
  }

  async syncManifest(context: RequestContext, actorUserId: CanonicalId<"access_user">, input: WebCmsReplayEvidence & {
    site: WebCmsSite;
    expectedRevision: number;
    slots: WebCmsManifestEntry[];
  }): Promise<{ site:WebCmsSite;revision:number;registeredCount:number;retiredCount:number }> {
    const replay = await this.replay<typeof input, {site:WebCmsSite;revision:number;registeredCount:number;retiredCount:number}>(SCOPES.sync, input);
    if (replay) return replay;
    validateReplay(input);
    const manifest = await this.db.prepare("SELECT revision FROM web_cms_manifests WHERE site=?").bind(input.site).first<{revision:number}>();
    if (!manifest) invalid();
    if (manifest.revision !== input.expectedRevision) stale();
    const existing = (await this.db.prepare("SELECT * FROM web_cms_slots WHERE site=? ORDER BY page,slot_key").bind(input.site).all<SlotRow>()).results;
    const byIdentity = new Map(existing.map((row) => [`${row.page}\u0000${row.slot_key}`, row]));
    for (const entry of input.slots) {
      const prior = byIdentity.get(`${entry.page}\u0000${entry.key}`);
      if (prior?.status === "RETIRED") retired();
      if (prior && prior.content_kind !== entry.kind) invalid("A registered Web CMS slot kind cannot change");
      await this.validateMedia(entry.fallback);
    }
    const retained = new Set(input.slots.map((entry) => `${entry.page}\u0000${entry.key}`));
    const retiredCount = existing.filter((row) => row.status === "ACTIVE" && !retained.has(`${row.page}\u0000${row.slot_key}`)).length;
    const newCount = input.slots.filter((entry) => !byIdentity.has(`${entry.page}\u0000${entry.key}`)).length;
    const result = { site:input.site, revision:input.expectedRevision+1, registeredCount:input.slots.length, retiredCount };
    const at = this.clock().toISOString();
    const statements: D1PreparedStatement[] = [this.receipt(SCOPES.sync, input, input.site, null, input.expectedRevision, result, actorUserId, at)];
    for (const entry of input.slots) {
      const prior = byIdentity.get(`${entry.page}\u0000${entry.key}`);
      const fallback = columns(entry.fallback);
      if (prior) {
        statements.push(this.db.prepare(`UPDATE web_cms_slots SET fallback_text_vi=?,fallback_text_en=?,fallback_media_asset_id=?,fallback_alt_vi=?,fallback_alt_en=?,current_revision=current_revision+1,updated_at=? WHERE id=? AND status='ACTIVE'`)
          .bind(fallback.textVi,fallback.textEn,fallback.mediaAssetId,fallback.altVi,fallback.altEn,at,prior.id));
      } else {
        statements.push(this.db.prepare(`INSERT INTO web_cms_slots(id,site,page,slot_key,content_kind,status,fallback_text_vi,fallback_text_en,fallback_media_asset_id,fallback_alt_vi,fallback_alt_en,current_revision,registered_at,registered_by_user_id,updated_at) VALUES(?,?,?,?,?,'ACTIVE',?,?,?,?,?,1,?,?,?)`)
          .bind(createCanonicalId<"web_cms_slot">(),input.site,entry.page,entry.key,entry.kind,fallback.textVi,fallback.textEn,fallback.mediaAssetId,fallback.altVi,fallback.altEn,at,actorUserId,at));
      }
    }
    for (const prior of existing) if (prior.status === "ACTIVE" && !retained.has(`${prior.page}\u0000${prior.slot_key}`)) {
      statements.push(this.db.prepare("UPDATE web_cms_slots SET status='RETIRED',retired_at=?,updated_at=?,current_revision=current_revision+1 WHERE id=? AND status='ACTIVE'").bind(at,at,prior.id));
    }
    statements.push(
      this.db.prepare("UPDATE web_cms_manifests SET revision=revision+1,synced_at=?,synced_by_user_id=? WHERE site=? AND revision=?").bind(at,actorUserId,input.site,input.expectedRevision),
      this.audit.prepareAppend(createAuditEvent(context,"web_cms.manifest_synced","web_cms_manifest",null,{site:input.site,beforeRevision:input.expectedRevision,afterRevision:result.revision,newCount,retiredCount},undefined,at)),
    );
    return this.commitWithReplay(SCOPES.sync,input,statements,result);
  }

  async saveDraft(context: RequestContext, actorUserId: CanonicalId<"access_user">, slotId: WebCmsSlotId, input: WebCmsReplayEvidence & {
    expectedRevision: number;
    value: WebCmsValue;
  }): Promise<WebCmsRevision> {
    const replay = await this.replay<typeof input, WebCmsRevision>(SCOPES.save, input);
    if (replay) return replay;
    validateReplay(input);
    const slot = await this.requiredActiveSlot(slotId);
    expected(slot, input.expectedRevision);
    assertValueKind(slot.content_kind, input.value);
    await this.validateMedia(input.value);
    const at = this.clock().toISOString();
    const result = revisionResult(slot, input.value, "DRAFT", actorUserId, at);
    const values = columns(input.value);
    return this.commitWithReplay(SCOPES.save,input,[
        this.receipt(SCOPES.save,input,slot.site,slotId,input.expectedRevision,result,actorUserId,at),
        this.db.prepare(`INSERT INTO web_cms_revisions(id,slot_id,revision_number,revision_state,text_vi,text_en,media_asset_id,alt_vi,alt_en,created_at,created_by_user_id) VALUES(?,?,?,'DRAFT',?,?,?,?,?,?,?)`).bind(result.id,slotId,result.revision,values.textVi,values.textEn,values.mediaAssetId,values.altVi,values.altEn,at,actorUserId),
        this.db.prepare("UPDATE web_cms_slots SET current_revision=?,current_draft_revision_id=?,updated_at=? WHERE id=? AND status='ACTIVE' AND current_revision=?").bind(result.revision,result.id,at,slotId,input.expectedRevision),
        this.audit.prepareAppend(createAuditEvent(context,"web_cms.draft_saved","web_cms_slot",slotId,{site:slot.site,page:slot.page,key:slot.slot_key,beforeRevision:input.expectedRevision,afterRevision:result.revision,mediaAssetId:values.mediaAssetId},undefined,at)),
    ],result);
  }

  async publishSlot(context: RequestContext, actorUserId: CanonicalId<"access_user">, slotId: WebCmsSlotId, input: WebCmsReplayEvidence & { expectedRevision:number }): Promise<WebCmsRevision> {
    const replay = await this.replay<typeof input, WebCmsRevision>(SCOPES.publish, input);
    if (replay) return replay;
    validateReplay(input);
    const slot = await this.requiredActiveSlot(slotId); expected(slot,input.expectedRevision);
    if (!slot.current_draft_revision_id) publishConflict();
    const draft = await this.requiredRevision(parseCanonicalId<"web_cms_revision">(slot.current_draft_revision_id));
    await this.validateMedia(draft.value);
    const at=this.clock().toISOString(), result=revisionResult(slot,draft.value,"PUBLISHED",actorUserId,at), values=columns(draft.value);
    const statements=[
      this.receipt(SCOPES.publish,input,slot.site,slotId,input.expectedRevision,result,actorUserId,at),
      this.db.prepare(`INSERT INTO web_cms_revisions(id,slot_id,revision_number,revision_state,text_vi,text_en,media_asset_id,alt_vi,alt_en,created_at,created_by_user_id,published_at) VALUES(?,?,?,'PUBLISHED',?,?,?,?,?,?,?,?)`).bind(result.id,slotId,result.revision,values.textVi,values.textEn,values.mediaAssetId,values.altVi,values.altEn,at,actorUserId,at),
      this.db.prepare("UPDATE web_cms_slots SET current_revision=?,current_draft_revision_id=NULL,current_published_revision_id=?,updated_at=? WHERE id=? AND status='ACTIVE' AND current_revision=?").bind(result.revision,result.id,at,slotId,input.expectedRevision),
      this.audit.prepareAppend(createAuditEvent(context,"web_cms.slot_published","web_cms_slot",slotId,{site:slot.site,page:slot.page,key:slot.slot_key,beforeRevision:input.expectedRevision,afterRevision:result.revision,draftRevisionId:draft.id,mediaAssetId:values.mediaAssetId},undefined,at)),
    ];
    if(values.mediaAssetId)statements.push(this.audit.prepareAppend(createAuditEvent(context,"web_cms.media_associated","web_cms_slot",slotId,{site:slot.site,page:slot.page,key:slot.slot_key,revisionId:result.id,mediaAssetId:values.mediaAssetId},undefined,at)));
    return this.commitWithReplay(SCOPES.publish,input,statements,result);
  }

  async rollbackSlot(context:RequestContext,actorUserId:CanonicalId<"access_user">,slotId:WebCmsSlotId,input:WebCmsReplayEvidence&{expectedRevision:number;targetRevisionId:WebCmsRevisionId}):Promise<WebCmsRevision>{
    const replay=await this.replay<typeof input,WebCmsRevision>(SCOPES.rollback,input);if(replay)return replay;validateReplay(input);
    const slot=await this.requiredActiveSlot(slotId);expected(slot,input.expectedRevision);
    const target=await this.revision(input.targetRevisionId);if(!target||target.slotId!==slotId||target.state!=="PUBLISHED")rollbackTargetMissing();await this.validateMedia(target.value);
    const at=this.clock().toISOString(),result={...revisionResult(slot,target.value,"PUBLISHED",actorUserId,at),rollbackSourceRevisionId:target.id},values=columns(target.value);
    const statements=[this.receipt(SCOPES.rollback,input,slot.site,slotId,input.expectedRevision,result,actorUserId,at),
      this.db.prepare(`INSERT INTO web_cms_revisions(id,slot_id,revision_number,revision_state,text_vi,text_en,media_asset_id,alt_vi,alt_en,rollback_source_revision_id,created_at,created_by_user_id,published_at) VALUES(?,?,?,'PUBLISHED',?,?,?,?,?,?,?,?,?)`).bind(result.id,slotId,result.revision,values.textVi,values.textEn,values.mediaAssetId,values.altVi,values.altEn,target.id,at,actorUserId,at),
      this.db.prepare("UPDATE web_cms_slots SET current_revision=?,current_draft_revision_id=NULL,current_published_revision_id=?,updated_at=? WHERE id=? AND status='ACTIVE' AND current_revision=?").bind(result.revision,result.id,at,slotId,input.expectedRevision),
      this.audit.prepareAppend(createAuditEvent(context,"web_cms.slot_rolled_back","web_cms_slot",slotId,{site:slot.site,page:slot.page,key:slot.slot_key,beforeRevision:input.expectedRevision,afterRevision:result.revision,targetRevisionId:target.id,mediaAssetId:values.mediaAssetId},undefined,at))];
    if(values.mediaAssetId)statements.push(this.audit.prepareAppend(createAuditEvent(context,"web_cms.media_associated","web_cms_slot",slotId,{site:slot.site,page:slot.page,key:slot.slot_key,revisionId:result.id,mediaAssetId:values.mediaAssetId,rollback:true},undefined,at)));
    return this.commitWithReplay(SCOPES.rollback,input,statements,result);
  }

  async publicBundle(site:WebCmsSite,locale:WebCmsLocale):Promise<WebCmsPublicBundle>{
    const rows=(await this.db.prepare(`SELECT s.*,r.text_vi r_text_vi,r.text_en r_text_en,r.media_asset_id r_media_asset_id,r.alt_vi r_alt_vi,r.alt_en r_alt_en FROM web_cms_slots s LEFT JOIN web_cms_revisions r ON r.id=s.current_published_revision_id AND r.revision_state='PUBLISHED' WHERE s.site=? AND s.status='ACTIVE' ORDER BY s.page,s.slot_key`).bind(site).all<SlotRow&{r_text_vi:string|null;r_text_en:string|null;r_media_asset_id:string|null;r_alt_vi:string|null;r_alt_en:string|null}>()).results;
    const pages=new Map<string,WebCmsPublicBundle["pages"][number]>();
    for(const row of rows){let page=pages.get(row.page);if(!page){page={page:row.page,slots:[]};pages.set(row.page,page);}
      if(row.content_kind==='IMAGE'){
        const published=Boolean(row.r_media_asset_id),mediaId=parseCanonicalId<"media_asset">((published?row.r_media_asset_id:row.fallback_media_asset_id)!),alt=(published?(locale==='vi'?row.r_alt_vi:row.r_alt_en):(locale==='vi'?row.fallback_alt_vi:row.fallback_alt_en))!;
        const media=await this.publicMedia(mediaId);page.slots.push({key:row.slot_key,kind:row.content_kind,source:published?'PUBLISHED':'FALLBACK',value:{mediaAssetId:media.id,url:resolvePublicMediaUrl(media.objectKey),mimeType:media.mimeType,width:media.width,height:media.height,alt}});
      }else{
        const publishedValue=locale==='vi'?row.r_text_vi:row.r_text_en;const fallbackValue=locale==='vi'?row.fallback_text_vi:row.fallback_text_en;
        page.slots.push({key:row.slot_key,kind:row.content_kind,source:publishedValue!==null?'PUBLISHED':'FALLBACK',value:publishedValue??fallbackValue!});
      }
    }
    return{site,locale,pages:[...pages.values()]};
  }

  private async requiredSlot(id:WebCmsSlotId,activeOnly:boolean):Promise<SlotRow>{const row=await this.db.prepare("SELECT * FROM web_cms_slots WHERE id=?").bind(id).first<SlotRow>();if(!row)slotMissing();if(activeOnly&&row.status==='RETIRED')retired();return row;}
  private requiredActiveSlot(id:WebCmsSlotId){return this.requiredSlot(id,true);}
  private async revision(id:WebCmsRevisionId):Promise<WebCmsRevision|null>{const row=await this.db.prepare("SELECT * FROM web_cms_revisions WHERE id=?").bind(id).first<RevisionRow>();return row?mapRevision(row):null;}
  private async requiredRevision(id:WebCmsRevisionId):Promise<WebCmsRevision>{const value=await this.revision(id);if(!value)publishConflict();return value;}
  private async validateMedia(value:WebCmsValue):Promise<void>{if(value.type!=='IMAGE')return;const media=await this.media.get(value.mediaAssetId);if(!media||media.status!=='ready'||media.deliveryClass!=='PUBLIC'||!media.mimeType.startsWith('image/'))mediaInvalid();}
  private async publicMedia(id:CanonicalId<"media_asset">):Promise<MediaAsset>{const media=await this.media.get(id);if(!media||media.status!=='ready'||media.deliveryClass!=='PUBLIC'||!media.mimeType.startsWith('image/'))mediaInvalid();return media;}
  private async replay<I extends WebCmsReplayEvidence,T>(scope:string,input:I):Promise<T|null>{validateReplay(input);const row=await this.db.prepare("SELECT request_fingerprint,result_json FROM web_cms_command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(scope,input.idempotencyKeyHash).first<ReceiptRow>();if(!row)return null;if(row.request_fingerprint!==input.requestFingerprint)idempotencyConflict();return JSON.parse(row.result_json) as T;}
  private async commitWithReplay<I extends WebCmsReplayEvidence,T>(scope:typeof SCOPES[keyof typeof SCOPES],input:I,statements:D1PreparedStatement[],result:T):Promise<T>{try{await this.writer.commit(statements);return result;}catch(error){const replay=await this.replay<I,T>(scope,input);if(replay)return replay;mapPersistenceError(error);}}
  private receipt(scope:typeof SCOPES[keyof typeof SCOPES],input:WebCmsReplayEvidence,site:WebCmsSite,slotId:WebCmsSlotId|null,expectedRevision:number,result:unknown,actor:CanonicalId<"access_user">,at:string){return this.db.prepare(`INSERT INTO web_cms_command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,site,slot_id,expected_revision,committed_revision,result_json,completed_at,completed_by_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(createCanonicalId<"web_cms_command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,site,slotId,expectedRevision,expectedRevision+1,JSON.stringify(result),at,actor);}
}

function mapSlot(row:SlotRow):WebCmsSlotSummary{return{id:parseCanonicalId<"web_cms_slot">(row.id),site:row.site,page:row.page,key:row.slot_key,kind:row.content_kind,status:row.status,currentRevision:row.current_revision,sourceFallback:valueFromColumns(row.content_kind,row.fallback_text_vi,row.fallback_text_en,row.fallback_media_asset_id,row.fallback_alt_vi,row.fallback_alt_en),draftRevisionId:row.current_draft_revision_id?parseCanonicalId<"web_cms_revision">(row.current_draft_revision_id):null,publishedRevisionId:row.current_published_revision_id?parseCanonicalId<"web_cms_revision">(row.current_published_revision_id):null};}
function mapRevision(row:RevisionRow):WebCmsRevision{return{id:parseCanonicalId<"web_cms_revision">(row.id),slotId:parseCanonicalId<"web_cms_slot">(row.slot_id),revision:row.revision_number,state:row.revision_state,value:valueFromColumns(row.media_asset_id?'IMAGE':'BODY',row.text_vi,row.text_en,row.media_asset_id,row.alt_vi,row.alt_en),rollbackSourceRevisionId:row.rollback_source_revision_id?parseCanonicalId<"web_cms_revision">(row.rollback_source_revision_id):null,createdAt:row.created_at,createdByUserId:parseCanonicalId<"access_user">(row.created_by_user_id),publishedAt:row.published_at};}
function valueFromColumns(kind:WebCmsContentKind,textVi:string|null,textEn:string|null,mediaId:string|null,altVi:string|null,altEn:string|null):WebCmsValue{return kind==='IMAGE'?{type:'IMAGE',mediaAssetId:parseCanonicalId<"media_asset">(mediaId!),alt:{vi:altVi!,en:altEn!}}:{type:'TEXT',values:{vi:textVi,en:textEn}};}
function columns(value:WebCmsValue){return value.type==='IMAGE'?{textVi:null,textEn:null,mediaAssetId:value.mediaAssetId,altVi:value.alt.vi,altEn:value.alt.en}:{textVi:value.values.vi,textEn:value.values.en,mediaAssetId:null,altVi:null,altEn:null};}
function revisionResult(slot:SlotRow,value:WebCmsValue,state:"DRAFT"|"PUBLISHED",actor:CanonicalId<"access_user">,at:string):WebCmsRevision{return{id:createCanonicalId<"web_cms_revision">(),slotId:parseCanonicalId<"web_cms_slot">(slot.id),revision:slot.current_revision+1,state,value,rollbackSourceRevisionId:null,createdAt:at,createdByUserId:actor,publishedAt:state==='PUBLISHED'?at:null};}
function assertValueKind(kind:WebCmsContentKind,value:WebCmsValue){if((kind==='IMAGE')!==(value.type==='IMAGE'))invalid();}
function expected(slot:SlotRow,value:number){if(slot.current_revision!==value)stale();}
function validateReplay(input:WebCmsReplayEvidence){if(!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(input.requestFingerprint))invalid("Web CMS replay evidence is invalid");}
function mapPersistenceError(error:unknown):never{const value=String(error);if(value.includes('WEB_CMS_STALE_REVISION'))stale(error);if(value.includes('WEB_CMS_MEDIA_INVALID'))mediaInvalid(error);if(value.includes('WEB_CMS_SLOT_RETIRED'))retired(error);if(value.includes('WEB_CMS_INVALID_VALUE')||value.includes('CHECK constraint'))invalid(undefined,error);if(value.includes('UNIQUE constraint'))invalid("Web CMS manifest identity conflicts with an existing slot",error);throw error;}
function slotMissing():never{throw new DomainError({code:ErrorCode.WebCmsSlotNotFound,message:"Web CMS slot was not found",category:"not_found",httpStatus:404});}
function retired(cause?:unknown):never{throw new DomainError({code:ErrorCode.WebCmsSlotRetired,message:"Web CMS slot is retired",category:"conflict",httpStatus:409,...(cause===undefined?{}:{cause})});}
function invalid(message="Web CMS value is invalid",cause?:unknown):never{throw new DomainError({code:ErrorCode.WebCmsInvalidValue,message,category:"validation",httpStatus:400,...(cause===undefined?{}:{cause})});}
function stale(cause?:unknown):never{throw new DomainError({code:ErrorCode.WebCmsStaleRevision,message:"Web CMS expected revision is stale",category:"conflict",httpStatus:409,...(cause===undefined?{}:{cause})});}
function publishConflict():never{throw new DomainError({code:ErrorCode.WebCmsPublishConflict,message:"Web CMS slot has no publishable draft",category:"conflict",httpStatus:409});}
function rollbackTargetMissing():never{throw new DomainError({code:ErrorCode.WebCmsRollbackTargetNotFound,message:"Web CMS rollback target was not found",category:"not_found",httpStatus:404});}
function mediaInvalid(cause?:unknown):never{throw new DomainError({code:ErrorCode.WebCmsMediaInvalid,message:"Web CMS image requires a ready canonical PUBLIC image asset",category:"validation",httpStatus:400,...(cause===undefined?{}:{cause})});}
function idempotencyConflict():never{throw new DomainError({code:ErrorCode.WebCmsIdempotencyConflict,message:"Web CMS idempotency key was reused with a different request",category:"conflict",httpStatus:409});}
