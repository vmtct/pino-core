// PAP-2358 · HO Manual Staff Creation / PAP-220 Staff (WFM-STAFF).
// Pure profile boundary. No persistence, account, authorization or network effects.
import { normalizeStaffAccessEmail } from "../modules/access-control/application/staff-access-provisioning";
import { normalizePersonMobile, type PersonBootstrapDemographics } from "../modules/identity/application/person-actor-bootstrap";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

type StaffGender = "Nam" | "Nữ" | "Khác";
export interface ManualStaffProfile {
  displayLabel: string;
  mobile: string;
  email: string;
  gender: StaffGender | null;
  dateOfBirth: string | null;
  centerId: CanonicalId<"center">;
  existingPersonId: CanonicalId<"person"> | null;
  personDemographics: PersonBootstrapDemographics;
}

const fields = new Set(["name", "phone", "email", "gender", "birthDate", "centerId", "existingPersonId"]);
function invalid(field: string): never {
  throw new DomainError({ code: ErrorCode.WorkforceStaffInvalidInput, message: "Manual Staff profile is invalid", category: "validation", httpStatus: 400, details: { field } });
}
function optionalId<K extends string>(value: unknown, field: string): CanonicalId<K> | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !isCanonicalId(value)) invalid(field);
  return parseCanonicalId<K>(value);
}
function validated<T>(field: string, fn: () => T): T {
  try { return fn(); } catch (cause) {
    if (cause instanceof DomainError && cause.category === "validation") invalid(field);
    throw cause;
  }
}

/** Parse the basic-info portion of the accepted HO command, independently of login intent. */
export function normalizeManualStaffProfile(input: unknown): ManualStaffProfile {
  if (typeof input !== "object" || input === null || Array.isArray(input)) invalid("profile");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some(key => !fields.has(key))) invalid("profile");
  if (typeof value.name !== "string") invalid("name");
  const displayLabel = value.name.trim();
  if (!displayLabel || displayLabel.length > 160) invalid("name");
  if (typeof value.phone !== "string") invalid("phone");
  const phone = value.phone.replace(/[\s().-]/g, "").replace(/^\+84/, "0");
  if (!/^0\d{9}$/.test(phone)) invalid("phone");
  const mobile = validated("phone", () => normalizePersonMobile(phone));
  if (!mobile) invalid("phone");
  const email = validated("email", () => normalizeStaffAccessEmail(value.email));
  const centerId = optionalId<"center">(value.centerId, "centerId");
  if (!centerId) invalid("centerId");
  const existingPersonId = optionalId<"person">(value.existingPersonId, "existingPersonId");
  const gender = value.gender ?? null;
  if (gender !== null && gender !== "Nam" && gender !== "Nữ" && gender !== "Khác") invalid("gender");
  const dateOfBirth = value.birthDate ?? null;
  if (dateOfBirth !== null) {
    if (typeof dateOfBirth !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) invalid("birthDate");
    const parsed = Date.parse(dateOfBirth);
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== dateOfBirth || Number(dateOfBirth.slice(0, 4)) < 1900 || Number(dateOfBirth.slice(0, 4)) > 2100) invalid("birthDate");
  }
  return {
    displayLabel, mobile, email, gender, dateOfBirth, centerId, existingPersonId,
    personDemographics: {
      fullName: displayLabel,
      gender: gender === "Nam" ? "MALE" : gender === "Nữ" ? "FEMALE" : null,
      birthYear: dateOfBirth === null ? null : Number(dateOfBirth.slice(0, 4)),
      birthMonth: dateOfBirth === null ? null : Number(dateOfBirth.slice(5, 7)),
      birthDay: dateOfBirth === null ? null : Number(dateOfBirth.slice(8, 10)),
      birthPrecision: dateOfBirth === null ? "UNKNOWN" : "FULL_DATE",
    },
  };
}
