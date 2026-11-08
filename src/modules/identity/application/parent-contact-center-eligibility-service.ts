import type { ParentUserId } from "../domain/parent-user";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { ParentDetailReadService } from "./parent-detail-read-service";
import { identityNotFound } from "./identity-support";

/**
 * PAP-1549 / SCH-PARENTS-GUARDIANS: read-only subject eligibility for a future
 * BO contact mutation boundary. This does not authorize the acting principal:
 * the BO handler must separately verify surface + explicit selected Center +
 * identity.parent_contact.manage and Student/Subscription read permissions.
 * Re-check this eligibility in the atomic writer before enabling mutation.
 * Never expose this service as a raw-PII reveal path or lookup for unlinked Parents.
 */
export class ParentContactCenterEligibilityService {
  constructor(private readonly db: D1Database) {}

  async requireVisibleCurrentParent(input: {
    parentUserId: ParentUserId;
    centerId: CanonicalId<"center">;
    now?: string;
  }): Promise<void> {
    const center = await this.db.prepare(
      "SELECT id FROM centers WHERE id=? AND status='active'"
    ).bind(input.centerId).first<{id:string}>();
    if (!center) identityNotFound("Parent in selected Center");
    const detail = await new ParentDetailReadService(this.db).detail({
      parentId: input.parentUserId,
      centerIds: [input.centerId],
      auditAuthorized: false,
      ...(input.now ? {now: input.now} : {}),
    });
    if (!detail || detail.students.length === 0) identityNotFound("Parent in selected Center");
  }
}
