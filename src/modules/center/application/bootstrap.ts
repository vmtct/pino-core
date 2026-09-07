import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import type { Center } from "../domain/center";
import { validateCenterTimeZone } from "../domain/center";
import type { CenterRepository } from "../domain/center-repository";

export const INITIAL_CENTER_MEANING = {
  key: "can-tho",
  displayName: "Cần Thơ",
  timeZone: "Asia/Ho_Chi_Minh",
  status: "active",
} as const;

export function createInitialCenterCandidate(now = new Date()): Center {
  const timeZone = validateCenterTimeZone(INITIAL_CENTER_MEANING.timeZone);
  const at = now.toISOString();
  return {
    id: createCanonicalId<"center">(now.getTime()),
    ...INITIAL_CENTER_MEANING,
    timeZone,
    createdAt: at,
    updatedAt: at,
  };
}

export function matchesInitialCenterMeaning(center: Center): boolean {
  return center.key === INITIAL_CENTER_MEANING.key
    && center.displayName === INITIAL_CENTER_MEANING.displayName
    && center.timeZone === INITIAL_CENTER_MEANING.timeZone
    && center.status === INITIAL_CENTER_MEANING.status;
}

export async function ensureInitialCenter(centers: CenterRepository, now = new Date()): Promise<Center> {
  const candidate = createInitialCenterCandidate(now);
  await centers.insertIfMissing(candidate);
  const canonical = await centers.findByKey(INITIAL_CENTER_MEANING.key);
  if (!canonical || !matchesInitialCenterMeaning(canonical)) {
    throw new DomainError({
      code: ErrorCode.CenterBootstrapConflict,
      message: "Initial Center conflicts with canonical Center state",
      category: "conflict",
      httpStatus: 409,
    });
  }
  return canonical;
}
