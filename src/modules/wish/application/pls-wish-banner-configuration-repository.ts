// PAP-2029 / PNR-WISH. Internal configuration candidate, not an HO authorization boundary.
import type { RequestContext } from "../../../app/request-context";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { PublishedItemRarityAuthority } from "./pls-wish-draw-snapshot-loader";

export interface BannerDraftItem {readonly itemId:string;readonly revision:number;readonly weight:number;readonly featured:boolean}
type DraftRow={banner_id:string;version:number;base_pointer_version:number;center_id:string|null;family_id:string;name:string;starts_at:string;ends_at:string;pool_json:string};
function check(ok:boolean,message:string): asserts ok {if(!ok)throw new Error(message);}
const version=(x:number)=>Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER;
function timestamp(x:string){const d=new Date(x);check(Number.isFinite(d.getTime())&&d.toISOString()===x,"WISH_INVALID_TIME");return x;}
function normalizePool(value:unknown):BannerDraftItem[]{
  check(Array.isArray(value),"WISH_INVALID_POOL");
  const pool:readonly unknown[]=value;
  check(pool.length>0&&pool.length<=500,"WISH_INVALID_POOL");
  const seen=new Set<string>();
  return pool.map((entry):BannerDraftItem=>{
    check(typeof entry==="object"&&entry!==null&&!Array.isArray(entry),"WISH_INVALID_POOL");
    const i=entry as Record<string,unknown>;
    check(typeof i.itemId==="string"&&typeof i.revision==="number"&&Number.isSafeInteger(i.revision)&&i.revision>0
      &&typeof i.weight==="number"&&Number.isFinite(i.weight)&&i.weight>0&&typeof i.featured==="boolean","WISH_INVALID_POOL");
    const itemId=parseCanonicalId<"pinoria_item">(i.itemId);
    check(!seen.has(itemId),"WISH_INVALID_POOL");
    seen.add(itemId);return {itemId,revision:i.revision,weight:i.weight,featured:i.featured};
  });
}
export class PlsWishBannerConfigurationRepository {
  constructor(private readonly db:D1Database,private readonly rarity?:PublishedItemRarityAuthority,private readonly clock:()=>Date=()=>new Date()){}
  private actor(context:RequestContext){const a=context.actor;check(a?.actorType==="user"&&!a.support,"WISH_CONFIGURATION_ACTOR_REQUIRED");return a.actorId;}
  async saveDraft(context:RequestContext,input:{bannerId:string;expectedDraftVersion:number;expectedPointerVersion:number;centerId:string|null;familyId:string;name:string;startsAt:string;endsAt:string;pool:readonly BannerDraftItem[]}){
    const actor=this.actor(context),bannerId=parseCanonicalId<"pinoria_wish_banner">(input.bannerId),centerId=input.centerId===null?null:parseCanonicalId<"center">(input.centerId);
    const familyId=input.familyId.trim(),name=input.name.trim(),startsAt=timestamp(input.startsAt),endsAt=timestamp(input.endsAt),at=this.clock().toISOString();
    check(version(input.expectedDraftVersion)&&version(input.expectedPointerVersion)&&familyId.length>0&&familyId.length<=160&&name.length>0&&name.length<=160&&startsAt<endsAt,"WISH_INVALID_BANNER_DRAFT");
    const pool=normalizePool(input.pool),next=input.expectedDraftVersion+1;
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare("INSERT INTO pinoria_pls_wish_banner_drafts VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(bannerId,next,input.expectedPointerVersion,centerId,familyId,name,startsAt,endsAt,JSON.stringify(pool),actor,at),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_BANNER_DRAFT","pinoria_wish_banner",bannerId,{draftVersion:next,centerId,familyId},undefined,at))
    ]);
    return {bannerId,draftVersion:next,basePointerVersion:input.expectedPointerVersion};
  }
  async publish(context:RequestContext,input:{bannerId:string;draftVersion:number;expectedPointerVersion:number}){
    const actor=this.actor(context),bannerId=parseCanonicalId<"pinoria_wish_banner">(input.bannerId),at=this.clock().toISOString();
    check(this.rarity!==undefined,"WISH_CANONICAL_RARITY_UNAVAILABLE");
    check(version(input.draftVersion)&&input.draftVersion>0&&version(input.expectedPointerVersion),"WISH_INVALID_PUBLICATION");
    const d=await this.db.prepare("SELECT * FROM pinoria_pls_wish_banner_drafts WHERE banner_id=? AND version=?").bind(bannerId,input.draftVersion).first<DraftRow>();
    check(d!==null&&d.base_pointer_version===input.expectedPointerVersion,"WISH_BANNER_DRAFT_BASE_STALE");
    const pool=normalizePool(JSON.parse(d.pool_json) as unknown);
    const resolved:(BannerDraftItem & {rarity:3|4|5})[]=[];
    for(const item of pool){
      const r=await this.db.prepare("SELECT r.id revision_id FROM pinoria_items i JOIN pinoria_item_revisions r ON r.item_id=i.id AND r.revision=i.revision WHERE i.id=? AND i.revision=? AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')").bind(item.itemId,item.revision).first<{revision_id:string}>();
      check(r!==null,"WISH_ITEM_STALE");
      const rarity=await this.rarity.read(item.itemId,item.revision,r.revision_id);
      check(rarity===3||rarity===4||rarity===5,"WISH_CANONICAL_RARITY_UNAVAILABLE");
      resolved.push({...item,rarity});
    }
    // Independent of policy. A draw validates the applicable pair and fails closed.
    check(resolved.some(i=>i.rarity===5)&&[3,4,5].every(r=>Number.isFinite(resolved.filter(i=>i.rarity===r).reduce((s,i)=>s+i.weight,0))),"WISH_INVALID_POOL");
    const revisionId=createCanonicalId<"pinoria_wish_banner_revision">();
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare("INSERT INTO pinoria_pls_wish_banner_revisions(id,banner_id,center_id,family_id,sequence,name,starts_at,ends_at,pool_json,actor_user_id,created_at) VALUES(?,?,?,?,1+(SELECT COALESCE(max(sequence),0) FROM pinoria_pls_wish_banner_revisions WHERE banner_id=?),?,?,?,?,?,?)").bind(revisionId,bannerId,d.center_id,d.family_id,bannerId,d.name,d.starts_at,d.ends_at,JSON.stringify(resolved),actor,at),
      input.expectedPointerVersion===0
      ?this.db.prepare("INSERT INTO pinoria_pls_wish_active_banner VALUES(?,?,1,1)").bind(bannerId,revisionId)
      :this.db.prepare("UPDATE pinoria_pls_wish_active_banner SET revision_id=?,version=version+1,active=1 WHERE banner_id=? AND version=?").bind(revisionId,bannerId,input.expectedPointerVersion),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_BANNER_PUBLISH","pinoria_wish_banner",bannerId,{revisionId,centerId:d.center_id,draftVersion:input.draftVersion},undefined,at)),
      this.db.prepare("INSERT INTO pinoria_pls_wish_banner_publications VALUES(?,?,?,?,?,?)").bind(bannerId,input.draftVersion,revisionId,input.expectedPointerVersion,actor,at)
    ]);
    return {bannerId,revisionId,version:input.expectedPointerVersion+1};
  }
  async retire(context:RequestContext,input:{bannerId:string;revisionId:string;expectedPointerVersion:number;reason:string}){
    const actor=this.actor(context),bannerId=parseCanonicalId<"pinoria_wish_banner">(input.bannerId),at=this.clock().toISOString(),reason=input.reason.trim();
    check(version(input.expectedPointerVersion)&&input.expectedPointerVersion>0&&reason.length>0&&reason.length<=1000,"WISH_INVALID_RETIREMENT");
    const active=await this.db.prepare("SELECT revision_id FROM pinoria_pls_wish_active_banner WHERE banner_id=? AND revision_id=? AND version=? AND active=1").bind(bannerId,input.revisionId,input.expectedPointerVersion).first<{revision_id:string}>();
    check(active!==null,"WISH_BANNER_STALE");
    const next=input.expectedPointerVersion+1;
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare("UPDATE pinoria_pls_wish_active_banner SET version=version+1,active=0 WHERE banner_id=? AND revision_id=? AND version=? AND active=1").bind(bannerId,input.revisionId,input.expectedPointerVersion),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_BANNER_RETIRE","pinoria_wish_banner",bannerId,{revisionId:input.revisionId,pointerVersion:next,reason},undefined,at)),
      this.db.prepare("INSERT INTO pinoria_pls_wish_banner_retirements VALUES(?,?,?,?,?,?)").bind(bannerId,next,input.revisionId,actor,reason,at)
    ]);
    return {bannerId,revisionId:input.revisionId,version:next,active:false};
  }
}
