import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { normalizeAcquisitionPhone } from "./acquisition";

type AfterschoolPath = "little-piner" | "artchitect" | "pianohouse" | "advice";
type MyTimeActivity = "acrylic" | "piano" | "advice";
type WebsiteInterest =
  | { program: "AFTERSCHOOL"; path: AfterschoolPath; planSessions: 24 | 36 | null }
  | { program: "MYTIME"; activity: MyTimeActivity; favoriteRef: string | null };
export interface WebsiteIntakePolicy {
  consentVersion: string;
  favoriteRefs: Readonly<Record<"acrylic" | "piano", ReadonlySet<string>>>;
}
export interface WebsiteIntake {
  phone: string;
  contactName: string;
  interest: WebsiteInterest;
  consent: { version: string; acceptedAt: string };
  sourceBrand: "PINO_HOUSE";
  sourceSurface: "PINO_HOUSE_WEB";
  intentKind: "PROGRAM_INTEREST";
}

function invalid(): never {
  throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message: "Website registration interest is invalid", category: "validation", httpStatus: 400 });
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) invalid();
  return value as Record<string, unknown>;
}

function exact(value: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) invalid();
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || Array.from(value).some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; })) invalid();
  return value.trim();
}

// Pure validation only. The caller must supply a separately approved policy and trusted server time.
// This parser grants no route, storage or public-capture admission.
export function canonicalizeWebsiteInterest(value: unknown, now: Date): WebsiteIntake {
  const input = object(value);
  exact(input, ["phone", "contactName", "interest", "consent"]);
  const rawPhone = text(input.phone, 20);
  if (!/^(?:0|\+84)[35789]\d{8}$/.test(rawPhone.replace(/[ ().-]/g, ""))) invalid();
  const phone = normalizeAcquisitionPhone(rawPhone);
  const contactName = text(input.contactName, 100);
  const consent = object(input.consent);
  exact(consent, ["accepted", "version"]);
  if (consent.accepted !== true) invalid();
  const version = text(consent.version, 80);
  if (!Number.isFinite(now.getTime())) invalid();

  const selection = object(input.interest);
  let interest: WebsiteInterest;
  if (selection.program === "AFTERSCHOOL") {
    exact(selection, ["program", "path", "planSessions"]);
    const path = selection.path;
    if (path !== "little-piner" && path !== "artchitect" && path !== "pianohouse" && path !== "advice") invalid();
    const plan = selection.planSessions ?? null;
    if (plan !== null && plan !== 24 && plan !== 36) invalid();
    interest = { program: "AFTERSCHOOL", path, planSessions: plan };
  } else if (selection.program === "MYTIME") {
    exact(selection, ["program", "activity", "favoriteRef"]);
    const activity = selection.activity;
    if (activity !== "acrylic" && activity !== "piano" && activity !== "advice") invalid();
    const favoriteRef = selection.favoriteRef == null ? null : text(selection.favoriteRef, 160);
    if (favoriteRef !== null && activity === "advice") invalid();
    interest = { program: "MYTIME", activity, favoriteRef };
  } else {
    invalid();
  }

  return { phone, contactName, interest, consent: { version, acceptedAt: now.toISOString() },
    sourceBrand: "PINO_HOUSE", sourceSurface: "PINO_HOUSE_WEB", intentKind: "PROGRAM_INTEREST" };
}

/** Current policy is required for a new write, never for an already committed exact replay. */
export function assertWebsiteInterestPolicy(input: WebsiteIntake, policy: WebsiteIntakePolicy): void {
  if (!policy.consentVersion || input.consent.version !== policy.consentVersion) invalid();
  const selection = input.interest;
  if (selection.program === "MYTIME" && selection.favoriteRef !== null && (selection.activity === "advice" || !policy.favoriteRefs[selection.activity].has(selection.favoriteRef))) invalid();
}

export function parseWebsiteInterest(value: unknown, policy: WebsiteIntakePolicy, now: Date): WebsiteIntake {
  const input = canonicalizeWebsiteInterest(value, now);
  assertWebsiteInterestPolicy(input, policy);
  return input;
}

/** Persistence candidate, not a database writer. Only explicit validated fields cross this boundary. */
export function serializeWebsiteInterest(input: WebsiteIntake): string {
  const selection = input.interest;
  const interest = selection.program === "AFTERSCHOOL"
    ? { program: selection.program, path: selection.path, planSessions: selection.planSessions }
    : { program: selection.program, activity: selection.activity, favoriteRef: selection.favoriteRef };
  const metadata = JSON.stringify({ schemaVersion: 1, contactName: input.contactName, interest,
    consent: { version: input.consent.version, acceptedAt: input.consent.acceptedAt } });
  if (new TextEncoder().encode(metadata).byteLength > 2048) invalid();
  return metadata;
}
