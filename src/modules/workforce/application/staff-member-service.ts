import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { StaffMemberAccessProof, StaffMemberStatus } from "../domain/staff-member";
import { StaffMemberRepository } from "../infrastructure/d1/staff-member-repository";

export class StaffMemberService {
  private readonly repository: StaffMemberRepository;
  constructor(db: D1Database) { this.repository = new StaffMemberRepository(db); }

  async getAccessProof(id: CanonicalId<"staff_member">): Promise<StaffMemberAccessProof> {
    const member = await this.repository.findById(id);
    if (!member) throw new DomainError({ code: ErrorCode.WorkforceStaffMemberNotFound, message: "StaffMember not found", category: "not_found", httpStatus: 404 });
    return { staffMemberId: member.id, active: member.status === "active" };
  }

  async requireStatus(id: CanonicalId<"staff_member">, status: StaffMemberStatus): Promise<void> {
    const proof = await this.getAccessProof(id);
    if ((status === "active") !== proof.active) throw new DomainError({ code: ErrorCode.WorkforceStaffMemberInactive, message: "StaffMember is inactive", category: "forbidden", httpStatus: 403 });
  }
}
