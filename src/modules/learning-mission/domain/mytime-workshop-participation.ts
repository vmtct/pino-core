// PAP-2240 / Event Participation on the existing Workshop Event primitive.
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";

export type UsageGroup = "ART" | "PIANO";
export type EventType = "WORKSHOP" | "OPEN_STUDIO" | "RECITAL" | "SHOWCASE" | "COMMUNITY";
export type GuardianConsentInput = {
  guardianParentUserId: string;
  policyVersion: string;
  confirmed: true;
};
export type ParticipationCreateInput = {
  personId: string;
  guardianConsent?: GuardianConsentInput;
};
export type UsageInput = {
  occurredAt: string | null;
  group: UsageGroup | null;
  note: string | null;
};
export type ParticipationStatus = "INVITED" | "USED";

function invalid(field: string): never {
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Participation request",category:"validation",httpStatus:400,details:{field}});
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(value).some(key => !keys.includes(key))) invalid("unknown");
}
function id(value: unknown, field: string, type: "person" | "parent_user"): string {
  if (typeof value !== "string" || !isCanonicalId(value)) return invalid(field);
  return type === "person" ? parseCanonicalId<"person">(value) : parseCanonicalId<"parent_user">(value);
}
function requiredText(value: unknown, max: number, field: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max ||
    Array.from(value).some(char => {
      const code = char.charCodeAt(0);
      return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
    })) return invalid(field);
  return value.trim();
}
function instant(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return invalid(field);
  const day = value.slice(0, 10);
  const dayTime = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(dayTime) || new Date(dayTime).toISOString().slice(0, 10) !== day ||
    Number(value.slice(11, 13)) > 23 || Number(value.slice(14, 16)) > 59 || Number(value.slice(17, 19)) > 59) return invalid(field);
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return invalid(field);
  return new Date(time).toISOString();
}
export function normalizeParticipationCreate(input: unknown): ParticipationCreateInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalid("body");
  const body = input as Record<string, unknown>;
  exactKeys(body, ["personId", "guardianConsent"]);
  const personId = id(body.personId, "personId", "person");
  if (body.guardianConsent === undefined || body.guardianConsent === null) return {personId};
  if (!body.guardianConsent || typeof body.guardianConsent !== "object" || Array.isArray(body.guardianConsent)) return invalid("guardianConsent");
  const consent = body.guardianConsent as Record<string, unknown>;
  exactKeys(consent, ["guardianParentUserId", "policyVersion", "confirmed"]);
  if (consent.confirmed !== true) return invalid("guardianConsent.confirmed");
  return {
    personId,
    guardianConsent: {
      guardianParentUserId: id(consent.guardianParentUserId, "guardianParentUserId", "parent_user"),
      policyVersion: requiredText(consent.policyVersion, 64, "policyVersion"),
      confirmed: true,
    },
  };
}
export function normalizeUsageInput(input: unknown): UsageInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalid("body");
  const body = input as Record<string, unknown>;
  exactKeys(body, ["occurredAt", "group", "note"]);
  let group: UsageGroup | null = null;
  if (body.group !== undefined && body.group !== null) {
    if (body.group !== "ART" && body.group !== "PIANO") return invalid("group");
    group = body.group;
  }
  let note: string | null = null;
  if (body.note !== undefined && body.note !== null) note = requiredText(body.note, 2000, "note");
  return {
    occurredAt: body.occurredAt === undefined || body.occurredAt === null ? null : instant(body.occurredAt, "occurredAt"),
    group,
    note,
  };
}
export function participationFingerprintInput(eventId: string, centerId: string, input: ParticipationCreateInput): string {
  return JSON.stringify({
    action: "create-participation",
    eventId,
    centerId,
    personId: input.personId,
    guardianConsent: input.guardianConsent ? {
      guardianParentUserId: input.guardianConsent.guardianParentUserId,
      policyVersion: input.guardianConsent.policyVersion,
    } : null,
  });
}
export function usageFingerprintInput(participationId: string, centerId: string, input: UsageInput): string {
  return JSON.stringify({
    action: "record-usage",
    participationId,
    centerId,
    occurredAt: input.occurredAt,
    group: input.group,
    note: input.note,
  });
}