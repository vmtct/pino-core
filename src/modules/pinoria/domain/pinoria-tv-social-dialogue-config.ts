/** Shared-TV social dialogue config: only bounded preapproved text; no learner facts. */
export type SocialDialogueConfiguration = Readonly<{
  revision: number; durationMs: number; proximityPx: number;
  maxTvBubbles: 3; maxZoneBubbles: 1;
  pool: readonly (readonly [string, string])[];
}>;
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
export function validateSocialDialogueConfig(value: unknown):
  { valid: true; value: SocialDialogueConfiguration } | { valid: false; issues: string[] } {
  const issues: string[] = [];
  if (!record(value)) return { valid: false, issues: ["Config must be an object"] };
  const { revision, durationMs, proximityPx, maxTvBubbles, maxZoneBubbles, pool } = value;
  if (!Number.isSafeInteger(revision) || Number(revision) < 1) issues.push("Invalid revision");
  if (!Number.isSafeInteger(durationMs) || Number(durationMs) < 1000 || Number(durationMs) > 15000) issues.push("Invalid duration");
  if (!Number.isSafeInteger(proximityPx) || Number(proximityPx) < 40 || Number(proximityPx) > 140) issues.push("Invalid proximity");
  if (maxTvBubbles !== 3 || maxZoneBubbles !== 1) issues.push("Invalid concurrency caps");
  const safe = (v: unknown): v is string => typeof v === "string" && v.length > 0 &&
    v.length <= 120 && v.trim() === v && !/[<>]/.test(v) &&
    [...v].every(ch => ch.charCodeAt(0) >= 32);
  if (!Array.isArray(pool) || pool.length < 1 || pool.length > 40 ||
    !pool.every(p => Array.isArray(p) && p.length === 2 && p.every(safe)))
    issues.push("Invalid dialogue pool");
  if (issues.length) return { valid: false, issues };
  return { valid: true, value: {
    revision: Number(revision), durationMs: Number(durationMs), proximityPx: Number(proximityPx),
    maxTvBubbles: 3, maxZoneBubbles: 1,
    pool: (pool as string[][]).map(p => [p[0]!, p[1]!] as const),
  } };
}
