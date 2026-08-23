import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { ParentUserId } from "./parent-user";
import type { StudentProfileId } from "./student-profile";

export type GuardianRelationshipId=CanonicalId<"guardian_relationship">;
export type GuardianRelationshipType="PARENT"|"GUARDIAN"|"OTHER";
export type GuardianRelationshipStatus="ACTIVE"|"ENDED";
export interface GuardianRelationship{id:GuardianRelationshipId;studentId:StudentProfileId;parentUserId:ParentUserId;relationshipType:GuardianRelationshipType;isPrimaryGuardian:boolean;status:GuardianRelationshipStatus;effectiveFrom:string;effectiveUntilExclusive:string|null;sourceRegistrationId:CanonicalId<"registration">|null;createdAt:string;updatedAt:string;version:number}
