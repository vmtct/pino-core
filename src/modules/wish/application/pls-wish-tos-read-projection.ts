// PAP-2031 / PNR-WISH — read-only TOS Reception quote; no mounted route.
// Quote is advisory; atomic draw still requires exact cost/revision/visit/CAS.
import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal, StaffMemberAccessProof } from "../../access-control/domain/types";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PlsWishDrawSnapshotLoader } from "./pls-wish-draw-snapshot-loader";
type ScopeRow={balance:number;self_id:string|null;visit_id:string|null};
type BannerRow={bannerId:string;bannerRevisionId:string;name:string;centerId:string|null;familyId:string;policyRevisionId:string;unitCost:number};
export class PlsWishTosReadProjection {
 constructor(private readonly db:D1Database,private readonly access:Pick<AccessService,"authorize"|"authorizeSurface">,private readonly loader:PlsWishDrawSnapshotLoader,private readonly clock:()=>Date=()=>new Date()){}
 async quote(context:RequestContext,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,scope:{centerId:string;learnerId:string}){
  if(context.environment==="production"||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support||principal.externalProvider==="support"){
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish actor is not authorized",category:"forbidden",httpStatus:403});
  }
  const centerId=parseCanonicalId<"center">(scope.centerId),learnerId=parseCanonicalId<"student_profile">(scope.learnerId),at=this.clock().toISOString();
  await this.access.authorizeSurface(principal,"TOS",principal.staffMemberId?{targetStaffMemberId:principal.staffMemberId}:{},proof);
  await this.access.authorize(principal,"pinoria.wish.view",{centerId});
  const row=await this.db.prepare(`SELECT b.balance,
    (SELECT a.id FROM person_student_profile_links l JOIN pinoria_selfs a ON a.person_id=l.person_id AND a.status='ACTIVE' WHERE l.student_profile_id=s.id) self_id,
    (SELECT id FROM student_visits v WHERE v.student_profile_id=s.id AND v.center_id=c.center_id AND v.checked_out_at IS NULL ORDER BY v.checked_in_at DESC,v.id DESC LIMIT 1) visit_id
    FROM student_profile_identity_view s JOIN student_center_affiliations c ON c.student_profile_id=s.id
    JOIN centers ce ON ce.id=c.center_id AND ce.status='active'
    JOIN pinoria_pls_balances b ON b.student_profile_id=s.id
    WHERE s.id=? AND s.status='ACTIVE' AND c.center_id=?`).bind(learnerId,centerId).first<ScopeRow>();
  if(!row)throw new DomainError({code:ErrorCode.NotFound,message:"Learner unavailable in requested Center",category:"not_found",httpStatus:404});
  if(!Number.isSafeInteger(row.balance)||row.balance<0)throw new Error("WISH_BALANCE_UNAVAILABLE");
  const base={centerId,learnerId,balance:row.balance,visitId:row.visit_id};
  if(!row.self_id||!row.visit_id)return {...base,status:!row.self_id?"SELF_REQUIRED":"OPEN_VISIT_REQUIRED",banners:[]};
  const rows=(await this.db.prepare(`SELECT r.banner_id bannerId,r.id bannerRevisionId,r.name,r.center_id centerId,r.family_id familyId,p.revision_id policyRevisionId,pr.unit_cost unitCost
    FROM pinoria_pls_wish_active_policy p JOIN pinoria_pls_wish_policy_revisions pr ON pr.id=p.revision_id
    JOIN pinoria_pls_wish_active_banner b ON b.active=1 JOIN pinoria_pls_wish_banner_revisions r ON r.id=b.revision_id
    WHERE p.center_id=? AND p.active=1 AND (r.center_id IS NULL OR r.center_id=p.center_id)
      AND r.starts_at<=? AND r.ends_at>? ORDER BY r.name,r.banner_id`).bind(centerId,at,at).all<BannerRow>()).results;
  const banners=[];
  for(const r of rows){
   // Use the same canonical rarity/config and eligibility loader rather than a second rules engine.
   const loaded=await this.loader.load({learnerId,centerId,policyRevisionId:r.policyRevisionId,bannerRevisionId:r.bannerRevisionId,expectedCost:r.unitCost,count:1,requestKeyHash:"0".repeat(64)});
   if(loaded.visitId!==row.visit_id||loaded.input.balance!==row.balance)throw new Error("WISH_QUOTE_STALE");
   banners.push({...r,maxCount:Math.min(10,Math.floor(row.balance/r.unitCost)),pity:{since4:loaded.input.pity.since4,since5:loaded.input.pity.since5,guarantee:loaded.input.pity.guarantee}});
  }
  return {...base,status:banners.length?"READY":"NO_ACTIVE_CONFIGURATION",banners};
 }
}
