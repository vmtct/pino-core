/** PAP-2287 / PLT-LEAD: acquisition declarations, never canonical Person/Guardian authority. */
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { normalizeAcquisitionPhone } from "./acquisition";

export const LEAD_MEMBER_ROLES = ["PARENT", "STUDENT", "GUEST"] as const;
export type LeadMemberRole = typeof LEAD_MEMBER_ROLES[number];
type Gender = "MALE" | "FEMALE" | "OTHER" | "UNSPECIFIED";
type BirthPrecision = "UNKNOWN" | "YEAR" | "MONTH" | "FULL";
export const LEAD_INTEREST_KINDS=["AFTERSCHOOL_ART","AFTERSCHOOL_PIANO","MYTIME_ACRYLIC","MYTIME_PIANO"] as const;
export type LeadInterestKind=typeof LEAD_INTEREST_KINDS[number];
export interface LeadMemberDeclaration {
  displayName: string;
  intendedRoles: LeadMemberRole[];
  gender: Gender | null;
  birthPrecision: BirthPrecision;
  birthYear: number | null;
  birthMonth: number | null;
  birthDay: number | null;
  reportedAge: number | null;
  ageObservedAt: string | null;
  interestKinds: LeadInterestKind[];
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message, category: "validation", httpStatus: 400 });
}
function conflict(message: string): never {
  throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 });
}
function exactObject(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Invalid acquisition declaration");
  const obj = value as Record<string, unknown>;
  if (Object.keys(obj).some(key => !allowed.includes(key))) invalid("Unexpected acquisition field");
  return obj;
}
function label(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) invalid("Invalid acquisition label");
  return value.trim();
}
function optionalEnum<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  if (value === undefined || value === null) return null;
  if (!allowed.includes(value as T)) invalid("Invalid acquisition option");
  return value as T;
}
function optionalInteger(value: unknown, min: number, max: number): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) invalid("Invalid acquisition number");
  return value;
}
export function leadMemberDeclaration(value: unknown, now: Date): LeadMemberDeclaration {
  const input = exactObject(value, ["displayName", "intendedRoles", "gender", "birthPrecision", "birthYear", "birthMonth", "birthDay", "reportedAge", "interestKinds"]);
  const roles = input.intendedRoles;
  if (!Array.isArray(roles) || roles.length === 0 || roles.length > 3 || roles.some(role => !LEAD_MEMBER_ROLES.includes(role as LeadMemberRole)) || new Set(roles).size !== roles.length) invalid("Invalid intended roles");
  const precision = optionalEnum(input.birthPrecision, ["UNKNOWN", "YEAR", "MONTH", "FULL"] as const) ?? "UNKNOWN";
  const year = optionalInteger(input.birthYear, 1900, now.getUTCFullYear());
  const month = optionalInteger(input.birthMonth, 1, 12);
  const day = optionalInteger(input.birthDay, 1, 31);
  const age = optionalInteger(input.reportedAge, 0, 120);
  if ((precision === "UNKNOWN" && (year !== null || month !== null || day !== null)) ||
      (precision === "YEAR" && (year === null || month !== null || day !== null)) ||
      (precision === "MONTH" && (year === null || month === null || day !== null)) ||
      (precision === "FULL" && (year === null || month === null || day === null))) invalid("Birth components do not match precision");
  if (age !== null && precision !== "UNKNOWN") invalid("Declare age or birth components, not both");
  if (year !== null && month !== null) {
    const date = new Date(Date.UTC(year, month - 1, day ?? 1));
    if (date.getUTCMonth() !== month - 1 || date.getUTCFullYear() !== year || date > now) invalid("Invalid acquisition birth date");
  }
  const interests=input.interestKinds===undefined?[]:input.interestKinds;
  if(!Array.isArray(interests)||interests.length>4||interests.some(k=>!LEAD_INTEREST_KINDS.includes(k as LeadInterestKind))||new Set(interests).size!==interests.length)invalid("Invalid declared interests");
  return {
    displayName: label(input.displayName, 160), intendedRoles: LEAD_MEMBER_ROLES.filter(role => roles.includes(role)),
    gender: optionalEnum(input.gender, ["MALE", "FEMALE", "OTHER", "UNSPECIFIED"] as const),
    birthPrecision: precision, birthYear: year, birthMonth: month, birthDay: day, reportedAge: age,
    ageObservedAt: age === null ? null : now.toISOString(), interestKinds: LEAD_INTEREST_KINDS.filter(k=>interests.includes(k)),
  };
}

export function leadContactDeclaration(value: unknown): { phone: string; contactDisplayName: string | null } {
  const input = exactObject(value, ["phone", "contactDisplayName"]);
  if (typeof input.phone !== "string") invalid("Invalid acquisition phone");
  return { phone: normalizeAcquisitionPhone(input.phone), contactDisplayName: input.contactDisplayName == null ? null : label(input.contactDisplayName, 160) };
}
export function expectedLeadVersion(value: unknown): number {
  const version = optionalInteger(value, 1, Number.MAX_SAFE_INTEGER);
  if (version === null) invalid("Expected Lead version is required");
  return version;
}
export interface LeadCandidateState extends LeadMemberDeclaration { id: string; leadId: string; status: "ACTIVE" | "RETIRED" }
/** Conservative upper age bound: partial birth components are not filled into stored DOB. */
export function eligibleRelationshipTarget(m:LeadMemberDeclaration,now:Date):boolean {
  if(m.intendedRoles.includes("STUDENT"))return true;
  if(!m.intendedRoles.includes("GUEST"))return false;
  const day=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());
  if(m.birthYear!==null){const birthday=Date.UTC(m.birthYear+18,(m.birthMonth??1)-1,m.birthDay??1)-(m.birthMonth===2&&m.birthDay===29?86400000:0);return day<birthday;}
  if(m.reportedAge===null||m.reportedAge>17||m.ageObservedAt===null)return false;
  const observed=Date.parse(m.ageObservedAt.slice(0,10)+"T00:00:00Z");const elapsed=(day-observed)/86400000;
  return Number.isFinite(elapsed)&&elapsed>=0&&elapsed<=(17-m.reportedAge)*365;
}
export function leadRelationshipInput(value:unknown){
  const input=exactObject(value,["fromMemberId","toMemberId","relationLabel"]);
  const from=input.fromMemberId,to=input.toMemberId;
  if(typeof from!=="string"||typeof to!=="string"||!isCanonicalId(from)||!isCanonicalId(to)||from===to)invalid("Invalid relationship endpoints");
  return {fromMemberId:from,toMemberId:to,relationLabel:label(input.relationLabel,120),status:"DECLARED" as const};
}
export function leadRelationshipDeclaration(value:unknown,leadId:string,members:readonly LeadCandidateState[],now:Date=new Date()){
  const r=leadRelationshipInput(value);
  const a=members.find(m=>m.id===r.fromMemberId&&m.leadId===leadId&&m.status==="ACTIVE"),b=members.find(m=>m.id===r.toMemberId&&m.leadId===leadId&&m.status==="ACTIVE");
  if(!a?.intendedRoles.includes("PARENT")||!b||!eligibleRelationshipTarget(b,now))conflict("Relationship requires Parent to Student or declared minor Guest on the same Lead");
  return r;
}
/** Projection predicate only. Scope must originate from actual BO access authorization, not request data. */
export function canReadLeadAggregate(scope: { global: boolean; centerIds: readonly string[] }, intentCenterIds: readonly (string | null)[]): boolean {
  if (scope.global) return true;
  const first = intentCenterIds[0];
  return typeof first === "string" && scope.centerIds.includes(first) && intentCenterIds.every(center => center === first);
}
