// PAP-1885 — Parent-linked Afterschool User & PIN contract, Epic PAP-1832 PNR-IDENTITY.
// Internal read-only S1-B preflight, not an authorizer or an issue/reset endpoint.
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { ParentCenterMembershipReadService } from "./parent-center-membership-read-service";

type ParentId = CanonicalId<"parent_user">;
type CenterId = CanonicalId<"center">;

export type AfterschoolAccountEligibilityState =
  | "READY_FOR_SEPARATELY_AUTHORIZED_CREATE"
  | "ALREADY_EXISTS"
  | "PRIMARY_PHONE_REQUIRED";

export interface AfterschoolAccountEligibility {
  parentId: ParentId;
  selectedCenterId: CenterId;
  state: AfterschoolAccountEligibilityState;
}

/**
 * Safely resolves a Parent for an already authorized BO selected-Center scope.
 * The caller MUST derive authorizedCenterIds from real server-side access;
 * never take them from an untrusted request. No phone, PIN, student, or audit
 * data are returned. A null result must become 404 without account existence
 * disclosure. READY is only a UI/read preflight and never authorizes a write:
 * transport must separately enforce role/Center and the phone/Person binding
 * inside the PAP-1885 atomic issuance primitive (409 on any existing row).
 * First issue does not require or write contact verified_at.
 */
export class AfterschoolAccountEligibilityService {
  constructor(private readonly db: D1Database) {}

  async read(input: {
    parentId: ParentId;
    selectedCenterId: CenterId;
    authorizedCenterIds: readonly CenterId[];
    now?: string;
  }): Promise<AfterschoolAccountEligibility | null> {
    const membership = await new ParentCenterMembershipReadService(this.db).read(input);
    if (!membership) return null;

    const scope = {
      parentId: membership.parentId,
      selectedCenterId: membership.selectedCenterId,
    };

    // One credential lifetime per canonical Parent, including REVOKED:
    // never propose a create/reset fallback when a row already exists.
    const existing = await this.db.prepare(
      "SELECT 1 present FROM parent_pin_credentials WHERE parent_user_id=? LIMIT 1",
    ).bind(scope.parentId).first<{ present: number }>();
    if (existing) return { ...scope, state: "ALREADY_EXISTS" };

    const primaryPhones = (await this.db.prepare(
      "SELECT normalized_value FROM parent_contact_identifiers " +
      "WHERE parent_user_id=? AND identifier_type='PHONE' AND is_primary=1 " +
      "AND retired_at IS NULL LIMIT 2",
    ).bind(scope.parentId).all<{ normalized_value: string }>()).results;
    if (primaryPhones.length !== 1) {
      return { ...scope, state: "PRIMARY_PHONE_REQUIRED" };
    }

    // Fail closed if current phone ownership is ambiguous even when a future
    // migration/import bypassed the usual active-owner unique constraint.
    const ownership = (await this.db.prepare(
      "SELECT DISTINCT parent_user_id FROM parent_contact_identifiers " +
      "WHERE identifier_type='PHONE' AND normalized_value=? AND retired_at IS NULL LIMIT 2",
    ).bind(primaryPhones[0]!.normalized_value).all<{ parent_user_id: string }>()).results;
    if (ownership.length !== 1 || ownership[0]!.parent_user_id !== scope.parentId) {
      return { ...scope, state: "PRIMARY_PHONE_REQUIRED" };
    }
    return { ...scope, state: "READY_FOR_SEPARATELY_AUTHORIZED_CREATE" };
  }
}
