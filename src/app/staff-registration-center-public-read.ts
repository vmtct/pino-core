/**
 * PAP-1406 / PAP-220 — read-only public Center Staff intake token preflight.
 *
 * The bearer is an unguessable Center-specific capability; Core resolves its
 * SHA-256 digest against an enabled registry row. The caller never supplies
 * a Center ID, and this method does not accept applicant payloads, passwords,
 * role changes, Access grants, or mutate D1.
 */
import { StaffCenterRegistrationLinkResolver } from "./staff-registration-center-link-resolver";

export interface StaffCenterRegistrationPublicRead {
  readonly centerId: string;
  readonly acceptingApplications: true;
}

export async function readStaffCenterRegistrationPublicLink(
  db: D1Database,
  bearer: unknown,
): Promise<StaffCenterRegistrationPublicRead> {
  const centerId = await new StaffCenterRegistrationLinkResolver(db).resolveActiveCenter(bearer);
  return { centerId, acceptingApplications: true };
}
