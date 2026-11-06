/** PAP-1533 / PAP-650 PNR-TV: remote TV-type switch preflight (pure contract).
 *
 * This validates shape and target identity ONLY. It is NOT authorization,
 * command persistence, kiosk login, TV ACK, or a privilege grant.
 * Callers MUST authenticate Staff, authorize the Center, validate live Core
 * records and version-CAS, then persist an audited idempotent command.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";

export type TvRemoteTypeSwitch = Readonly<{
  version: 1;
  centerId: string;
  targetDeviceId: string;
  expectedSessionId: string;
  nextDisplayId: string;
  expectedRevision: number;
  idempotencyKey: string;
}>;

export type TvRemoteVerifiedTarget = Readonly<{
  centerId: string;
  deviceId: string;
  sessionId: string;
  status: "ACTIVE" | "STALE" | "REVOKED";
  revision: number;
}>;

export type TvRemoteVerifiedDisplay = Readonly<{
  id: string;
  scopeType: "CENTER" | "GLOBAL";
  scopeId: string | null;
  status: "ACTIVE" | "INACTIVE" | "ARCHIVED";
  runtimeType: string;
}>;

export type TvRemoteRejection =
  | "INVALID_COMMAND"
  | "TARGET_NOT_READY"
  | "TARGET_CHANGED"
  | "DISPLAY_NOT_ALLOWED"
  | "CENTER_MISMATCH";

const commandFields = "centerId,expectedRevision,expectedSessionId,idempotencyKey,nextDisplayId,targetDeviceId,version";
const idempotencyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;

/** The TV kiosk's broad launch capability never expands Staff's Center scope. */
export function parseTvRemoteTypeSwitch(value: unknown): TvRemoteTypeSwitch | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row=value as Record<string,unknown>;
  if (Object.keys(row).sort().join(",")!==commandFields || row.version!==1) return null;
  for (const k of ["centerId","targetDeviceId","expectedSessionId","nextDisplayId"] as const) {
    if (typeof row[k]!=="string" || !isCanonicalId(row[k] as string)) return null;
  }
  if (typeof row.expectedRevision!=="number" ||
      !Number.isSafeInteger(row.expectedRevision) || row.expectedRevision<0) return null;
  if (typeof row.idempotencyKey!=="string" || !idempotencyPattern.test(row.idempotencyKey)) return null;
  return row as TvRemoteTypeSwitch;
}

/** Preflight is intentionally fail-closed; the server must independently load
 * trusted target and Display rows (never accept those rows from the request).
 * Successful preflight is NOT a renderer ACK and must not produce a 200 'playing'.
 */
export function checkTvRemoteTypeSwitch(
  command: TvRemoteTypeSwitch,
  target: TvRemoteVerifiedTarget | null,
  nextDisplay: TvRemoteVerifiedDisplay | null,
): TvRemoteRejection | null {
  if (!target || target.status!=="ACTIVE") return "TARGET_NOT_READY";
  if (target.deviceId!==command.targetDeviceId ||
      target.sessionId!==command.expectedSessionId ||
      target.revision!==command.expectedRevision) return "TARGET_CHANGED";
  if (target.centerId!==command.centerId) return "CENTER_MISMATCH";
  if (!nextDisplay || nextDisplay.id!==command.nextDisplayId ||
      nextDisplay.status!=="ACTIVE") return "DISPLAY_NOT_ALLOWED";
  if (nextDisplay.scopeType==="CENTER" && nextDisplay.scopeId!==command.centerId)
    return "CENTER_MISMATCH";
  if (nextDisplay.scopeType==="GLOBAL" && nextDisplay.scopeId!==null)
    return "DISPLAY_NOT_ALLOWED";
  // A runtime type is an authorized Core definition, never a caller-supplied label.
  if (!nextDisplay.runtimeType.trim()) return "DISPLAY_NOT_ALLOWED";
  return null;
}
