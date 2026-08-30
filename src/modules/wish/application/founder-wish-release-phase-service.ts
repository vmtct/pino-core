import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export type WishReleaseRole = "NEW" | "RERUN" | "SEASONAL";

export interface WishReleasePhaseDraftInput {
  phaseKey: string;
  familyKey: string;
  startsAt: string;
  endsAt: string;
  rulesVersion: string;
  maxFeaturedSlots?: number;
}
export type WishReleasePhaseEditInput = Omit<WishReleasePhaseDraftInput,"phaseKey">;

interface PhaseRow {
  id:string;
  phase_key:string;
  family_key:string;
  status:"DRAFT"|"PUBLISHED"|"RETIRED";
  starts_at:string;
  ends_at:string;
  rules_version:string;
  rules_hash:string;
  max_featured_slots:number;
  created_at:string;
  updated_at:string;
  published_at:string|null;
  retired_at:string|null;
  version:number;
}
interface BannerRow {
  id:string;
  status:"DRAFT"|"SCHEDULED"|"ACTIVE"|"RETIRED";
  version:number;
}
interface SlotRow {
  id:string;
  banner_key:string;
  display_name:string|null;
  featured_slot:number|null;
  release_role:WishReleaseRole|null;
  status:string;
}
interface RuleRow {
  definition_hash:string|null;
  status:"DRAFT"|"PUBLISHED"|"RETIRED";
}

export class FounderWishReleasePhaseService {
  constructor(
    private readonly db:D1Database,
    private readonly clock:()=>Date=()=>new Date(),
  ) {}

  async list() {
    const rows=(await this.db.prepare(`${phaseSelect()} ORDER BY starts_at DESC,id DESC LIMIT 100`).all<PhaseRow>()).results;
    return rows.map(project);
  }

  async get(phaseId:CanonicalId<"pinoria_wish_release_phase">) {
    const row=await this.row(phaseId);
    if(!row)notFound();
    const slots=(await this.db.prepare(`
      SELECT id,banner_key,display_name,featured_slot,release_role,status
      FROM pinoria_wish_banners
      WHERE release_phase_id=?
      ORDER BY featured_slot,id
    `).bind(phaseId).all<SlotRow>()).results;
    return {
      ...project(row),
      slots:slots.map((slot)=>({
        bannerId:slot.id,
        bannerKey:slot.banner_key,
        displayName:slot.display_name,
        featuredSlot:slot.featured_slot,
        releaseRole:slot.release_role,
        status:slot.status,
      })),
    };
  }

  async createDraft(context:RequestContext,input:WishReleasePhaseDraftInput) {
    validateInput(input);
    const rulesHash=await this.rulesHash(input.rulesVersion);
    const id=createCanonicalId<"pinoria_wish_release_phase">();
    const at=this.clock().toISOString();
    const maxFeaturedSlots=normalizedMax(input);
    const insert=this.db.prepare(`
      INSERT INTO pinoria_wish_release_phases(
        id,phase_key,family_key,status,starts_at,ends_at,rules_version,rules_hash,max_featured_slots,
        created_at,updated_at,published_at,retired_at,version
      ) VALUES(?,?,?,'DRAFT',?,?,?,?,?,?,?,NULL,NULL,1)
    `).bind(
      id,input.phaseKey,input.familyKey,input.startsAt,input.endsAt,input.rulesVersion,rulesHash,maxFeaturedSlots,at,at,
    );
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,"PINORIA_WISH_RELEASE_PHASE_DRAFT_CREATED","pinoria_wish_release_phase",id,
      {phaseKey:input.phaseKey,familyKey:input.familyKey,rulesVersion:input.rulesVersion,rulesHash,maxFeaturedSlots},undefined,at,
    ));
    try{
      await this.db.batch([insert,audit]);
    }catch(error){
      if(String(error).includes("UNIQUE constraint failed: pinoria_wish_release_phases.phase_key"))invalid("Wish release phase key already exists");
      throw error;
    }
    return this.get(id);
  }

  async updateDraft(
    context:RequestContext,
    phaseId:CanonicalId<"pinoria_wish_release_phase">,
    expectedVersion:number,
    input:WishReleasePhaseEditInput,
  ) {
    const row=await this.require(phaseId,expectedVersion,"DRAFT");
    const full={phaseKey:row.phase_key,...input};
    validateInput(full);
    const rulesHash=await this.rulesHash(input.rulesVersion);
    const maxFeaturedSlots=normalizedMax(full);
    const at=this.clock().toISOString();
    const lifecycle=this.lifecycle(phaseId,"EDIT",expectedVersion,at);
    const update=this.db.prepare(`
      UPDATE pinoria_wish_release_phases
      SET family_key=?,starts_at=?,ends_at=?,rules_version=?,rules_hash=?,max_featured_slots=?,updated_at=?,version=version+1
      WHERE id=? AND status='DRAFT' AND version=?
    `).bind(input.familyKey,input.startsAt,input.endsAt,input.rulesVersion,rulesHash,maxFeaturedSlots,at,phaseId,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,"PINORIA_WISH_RELEASE_PHASE_DRAFT_EDITED","pinoria_wish_release_phase",phaseId,
      {expectedVersion,nextVersion:expectedVersion+1,rulesVersion:input.rulesVersion,rulesHash},undefined,at,
    ));
    try{
      await this.db.batch([lifecycle,update,audit]);
    }catch(error){
      mapMutationError(error);
    }
    return this.get(phaseId);
  }

  async validateDraft(phaseId:CanonicalId<"pinoria_wish_release_phase">) {
    const row=await this.row(phaseId);
    if(!row)notFound();
    if(row.status!=="DRAFT")invalidState("Only DRAFT Wish release phases can be validated");
    const rule=await this.db.prepare(`
      SELECT definition_hash,status FROM pinoria_wish_rule_versions WHERE rules_key=?
    `).bind(row.rules_version).first<RuleRow>();
    const overlap=await this.db.prepare(`
      SELECT phase_key FROM pinoria_wish_release_phases
      WHERE id<>? AND family_key=? AND status='PUBLISHED'
        AND ?<ends_at AND starts_at<?
      LIMIT 1
    `).bind(phaseId,row.family_key,row.starts_at,row.ends_at).first<{phase_key:string}>();
    const issues:string[]=[];
    if(!rule||rule.status!=="PUBLISHED"||rule.definition_hash!==row.rules_hash)issues.push("Release phase must pin an exact published Wish rule hash");
    if(overlap)issues.push(`Release phase overlaps published phase ${overlap.phase_key}`);
    return {
      valid:issues.length===0,
      issues,
      phase:project(row),
    };
  }

  async publish(
    context:RequestContext,
    phaseId:CanonicalId<"pinoria_wish_release_phase">,
    expectedVersion:number,
  ) {
    const row=await this.require(phaseId,expectedVersion,"DRAFT");
    const exactHash=await this.rulesHash(row.rules_version);
    if(exactHash!==row.rules_hash)invalidState("Wish release phase rule hash changed before publish");
    const at=this.clock().toISOString();
    const lifecycle=this.lifecycle(phaseId,"PUBLISH",expectedVersion,at);
    const update=this.db.prepare(`
      UPDATE pinoria_wish_release_phases
      SET status='PUBLISHED',published_at=?,updated_at=?,version=version+1
      WHERE id=? AND status='DRAFT' AND version=?
    `).bind(at,at,phaseId,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,"PINORIA_WISH_RELEASE_PHASE_PUBLISHED","pinoria_wish_release_phase",phaseId,
      {phaseKey:row.phase_key,familyKey:row.family_key,rulesVersion:row.rules_version,rulesHash:row.rules_hash},undefined,at,
    ));
    try{
      await this.db.batch([lifecycle,update,audit]);
    }catch(error){
      mapMutationError(error);
    }
    return this.get(phaseId);
  }

  async retire(
    context:RequestContext,
    phaseId:CanonicalId<"pinoria_wish_release_phase">,
    expectedVersion:number,
  ) {
    const row=await this.require(phaseId,expectedVersion,"PUBLISHED");
    const live=await this.db.prepare(`
      SELECT id FROM pinoria_wish_banners
      WHERE release_phase_id=? AND status IN ('SCHEDULED','ACTIVE')
      LIMIT 1
    `).bind(phaseId).first<{id:string}>();
    if(live)invalidState("Retire or replace scheduled/active Wish banners before retiring their release phase");
    const at=this.clock().toISOString();
    const lifecycle=this.lifecycle(phaseId,"RETIRE",expectedVersion,at);
    const update=this.db.prepare(`
      UPDATE pinoria_wish_release_phases
      SET status='RETIRED',retired_at=?,updated_at=?,version=version+1
      WHERE id=? AND status='PUBLISHED' AND version=?
    `).bind(at,at,phaseId,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,"PINORIA_WISH_RELEASE_PHASE_RETIRED","pinoria_wish_release_phase",phaseId,
      {phaseKey:row.phase_key,familyKey:row.family_key},undefined,at,
    ));
    try{
      await this.db.batch([lifecycle,update,audit]);
    }catch(error){
      mapMutationError(error);
    }
    return this.get(phaseId);
  }

  async assignBanner(
    context:RequestContext,
    phaseId:CanonicalId<"pinoria_wish_release_phase">,
    input:{
      bannerId:CanonicalId<"pinoria_wish_banner">;
      expectedBannerVersion:number;
      featuredSlot:number;
      releaseRole:WishReleaseRole;
    },
  ) {
    const phase=await this.row(phaseId);
    if(!phase)notFound();
    if(phase.status!=="PUBLISHED")invalidState("Wish banners can be assigned only to a PUBLISHED release phase");
    if(!Number.isInteger(input.featuredSlot)||input.featuredSlot<1||input.featuredSlot>phase.max_featured_slots)slotOccupied("Featured slot is outside the release phase capacity");
    const banner=await this.db.prepare(`
      SELECT id,status,version FROM pinoria_wish_banners WHERE id=?
    `).bind(input.bannerId).first<BannerRow>();
    if(!banner)throw new DomainError({code:ErrorCode.PinoriaWishBannerUnavailable,message:"Wish banner was not found",category:"not_found",httpStatus:404});
    if(banner.status!=="DRAFT")invalidState("Only DRAFT Wish banners can be assigned to a release phase");
    if(banner.version!==input.expectedBannerVersion)throw new DomainError({code:ErrorCode.PinoriaWishBannerStaleVersion,message:"Wish banner version is stale",category:"conflict",httpStatus:409});
    const occupied=await this.db.prepare(`
      SELECT id FROM pinoria_wish_banners
      WHERE release_phase_id=? AND featured_slot=? AND id<>? AND status<>'RETIRED'
      LIMIT 1
    `).bind(phaseId,input.featuredSlot,input.bannerId).first<{id:string}>();
    if(occupied)slotOccupied("Wish release phase featured slot is already occupied");

    const exactHash=await this.rulesHash(phase.rules_version);
    if(exactHash!==phase.rules_hash)invalidState("Published Wish release phase no longer matches its immutable rule hash");
    const at=this.clock().toISOString();
    const lifecycle=this.db.prepare(`
      INSERT INTO pinoria_wish_banner_lifecycle_events(
        id,banner_id,action,expected_version,definition_hash,created_at
      ) VALUES(?,?,'EDIT',?,NULL,?)
    `).bind(
      createCanonicalId<"pinoria_wish_banner_lifecycle_event">(),
      input.bannerId,input.expectedBannerVersion,at,
    );
    const update=this.db.prepare(`
      UPDATE pinoria_wish_banners
      SET family_key=?,rules_version=?,starts_at=?,ends_at=?,
        release_phase_id=?,featured_slot=?,release_role=?,
        updated_at=?,version=version+1
      WHERE id=? AND status='DRAFT' AND version=?
    `).bind(
      phase.family_key,phase.rules_version,phase.starts_at,phase.ends_at,
      phaseId,input.featuredSlot,input.releaseRole,
      at,input.bannerId,input.expectedBannerVersion,
    );
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,"PINORIA_WISH_BANNER_RELEASE_PHASE_ASSIGNED","pinoria_wish_banner",input.bannerId,
      {phaseId,phaseKey:phase.phase_key,featuredSlot:input.featuredSlot,releaseRole:input.releaseRole,rulesVersion:phase.rules_version,rulesHash:phase.rules_hash},undefined,at,
    ));
    try{
      await this.db.batch([lifecycle,update,audit]);
    }catch(error){
      const text=String(error);
      if(text.includes("PINORIA_WISH_BANNER_PHASE_SLOT_OCCUPIED"))slotOccupied("Wish release phase featured slot is already occupied");
      if(text.includes("PINORIA_WISH_BANNER_STALE_OR_INVALID_STATE"))throw new DomainError({code:ErrorCode.PinoriaWishBannerStaleVersion,message:"Wish banner version is stale",category:"conflict",httpStatus:409});
      throw error;
    }
    return this.get(phaseId);
  }

  private lifecycle(
    phaseId:CanonicalId<"pinoria_wish_release_phase">,
    action:"EDIT"|"PUBLISH"|"RETIRE",
    expectedVersion:number,
    at:string,
  ) {
    return this.db.prepare(`
      INSERT INTO pinoria_wish_release_phase_lifecycle_events(
        id,phase_id,action,expected_version,created_at
      ) VALUES(?,?,?,?,?)
    `).bind(
      createCanonicalId<"pinoria_wish_release_phase_lifecycle_event">(),
      phaseId,action,expectedVersion,at,
    );
  }

  private async rulesHash(rulesVersion:string):Promise<string> {
    const row=await this.db.prepare(`
      SELECT definition_hash,status FROM pinoria_wish_rule_versions WHERE rules_key=?
    `).bind(rulesVersion).first<RuleRow>();
    if(!row||row.status!=="PUBLISHED"||!row.definition_hash){
      throw new DomainError({code:ErrorCode.PinoriaWishRulesUnsupported,message:"Wish release phase requires a published Wish rule",category:"conflict",httpStatus:409});
    }
    return row.definition_hash;
  }

  private async require(
    phaseId:CanonicalId<"pinoria_wish_release_phase">,
    expectedVersion:number,
    status:PhaseRow["status"],
  ):Promise<PhaseRow> {
    const row=await this.row(phaseId);
    if(!row)notFound();
    if(row.version!==expectedVersion)stale();
    if(row.status!==status)invalidState(`Wish release phase must be ${status}`);
    return row;
  }

  private row(phaseId:CanonicalId<"pinoria_wish_release_phase">) {
    return this.db.prepare(`${phaseSelect()} WHERE id=?`).bind(phaseId).first<PhaseRow>();
  }
}

function phaseSelect() {
  return `SELECT id,phase_key,family_key,status,starts_at,ends_at,rules_version,rules_hash,max_featured_slots,
    created_at,updated_at,published_at,retired_at,version FROM pinoria_wish_release_phases`;
}

function project(row:PhaseRow) {
  return {
    id:row.id,
    key:row.phase_key,
    familyKey:row.family_key,
    status:row.status,
    startsAt:row.starts_at,
    endsAt:row.ends_at,
    rulesVersion:row.rules_version,
    rulesHash:row.rules_hash,
    maxFeaturedSlots:row.max_featured_slots,
    version:row.version,
    createdAt:row.created_at,
    updatedAt:row.updated_at,
    publishedAt:row.published_at,
    retiredAt:row.retired_at,
  };
}

function normalizedMax(input:{familyKey:string;maxFeaturedSlots?:number}) {
  const value=input.maxFeaturedSlots??2;
  if(!Number.isInteger(value)||value<1||value>2)invalid("Wish release phase maxFeaturedSlots must be 1 or 2");
  if(input.familyKey==="LIMITED_WARDROBE"&&value!==2)invalid("LIMITED_WARDROBE release phases require exactly 2 featured slots");
  return value;
}

function validateInput(input:WishReleasePhaseDraftInput):void {
  if(!/^[a-z0-9][a-z0-9-]{2,99}$/.test(input.phaseKey))invalid("Wish release phase key must be lowercase kebab-case");
  if(!input.familyKey.trim()||input.familyKey.trim().length>80)invalid("Wish release phase family key is invalid");
  if(!input.rulesVersion.trim()||input.rulesVersion.trim().length>80)invalid("Wish release phase rules version is invalid");
  const start=Date.parse(input.startsAt),end=Date.parse(input.endsAt);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)invalid("Wish release phase window is invalid");
  normalizedMax(input);
}

function invalid(message:string):never {
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
function notFound():never {
  throw new DomainError({code:ErrorCode.PinoriaWishReleasePhaseUnavailable,message:"Wish release phase was not found",category:"not_found",httpStatus:404});
}
function stale():never {
  throw new DomainError({code:ErrorCode.PinoriaWishReleasePhaseStaleVersion,message:"Wish release phase version is stale",category:"conflict",httpStatus:409});
}
function invalidState(message:string):never {
  throw new DomainError({code:ErrorCode.PinoriaWishReleasePhaseInvalidState,message,category:"conflict",httpStatus:409});
}
function overlap():never {
  throw new DomainError({code:ErrorCode.PinoriaWishReleasePhaseOverlap,message:"Wish release phase overlaps another published phase in the same family",category:"conflict",httpStatus:409});
}
function slotOccupied(message:string):never {
  throw new DomainError({code:ErrorCode.PinoriaWishReleasePhaseSlotOccupied,message,category:"conflict",httpStatus:409});
}
function mapMutationError(error:unknown):never {
  const text=String(error);
  if(text.includes("PINORIA_WISH_RELEASE_PHASE_STALE_OR_INVALID_STATE"))stale();
  if(text.includes("PINORIA_WISH_RELEASE_PHASE_WINDOW_OVERLAP"))overlap();
  if(text.includes("PINORIA_WISH_RELEASE_PHASE_RULE_MISMATCH"))invalidState("Wish release phase rule version/hash must match an exact published rule");
  if(text.includes("PINORIA_WISH_RELEASE_PHASE_IMMUTABLE"))invalidState("Published Wish release phase is immutable");
  throw error;
}
