/**
 * PAP-1406 / PAP-220 — BO Center-scoped read-only Staff registration queue.
 *
 * Server-only Core consumer of MIG-0168; never use the legacy GLOBAL queue.
 * BO+feature Center grants are intersected BEFORE any D1 read. Do not expose
 * a public/BO route until migration and transport admission are complete.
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
    const centerId = await this.authorizeCenter(principal, centerIdInput);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      invalid("Invalid Staff registration queue limit");
    }
    const rows = await this.db.prepare(`SELECT id,center_id,display_label,submitted_at,version
      FROM workforce_staff_center_registration_requests
      WHERE center_id=? AND status='PENDING'
      ORDER BY submitted_at ASC,id ASC LIMIT ?`).bind(centerId, limit).all<PendingRow>();

    return rows.results.map((row: PendingRow) => this.project(row, centerId));
  }

  /** A BO Drawer/Detail record read never resolves by bare request ID. */
  async getPending(
    principal: AccessPrincipal,
    centerIdInput: unknown,
    requestIdInput: unknown,
  ): Promise<CenterStaffPendingRegistration> {
    const centerId = await this.authorizeCenter(principal, centerIdInput);
    if (typeof requestIdInput !== "string" || !isCanonicalId(requestIdInput)) {
      invalid("Invalid Staff registration request ID");
    }
    const requestId = parseCanonicalId<"workforce_staff_center_registration_request">(requestIdInput);
    const row = await this.db.prepare(`SELECT id,center_id,display_label,submitted_at,version
      FROM workforce_staff_center_registration_requests
      WHERE id=? AND center_id=? AND status='PENDING' LIMIT 1`)
      .bind(requestId, centerId).first<PendingRow>();
    if (!row) {
      throw new DomainError({
        code: ErrorCode.NotFound,
        message: "Staff registration not found",
        category: "not_found",
        httpStatus: 404,
      });
    }
    return this.project(row, centerId);
  }

  private async authorizeCenter(
    principal: AccessPrincipal,
    centerIdInput: unknown,
  ): Promise<CanonicalId<"center">> {
    // Both BO surface and Staff view permission must authorize this Center.
    // A Center picker value cannot create an authorization grant.
    const scope = await this.access.getAuthorizedBoFeatureCenterScope(principal, "staff.record.view");
    if (typeof centerIdInput !== "string" || !isCanonicalId(centerIdInput)) {
      invalid("Invalid Staff registration Center ID");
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
    return centerId;
  }

  private project(row: PendingRow, centerId: CanonicalId<"center">): CenterStaffPendingRegistration {
    // Defense in depth: even a broken adapter returning a foreign row must
    // not leak the application to another Center.
    if (row.center_id !== centerId) {
      throw new DomainError({
        code: ErrorCode.AccessPermissionDenied,
        message: "Staff applications are outside the authorized Center",
        category: "forbidden",
        httpStatus: 403,
      });
    }
    if (!isCanonicalId(row.id) || !Number.isSafeInteger(row.version) || row.version < 1
      || typeof row.display_label !== "string" || typeof row.submitted_at !== "string") {
      throw new DomainError({
        code: ErrorCode.Conflict,
        message: "Staff registration record needs reconciliation",
        category: "conflict",
        httpStatus: 409,
      });
    }
    return {
      id: parseCanonicalId<"workforce_staff_center_registration_request">(row.id),
      centerId,
      displayLabel: row.display_label,
      submittedAt: row.submitted_at,
      version: row.version,
    };
  }
}

function invalid(message: string): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput,
    message,
    category: "validation",
    httpStatus: 400,
  });
}
