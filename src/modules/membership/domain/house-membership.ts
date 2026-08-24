import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { StudentProfileId } from "../../identity/domain/student-profile";

export type HouseMembershipId=CanonicalId<"house_membership">;
export interface HouseMembership{id:HouseMembershipId;studentId:StudentProfileId;joinedAt:string;sourceAttendanceId:CanonicalId<"attendance">;sourceRegistrationId:CanonicalId<"registration">|null;createdAt:string}
