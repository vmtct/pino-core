// PAP-1432: offline key-set/revision evidence only. No database or provider operations.
import type { PermissionDefinition } from "../src/modules/access-control/domain/types";
import { permissionRegistryRevision, serializePermissionRegistry } from "../src/modules/access-control/application/permission-registry-revision";

export const CAMERA_IDENTITY = "staff.timekeeping.photo.view";
const EXPECTED: PermissionDefinition = {
  key: CAMERA_IDENTITY, domain: "staff", displayLabel: "View staff check-in evidence",
  description: "Read bounded check-in receipt metadata and audited private check-in images in an explicitly authorized Center.",
  accessKind: "read", surfaceApplicability: "BO", allowedScopes: ["CENTER"], contextualPolicy: null,
};
function sortedKeys(keys: readonly string[]): string[] {
  if (keys.some(key => !/^[a-z0-9_.-]+$/.test(key)) || new Set(keys).size !== keys.length) {
    throw new Error("PAP1432_INVALID_OR_DUPLICATE_KEYS");
  }
  return [...keys].sort();
}
export async function cameraIdentityEvidence(source: readonly PermissionDefinition[], persistedKeys: readonly string[]) {
  const sourceKeys = sortedKeys(source.map(p => p.key));
  const before = sortedKeys(persistedKeys);
  const definition = source.find(p => p.key === CAMERA_IDENTITY);
  if (!definition || serializePermissionRegistry([definition]) !== serializePermissionRegistry([EXPECTED])) {
    throw new Error("PAP1432_CAMERA_DEFINITION_DRIFT");
  }
  if (!sourceKeys.includes("staff.timekeeping.view") || !before.includes("staff.timekeeping.view")) {
    throw new Error("PAP1432_ATTENDANCE_IDENTITY_REQUIRED");
  }
  const present = before.includes(CAMERA_IDENTITY);
  const expectedAfter = sortedKeys(present ? before : [...before, CAMERA_IDENTITY]);
  const knownBefore = source.filter(p => before.includes(p.key));
  const knownAfter = source.filter(p => expectedAfter.includes(p.key));
  return {
    outcome: present ? "CAMERA_PRESENT_READBACK_ONLY" as const : "CAMERA_ABSENT_EXACT_ONE_PLAN" as const,
    sourceCount: source.length,
    before, expectedAfter,
    otherMissing: sourceKeys.filter(k => k !== CAMERA_IDENTITY && !before.includes(k)),
    inertUnknown: before.filter(k => !sourceKeys.includes(k)),
    sourceRevision: await permissionRegistryRevision(source),
    beforeSubsetRevision: await permissionRegistryRevision(knownBefore),
    expectedAfterSubsetRevision: await permissionRegistryRevision(knownAfter),
    writes: 0 as const,
    authorization: false as const,
  };
}
export function verifyCameraKeySet(plan: Awaited<ReturnType<typeof cameraIdentityEvidence>>, observedKeys: readonly string[]): void {
  if (JSON.stringify(sortedKeys(observedKeys)) !== JSON.stringify(plan.expectedAfter)) {
    throw new Error("PAP1432_KEY_DELTA_MISMATCH");
  }
  // Key-set equality alone never proves a live permission, grant, session or audit.
}

// PAP-1432: caller supplies independently observed snapshots; this function performs no I/O.
type CameraPlan = Awaited<ReturnType<typeof cameraIdentityEvidence>>;
type InvariantDigests = { oldIdentities: string; roles: string; grants: string; assignments: string };
export interface CameraReceiptEvidence {
  sourceSha: string;
  observedKeys: readonly string[];
  inserted: PermissionDefinition;
  before: InvariantDigests;
  after: InvariantDigests;
  revision: { hash: string; sourceCount: number; previousCount: number; newCount: number; addedKeys: readonly string[]; requestId: string; at: string };
  audit: { requestId: string; at: string; environment: string; action: string; actorType: string; sourceSha: string; registryRevision: string; addedKeys: readonly string[]; roleGrantsPerformed: boolean };
}
export function verifyCameraIdentityReceipt(plan: CameraPlan, expectedSha: string, receipt: CameraReceiptEvidence) {
  const exact = (condition: boolean, code: string) => { if (!condition) throw new Error("PAP1432_" + code); };
  exact(plan.outcome === "CAMERA_ABSENT_EXACT_ONE_PLAN", "READBACK_ONLY");
  exact(/^[0-9a-f]{40}$/.test(expectedSha) && receipt.sourceSha === expectedSha, "SOURCE_MISMATCH");
  verifyCameraKeySet(plan, receipt.observedKeys);
  exact(serializePermissionRegistry([receipt.inserted]) === serializePermissionRegistry([EXPECTED]), "IDENTITY_DEFINITION_MISMATCH");
  const names: readonly (keyof InvariantDigests)[] = ["oldIdentities", "roles", "grants", "assignments"];
  exact(names.every(k => /^[0-9a-f]{64}$/.test(receipt.before[k]) && receipt.before[k] === receipt.after[k]), "INVARIANCE_MISMATCH");
  const r = receipt.revision, a = receipt.audit;
  const onlyCamera = (keys: readonly string[]) => keys.length === 1 && keys[0] === CAMERA_IDENTITY;
  exact(r.hash === plan.expectedAfterSubsetRevision && r.sourceCount === plan.sourceCount &&
    r.previousCount === plan.before.length && r.newCount === plan.expectedAfter.length && onlyCamera(r.addedKeys), "REVISION_MISMATCH");
  exact(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(r.requestId) &&
    Number.isFinite(Date.parse(r.at)) && a.requestId === r.requestId && a.at === r.at &&
    a.environment === "staging" && a.action === "ACCESS_PERMISSION_REGISTRY_CHANGED" &&
    a.actorType === "system" && a.sourceSha === expectedSha && a.registryRevision === r.hash &&
    onlyCamera(a.addedKeys) && a.roleGrantsPerformed === false, "AUDIT_MISMATCH");
  return { outcome: "EXACT_CAMERA_IDENTITY_RECEIPT_CONSISTENT" as const, authorization: false as const };
}
