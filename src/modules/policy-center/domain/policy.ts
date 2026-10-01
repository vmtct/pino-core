import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";

export type PolicyStreamId = CanonicalId<"policy_stream">;
export type PolicyVersionId = CanonicalId<"policy_version">;
export type PolicyTarget = { type: "GLOBAL"; id: null } | { type: "CENTER"; id: CenterId };
export type PolicyManagementPermission = "workforce.policy.manage" | "workforce.policy.manage_center" | "learning.policy.manage";

export interface PolicyDefinition<T> {
  readonly domain: string;
  readonly key: string;
  validate(value: unknown): T;
}

export interface ResolvedPolicy<T> {
  streamId: PolicyStreamId;
  versionId: PolicyVersionId;
  version: number;
  effectiveFrom: string;
  effectiveUntil: string | null;
  value: T;
}

export interface PolicyAuthorizer {
  authorizeSurface(principal: AccessPrincipal, surface: "BO", resource: AccessResourceContext): Promise<void>;
  authorize(principal: AccessPrincipal, permissionKey: PolicyManagementPermission, resource: AccessResourceContext): Promise<void>;
}
