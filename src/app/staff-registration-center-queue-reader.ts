/**
 * PAP-1406 / PAP-220 — Center-scoped read-only Staff registration queue.
 *
 * This is a server-side Core consumer of MIG-0168. Do not expose via a route
 * or use the legacy GLOBAL Staff+Access onboarding queue.
 * The BO feature permission AND BO surface Center grants are intersected
 * BEFORE a D1 query. The requested Center is never a source of authority.
 */
import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

interface PendingRow {
  id: string;
  center_id: string;
  display_label: string;
  submitted_at: string;
  version: number;
}

export interface CenterStaffPendingRegistration {
  id: CanonicalId<"workforce_staff_center_registration_request">;
  centerId: CanonicalId<"center">;
  displayLabel: string;
  submittedAt: string;
  version: number;
}

export class StaffCenterRegistrationQueueReader {
  constructor(
    private readonly db: D1Database,
    private readonly access: Pick<AccessService, "getAuthorizedBoFeatureCenterScope">,
  ) {}

  async listPending(
    principal: AccessPrincipal,
    centerIdInput: unknown,
    limit = 50,
  ): Promise<CenterStaffPendingRegistration[]> {
    // Authenticate before querying; never trust the BO current-Center picker.
    const scope = await this.access.getAuthorizedBoFeatureCenterScope(principal, "staff.record.view");
    if (typeof centerIdInput !== "string" || !isCanonicalId(centerIdInput)
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new DomainError({
        code: ErrorCode.InvalidInput,
        message: "Invalid Staff registration queue request",
        category: "validation",
        httpStatus: 400,
      });
    }
    const centerId = parseCanonicalId<"center">(centerIdInput);
    if (!scope.global && !scope.centerIds.includes(centerId)) {
      throw new DomainError({
        code: ErrorCode.AccessPermissionDenied,
        message: "Staff applications are outside the authorized Center",
        category: "forbidden",
        httpStatus: 403,
      });
    }
    const rows = await this.db.prepare(`SELECT id,center_id,display_label,submitted_at,version
      FROM workforce_staff_center_registration_requests
      WHERE center_id=? AND status='PENDING'
      ORDER BY submitted_at ASC,id ASC LIMIT ?`).bind(centerId, limit).all<PendingRow>();

    return rows.results.map((row: PendingRow) => ({
      id: parseCanonicalId<"workforce_staff_center_registration_request">(row.id),
      centerId: parseCanonicalId<"center">(row.center_id),
      displayLabel: row.display_label,
      submittedAt: row.submitted_at,
      version: row.version,
    }));
  }
}
