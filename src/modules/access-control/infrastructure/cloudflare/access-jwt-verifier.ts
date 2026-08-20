import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
import type { TeamSurface, VerifiedAccessIdentity } from "../../domain/types";

interface AccessJwk extends JsonWebKey { kid?: string }
interface JwkSet { keys: AccessJwk[] }
interface JwtHeader { alg?: string; kid?: string; typ?: string }
interface JwtPayload {
  iss?: string;
  sub?: string;
  email?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
}

const jwksCache = new Map<string, { expiresAt: number; keys: AccessJwk[] }>();
const JWKS_TTL_MS = 5 * 60_000;

export interface AccessJwtConfig {
  teamDomain: string;
  tosAudience: string;
  boAudience: string;
}

export async function verifyCloudflareAccessJwt(
  assertion: string | null,
  surface: TeamSurface,
  config: AccessJwtConfig,
  nowMs = Date.now(),
): Promise<VerifiedAccessIdentity> {
  if (!assertion) authenticationFailed();
  const parts = assertion.split(".");
  if (parts.length !== 3) authenticationFailed();
  const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string];
  const header = parseJwtHeader(decodeBase64Url(encodedHeader));
  const payload = parseJwtPayload(decodeBase64Url(encodedPayload));
  if (header.alg !== "RS256" || !header.kid) authenticationFailed();

  const issuer = normalizeTeamDomain(config.teamDomain);
  const expectedAudience = surface === "TOS" ? config.tosAudience : config.boAudience;
  if (!expectedAudience.trim()) authenticationFailed();
  if (payload.iss !== issuer) authenticationFailed();
  const audience = normalizeAudience(payload.aud);
  if (!audience.includes(expectedAudience)) authenticationFailed();
  if (!payload.sub || !payload.email) authenticationFailed();

  const nowSeconds = Math.floor(nowMs / 1000);
  const expiresAt = payload.exp;
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || expiresAt <= nowSeconds) authenticationFailed();
  if (payload.nbf !== undefined && (!Number.isFinite(payload.nbf) || payload.nbf > nowSeconds)) authenticationFailed();

  const keys = await getJwks(issuer, nowMs);
  const jwk = keys.find((candidate) => candidate.kid === header.kid);
  if (!jwk) authenticationFailed();
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    decodeBase64UrlBuffer(encodedSignature),
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`).buffer,
  );
  if (!verified) authenticationFailed();

  return {
    provider: "cloudflare_access",
    subject: payload.sub,
    email: normalizeEmail(payload.email),
    issuer,
    audience,
    expiresAt,
  };
}

async function getJwks(issuer: string, nowMs: number): Promise<AccessJwk[]> {
  const cached = jwksCache.get(issuer);
  if (cached && cached.expiresAt > nowMs) return cached.keys;
  let response: Response;
  try {
    response = await fetch(`${issuer}/cdn-cgi/access/certs`, { headers: { accept: "application/json" } });
  } catch (cause) {
    throw new DomainError({
      code: ErrorCode.AuthenticationFailed,
      message: "Protected identity verification is unavailable",
      category: "infrastructure",
      httpStatus: 503,
      cause,
    });
  }
  if (!response.ok) authenticationFailed();
  const body: unknown = await response.json();
  if (!isJwkSet(body)) authenticationFailed();
  jwksCache.set(issuer, { expiresAt: nowMs + JWKS_TTL_MS, keys: body.keys });
  return body.keys;
}

function isJwkSet(value: unknown): value is JwkSet {
  if (!isRecord(value) || !Array.isArray(value.keys) || value.keys.length === 0) return false;
  return value.keys.every((key) => isRecord(key));
}

function parseJwtHeader(value: string): JwtHeader {
  const record = parseJsonRecord(value);
  if (record.alg !== undefined && typeof record.alg !== "string") authenticationFailed();
  if (record.kid !== undefined && typeof record.kid !== "string") authenticationFailed();
  if (record.typ !== undefined && typeof record.typ !== "string") authenticationFailed();
  return {
    ...(typeof record.alg === "string" ? { alg: record.alg } : {}),
    ...(typeof record.kid === "string" ? { kid: record.kid } : {}),
    ...(typeof record.typ === "string" ? { typ: record.typ } : {}),
  };
}

function parseJwtPayload(value: string): JwtPayload {
  const record = parseJsonRecord(value);
  const stringFields = ["iss", "sub", "email"] as const;
  for (const field of stringFields) {
    if (record[field] !== undefined && typeof record[field] !== "string") authenticationFailed();
  }
  if (record.aud !== undefined && typeof record.aud !== "string"
    && (!Array.isArray(record.aud) || !record.aud.every((entry) => typeof entry === "string"))) authenticationFailed();
  if (record.exp !== undefined && typeof record.exp !== "number") authenticationFailed();
  if (record.nbf !== undefined && typeof record.nbf !== "number") authenticationFailed();
  return {
    ...(typeof record.iss === "string" ? { iss: record.iss } : {}),
    ...(typeof record.sub === "string" ? { sub: record.sub } : {}),
    ...(typeof record.email === "string" ? { email: record.email } : {}),
    ...(typeof record.aud === "string" || Array.isArray(record.aud) ? { aud: record.aud } : {}),
    ...(typeof record.exp === "number" ? { exp: record.exp } : {}),
    ...(typeof record.nbf === "number" ? { nbf: record.nbf } : {}),
  };
}

function parseJsonRecord(value: string): Record<string, unknown> {
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { authenticationFailed(); }
  if (!isRecord(parsed)) authenticationFailed();
  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeTeamDomain(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  let url: URL;
  try { url = new URL(trimmed); } catch { authenticationFailed(); }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".cloudflareaccess.com")) authenticationFailed();
  return `${url.protocol}//${url.host}`;
}

function normalizeEmail(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 320) authenticationFailed();
  return normalized;
}

function normalizeAudience(value: string | string[] | undefined): string[] {
  if (typeof value === "string" && value.length > 0) return [value];
  if (Array.isArray(value) && value.length > 0 && value.every((entry) => entry.length > 0)) return value;
  authenticationFailed();
}

function decodeBase64Url(value: string): string {
  return new TextDecoder().decode(decodeBase64UrlBuffer(value));
}

function decodeBase64UrlBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  let binary: string;
  try { binary = atob(base64); } catch { authenticationFailed(); }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

function authenticationFailed(): never {
  throw new DomainError({
    code: ErrorCode.AuthenticationFailed,
    message: "Protected identity could not be verified",
    category: "unauthorized",
    httpStatus: 401,
  });
}
