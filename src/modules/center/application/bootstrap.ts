import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import type { Center } from "../domain/center";
import { validateCenterTimeZone } from "../domain/center";
import type { CenterRepository } from "../domain/center-repository";

const INITIAL_CENTER = {
  key: "can-tho",
  displayName: "Cần Thơ",
  timeZone: "Asia/Ho_Chi_Minh",
  status: "active",
} as const;

export async function ensureInitialCenter(centers: CenterRepository, now = new Date()): Promise<Center> {
  const timeZone = validateCenterTimeZone(INITIAL_CENTER.timeZone);
  const at = now.toISOString();
  const candidate: Center = {
    id: createCanonicalId<"center">(now.getTime()),
    ...INITIAL_CENTER,
    timeZone,
    createdAt: at,
    updatedAt: at,
  };

  await centers.insertIfMissing(candidate);
  const canonical = await centers.findByKey(INITIAL_CENTER.key);
  if (!canonical || !matchesInitialMeaning(canonical)) {
    throw new DomainError({
      code: ErrorCode.CenterBootstrapConflict,
      message: "Initial Center conflicts with canonical Center state",
      category: "conflict",
      httpStatus: 409,
    });
  }
  return canonical;
}

function matchesInitialMeaning(center: Center): boolean {
  return center.key === INITIAL_CENTER.key
    && center.displayName === INITIAL_CENTER.displayName
    && center.timeZone === INITIAL_CENTER.timeZone
    && center.status === INITIAL_CENTER.status;
}
