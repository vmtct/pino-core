import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { AccessReason } from "../../access-policy/domain/decision";
export interface BookingResult{id:CanonicalId<"booking">;studentId:CanonicalId<"student">;sessionId:CanonicalId<"session">;status:"confirmed";accessReason:AccessReason}
