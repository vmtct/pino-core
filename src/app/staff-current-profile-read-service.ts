import type { RequestContext } from "./request-context";
import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import type { PersonBirthPrecision, PersonGender } from "../modules/identity/domain/person";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

type Authority = Pick<AccessService, "validatePrincipal" | "authorizeSurface" | "authorize">;
type Row = {
  staff_id: string; status: "active" | "inactive"; display_label: string;
  email: string | null; legal_address: string | null; staff_updated_at: string;
  membership_id: string; membership_version: number; linked_person_id: string | null; person_id: string | null;
  full_name: string | null; mobile: string | null; gender: PersonGender | null;
  birth_precision: PersonBirthPrecision | null; birth_year: number | null; birth_month: number | null; birth_day: number | null;
  person_version: number | null;
};
export interface CurrentStaffProfile {
  staffMemberId: CanonicalId<"staff_member">; selectedCenterId: CanonicalId<"center">;
  status: "active" | "inactive"; directoryLabel: string; email: string | null; currentAddress: string | null;
  staffUpdatedAt: string;
  person: {
    personId: CanonicalId<"person">; fullName: string | null; mobile: string | null; gender: PersonGender | null;
    birthPrecision: PersonBirthPrecision; birthYear: number | null; birthMonth: number | null; birthDay: number | null;
    version: number;
  } | null;
}

function denied(): never {
  throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Staff current profile is outside the authorized record context", category: "forbidden", httpStatus: 403 });
}
function invalid(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "Explicit canonical Staff and Center are required", category: "validation", httpStatus: 400 });
}
function conflict(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Staff current profile could not be verified; reload", category: "conflict", httpStatus: 409 });
}
const validVersion = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const nullableText = (value: unknown): value is string | null => value === null || typeof value === "string";

function validBirth(row: Row): row is Row & { birth_precision: PersonBirthPrecision } {
  const { birth_precision: precision, birth_year: year, birth_month: month, birth_day: day } = row;
  if (precision === "UNKNOWN") return year === null && month === null && day === null;
  if (year === null || !Number.isInteger(year) || year < 1900 || year > 2100) return false;
  if (precision === "YEAR_ONLY") return month === null && day === null;
  if (month === null || !Number.isInteger(month) || month < 1 || month > 12) return false;
  if (precision === "YEAR_MONTH") return day === null;
  return precision === "FULL_DATE" && day !== null && Number.isInteger(day) &&
    day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** PAP-2488: internal current operational profile only, distinct from original registration evidence.
 * No new API, private document/bank/CCCD projection, credential data or mutation authority.
 * Observed versions are read evidence; not an edit CAS contract.
 */
export class StaffCurrentProfileReadService {
  constructor(private readonly db: D1Database, private readonly access: Authority, private readonly clock: () => Date = () => new Date()) {}

  async get(context: RequestContext, principal: AccessPrincipal, staffInput: unknown, centerInput: unknown): Promise<CurrentStaffProfile> {
    if (context.environment !== "staging" && context.environment !== "development")
      throw new DomainError({ code: ErrorCode.NotFound, message: "Staff current profile is unavailable", category: "not_found", httpStatus: 404 });
    if (typeof staffInput !== "string" || !isCanonicalId(staffInput) ||
      typeof centerInput !== "string" || !isCanonicalId(centerInput)) invalid();
    if (principal.externalProvider === "support") denied();
    const staffMemberId = parseCanonicalId<"staff_member">(staffInput);
    const selectedCenterId = parseCanonicalId<"center">(centerInput);
    const authorize = async () => {
      await this.access.validatePrincipal(principal);
      await this.access.authorizeSurface(principal, "BO", { centerId: selectedCenterId });
      await this.access.authorize(principal, "staff.record.view", { centerId: selectedCenterId, targetStaffMemberId: staffMemberId });
    };
    const read = async () => {
      const row = await this.db.prepare(
        "SELECT w.id staff_id,w.status,w.display_label,w.email,w.legal_address,w.updated_at staff_updated_at," +
        "m.id membership_id,m.version membership_version,l.person_id linked_person_id,p.id person_id," +
        "p.full_name,p.mobile,p.gender,p.birth_precision,p.birth_year,p.birth_month,p.birth_day,p.version person_version " +
        "FROM workforce_staff_members w JOIN workforce_staff_center_memberships m ON m.staff_member_id=w.id AND m.status='ACTIVE' " +
        "JOIN centers c ON c.id=m.center_id AND c.status='active' " +
        "LEFT JOIN person_staff_member_links l ON l.staff_member_id=w.id LEFT JOIN persons p ON p.id=l.person_id " +
        "WHERE w.id=? AND c.id=?"
      ).bind(staffMemberId, selectedCenterId).first<Row>();
      if (!row || row.staff_id !== staffMemberId) denied();
      if (!isCanonicalId(row.membership_id) || !validVersion(row.membership_version) ||
        (row.status !== "active" && row.status !== "inactive") ||
        typeof row.display_label !== "string" || !row.display_label.trim() ||
        !nullableText(row.email) || !nullableText(row.legal_address) ||
        typeof row.staff_updated_at !== "string" || !Number.isFinite(Date.parse(row.staff_updated_at))) conflict();
      let person: CurrentStaffProfile["person"] = null;
      if (row.linked_person_id !== null) {
        if (!isCanonicalId(row.linked_person_id) || row.person_id !== row.linked_person_id ||
          !validVersion(row.person_version) || !nullableText(row.full_name) || !nullableText(row.mobile) ||
          (row.gender !== null && row.gender !== "MALE" && row.gender !== "FEMALE") || !validBirth(row)) conflict();
        person = {
          personId: parseCanonicalId<"person">(row.linked_person_id), fullName: row.full_name, mobile: row.mobile,
          gender: row.gender, birthPrecision: row.birth_precision, birthYear: row.birth_year,
          birthMonth: row.birth_month, birthDay: row.birth_day, version: row.person_version,
        };
      } else if (row.person_id !== null) conflict();
      const profile: CurrentStaffProfile = {
        staffMemberId, selectedCenterId, status: row.status, directoryLabel: row.display_label,
        email: row.email, currentAddress: row.legal_address, staffUpdatedAt: row.staff_updated_at, person,
      };
      return { membershipId: row.membership_id, membershipVersion: row.membership_version, profile };
    };
    await authorize();
    const first = await read();
    await authorize();
    const confirmed = await read();
    if (JSON.stringify(first) !== JSON.stringify(confirmed)) conflict();
    await authorize();
    await new AuditRepository(this.db).prepareAppend(createAuditEvent(context, "WORKFORCE_STAFF_CURRENT_PROFILE_VIEWED",
      "staff_member", staffMemberId, { centerId: selectedCenterId, personLinked: confirmed.profile.person !== null,
        categories: ["staff_record", "canonical_person_demographics"] }, { type: "user", id: principal.userId }, this.clock().toISOString())).run();
    // Audit is asynchronous: re-attest the same record/Center and current authority
    // before disclosing the already-read PII. Do not publish a stale snapshot.
    await authorize();
    const afterAudit = await read();
    if (JSON.stringify(confirmed) !== JSON.stringify(afterAudit)) conflict();
    await authorize();
    return afterAudit.profile;
  }
}
