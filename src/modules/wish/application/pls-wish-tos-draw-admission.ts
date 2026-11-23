// PAP-2029 / PNR-WISH. Internal TOS admission; no new grant or route.
import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal, StaffMemberAccessProof } from "../../access-control/domain/types";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PlsWishDrawKey, PlsWishAtomicDrawRepository } from "./pls-wish-atomic-draw-repository";
import type { PlsWishDrawSnapshotLoader } from "./pls-wish-draw-snapshot-loader";

export class PlsWishTosDrawAdmission {
  constructor(private readonly db:D1Database,private readonly access:Pick<AccessService,"authorize"|"authorizeSurface">,
    private readonly repository:PlsWishAtomicDrawRepository,private readonly loader:PlsWishDrawSnapshotLoader){}
  // A verified transport must supply the canonical principal and workforce proof,
  // not a principal or proof from the request body. Admission applies to replay too.
  async draw(context:RequestContext,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,key:PlsWishDrawKey){
    if(context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support||principal.externalProvider==="support"){
      throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish actor is not authorized",category:"forbidden",httpStatus:403});
    }
    const centerId=parseCanonicalId<"center">(key.centerId),learnerId=parseCanonicalId<"student_profile">(key.learnerId);
    await this.access.authorizeSurface(principal,"TOS",principal.staffMemberId?{targetStaffMemberId:principal.staffMemberId}:{},proof);
    await this.access.authorize(principal,"pinoria.wish.draw",{centerId});
    const eligible=await this.db.prepare(`SELECT s.id FROM student_profile_identity_view s
      JOIN student_center_affiliations c ON c.student_profile_id=s.id
      JOIN centers ce ON ce.id=c.center_id AND ce.status='active'
      WHERE s.id=? AND s.status='ACTIVE' AND c.center_id=?`).bind(learnerId,centerId).first<{id:string}>();
    if(!eligible)throw new DomainError({code:ErrorCode.NotFound,message:"Learner is unavailable in the requested Center",category:"not_found",httpStatus:404});
    // Replay is allowed only after the same current actor/Center checks. Preserve
    // original open-visit prerequisite for a NEW draw; no new command if checked out.
    return this.repository.draw(context,key,()=>this.loader.load(key));
  }
}
