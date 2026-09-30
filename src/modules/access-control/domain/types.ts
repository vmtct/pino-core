import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type AccessUserStatus = "active" | "suspended" | "disabled";
export type AccessRoleType = "system" | "custom";
export type AccessRoleStatus = "active" | "archived";
export type AccessScopeType = "GLOBAL" | "CENTER" | "PATH" | "RUNNING_CLASS";
export type SurfaceApplicability = "TOS" | "BO" | "BOTH";
export type TeamSurface = "TOS" | "BO";
export type AccessKind = "read" | "mutation";

export interface AccessPrincipal {
  userId: CanonicalId<"access_user">;
  staffMemberId: CanonicalId<"staff_member"> | null;
  externalProvider: "cloudflare_access" | "staff_pin" | "local_password" | "support";
  externalSubject: string;
  email: string;
}

export interface VerifiedAccessIdentity {
  provider: "cloudflare_access";
  subject: string;
  email: string;
  issuer: string;
  audience: readonly string[];
  expiresAt: number;
}

export interface StaffMemberAccessProof {
  staffMemberId: CanonicalId<"staff_member">;
  active: boolean;
}

export interface AccessResourceContext {
  centerId?: CanonicalId<"center">;
  pathId?: CanonicalId<"path_program">;
  runningClassId?: CanonicalId<"running_class">;
  resourceType?: string;
  resourceId?: CanonicalId;
  targetStaffMemberId?: CanonicalId<"staff_member">;
}

export interface PermissionDefinition {
  key: string;
  domain: string;
  displayLabel: string;
  description: string;
  accessKind: AccessKind;
  surfaceApplicability: SurfaceApplicability;
  allowedScopes: readonly AccessScopeType[];
  contextualPolicy: "SELF_STAFF_ONLY" | null;
}

export interface EffectiveGrant {
  roleId: CanonicalId<"access_role">;
  roleKey: string;
  roleType: AccessRoleType;
  scopeType: AccessScopeType;
  scopeId: CanonicalId | null;
  permissionKey: string;
  surfaceApplicability: SurfaceApplicability;
  contextualPolicy: string | null;
}

export type AuthorizationDenyReason =
  | "USER_INACTIVE"
  | "PERMISSION_UNKNOWN"
  | "PERMISSION_NOT_GRANTED"
  | "SCOPE_MISMATCH"
  | "CONTEXTUAL_POLICY_DENIED"
  | "TOS_STAFF_REQUIRED"
  | "TOS_STAFF_INACTIVE"
  | "TOS_PERMISSION_REQUIRED"
  | "BO_ENTITLEMENT_REQUIRED";

export type AuthorizationDecision =
  | { allowed: true; grant: EffectiveGrant }
  | { allowed: false; reason: AuthorizationDenyReason };
