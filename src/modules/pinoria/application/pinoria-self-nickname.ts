import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

/**
 * PAP-1660 / PNR-WARD: Self-owned Nickname input contract.
 * Pure validation only. Persistent D1 write/read remains blocked by
 * reserved MIG-0173 and its missing 0171/0172 predecessors.
 *
 * Do not substitute the canonical Person's legal name for this display name.
 */
export function normalizePinoriaSelfNickname(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string") invalid();

  const nickname = value.normalize("NFC").trim();
  if (!nickname || [...nickname].length > 40) invalid();
  // No C0/C1 controls, DEL, or Unicode line/paragraph separators.
  for (const character of nickname) {
    const point = character.codePointAt(0)!;
    if (point <= 0x1f || (point >= 0x7f && point <= 0x9f) || point === 0x2028 || point === 0x2029) invalid();
  }
  return nickname;
}

function invalid(): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput,
    message: "Pinoria Self Nickname must contain 1–40 valid characters",
    category: "validation",
    httpStatus: 400,
  });
}
