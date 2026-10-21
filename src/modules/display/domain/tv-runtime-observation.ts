/** PAP-659 contract only: not a persisted observation or renderer acknowledgement. */
export type TvRuntimeObservation = Readonly<{
  version: 1;
  sessionId: string;
  displayId: string;
  deviceId: string;
  buildDigest: string;
  appliedConfigRevision: number;
  assetStatus: "READY" | "DEGRADED" | "UNKNOWN";
}>;

const canonical = /^[a-z][a-z0-9_]*_[0-9a-f-]{8,}$/i;
const digest = /^[a-f0-9]{64}$/i;

/** Fails closed on partial/untrusted runtime reports. Caller must authorize session token separately. */
export function parseTvRuntimeObservation(value: unknown): TvRuntimeObservation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(",") !== "appliedConfigRevision,assetStatus,buildDigest,deviceId,displayId,sessionId,version") return null;
  if (record.version !== 1) return null;
  for (const key of ["sessionId", "displayId", "deviceId"]) {
    if (typeof record[key] !== "string" || !canonical.test(record[key])) return null;
  }
  if (typeof record.buildDigest !== "string" || !digest.test(record.buildDigest)) return null;
  if (typeof record.appliedConfigRevision !== "number" || !Number.isSafeInteger(record.appliedConfigRevision) || record.appliedConfigRevision < 1) return null;
  if (!["READY", "DEGRADED", "UNKNOWN"].includes(String(record.assetStatus))) return null;
  return record as TvRuntimeObservation;
}

/** Match a report to the authenticated runtime session before it can be considered for ingestion.
 * This does not authenticate the caller or prove renderer delivery.
 */
export function bindTvRuntimeObservation(
  report: unknown,
  authenticated: Readonly<{sessionId:string;displayId:string;deviceId:string|null}>,
): TvRuntimeObservation | null {
  const parsed = parseTvRuntimeObservation(report);
  if (!parsed || !authenticated.deviceId) return null;
  if (parsed.sessionId !== authenticated.sessionId ||
      parsed.displayId !== authenticated.displayId ||
      parsed.deviceId !== authenticated.deviceId) return null;
  return parsed;
}

/** Read eligibility only; server receive-time and session expiry must come from trusted storage. */
export function isFreshTvRuntimeObservation(
  receivedAt: string,
  sessionExpiresAt: string,
  nowEpochMs: number,
  maxAgeMs = 30_000,
): boolean {
  const received = Date.parse(receivedAt);
  const expiry = Date.parse(sessionExpiresAt);
  return Number.isFinite(nowEpochMs) && Number.isFinite(received) && Number.isFinite(expiry) &&
    Number.isSafeInteger(maxAgeMs) && maxAgeMs > 0 && maxAgeMs <= 30_000 &&
    received <= nowEpochMs && nowEpochMs < expiry &&
    nowEpochMs - received <= maxAgeMs;
}

/** A trusted read projection; never infer a renderer acknowledgement from telemetry. */
export function projectFreshTvRuntimeObservation(
  report: unknown,
  authenticated: Readonly<{sessionId:string;displayId:string;deviceId:string|null}>,
  receivedAt: string,
  sessionExpiresAt: string,
  nowEpochMs: number,
): Readonly<{buildDigest:string;appliedConfigRevision:number;assetStatus:TvRuntimeObservation["assetStatus"]}> | null {
  if (!isFreshTvRuntimeObservation(receivedAt,sessionExpiresAt,nowEpochMs)) return null;
  const bound = bindTvRuntimeObservation(report,authenticated);
  if (!bound) return null;
  return {buildDigest:bound.buildDigest,appliedConfigRevision:bound.appliedConfigRevision,assetStatus:bound.assetStatus};
}