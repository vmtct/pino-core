import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type GuardianRelationshipKind = "mother" | "father" | "legal_guardian" | "other";

export interface Parent {
  id: CanonicalId<"parent">;
  displayName: string;
  status: "active" | "disabled";
  createdAt: string;
  updatedAt: string;
}

export interface Student {
  id: CanonicalId<"student">;
  displayName: string;
  dateOfBirth: string;
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
}

export interface GuardianRelationship {
  id: CanonicalId<"guardian_relationship">;
  parentId: CanonicalId<"parent">;
  studentId: CanonicalId<"student">;
  relationshipKind: GuardianRelationshipKind;
  grantedAt: string;
  revokedAt: string | null;
  revocationReason: string | null;
}

export type IdentityResolution<TKind extends string> =
  | { kind: "create" }
  | { kind: "reuse"; id: CanonicalId<TKind> };

