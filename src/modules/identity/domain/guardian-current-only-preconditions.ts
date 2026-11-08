import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { GuardianRelationshipId, GuardianRelationshipType } from "./guardian-relationship";
import type { ParentUserId } from "./parent-user";
import type { StudentProfileId } from "./student-profile";

/**
 * PAP-1548 / SCH-PARENTS-GUARDIANS — pure current-only policy, NOT a D1 writer.
 * The authenticated actor/Center, replay receipt, selected current-state rows
 * and CAS/atomic audit must be enforced by the future canonical D1 writer.
 * Neither helper is authorization, a transaction, nor proof of deployment.
 */
export interface CurrentGuardianLinkSnapshot {
  readonly id: GuardianRelationshipId;
  readonly studentId: StudentProfileId;
  readonly parentUserId: ParentUserId;
  readonly version: number;
}

export interface CurrentGuardianUnlinkCandidate {
  readonly studentId: StudentProfileId;
  readonly guardianRelationshipId: GuardianRelationshipId;
  readonly expectedVersion: number;
}

export interface CurrentGuardianLinkCandidate {
  readonly studentId: StudentProfileId;
  readonly parentUserId: ParentUserId;
  readonly relationshipType: GuardianRelationshipType;
}

/** Present/absent association only: no ENDED, effective-dated or Primary fields. */
export function requireCurrentGuardianUnlinkPreconditions(
  currentLinks: readonly CurrentGuardianLinkSnapshot[],
  candidate: CurrentGuardianUnlinkCandidate,
): CurrentGuardianLinkSnapshot {
  requireCommandId(candidate.studentId);
  requireCommandId(candidate.guardianRelationshipId);
  if (!Number.isSafeInteger(candidate.expectedVersion) || candidate.expectedVersion <= 0) {
    throw new DomainError({
      code: ErrorCode.InvalidInput,
      message: "Guardian expectedVersion must be a positive integer",
      category: "validation",
      httpStatus: 400,
    });
  }

  const sameStudent = requireCurrentStudentSnapshot(currentLinks, candidate.studentId);
  const target = sameStudent.find((link) => link.id === candidate.guardianRelationshipId);
  if (!target) {
    throw new DomainError({
      code: ErrorCode.NotFound,
      message: "Guardian link not found",
      category: "not_found",
      httpStatus: 404,
    });
  }

  if (target.version !== candidate.expectedVersion) {
    conflict("Guardian link version is stale");
  }
  if (sameStudent.length <= 1) {
    conflict("Cannot unlink the last current Guardian");
  }
  return target;
}

/**
 * Link guard on a transactionally consistent snapshot only. The future writer
 * must atomically check actual Center authority, uniqueness, replay and audit.
 */
export function requireCurrentGuardianLinkPreconditions(
  currentLinks: readonly CurrentGuardianLinkSnapshot[],
  candidate: CurrentGuardianLinkCandidate,
): void {
  requireCommandId(candidate.studentId);
  requireCommandId(candidate.parentUserId);
  if (
    candidate.relationshipType !== "PARENT" &&
    candidate.relationshipType !== "GUARDIAN" &&
    candidate.relationshipType !== "OTHER"
  ) {
    throw new DomainError({
      code: ErrorCode.InvalidInput,
      message: "Guardian relationship type is invalid",
      category: "validation",
      httpStatus: 400,
    });
  }

  const sameStudent = requireCurrentStudentSnapshot(currentLinks, candidate.studentId);
  if (sameStudent.some((link) => link.parentUserId === candidate.parentUserId)) {
    conflict("Guardian Parent-Student link already exists");
  }
}

/** Malformed external IDs are invalid input, not an authorization decision. */
function requireCommandId(value: unknown): void {
  if (typeof value !== "string" || !isCanonicalId(value)) {
    throw new DomainError({
      code: ErrorCode.InvalidInput,
      message: "Guardian command contains an invalid canonical ID",
      category: "validation",
      httpStatus: 400,
    });
  }
}

/** Reject an inconsistent read set instead of treating corrupt links as valid. */
function requireCurrentStudentSnapshot(
  currentLinks: readonly CurrentGuardianLinkSnapshot[],
  studentId: StudentProfileId,
): CurrentGuardianLinkSnapshot[] {
  const snapshotValue: unknown = currentLinks;
  if (!Array.isArray(snapshotValue)) conflict("Guardian current-link snapshot is invalid");

  const seenRelationshipIds = new Set<GuardianRelationshipId>();
  const seenTargetParents = new Set<ParentUserId>();
  const result: CurrentGuardianLinkSnapshot[] = [];
  for (const link of currentLinks) {
    if (
      link === null ||
      typeof link !== "object" ||
      typeof link.id !== "string" ||
      !isCanonicalId(link.id) ||
      typeof link.studentId !== "string" ||
      !isCanonicalId(link.studentId) ||
      typeof link.parentUserId !== "string" ||
      !isCanonicalId(link.parentUserId) ||
      !Number.isSafeInteger(link.version) ||
      link.version <= 0 ||
      seenRelationshipIds.has(link.id)
    ) {
      conflict("Guardian current-link snapshot is invalid");
    }
    seenRelationshipIds.add(link.id);
    if (link.studentId !== studentId) continue;
    if (seenTargetParents.has(link.parentUserId)) {
      conflict("Guardian current-link snapshot is ambiguous");
    }
    seenTargetParents.add(link.parentUserId);
    result.push(link);
  }
  return result;
}

function conflict(message: string): never {
  throw new DomainError({
    code: ErrorCode.IdentityGuardianConflict,
    message,
    category: "conflict",
    httpStatus: 409,
  });
}
