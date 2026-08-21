import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { ShiftAssignmentId } from "./shift-operations";

export type TimekeepingSessionId = CanonicalId<"timekeeping_session">;

export interface TimekeepingSession {
  id: TimekeepingSessionId;
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  assignmentId: ShiftAssignmentId | null;
  workDate: string;
  status: "OPEN" | "CLOSED";
  checkInAt: string;
  checkOutAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CenterTimeContext {
  centerId: CenterId;
  timeZone: string;
  active: boolean;
}

export interface CenterTimeContextProvider {
  getCenterTimeContext(centerId: CenterId): Promise<CenterTimeContext | null>;
}
