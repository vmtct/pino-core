import type { RequestContext } from "./request-context";
import { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { WorkforceStaffMemberAccessProofProvider } from "../modules/workforce/application/staff-member-access-proof-provider";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import type { CanonicalId } from "../platform/ids/canonical-id";

export class StaffMemberLinkProvisioningService {
  private readonly access: AccessService;
  private readonly workforceProof: WorkforceStaffMemberAccessProofProvider;
  constructor(db: D1Database) {
    this.access = new AccessService(db);
    this.workforceProof = new WorkforceStaffMemberAccessProofProvider(db);
  }

  async link(context: RequestContext, principal: AccessPrincipal, userId: CanonicalId<"access_user">, staffMemberId: CanonicalId<"staff_member">): Promise<void> {
    const proof = await this.workforceProof.getProof(staffMemberId);
    if (!proof) throw new DomainError({ code: ErrorCode.WorkforceStaffMemberNotFound, message: "StaffMember not found", category: "not_found", httpStatus: 404 });
    await this.access.linkVerifiedStaffMember(context, principal, userId, proof);
  }
}
