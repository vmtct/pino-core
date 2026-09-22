import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { manifestEntries, type WebCmsManifestEntry, type WebCmsSite } from "../domain/editorial-content";

const SOURCES: Partial<Record<WebCmsSite, string>> = {
  PINOHOUSE: "https://pinohouse.art/cms-manifest.json",
};

export interface WebCmsSourceManifest {
  site: WebCmsSite;
  sourceUrl: string;
  sourceDigest: string;
  slots: WebCmsManifestEntry[];
}

export async function readWebCmsSourceManifest(
  site: WebCmsSite,
  fetcher: typeof fetch = fetch,
): Promise<WebCmsSourceManifest> {
  const sourceUrl = SOURCES[site];
  if (!sourceUrl) invalid("No source-controlled Web CMS manifest is registered for this site");
  let response: Response;
  try {
    response = await fetcher(sourceUrl, { headers: { accept: "application/json" } });
  } catch (cause) {
    unavailable("Web CMS source manifest could not be fetched", cause);
  }
  if (!response.ok) unavailable(`Web CMS source manifest returned HTTP ${response.status}`);
  let raw: unknown;
  try {
    raw = await response.json();
  } catch (cause) {
    invalid("Web CMS source manifest is not valid JSON", cause);
  }
  const body = record(raw);
  exactKeys(body, ["schemaVersion", "site", "slots"]);
  if (body.schemaVersion !== 1 || body.site !== site) invalid("Web CMS source manifest identity is invalid");
  const slots = manifestEntries(body.slots);
  const sourceDigest = await sha256(JSON.stringify({ schemaVersion: 1, site, slots }));
  return { site, sourceUrl, sourceDigest, slots };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Web CMS source manifest must be an object");
  return value as Record<string, unknown>;
}
function exactKeys(value: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) invalid("Web CMS source manifest contains unsupported fields");
}
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function invalid(message: string, cause?: unknown): never {
  throw new DomainError({ code: ErrorCode.WebCmsInvalidValue, message, category: "validation", httpStatus: 400, ...(cause === undefined ? {} : { cause }) });
}
function unavailable(message: string, cause?: unknown): never {
  throw new DomainError({ code: ErrorCode.Internal, message, category: "infrastructure", httpStatus: 503, ...(cause === undefined ? {} : { cause }) });
}
