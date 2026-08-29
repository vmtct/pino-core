import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { ParentUserId } from "./parent-user";
import type { StudentProfileId } from "./student-profile";

export const PINER_HANDOFF_LIFETIME_MS = 5 * 60 * 1000;

export type PinerHandoffId = CanonicalId<"piner_handoff">;

export interface PinerHandoffIssuance {
  href: string;
  expiresAt: string;
}

export interface PinerHandoffRedemption {
  token: string;
  expiresAt: string;
  parentUserId: ParentUserId;
  selectedStudentId: StudentProfileId;
}

export interface PinerHandoffIssueInput {
  parentUserId: ParentUserId;
  studentProfileId: StudentProfileId;
  effectiveAt?: string;
}
