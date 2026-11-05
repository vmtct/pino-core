/**
 * PAP-1406 / PAP-220 — Staff-only, Center-bound registration domain contract.
 *
 * These pure guards are independent of legacy GLOBAL intake and legacy
 * Staff+Access approval. They MUST be called by server-side authorized Core
 * transport/service after PAP-1409 Center binding migration is admitted.
 *
 * IMPORTANT: A public client cannot declare its Center. Server maps the
 * opaque token to one active Center row; do not infer Center from URL query.
 */
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

export type RegistrationCenterId = CanonicalId<"center">;
export type CenterLinkToken = string & { readonly __centerLinkToken: unique symbol };

export interface CenterRegistrationLink {
  readonly centerId: RegistrationCenterId;
  readonly tokenSha256: string;
  readonly enabled: boolean;
}

export interface StaffOnlyApprovalPayload {
  readonly existingStaffMemberId?: CanonicalId<"staff_member">;
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const FORBIDDEN_PUBLIC_FIELDS = [
  "centerId", "centerKey", "staffMemberId", "accessUserId",
  "password", "pin", "roleIds", "assignments", "roles",
  "access", "accessState",
] as const;

/** Import the 32-byte HMAC secret supplied by Core's server-only secret binding.
 * The secret must never be sent to HO, BO or public clients. Rotating it needs a
 * separately audited Center-link migration because links are intentionally stable.
 */
export async function importCenterRegistrationSigningKey(secretBase64Url: string): Promise<CryptoKey> {
  if (!TOKEN_PATTERN.test(secretBase64Url)) badRequest("Invalid Center link signing key");
  let raw: Uint8Array<ArrayBuffer>;
  try {
    const binary = atob(secretBase64Url.replace(/-/g, "+").replace(/_/g, "/"));
    raw = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  } catch {
    badRequest("Invalid Center link signing key");
  }
  if (raw.length !== 32 || toBase64Url(raw) !== secretBase64Url) {
    badRequest("Invalid Center link signing key");
  }
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

/** Stable opaque URL per Center, reproducible for Founder Copy without storing
 * bearer plaintext. Persist SHA-256 digest for token lookup and enabled policy
 * separately in the Core Center registry (PAP-1409). No Access provisioning.
 */
export async function deriveCenterRegistrationToken(
  centerId: RegistrationCenterId,
  key: CryptoKey,
): Promise<CenterLinkToken> {
  if (!isCanonicalId(centerId)) badRequest("Invalid Center ID");
  const scope = new TextEncoder().encode("pino.staff-registration.center-link.v1:" + centerId);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, scope));
  return parseCenterRegistrationToken(toBase64Url(digest));
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function parseCenterRegistrationToken(value: unknown): CenterLinkToken {
  if (typeof value !== "string" || !TOKEN_PATTERN.test(value)) {
    badRequest("Invalid registration link");
  }
  return value as CenterLinkToken;
}

/** Store only the digest for public lookup; Founder Copy derives the same
 * opaque bearer under server-only HMAC key, never from database plaintext.
 */
export async function digestCenterRegistrationToken(value: CenterLinkToken): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
}

/** Public applicants never choose Center or credentials/Access during intake.
 * Reject (rather than ignore) fields that could silently survive an old form.
 */
export function assertStaffOnlyPublicSubmission(value: unknown): asserts value is Record<string, unknown> {
  const input = asRecord(value);
  if (FORBIDDEN_PUBLIC_FIELDS.some(key => Object.prototype.hasOwnProperty.call(input, key))) {
    badRequest("Registration cannot select Center or request Access");
  }
}

/** Existing service approve() grants Access; never accept those inputs on the
 * new Staff-only review path. Creation/linking is a distinct Core command.
 */
export function parseStaffOnlyApprovalPayload(value: unknown): StaffOnlyApprovalPayload {
  const body = asRecord(value);
  const fields = Object.keys(body);
  if (fields.some(key => key !== "existingStaffMemberId")) {
    badRequest("Staff approval cannot create or modify Access");
  }
  if (body.existingStaffMemberId === undefined) return {};
  if (typeof body.existingStaffMemberId !== "string" || !isCanonicalId(body.existingStaffMemberId)) {
    badRequest("Invalid Staff reference");
  }
  return { existingStaffMemberId: parseCanonicalId<"staff_member">(body.existingStaffMemberId) };
}

/** Only caller's SERVER-VERIFIED accessible Center IDs are accepted here.
 * Never pass UI-selected / request-body centerIds as authorizedCenters.
 */
export function requireAuthorizedStaffReviewCenter(
  applicationCenterId: string | null,
  authorizedCenters: readonly RegistrationCenterId[],
): RegistrationCenterId {
  if (!applicationCenterId || !isCanonicalId(applicationCenterId)) forbidden();
  const id = parseCanonicalId<"center">(applicationCenterId);
  if (!authorizedCenters.includes(id)) forbidden();
  return id;
}

/** Bind a public bearer to the ONE active Center link resolved from Core D1.
 * Compare the SHA digest to the persisted link registry row before allowing
 * intake; never trust client-supplied Center IDs or match only enabled=true.
 */
export async function resolveActiveRegistrationCenterFromToken(
  bearer: unknown,
  link: CenterRegistrationLink | null,
): Promise<RegistrationCenterId> {
  const token = parseCenterRegistrationToken(bearer);
  const digest = await digestCenterRegistrationToken(token);
  if (!link || !link.enabled || !isCanonicalId(link.centerId) || link.tokenSha256 !== digest) {
    forbidden();
  }
  return link.centerId;
}

/** Lower-level enabled policy used ONLY after the caller has already bound
 * bearer to the exact Center via resolveActiveRegistrationCenterFromToken.
 * A disabled link cannot accept NEW submissions, but history remains.
 */
export function requireActiveRegistrationCenter(link: CenterRegistrationLink | null): RegistrationCenterId {
  if (!link || !link.enabled) {
    throw new DomainError({
      code: ErrorCode.AccessPermissionDenied,
      message: "This registration link is not accepting submissions",
      category: "forbidden",
      httpStatus: 403,
    });
  }
  return link.centerId;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    badRequest("Registration payload must be an object");
  }
  return value as Record<string, unknown>;
}

function badRequest(message: string): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400,
  });
}

function forbidden(): never {
  throw new DomainError({
    code: ErrorCode.AccessPermissionDenied,
    message: "Registration is outside the authorized Center",
    category: "forbidden",
    httpStatus: 403,
  });
}
