/**
 * PAP-660: shared-screen projection policy, never a source of domain truth.
 * Unknown presentation kinds and fields must never reach the renderer.
 */
export const TV_EVENT_KINDS = [
  "ARRIVAL", "QUICK_CHOICE", "DEPARTURE", "WISH_REVEAL",
  "EGG_HATCH", "COMPANION_RITUAL", "ONBOARDING_CEREMONY",
] as const;
export type TvEventKind = typeof TV_EVENT_KINDS[number];
export const TV_CONTEXT_FIELDS = [
  "name", "path", "room", "companion", "pls", "fruit", "highlight",
] as const;
export type TvContextField = typeof TV_CONTEXT_FIELDS[number];
export type TvEventRule = {
  enabled: boolean; priority: number; maxAgeSeconds: number; suppressInQuietMode: boolean;
};
export type TvProjectionPolicy = {
  schemaVersion: 1;
  quietMode: boolean;
  events: Record<TvEventKind, TvEventRule>;
  visibleContext: Record<TvContextField, boolean>;
};
export type TvPolicyIssue = { path: string; code: string };
const own = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && Object.keys(v).every((k) => keys.includes(k));
const safeInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const eventDefaults = (): Record<TvEventKind, TvEventRule> => ({
  ARRIVAL: { enabled: true, priority: 50, maxAgeSeconds: 120, suppressInQuietMode: false },
  QUICK_CHOICE: { enabled: true, priority: 60, maxAgeSeconds: 60, suppressInQuietMode: true },
  DEPARTURE: { enabled: true, priority: 50, maxAgeSeconds: 120, suppressInQuietMode: false },
  WISH_REVEAL: { enabled: true, priority: 70, maxAgeSeconds: 300, suppressInQuietMode: true },
  EGG_HATCH: { enabled: true, priority: 70, maxAgeSeconds: 300, suppressInQuietMode: true },
  COMPANION_RITUAL: { enabled: true, priority: 60, maxAgeSeconds: 300, suppressInQuietMode: true },
  ONBOARDING_CEREMONY: { enabled: true, priority: 70, maxAgeSeconds: 300, suppressInQuietMode: true },
});
export function safeDefaultTvProjectionPolicy(): TvProjectionPolicy {
  return {
    schemaVersion: 1, quietMode: false, events: eventDefaults(),
    visibleContext: {
      name: true, path: true, room: false, companion: true,
      pls: false, fruit: false, highlight: false,
    },
  };
}
export function validateTvProjectionPolicy(input: unknown):
  { valid: true; value: TvProjectionPolicy; issues: [] } |
  { valid: false; issues: TvPolicyIssue[] } {
  const issues: TvPolicyIssue[] = [];
  const bad = (path: string, code: string) => { issues.push({ path, code }); };
  if (!record(input) || !exact(input, ["schemaVersion", "quietMode", "events", "visibleContext"])
      || input.schemaVersion !== 1 || typeof input.quietMode !== "boolean"
      || !record(input.events) || !record(input.visibleContext)) {
    return { valid: false, issues: [{ path: "policy", code: "INVALID_POLICY_SCHEMA" }] };
  }
  if (!exact(input.events, TV_EVENT_KINDS)) bad("events", "UNKNOWN_OR_MISSING_EVENT_KIND");
  const events = {} as TvProjectionPolicy["events"];
  for (const kind of TV_EVENT_KINDS) {
    const raw = input.events[kind];
    const path = "events." + kind;
    if (!record(raw) || !exact(raw, ["enabled", "priority", "maxAgeSeconds", "suppressInQuietMode"])
      || typeof raw.enabled !== "boolean" || !safeInt(raw.priority, 0, 100)
      || !safeInt(raw.maxAgeSeconds, 1, 86400) || typeof raw.suppressInQuietMode !== "boolean") {
      bad(path, "INVALID_EVENT_RULE"); continue;
    }
    events[kind] = {
      enabled: raw.enabled, priority: raw.priority, maxAgeSeconds: raw.maxAgeSeconds,
      suppressInQuietMode: raw.suppressInQuietMode,
    };
  }
  if (!exact(input.visibleContext, TV_CONTEXT_FIELDS)) bad("visibleContext", "UNKNOWN_OR_MISSING_CONTEXT_FIELD");
  const visibleContext = {} as TvProjectionPolicy["visibleContext"];
  for (const field of TV_CONTEXT_FIELDS) {
    if (typeof input.visibleContext[field] !== "boolean") bad("visibleContext." + field, "INVALID_VISIBILITY");
    else visibleContext[field] = input.visibleContext[field];
  }
  if (issues.length) return { valid: false, issues };
  return { valid: true, value: {
    schemaVersion: 1, quietMode: input.quietMode as boolean, events, visibleContext,
  }, issues: [] };
}
export type TvPolicyCandidate = { id: string; kind: string; occurredAt: string; context?: unknown };
export type TvEligiblePresentation = {
  id: string; kind: TvEventKind; occurredAt: string; priority: number;
  context: Partial<Record<TvContextField, unknown>>;
};
/**
 * Pure immutable projection. Fields are stripped BEFORE reaching renderer.
 * Policies never write or reverse canonical events.
 */
export function projectEligibleTvPresentations(
  candidates: readonly TvPolicyCandidate[], policy: TvProjectionPolicy, now: Date,
): TvEligiblePresentation[] {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return [];
  const kinds = new Set<string>(TV_EVENT_KINDS);
  const projected: TvEligiblePresentation[] = [];
  for (const source of candidates) {
    if (!source || !kinds.has(source.kind) || typeof source.id !== "string"
      || !source.id || !Number.isFinite(Date.parse(source.occurredAt))) continue;
    const kind = source.kind as TvEventKind;
    const rule = policy.events[kind];
    if (!rule || !rule.enabled || (policy.quietMode && rule.suppressInQuietMode)) continue;
    const elapsed = nowMs - Date.parse(source.occurredAt);
    if (elapsed < 0 || elapsed > rule.maxAgeSeconds * 1000) continue;
    const safe: Partial<Record<TvContextField, unknown>> = {};
    if (record(source.context)) {
      for (const field of TV_CONTEXT_FIELDS) {
        const value = source.context[field];
        if (!policy.visibleContext[field] || !own(source.context, field)) continue;
        if (typeof value === "string" && value.trim() && value.length <= 200) safe[field] = value;
        else if ((field === "pls" || field === "fruit") && safeInt(value, 0, 100000000)) safe[field] = value;
      }
    }
    projected.push({ id: source.id, kind, occurredAt: source.occurredAt, priority: rule.priority, context: safe });
  }
  return projected.sort((a,b) => b.priority-a.priority || b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id));
}
