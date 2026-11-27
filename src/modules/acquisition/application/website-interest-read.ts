/** PAP-2424 unmounted read contract. Invoke only within an authorized aggregate query after schema admission. */
import type { WebsiteIntake } from "../domain/website-interest";

export type WebsiteInterestRead = Pick<WebsiteIntake, "contactName" | "interest" | "consent"> & { schemaVersion: 1 };
export type WebsiteProgramFilter = "AFTERSCHOOL" | "MYTIME";
export type WebsitePathFilter = "ART" | "PIANO";

export function websiteInterestPredicate(program?: WebsiteProgramFilter, path?: WebsitePathFilter): { sql: string; args: string[] } {
  const conditions = ["wi.lead_id=l.id", "wi.website_interest_json IS NOT NULL"];
  const args: string[] = [];
  const kind = "json_extract(wi.website_interest_json,'$.interest.program')";
  if (program) { conditions.push(kind + "=?"); args.push(program); }
  if (path) {
    const after = path === "ART" ? "artchitect" : "pianohouse";
    const mytime = path === "ART" ? "acrylic" : "piano";
    conditions.push("((" + kind + "='AFTERSCHOOL' AND json_extract(wi.website_interest_json,'$.interest.path')=?) OR (" + kind + "='MYTIME' AND json_extract(wi.website_interest_json,'$.interest.activity')=?))");
    args.push(after, mytime);
  }
  return { sql: "EXISTS(SELECT 1 FROM acquisition_intents wi WHERE " + conditions.join(" AND ") + ")", args };
}

// Historical submissions are decoded independently of the current consent/catalog policy.
// Do not invoke outside the existing aggregate authorization boundary.
function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return corrupt();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length || keys.some(key => !Object.hasOwn(record, key))) return corrupt();
  return record;
}
function boundedText(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || Array.from(value).some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; })) return corrupt();
  return value;
}
function corrupt(): never { throw new Error("Stored website interest metadata is invalid"); }

export function decodeWebsiteInterest(raw: string | null): WebsiteInterestRead | null {
  if (raw === null) return null;
  if (new TextEncoder().encode(raw).byteLength > 2048) return corrupt();
  let parsed: unknown;
  try { parsed = JSON.parse(raw) as unknown; } catch { return corrupt(); }
  const entry = exactRecord(parsed, ["schemaVersion", "contactName", "interest", "consent"]);
  if (entry.schemaVersion !== 1) return corrupt();
  const consent = exactRecord(entry.consent, ["version", "acceptedAt"]);
  const version = boundedText(consent.version, 80);
  const acceptedAt = boundedText(consent.acceptedAt, 24);
  const date = new Date(acceptedAt);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== acceptedAt) return corrupt();
  if (!entry.interest || typeof entry.interest !== "object" || Array.isArray(entry.interest)) return corrupt();
  const program = (entry.interest as Record<string, unknown>).program;
  let interest: WebsiteInterestRead["interest"];
  if (program === "AFTERSCHOOL") {
    const selection = exactRecord(entry.interest, ["program", "path", "planSessions"]);
    const path = selection.path;
    const planSessions = selection.planSessions;
    if (path !== "little-piner" && path !== "artchitect" && path !== "pianohouse" && path !== "advice") return corrupt();
    if (planSessions !== null && planSessions !== 24 && planSessions !== 36) return corrupt();
    interest = { program, path, planSessions };
  } else if (program === "MYTIME") {
    const selection = exactRecord(entry.interest, ["program", "activity", "favoriteRef"]);
    const activity = selection.activity;
    if (activity !== "acrylic" && activity !== "piano" && activity !== "advice") return corrupt();
    const favoriteRef = selection.favoriteRef === null ? null : boundedText(selection.favoriteRef, 160);
    if (activity === "advice" && favoriteRef !== null) return corrupt();
    interest = { program, activity, favoriteRef };
  } else return corrupt();
  return { schemaVersion: 1, contactName: boundedText(entry.contactName, 100), interest, consent: { version, acceptedAt } };
}
