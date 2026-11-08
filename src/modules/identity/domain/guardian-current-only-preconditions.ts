import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { GuardianRelationshipId } from "./guardian-relationship";
import type { ParentUserId } from "./parent-user";
import type { StudentProfileId } from "./student-profile";

/**
 * PAP-1548 / SCH-PARENTS-GUARDIANS — policy precondition only, NOT a D1 writer.
 *
 * Call only after the authenticated caller's Center/role eligibility is checked
 * and the current-only schema has been atomically selected within the same
 * D1 transaction as Unlink+CAS+redacted audit. Never use an earlier read as
 * the authorization or concurrency guarantee.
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

/**
 * Fail closed on stale/missing/ambiguous snapshots and on the final unique
 * Parent link. Does not model temporal intervals, ENDED rows or "Primary".
 */
export function requireCurrentGuardianUnlinkPreconditions(
  currentLinks: readonly CurrentGuardianLinkSnapshot[],
  candidate: CurrentGuardianUnlinkCandidate,
): CurrentGuardianLinkSnapshot {
  if (!Number.isSafeInteger(candidate.expectedVersion) || candidate.expectedVersion <= 0) {
    throw new DomainError({
      code: ErrorCode.InvalidInput,
      message: "Guardian expectedVersion must be a positive integer",
      category: "validation",
      httpStatus: 400,
    });
  }

  const sameStudent = currentLinks.filter((link) => link.studentId === candidate.studentId);
  const seenIds = new Set<GuardianRelationshipId>();
  const uniqueParents = new Set<ParentUserId>();
  for (const link of sameStudent) {
    if (
      !Number.isSafeInteger(link.version) ||
      link.version <= 0 ||
      seenIds.has(link.id) ||
      uniqueParents.has(link.parentUserId)
    ) {
      conflict("Guardian current-link snapshot is ambiguous");
    }
    seenIds.add(link.id);
    uniqueParents.add(link.parentUserId);
  }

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
  if (uniqueParents.size <= 1) {
    conflict("Cannot unlink the last current Guardian");
  }

  return target;
}

function conflict(message: string): never {
  throw new DomainError({
    code: ErrorCode.IdentityGuardianConflict,
    message,
    category: "conflict",
    httpStatus: 409,
  });
}
