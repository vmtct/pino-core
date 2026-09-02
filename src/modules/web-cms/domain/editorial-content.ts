import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export const WEB_CMS_SITES = ["PINOHOUSE", "TOPPI", "AFTERWORK"] as const;
export const WEB_CMS_LOCALES = ["vi", "en"] as const;
export const WEB_CMS_CONTENT_KINDS = ["HEADING", "BODY", "LABEL", "CTA_LABEL", "SEO_TITLE", "SEO_DESCRIPTION", "IMAGE"] as const;

export type WebCmsSite = typeof WEB_CMS_SITES[number];
export type WebCmsLocale = typeof WEB_CMS_LOCALES[number];
export type WebCmsContentKind = typeof WEB_CMS_CONTENT_KINDS[number];
export type WebCmsSlotId = CanonicalId<"web_cms_slot">;
export type WebCmsRevisionId = CanonicalId<"web_cms_revision">;
export type WebCmsLocalizedText = { vi: string | null; en: string | null };
export type WebCmsTextValue = { type: "TEXT"; values: WebCmsLocalizedText };
export type WebCmsImageValue = {
  type: "IMAGE";
  mediaAssetId: CanonicalId<"media_asset">;
  alt: { vi: string; en: string };
};
export type WebCmsValue = WebCmsTextValue | WebCmsImageValue;

export interface WebCmsManifestEntry {
  page: string;
  key: string;
  kind: WebCmsContentKind;
  fallback: WebCmsValue;
}

const RESERVED_BUSINESS_SEGMENTS = new Set([
  "price", "pricing", "schedule", "capacity", "availability", "registration", "enrollment",
  "access", "entitlement", "payment", "deposit", "refund", "policy", "featureflag", "feature_flag",
]);
const SEMANTIC_ID = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;

export function webCmsSite(value: unknown): WebCmsSite {
  if (typeof value !== "string" || !WEB_CMS_SITES.includes(value as WebCmsSite)) invalid("Web CMS site is invalid");
  return value as WebCmsSite;
}

export function webCmsLocale(value: unknown): WebCmsLocale {
  if (typeof value !== "string" || !WEB_CMS_LOCALES.includes(value as WebCmsLocale)) invalid("Web CMS locale is invalid");
  return value as WebCmsLocale;
}

export function webCmsKind(value: unknown): WebCmsContentKind {
  if (typeof value !== "string" || !WEB_CMS_CONTENT_KINDS.includes(value as WebCmsContentKind)) invalid("Web CMS content kind is invalid");
  return value as WebCmsContentKind;
}

export function semanticIdentity(value: unknown, field: "page" | "key"): string {
  if (typeof value !== "string" || value.length > (field === "page" ? 96 : 128) || !SEMANTIC_ID.test(value)) {
    invalid(`Web CMS ${field} is invalid`);
  }
  const segments = value.split(/[._-]/);
  if (segments.some((segment) => RESERVED_BUSINESS_SEGMENTS.has(segment))) {
    invalid(`Web CMS ${field} attempts to register business authority`);
  }
  return value;
}

export function textValue(value: unknown): WebCmsTextValue {
  const input = record(value, "Web CMS text value must be an object");
  exactKeys(input, ["type", "values"]);
  if (input.type !== "TEXT") invalid("Web CMS text value type is invalid");
  const values = record(input.values, "Web CMS localized values must be an object");
  exactKeys(values, ["vi", "en"]);
  const result = { vi: nullableText(values.vi), en: nullableText(values.en) };
  if (result.vi === null && result.en === null) invalid("Web CMS text draft must contain at least one locale");
  return { type: "TEXT", values: result };
}

export function imageValue(value: unknown): WebCmsImageValue {
  const input = record(value, "Web CMS image value must be an object");
  exactKeys(input, ["type", "mediaAssetId", "alt"]);
  if (input.type !== "IMAGE") invalid("Web CMS image value type is invalid");
  const alt = record(input.alt, "Web CMS image alt text must be an object");
  exactKeys(alt, ["vi", "en"]);
  return {
    type: "IMAGE",
    mediaAssetId: canonicalId<"media_asset">(input.mediaAssetId),
    alt: { vi: requiredAlt(alt.vi), en: requiredAlt(alt.en) },
  };
}

export function valueForKind(kind: WebCmsContentKind, value: unknown): WebCmsValue {
  return kind === "IMAGE" ? imageValue(value) : textValue(value);
}

export function manifestEntries(value: unknown): WebCmsManifestEntry[] {
  if (!Array.isArray(value)) invalid("Web CMS manifest slots must be an array");
  const seen = new Set<string>();
  return value.map((raw) => {
    const input = record(raw, "Web CMS manifest slot must be an object");
    exactKeys(input, ["page", "key", "kind", "fallback"]);
    const page = semanticIdentity(input.page, "page");
    const key = semanticIdentity(input.key, "key");
    const identity = `${page}\u0000${key}`;
    if (seen.has(identity)) invalid("Web CMS manifest contains a duplicate slot");
    seen.add(identity);
    const kind = webCmsKind(input.kind);
    const fallback = valueForKind(kind, input.fallback);
    if (fallback.type === "TEXT" && (fallback.values.vi === null || fallback.values.en === null)) {
      invalid("Web CMS source fallback must cover vi and en");
    }
    return { page, key, kind, fallback };
  });
}

export function webCmsSlotId(value: unknown): WebCmsSlotId { return canonicalId<"web_cms_slot">(value); }
export function webCmsRevisionId(value: unknown): WebCmsRevisionId { return canonicalId<"web_cms_revision">(value); }

function canonicalId<T extends string>(value: unknown): CanonicalId<T> {
  if (typeof value !== "string") invalid("Web CMS canonical ID is invalid");
  try { return parseCanonicalId<T>(value); } catch (cause) { invalid("Web CMS canonical ID is invalid", cause); }
}

function nullableText(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > 20_000) invalid("Web CMS localized text is invalid");
  return value;
}

function requiredAlt(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 1000) invalid("Web CMS image alt text is invalid");
  return value.trim();
}

function record(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(message);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) invalid("Web CMS value contains unsupported fields");
}

function invalid(message: string, cause?: unknown): never {
  throw new DomainError({
    code: ErrorCode.WebCmsInvalidValue,
    message,
    category: "validation",
    httpStatus: 400,
    ...(cause === undefined ? {} : { cause }),
  });
}
