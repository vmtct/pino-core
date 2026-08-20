import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export type CenterId = CanonicalId<"center">;
export type CenterStatus = "active" | "inactive";

export interface Center {
  id: CenterId;
  key: string;
  displayName: string;
  timeZone: string;
  status: CenterStatus;
  createdAt: string;
  updatedAt: string;
}

export function validateCenterTimeZone(timeZone: string): string {
  const candidate = timeZone.trim();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(0);
  } catch (cause) {
    throw new DomainError({
      code: ErrorCode.CenterTimeZoneInvalid,
      message: "Center time zone must be a usable IANA time zone",
      category: "validation",
      httpStatus: 400,
      cause,
    });
  }
  return candidate;
}
