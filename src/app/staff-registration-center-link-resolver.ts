/**
 * PAP-1406 / PAP-220 — server-side public Staff-registration Center lookup.
 *
 * Only the digest of the caller's opaque bearer reaches the D1 read. No Center
 * selection comes from request body, URL query parameters or other clients.
 * PAP-1409 MIG-0168 owns the table; this resolver is NOT an intake writer and
 * must not be routed to the legacy singleton/global Staff+Access flow.
 */
import {
  digestCenterRegistrationToken,
  parseCenterRegistrationToken,
  resolveActiveRegistrationCenterFromToken,
  type RegistrationCenterId,
} from "./staff-registration-center-contract";

interface CenterRegistrationLinkRow {
  center_id: string;
  token_sha256: string;
  enabled: number;
}

export class StaffCenterRegistrationLinkResolver {
  constructor(private readonly db: D1Database) {}

  async resolveActiveCenter(bearer: unknown): Promise<RegistrationCenterId> {
    const token = parseCenterRegistrationToken(bearer);
    const tokenHash = await digestCenterRegistrationToken(token);
    const row = await this.db.prepare(`SELECT center_id, token_sha256, enabled
      FROM workforce_staff_center_registration_links
      WHERE token_sha256=? LIMIT 1`)
      .bind(tokenHash).first<CenterRegistrationLinkRow>();

    // Even if the lookup returns corrupt/foreign data, the shared contract
    // independently verifies digest, Center UUIDv7 and the enabled flag.
    return resolveActiveRegistrationCenterFromToken(token, row ? {
      centerId: row.center_id as RegistrationCenterId,
      tokenSha256: row.token_sha256,
      enabled: row.enabled === 1,
    } : null);
  }
}
