// PAP-2029: internal advisory Person quote. No mounted route, write or new grant.
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../access-control/domain/types";
import type {NativeWishEligibilityCandidate} from "./person-wish-native-eligibility-candidate";
import type {NativeWishSnapshotCandidate} from "./person-wish-native-snapshot-candidate";
import type {NativeWishScopeKey} from "./person-wish-native-scope-candidate";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
type BannerRow={bannerId:string;bannerRevisionId:string;name:string;familyId:string;policyRevisionId:string;unitCost:number};
const absent=()=>new DomainError({code:ErrorCode.NotFound,message:"Wish presence is unavailable",category:"not_found",httpStatus:404});
export class NativeWishQuoteCandidate {
 constructor(private readonly db:D1Database,private readonly eligibility:Pick<NativeWishEligibilityCandidate,"lookup">,private readonly loader:Pick<NativeWishSnapshotCandidate,"load">,private readonly clock:()=>Date=()=>new Date()){}
 async quote(context:RequestContext,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,key:NativeWishScopeKey){
  const result=await this.eligibility.lookup(context,principal,proof,{personId:key.personId,centerId:key.centerId});
  const source=result?.sources.find(s=>s.sourceType===key.sourceType&&s.sourceId===key.sourceId);
  if(!result||!source)throw absent();
  const base={personId:result.personId,centerId:result.centerId,balance:result.balance,selfVersion:result.selfVersion,source};
  if(result.balance<0)return {...base,status:"BALANCE_DEBT" as const,banners:[]};
  const at=this.clock().toISOString();
  const rows=(await this.db.prepare(`SELECT r.banner_id bannerId,r.id bannerRevisionId,r.name,r.family_id familyId,p.revision_id policyRevisionId,pr.unit_cost unitCost
   FROM pinoria_pls_wish_active_policy p JOIN pinoria_pls_wish_policy_revisions pr ON pr.id=p.revision_id
   JOIN pinoria_pls_wish_active_banner b ON b.active=1 JOIN pinoria_pls_wish_banner_revisions r ON r.id=b.revision_id
   WHERE p.center_id=? AND p.active=1 AND (r.center_id IS NULL OR r.center_id=p.center_id)
   AND r.starts_at<=? AND r.ends_at>? ORDER BY r.name,r.banner_id LIMIT 101`).bind(result.centerId,at,at).all<BannerRow>()).results;
  if(rows.length>100)throw Error("WISH_QUOTE_CONFIGURATION_LIMIT");
  const banners=[];
  for(const row of rows){
   const loaded=await this.loader.load({...key,policyRevisionId:row.policyRevisionId,bannerRevisionId:row.bannerRevisionId,expectedCost:row.unitCost,count:1,requestKeyHash:"0".repeat(64)});
   const s=loaded.scope;
   if(s.personId!==result.personId||s.centerId!==result.centerId||s.sourceType!==source.sourceType||s.sourceId!==source.sourceId||s.sourceOpenedAt!==source.sourceOpenedAt||s.studentVisitVersion!==source.studentVisitVersion||s.selfVersion!==result.selfVersion||s.balance!==result.balance||loaded.input.balance!==result.balance)throw Error("WISH_QUOTE_STALE");
   banners.push({...row,maxCount:Math.min(10,Math.floor(result.balance/row.unitCost)),pity:{since4:loaded.input.pity.since4,since5:loaded.input.pity.since5,guarantee:loaded.input.pity.guarantee}});
  }
  return {...base,status:banners.length?"READY" as const:"NO_ACTIVE_CONFIGURATION" as const,banners};
 }
}
