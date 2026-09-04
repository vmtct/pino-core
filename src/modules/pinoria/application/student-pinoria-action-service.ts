import type {RequestContext} from "../../../app/request-context";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {PinoriaLearningEvidenceProvider} from "../../participation/application/pinoria-learning-evidence-provider";
import {PinoriaCompanionReadinessService,type CompanionFeedResult} from "./pinoria-companion-readiness-service";

type Replay={idempotencyKeyHash:string;requestFingerprint:string};
interface VisitRow{id:string;center_id:string;checked_in_at:string;}
export interface StudentPinoriaFeedContext{
  visitId:CanonicalId<"student_visit">;
  centerId:CanonicalId<"center">;
  checkedInAt:string;
}

export class StudentPinoriaActionService{
  private readonly readiness:PinoriaCompanionReadinessService;
  constructor(private readonly db:D1Database){
    this.readiness=new PinoriaCompanionReadinessService(db,new PinoriaLearningEvidenceProvider(db));
  }

  async feedContext(studentProfileId:CanonicalId<"student_profile">):Promise<StudentPinoriaFeedContext>{
    const rows=(await this.db.prepare(`SELECT id,center_id,checked_in_at FROM student_visits WHERE student_profile_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 2`).bind(studentProfileId).all<VisitRow>()).results;
    if(rows.length===0)feedUnavailable("An OPEN Visit is required to feed a Companion");
    if(rows.length>1)feedUnavailable("Learner has multiple OPEN Visits; resolve attendance before feeding a Companion");
    const row=rows[0]!;
    return{visitId:parseCanonicalId<"student_visit">(row.id),centerId:parseCanonicalId<"center">(row.center_id),checkedInAt:row.checked_in_at};
  }
  async feed(context:RequestContext,input:Replay&{
    studentProfileId:CanonicalId<"student_profile">;
    companionId:CanonicalId<"pinoria_companion">;
    centerId:CanonicalId<"center">;
  }):Promise<CompanionFeedResult>{
    return this.readiness.feedCompanion(context,input);
  }
}

function feedUnavailable(message:string):never{
  throw new DomainError({
    code:ErrorCode.PinoriaCompanionFeedUnavailable,
    message,
    category:"conflict",
    httpStatus:409,
  });
}
