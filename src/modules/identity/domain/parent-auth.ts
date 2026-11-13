import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { ParentContactIdentifierType, ParentUserId } from "./parent-user";

export const PARENT_OTP_DIGITS = 6;
export const PARENT_OTP_LIFETIME_MS = 15 * 60 * 1000;
export const PARENT_OTP_MAX_ATTEMPTS = 5;
export const PARENT_OTP_PBKDF2_ITERATIONS = 100_000;
export const PARENT_SESSION_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
// PAP-1887 / Epic PAP-1832: Afterschool BFF absolute server-side session limit.
export const AFTERSCHOOL_PIN_SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export type ParentPinSessionPolicy = "LEGACY" | "AFTERSCHOOL";
// PAP-1835: Piner OTP sessions are independent from legacy PIN / Piner handoff.
export const PINER_OTP_LIFETIME_MS = 5 * 60 * 1000;
export const PINER_OTP_SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export type ParentAuthPolicy = "LEGACY" | "PINER_OTP";

export type ParentAuthChallengeId = CanonicalId<"parent_auth_challenge">;
export type ParentAuthSessionId = CanonicalId<"parent_auth_session">;

export interface ParentPrincipal {
  principalType: "PARENT_USER";
  parentUserId: ParentUserId;
  sessionId: ParentAuthSessionId;
}

export interface ParentAuthChallengeHandle {
  challengeId: ParentAuthChallengeId;
  expiresAt: string;
}

export interface ParentAuthSessionIssuance {
  token: string;
  expiresAt: string;
  principal: ParentPrincipal;
}

export interface ParentAuthSessionSummary {
  sessionId: ParentAuthSessionId;
  parentUserId: ParentUserId;
  issuedAt: string;
  expiresAt: string;
  selectedStudentId?: CanonicalId<"student_profile">;
}

export interface AccessibleStudentSummary {
  id: CanonicalId<"student_profile">;
  displayName: string;
}

export interface ParentOtpDelivery {
  identifierType: ParentContactIdentifierType;
  destination: string;
  otpCode: string;
  challengeId: ParentAuthChallengeId;
  expiresAt: string;
}
