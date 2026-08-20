import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { StaffMemberAccessProof } from "../domain/staff-member";
import { StaffMemberService } from "./staff-member-service";

export interface StaffMemberAccessProofProvider {
  getProof(id: CanonicalId<"staff_member">): Promise<StaffMemberAccessProof | null>;
}

export class WorkforceStaffMemberAccessProofProvider implements StaffMemberAccessProofProvider {
  private readonly service: StaffMemberService;
  constructor(db: D1Database) { this.service = new StaffMemberService(db); }
  async getProof(id: CanonicalId<"staff_member">): Promise<StaffMemberAccessProof | null> {
    try { return await this.service.getAccessProof(id); }
    catch (cause) {
      if (cause instanceof DomainError && cause.code === ErrorCode.WorkforceStaffMemberNotFound) return null;
      throw cause;
    }
  }
}
