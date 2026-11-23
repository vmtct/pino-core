// PAP-2029 / PNR-WISH. Internal authoritative snapshot loader; no transport or ACL.
import type { LoadedPlsWishDraw, PlsWishDrawKey } from "./pls-wish-atomic-draw-repository";
import { validatePlsWishConfiguration, type PlsWishBanner, type PlsWishItem, type PlsWishPolicy, type PlsWishRarity } from "../domain/pls-wish-plan";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";

type ScopeRow={self_id:string;self_version:number;balance:number};
type ConfigRow={policy_id:string;unit_cost:number;definition_json:string;banner_id:string;banner_center:string|null;family_id:string;pool_json:string};
type ItemRow={item_id:string;revision:number;revision_id:string};
type OwnerRow={item_id:string;status:"ACTIVE"|"REVOKED";revision:number};
type PityRow={revision:number;after4:number;after5:number;after_featured:number};
type PoolRow={itemId:string;revision:number;rarity:PlsWishRarity;weight:number;featured:boolean};

// PAP-2087 must supply this authority from the canonical published Item revision.
// No fallback to a banner-assigned rarity, legacy catalog, or inferred defaults.
export interface PublishedItemRarityAuthority {
  read(itemId:string,revision:number,revisionId:string):Promise<PlsWishRarity|null>;
}
function check(ok:boolean,message:string): asserts ok {if(!ok)throw new Error(message);}
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
const object=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
function poolEntry(x:unknown):PoolRow {
  check(object(x)&&typeof x.itemId==="string"&&x.itemId.length>0&&typeof x.revision==="number"&&positive(x.revision)
    &&(x.rarity===3||x.rarity===4||x.rarity===5)&&typeof x.weight==="number"&&Number.isFinite(x.weight)&&x.weight>0&&typeof x.featured==="boolean","WISH_INVALID_POOL");
  return {itemId:x.itemId,revision:x.revision,rarity:x.rarity,weight:x.weight,featured:x.featured};
}
function policyFrom(row:ConfigRow,centerId:string):PlsWishPolicy {
  const p:unknown=JSON.parse(row.definition_json);
  check(object(p)&&Array.isArray(p.rates)&&p.rates.length===3&&p.rates.every(x=>typeof x==="number")
    &&typeof p.hard4==="number"&&typeof p.hard5==="number"&&typeof p.soft5==="number"&&Array.isArray(p.curve)
    &&typeof p.featuredGuarantee==="boolean","WISH_INVALID_POLICY");
  const curve=p.curve.map((x:unknown)=>{check(object(x)&&typeof x.position==="number"&&typeof x.rate==="number","WISH_INVALID_CURVE");return {position:x.position,rate:x.rate};});
  return {centerId,revisionId:row.policy_id,cost:row.unit_cost,rates:[p.rates[0] as number,p.rates[1] as number,p.rates[2] as number],hard4:p.hard4,hard5:p.hard5,soft5:p.soft5,curve,featuredGuarantee:p.featuredGuarantee};
}

export class PlsWishDrawSnapshotLoader {
  constructor(private readonly db:D1Database,private readonly rarity?:PublishedItemRarityAuthority,private readonly clock:()=>Date=()=>new Date()){}
  // All callers must authorize the actor, selected Center and learner, including replay.
  async load(key:PlsWishDrawKey):Promise<LoadedPlsWishDraw>{
    check(this.rarity!==undefined,"WISH_CANONICAL_RARITY_UNAVAILABLE");
    const at=this.clock().toISOString();
    const scope=await this.db.prepare(`SELECT a.id self_id,a.version self_version,b.balance
      FROM student_profile_identity_view s JOIN person_student_profile_links l ON l.student_profile_id=s.id
      JOIN pinoria_selfs a ON a.person_id=l.person_id AND a.status='ACTIVE'
      JOIN student_center_affiliations c ON c.student_profile_id=s.id
      JOIN centers ce ON ce.id=c.center_id AND ce.status='active'
      JOIN pinoria_pls_balances b ON b.student_profile_id=s.id
      WHERE s.id=? AND s.status='ACTIVE' AND c.center_id=?`).bind(key.learnerId,key.centerId).first<ScopeRow>();
    check(scope!==null,"WISH_DRAW_SCOPE");
    const visit=await this.db.prepare("SELECT id FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 1").bind(key.learnerId,key.centerId).first<{id:string}>();
    check(visit!==null,"WISH_OPEN_VISIT_REQUIRED");
    check(Number.isSafeInteger(scope.balance)&&scope.balance>=0,"WISH_BALANCE_UNAVAILABLE");
    const config=await this.db.prepare(`SELECT pr.id policy_id,pr.unit_cost,pr.definition_json,br.id banner_id,br.center_id banner_center,br.family_id,br.pool_json
      FROM pinoria_pls_wish_active_policy p JOIN pinoria_pls_wish_policy_revisions pr ON pr.id=p.revision_id
      JOIN pinoria_pls_wish_active_banner b ON b.active=1 JOIN pinoria_pls_wish_banner_revisions br ON br.id=b.revision_id
      WHERE p.active=1 AND p.center_id=? AND pr.id=? AND br.id=? AND (br.center_id IS NULL OR br.center_id=p.center_id)
      AND br.starts_at<=? AND br.ends_at>?`).bind(key.centerId,key.policyRevisionId,key.bannerRevisionId,at,at).first<ConfigRow>();
    check(config!==null&&config.unit_cost===key.expectedCost,"WISH_STALE_CONFIG");
    const policy=policyFrom(config,key.centerId);
    const raw:unknown=JSON.parse(config.pool_json);
    check(Array.isArray(raw)&&raw.length>0,"WISH_INVALID_POOL");
    const entries=raw.map(poolEntry),pool:PlsWishItem[]=[];
    const itemRevisions=new Map<string,{revisionId:string;revision:number}>();
    for(const entry of entries){
      check(!itemRevisions.has(entry.itemId),"WISH_INVALID_POOL");
      const item=await this.db.prepare(`SELECT i.id item_id,i.revision,r.id revision_id
        FROM pinoria_items i JOIN pinoria_item_revisions r ON r.item_id=i.id AND r.revision=i.revision
        WHERE i.id=? AND i.revision=? AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')`).bind(entry.itemId,entry.revision).first<ItemRow>();
      check(item!==null,"WISH_ITEM_STALE");
      const actual=await this.rarity.read(item.item_id,item.revision,item.revision_id);
      check(actual!==null&&actual===entry.rarity,"WISH_ITEM_RARITY_MISMATCH");
      itemRevisions.set(item.item_id,{revisionId:item.revision_id,revision:item.revision});
      pool.push({itemId:item.item_id,revisionId:item.revision_id,rarity:actual,weight:entry.weight,featured:entry.featured});
    }
    const banner:PlsWishBanner={revisionId:config.banner_id,centerId:config.banner_center,familyId:config.family_id,pool};
    validatePlsWishConfiguration(policy,banner);
    const ownerRows=(await this.db.prepare("SELECT item_id,status,revision FROM pinoria_self_item_ownership WHERE self_id=?").bind(scope.self_id).all<OwnerRow>()).results;
    const owners=new Map(ownerRows.map(o=>[o.item_id,{status:o.status,revision:o.revision}]));
    const head=await this.db.prepare("SELECT revision,after4,after5,after_featured FROM pinoria_pls_wish_pity_transitions WHERE student_profile_id=? AND center_id=? AND family_id=? ORDER BY revision DESC LIMIT 1").bind(key.learnerId,key.centerId,banner.familyId).first<PityRow>();
    return {selfId:parseCanonicalId<"pinoria_self">(scope.self_id),visitId:visit.id,selfVersion:scope.self_version,pityRevision:head?.revision??0,itemRevisions,owners,
      input:{...key,balance:scope.balance,policy,banner,pity:{learnerId:key.learnerId,centerId:key.centerId,familyId:banner.familyId,since4:head?.after4??0,since5:head?.after5??0,guarantee:head?.after_featured===1},
        ownedItemIds:ownerRows.filter(o=>o.status==="ACTIVE").map(o=>o.item_id)}};
  }
}
