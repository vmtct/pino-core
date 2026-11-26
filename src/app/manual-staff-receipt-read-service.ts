// PAP-2358 · WFM-STAFF. Read-only historical operation receipt, not live access state.
import { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { commandReplayEvidence } from "../transport/command-replay-evidence";
import type { ManualStaffRecordResult } from "./manual-staff-record-service";

export type ManualStaffReadback = {state:"NOT_OBSERVED"} | {state:"COMMITTED";receipt:ManualStaffRecordResult};
type Row = {staffMemberId:string;personId:string;membershipId:string;centerId:string;accessUserId:string|null;assignmentId:string|null;scheme:string;initialStaffStatus:"inactive"|null};
type Authority=Pick<AccessService,"authorizeFounderHo"|"hasFounderCenterAuthority">;
function denied():never{
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Manual Staff receipt access denied",category:"forbidden",httpStatus:403});
}
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact Center and operation key required",category:"validation",httpStatus:400});
}
function unavailable():never{
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Manual Staff receipt unavailable",category:"infrastructure",httpStatus:503});
}
export class ManualStaffReceiptReadService{
  constructor(private readonly db:D1Database,private readonly access:Authority=new AccessService(db)){}
  private async authorize(principal:AccessPrincipal,centerId:CanonicalId<"center">){
    if(principal.externalProvider==="support")denied();
    await this.access.authorizeFounderHo(principal);
    if(!await this.access.hasFounderCenterAuthority(principal,centerId))denied();
  }
  async read(principal:AccessPrincipal,centerInput:unknown,key:unknown):Promise<ManualStaffReadback>{
    if(principal.externalProvider==="support")denied();
    await this.access.authorizeFounderHo(principal);
    if(typeof centerInput!=="string"||!isCanonicalId(centerInput)||typeof key!=="string"||!key.trim()||key.length>200)invalid();
    const centerId=parseCanonicalId<"center">(centerInput);
    await this.authorize(principal,centerId);
    const {idempotencyKeyHash}=await commandReplayEvidence({method:"POST",path:"ho/workforce/manual-staff-record",idempotencyKey:key,body:{}});
    const row=await this.db.prepare(`SELECT staff_member_id staffMemberId,person_id personId,membership_id membershipId,center_id centerId,
      access_user_id accessUserId,assignment_id assignmentId,fingerprint_scheme scheme,initial_staff_status initialStaffStatus
      FROM workforce_manual_staff_creation_receipts WHERE actor_user_id=? AND center_id=? AND key_hash=?`)
      .bind(principal.userId,centerId,idempotencyKeyHash).first<Row>();
    await this.authorize(principal,centerId);
    if(!row)return {state:"NOT_OBSERVED"};
    if(row.centerId!==centerId||![row.staffMemberId,row.personId,row.membershipId].every(isCanonicalId))unavailable();
    if(row.initialStaffStatus!==null&&row.initialStaffStatus!=="inactive")unavailable();
    const receipt={initialStaffStatus:row.initialStaffStatus,staffMemberId:parseCanonicalId<"staff_member">(row.staffMemberId),personId:parseCanonicalId<"person">(row.personId),membershipId:parseCanonicalId<"staff_center_membership">(row.membershipId),centerId};
    if(row.scheme==="PROFILE_SHA256_V1"&&row.accessUserId===null&&row.assignmentId===null)return {state:"COMMITTED",receipt:{...receipt,accessState:"NOT_PROVISIONED"}};
    if(row.initialStaffStatus===null&&row.scheme==="LOGIN_HMAC_SHA256_V1"&&typeof row.accessUserId==="string"&&isCanonicalId(row.accessUserId)&&typeof row.assignmentId==="string"&&isCanonicalId(row.assignmentId))
      return {state:"COMMITTED",receipt:{...receipt,accessState:"PROVISIONED",accessUserId:parseCanonicalId<"access_user">(row.accessUserId),assignmentId:parseCanonicalId<"access_role_assignment">(row.assignmentId)}};
    unavailable();
  }
}
