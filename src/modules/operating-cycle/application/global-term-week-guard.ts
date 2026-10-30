import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { Term, TermId } from "../domain/operating-cycle";

/** Canonical global ownership: never infer from legacy Center storage anchor. */
export function assertGlobalTermForHo(terms: readonly Term[], termId: TermId): void {
  if (terms.some(term => term.id === termId && term.scopeType === "GLOBAL")) return;
  throw new DomainError({
    code: ErrorCode.TermNotFound,
    message: "Global Term was not found",
    category: "not_found",
    httpStatus: 404,
  });
}
