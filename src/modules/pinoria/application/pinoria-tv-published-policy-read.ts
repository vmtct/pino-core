/** PAP-1650 / PNR-TV: read only the actively published logical Policy, never drafts or SAFE_DEFAULT. */
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseTvViewerPolicyRef } from "../domain/pinoria-tv-policy-viewer-ref";
import { safeDefaultTvProjectionPolicy, validateTvProjectionPolicy } from "../domain/pinoria-tv-projection-policy";
import type { PinoriaTvProjectionPolicyService, TvConfigScope } from "./pinoria-tv-projection-policy-service";

import { parseHouseAmbientInstanceRef } from "../domain/house-ambient-instance-ref";
import type { LogicalVisibility } from "./pinoria-tv-logical-visibility-service";

export type PublishedPolicyReader = Pick<PinoriaTvProjectionPolicyService, "active" | "head" | "version">;

function denied(message: string): never {
  throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message, category: "forbidden", httpStatus: 403 });
}
function notFound(): never {
  throw new DomainError({ code: ErrorCode.NotFound, message: "Published TV Policy unavailable", category: "not_found", httpStatus: 404 });
}
function unavailable(): never {
  throw new DomainError({ code: ErrorCode.DatabaseUnavailable, message: "Published TV Policy cannot be verified", category: "infrastructure", httpStatus: 503, retryable: true });
}

/** An untrusted stable ID NEVER grants access. The caller must authorize selectedCenterId first. */
export async function readPublishedTvPolicy(
  reader: PublishedPolicyReader, policyRef: string, selectedCenterId: CanonicalId<"center">,
  allowDirectDefault: boolean,
) {
  const ref = parseTvViewerPolicyRef(policyRef);
  if (!ref) return notFound();
  if (ref.kind === "DEFAULT" && !allowDirectDefault) return denied("Direct DEFAULT TV Policy requires Founder HO");
  if (ref.kind === "CENTER" && ref.centerId !== selectedCenterId) return denied("TV Policy Center mismatch");

  let origin: TvConfigScope;
  let versionId: string | null;
  if (ref.kind === "DEFAULT") {
    origin = { kind: "DEFAULT" };
    versionId = (await reader.head(origin))?.active_version_id ?? null;
  } else {
    const effective = await reader.active(selectedCenterId);
    if (effective.scope === "SAFE_DEFAULT" || effective.appliedVersion === null) return notFound();
    origin = effective.scope === "DEFAULT" ? { kind: "DEFAULT" }
      : effective.scope === `CENTER:${selectedCenterId}` ? { kind: "CENTER", centerId: selectedCenterId }
      : unavailable();
    versionId = effective.appliedVersion;
  }
  if (!versionId) return notFound();
  const version = await reader.version(origin, versionId);
  if (!version || version.applied !== true || !Number.isSafeInteger(version.revision) || version.revision < 1)
    return unavailable();
  const validated = validateTvProjectionPolicy(version.configuration);
  if (!validated.valid) return unavailable();

  // Allowlisted presentation-safe fields only; never raw version IDs, drafts, private payloads, or Device state.
  return {
    policyRef,
    selectedCenterId,
    type: "Ambient Welcome" as const,
    aspectRatio: "16:9" as const,
    scope: ref.kind,
    effectiveScope: origin.kind,
    inherited: ref.kind === "CENTER" && origin.kind === "DEFAULT",
    appliedRevision: version.revision,
    configuration: validated.value,
  };
}

/** The transport must authorize Staff for the selected Center before calling this reader. */
export async function readHouseAmbientInstance(
  reader: PublishedPolicyReader,
  visibility: { get(policyRef: string): Promise<LogicalVisibility> },
  policyRef: string,
  selectedCenterId: CanonicalId<"center">,
) {
  const instance = parseHouseAmbientInstanceRef(policyRef);
  if (!instance) return notFound();
  if (instance.centerId !== selectedCenterId) return denied("TV Policy Center mismatch");

  const definitionRef = "tvp1-default";
  const assignment = await visibility.get(definitionRef);
  if (assignment.scope !== "CENTER" || !assignment.assignedCenterIds.includes(selectedCenterId))
    return notFound();

  const origin = { kind: "DEFAULT" } as const;
  const versionId = (await reader.head(origin))?.active_version_id;
  const version = versionId ? await reader.version(origin, versionId) : null;
  if (versionId && (!version || version.applied !== true || !Number.isSafeInteger(version.revision) || version.revision < 1))
    return unavailable();
  const validated = validateTvProjectionPolicy(version ? version.configuration : safeDefaultTvProjectionPolicy());
  if (!validated.valid) return unavailable();

  return {
    policyRef,
    selectedCenterId,
    type: "Ambient Welcome" as const,
    aspectRatio: "16:9" as const,
    scope: "CENTER" as const,
    effectiveScope: "DEFAULT" as const,
    inherited: true,
    appliedRevision: version?.revision ?? null,
    configuration: validated.value,
  };
}
