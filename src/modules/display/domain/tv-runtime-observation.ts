/** PAP-659 v1 published observation and PAP-1251 v2 truthful fallback.
 * Neither form is a renderer acknowledgement or authenticated by its payload.
 */
type Identity = Readonly<{
  sessionId: string;
  displayId: string;
  deviceId: string;
  buildDigest: string;
  appliedConfigRevision: number;
  assetStatus: "READY" | "DEGRADED" | "UNKNOWN";
}>;
export type TvRuntimeObservation = Identity & Readonly<
  { version: 1 } | { version: 2; configSource: "FALLBACK" }
>;
/** Core canonical IDs are plain UUIDs. Preserve legacy prefixed fixture IDs without accepting arbitrary strings. */
const canonical = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[a-z][a-z0-9_]*_[0-9a-f-]{8,})$/i;
const digest = /^[a-f0-9]{64}$/;
const v1Keys = "appliedConfigRevision,assetStatus,buildDigest,deviceId,displayId,sessionId,version";
const v2Keys = "appliedConfigRevision,assetStatus,buildDigest,configSource,deviceId,displayId,sessionId,version";

/** Exact-shape parser: v1 keeps positive published revisions; v2 is exclusively
 * fallback revision zero. Caller must authenticate and verify source in Core.
 */
export function parseTvRuntimeObservation(value: unknown): TvRuntimeObservation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(",");
  if (record.version === 1) {
    if (keys !== v1Keys) return null;
  } else if (record.version === 2) {
    if (keys !== v2Keys || record.configSource !== "FALLBACK") return null;
  } else return null;
  for (const key of ["sessionId","displayId","deviceId"]) {
    if (typeof record[key] !== "string" || !canonical.test(record[key])) return null;
  }
  if (typeof record.buildDigest !== "string" || !digest.test(record.buildDigest)) return null;
  const revision = record.appliedConfigRevision;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision)) return null;
  if ((record.version === 1 && revision < 1) || (record.version === 2 && revision !== 0)) return null;
  if (!["READY","DEGRADED","UNKNOWN"].includes(String(record.assetStatus))) return null;
  return record as TvRuntimeObservation;
}

/** Server-side source authority: fallback is truthful only if the authenticated
 * Center (including inherited DEFAULT config) has no active published Spatial config.
 * A read failure must propagate, not become fake proof of absence.
 */
export async function mayPersistTvRuntimeSource(
  observation: TvRuntimeObservation,
  loadPublished: () => Promise<unknown>,
): Promise<boolean> {
  return observation.version === 1 || (await loadPublished()) === null;
}

/** Match a report to the authenticated session before ingestion. Does not
 * authenticate the caller or prove actual renderer delivery.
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

/** Receive-time and expiry are trusted server-side facts, not caller claims. */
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

/** Trusted read projection; telemetry never implies ACK. */
export function projectFreshTvRuntimeObservation(
  report: unknown,
  authenticated: Readonly<{sessionId:string;displayId:string;deviceId:string|null}>,
  receivedAt: string,
  sessionExpiresAt: string,
  nowEpochMs: number,
): Readonly<{buildDigest:string;configSource:"PUBLISHED"|"FALLBACK";appliedConfigRevision:number;assetStatus:TvRuntimeObservation["assetStatus"]}> | null {
  if (!isFreshTvRuntimeObservation(receivedAt,sessionExpiresAt,nowEpochMs)) return null;
  const bound = bindTvRuntimeObservation(report,authenticated);
  if (!bound) return null;
  return {buildDigest:bound.buildDigest,configSource:bound.version === 2 ? "FALLBACK" : "PUBLISHED",
    appliedConfigRevision:bound.appliedConfigRevision,assetStatus:bound.assetStatus};
}
