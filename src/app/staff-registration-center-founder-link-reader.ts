/**
 * PAP-1406 / PAP-220 — Founder-only per-Center Staff registration link read.
 *
 * No public bearer, HMAC key, client Center or legacy GLOBAL intake is used
 * to grant access. The authorizeFounderHo server gate executes BEFORE any
 * Center lookup and before deriving a copyable token.
 *
 * This is a read-only domain service for the future HO TDD. It does not
 * initialize/toggle the link, expose a public route or write to D1.
 * PAP-1409 MIG-0168 owns the persisted link schema.
 */
import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId } from "../platform/ids/canonical-id";
import {
  deriveCenterRegistrationToken,
  digestCenterRegistrationToken,
  importCenterRegistrationSigningKey,
  type CenterLinkToken,
  type RegistrationCenterId,
} from "./staff-registration-center-contract";

interface PersistedFounderLinkRow {
  token_sha256: string;
  enabled: number;
  version: number;
  updated_at: string;
}

export interface FounderCenterRegistrationLinkView {
  centerId: RegistrationCenterId;
  token: CenterLinkToken;
  enabled: boolean;
  version: number;
  updatedAt: string | null;
}

export class StaffCenterRegistrationFounderLinkReader {
  constructor(
    private readonly db: D1Database,
    private readonly access: Pick<AccessService, "authorizeFounderHo">,
    private readonly signingKeyBase64Url: string,
  ) {}

  async get(principal: AccessPrincipal, centerIdInput: unknown): Promise<FounderCenterRegistrationLinkView> {
    await this.access.authorizeFounderHo(principal);

    if (typeof centerIdInput !== "string" || !isCanonicalId(centerIdInput)) {
      fail(ErrorCode.InvalidInput, "Invalid Center ID", 400, "validation");
    }
    const centerId = parseCanonicalId<"center">(centerIdInput);
    const center = await this.db.prepare("SELECT id FROM centers WHERE id=? LIMIT 1")
      .bind(centerId).first<{ id: string }>();
    if (!center || center.id !== centerId) {
      fail(ErrorCode.NotFound, "Center not found", 404, "not_found");
    }

    // Never reconstruct a bearer from D1 plaintext. Stable HMAC derivation
    // permits Founder Copy without persisting bearer tokens.
    const key = await importCenterRegistrationSigningKey(this.signingKeyBase64Url);
    const token = await deriveCenterRegistrationToken(centerId, key);
    const expectedSha256 = await digestCenterRegistrationToken(token);

    const row = await this.db.prepare(`SELECT token_sha256, enabled, version, updated_at
      FROM workforce_staff_center_registration_links WHERE center_id=? LIMIT 1`)
      .bind(centerId).first<PersistedFounderLinkRow>();

    // A Center without an initialized row has a stable but disabled URL.
    // Token/key rotation or corrupted link registry must never silently
    // rewrite an existing record or offer an unusable active URL.
    if (!row) return { centerId, token, enabled: false, version: 0, updatedAt: null };
    if (row.token_sha256 !== expectedSha256 ||
      (row.enabled !== 0 && row.enabled !== 1) ||
      !Number.isSafeInteger(row.version) || row.version < 1 ||
      typeof row.updated_at !== "string" || row.updated_at.length === 0) {
      fail(ErrorCode.Conflict, "Center registration link needs reconciliation", 409, "conflict");
    }
    return {
      centerId, token, enabled: row.enabled === 1,
      version: row.version, updatedAt: row.updated_at,
    };
  }
}

function fail(
  code: (typeof ErrorCode)[keyof typeof ErrorCode],
  message: string,
  httpStatus: number,
  category: "validation" | "not_found" | "conflict",
): never {
  throw new DomainError({ code, message, httpStatus, category });
}
