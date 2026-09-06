import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { TimekeepingSessionId } from "./timekeeping";

export type TimekeepingCorrectionId = CanonicalId<"timekeeping_correction">;
export type TimekeepingCorrectionType = "CHECK_IN_AT" | "CHECK_OUT_AT" | "MISSED_CHECKOUT";

export interface TimekeepingCorrection {
  id: TimekeepingCorrectionId;
  timekeepingSessionId: TimekeepingSessionId;
  correctionType: TimekeepingCorrectionType;
  reason: string;
  originalFacts: { checkInAt: string; checkOutAt: string; assignmentId: string | null; workDate: string };
  correctedCheckInAt: string;
  correctedCheckOutAt: string;
  createdByUserId: CanonicalId<"access_user">;
  supersedesCorrectionId: TimekeepingCorrectionId | null;
  createdAt: string;
}
